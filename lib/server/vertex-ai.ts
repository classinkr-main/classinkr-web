import "server-only"

import { getVercelOidcToken } from "@vercel/oidc"
import { ExternalAccountClient, GoogleAuth } from "google-auth-library"

const CLOUD_SCOPE = "https://www.googleapis.com/auth/cloud-platform"
let cachedAuth: { key: string; accessToken: () => Promise<string | null | undefined> } | undefined

function required(name: string, pattern: RegExp): string {
  const value = process.env[name]?.trim() ?? ""
  if (!pattern.test(value)) throw new Error(`Vertex 설정 오류: ${name}`)
  return value
}

/** Include authentication in the caller's existing timeout budget. */
async function withinAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) throw new DOMException("Aborted", "AbortError")
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(new DOMException("Aborted", "AbortError"))
    signal.addEventListener("abort", abort, { once: true })
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort))
  })
}

/** OAuth credentials are obtained server-side; no key or token goes in the URL. */
export async function getVertexGenerateRequest(
  model: string,
  streaming: boolean,
  signal: AbortSignal,
): Promise<{ url: string; headers: Record<string, string> }> {
  return getVertexRequest(model, streaming ? "streamGenerateContent?alt=sse" : "generateContent", "GOOGLE_CLOUD_LOCATION", signal)
}

/** The isolated docs index uses this fixed regional model and dimension. */
export async function getVertexDocsEmbeddingRequest(signal: AbortSignal) {
  return getVertexRequest("gemini-embedding-001", "predict", "VERTEX_EMBEDDING_LOCATION", signal)
}

async function getVertexRequest(
  model: string,
  method: string,
  locationEnv: "GOOGLE_CLOUD_LOCATION" | "VERTEX_EMBEDDING_LOCATION",
  signal: AbortSignal,
): Promise<{ url: string; headers: Record<string, string> }> {
  if (signal.aborted) throw new DOMException("Aborted", "AbortError")
  const project = required("GOOGLE_CLOUD_PROJECT", /^[a-z][a-z0-9-]{4,61}[a-z0-9]$/)
  const location = required(locationEnv, locationEnv === "VERTEX_EMBEDDING_LOCATION" ? /^[a-z]+(?:-[a-z0-9]+)+$/ : /^(?:global|[a-z]+(?:-[a-z0-9]+)+)$/)
  if (!/^gemini-[a-z0-9][a-z0-9._-]{0,99}$/i.test(model)) throw new Error("Vertex 모델 설정 오류")

  const mode = process.env.VERTEX_AUTH_MODE?.trim() || "adc"
  let cacheKey: string
  let createAuth: () => () => Promise<string | null | undefined>
  if (mode === "adc") {
    cacheKey = JSON.stringify([mode, project, process.env.GOOGLE_APPLICATION_CREDENTIALS ?? ""])
    createAuth = () => {
      const auth = new GoogleAuth({ scopes: [CLOUD_SCOPE] })
      return () => auth.getAccessToken()
    }
  } else if (mode === "vercel_oidc") {
    const number = required("GCP_PROJECT_NUMBER", /^[0-9]{1,32}$/)
    const pool = required("GCP_WORKLOAD_IDENTITY_POOL_ID", /^[a-z0-9-]{4,32}$/)
    const provider = required("GCP_WORKLOAD_IDENTITY_POOL_PROVIDER_ID", /^[a-z0-9-]{4,32}$/)
    const account = required("GCP_SERVICE_ACCOUNT_EMAIL", /^[a-z0-9-]+@[a-z0-9-]+\.iam\.gserviceaccount\.com$/)
    const customAudience = process.env.GCP_OIDC_AUDIENCE?.trim() || ""
    const expectedAudience = `https://iam.googleapis.com/projects/${number}/locations/global/workloadIdentityPools/${pool}/providers/${provider}`
    if (customAudience && customAudience !== expectedAudience) throw new Error("Vertex OIDC audience 설정 오류")
    cacheKey = JSON.stringify([mode, project, number, pool, provider, account, customAudience])
    createAuth = () => {
      const client = ExternalAccountClient.fromJSON({
        type: "external_account",
        audience: `//iam.googleapis.com/projects/${number}/locations/global/workloadIdentityPools/${pool}/providers/${provider}`,
        subject_token_type: "urn:ietf:params:oauth:token-type:jwt",
        token_url: "https://sts.googleapis.com/v1/token",
        service_account_impersonation_url: `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${account}:generateAccessToken`,
        subject_token_supplier: {
          getSubjectToken: () => customAudience ? getVercelOidcToken({ audience: customAudience }) : getVercelOidcToken(),
        },
        scopes: [CLOUD_SCOPE],
      })
      if (!client) throw new Error("Vertex OIDC 인증 설정 오류")
      return () => client.getAccessToken().then((result) => result.token)
    }
  } else {
    throw new Error("Vertex 인증 모드 설정 오류")
  }

  // The auth library caches credentials and coalesces concurrent external-account
  // refreshes. Its HTTP exchange cannot be cancelled by this caller's signal:
  // the caller stops waiting, but a pending exchange can finish in background.
  if (!cachedAuth || cachedAuth.key !== cacheKey) cachedAuth = { key: cacheKey, accessToken: createAuth() }
  const token = await withinAbort(cachedAuth.accessToken(), signal)
  if (!token || signal.aborted) throw new Error("Vertex 인증 토큰을 얻지 못했습니다")
  const host = location === "global" ? "aiplatform.googleapis.com" : `${location}-aiplatform.googleapis.com`
  return {
    url: `https://${host}/v1/projects/${project}/locations/${location}/publishers/google/models/${model}:${method}`,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
  }
}
