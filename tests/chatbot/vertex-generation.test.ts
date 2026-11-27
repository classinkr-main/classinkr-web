import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const auth = vi.hoisted(() => ({
  adc: vi.fn(),
  external: vi.fn(),
  externalToken: vi.fn(),
  oidc: vi.fn(),
}))

vi.mock("google-auth-library", () => ({
  GoogleAuth: class { getAccessToken = auth.adc },
  ExternalAccountClient: { fromJSON: auth.external },
}))
vi.mock("@vercel/oidc", () => ({ getVercelOidcToken: auth.oidc }))

import { generateGeminiFinalAnswer, streamGeminiFinalAnswer } from "@/lib/chatbot/llm"
import { getVertexDocsEmbeddingRequest, getVertexGenerateRequest } from "@/lib/server/vertex-ai"

const prompt = { question: "안녕하세요", category: "general", answerMode: "direct_answer", draftAnswer: "안녕하세요" }

describe("optional Vertex generation", () => {
  beforeEach(() => {
    vi.stubEnv("CHATBOT_GENERATION_PROVIDER", "vertex")
    vi.stubEnv("CHATBOT_VERTEX_MODEL", "")
    vi.stubEnv("GEMINI_API_KEY", "")
    vi.stubEnv("GOOGLE_CLOUD_PROJECT", "test-project")
    vi.stubEnv("GOOGLE_CLOUD_LOCATION", "global")
    vi.stubEnv("VERTEX_AUTH_MODE", "adc")
    auth.adc.mockReset().mockResolvedValue("test-access-token")
    auth.external.mockReset().mockReturnValue({ getAccessToken: auth.externalToken })
    auth.externalToken.mockReset().mockResolvedValue({ token: "test-oidc-access-token" })
    auth.oidc.mockReset().mockResolvedValue("test-oidc-token")
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it("uses ADC and Vertex for non-streaming generation without a Gemini API key", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "정상 답변입니다." }] } }] }), { status: 200 }))
    vi.stubGlobal("fetch", fetchMock)
    expect(await generateGeminiFinalAnswer(prompt)).toBe("정상 답변입니다.")
    const [url, options] = fetchMock.mock.calls[0]
    expect(url).toBe("https://aiplatform.googleapis.com/v1/projects/test-project/locations/global/publishers/google/models/gemini-2.5-flash:generateContent")
    expect(options.headers.Authorization).toBe("Bearer test-access-token")
    expect(url).not.toContain("test-access-token")
  })

  it("uses the configured 3.8 model with a supported thinking level without changing Gemini settings", async () => {
    vi.stubEnv("CHATBOT_VERTEX_MODEL", "gemini-3.8-flash")
    vi.stubEnv("GEMINI_FAST_MODEL", "gemini-2.5-flash")
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "정상 답변" }] } }] })))
    vi.stubGlobal("fetch", fetchMock)
    expect(await generateGeminiFinalAnswer(prompt)).toBe("정상 답변")
    expect(fetchMock.mock.calls[0][0]).toContain("/models/gemini-3.8-flash:generateContent")
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).generationConfig.thinkingConfig).toEqual({ thinkingLevel: "low" })
  })

  it("does not silently change models after a configured Vertex model fails", async () => {
    vi.stubEnv("CHATBOT_VERTEX_MODEL", "gemini-3.8-flash")
    vi.stubEnv("GEMINI_API_KEY", "existing-key")
    const fetchMock = vi.fn().mockResolvedValue(new Response("unavailable", { status: 503 }))
    vi.stubGlobal("fetch", fetchMock)
    expect(await generateGeminiFinalAnswer(prompt)).toBeNull()
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it("uses the dedicated regional Vertex embedding endpoint", async () => {
    vi.stubEnv("VERTEX_EMBEDDING_LOCATION", "us-central1")
    const request = await getVertexDocsEmbeddingRequest(new AbortController().signal)
    expect(request.url).toBe("https://us-central1-aiplatform.googleapis.com/v1/projects/test-project/locations/us-central1/publishers/google/models/gemini-embedding-001:predict")
    vi.stubEnv("VERTEX_EMBEDDING_LOCATION", "global")
    await expect(getVertexDocsEmbeddingRequest(new AbortController().signal)).rejects.toThrow("VERTEX_EMBEDDING_LOCATION")
  })

  it("uses the Vertex SSE endpoint and preserves emitted text", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('data: {"candidates":[{"content":{"parts":[{"text":"첫째 "}]}}]}\n\ndata: {"candidates":[{"content":{"parts":[{"text":"둘째"}]}}]}\n\n', { status: 200 }))
    vi.stubGlobal("fetch", fetchMock)
    const chunks: string[] = []
    for await (const chunk of streamGeminiFinalAnswer(prompt)) chunks.push(chunk)
    expect(chunks).toEqual(["첫째 ", "둘째"])
    expect(fetchMock.mock.calls[0][0]).toContain(":streamGenerateContent?alt=sse")
  })

  it("bounds stalled token acquisition and does not silently use the paid Developer API", async () => {
    vi.useFakeTimers()
    vi.stubEnv("GEMINI_API_KEY", "existing-key")
    auth.adc.mockReturnValue(new Promise(() => {}))
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    const pending = generateGeminiFinalAnswer(prompt)
    await vi.advanceTimersByTimeAsync(2501)
    expect(await pending).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("does not route a misspelled provider to the existing paid Developer API", async () => {
    vi.stubEnv("CHATBOT_GENERATION_PROVIDER", "vertx")
    vi.stubEnv("GEMINI_API_KEY", "existing-key")
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    expect(await generateGeminiFinalAnswer(prompt)).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("constructs Vercel workload identity federation without a persistent key", async () => {
    vi.stubEnv("VERTEX_AUTH_MODE", "vercel_oidc")
    vi.stubEnv("GCP_PROJECT_NUMBER", "123456")
    vi.stubEnv("GCP_WORKLOAD_IDENTITY_POOL_ID", "vercel-pool")
    vi.stubEnv("GCP_WORKLOAD_IDENTITY_POOL_PROVIDER_ID", "vercel-provider")
    vi.stubEnv("GCP_SERVICE_ACCOUNT_EMAIL", "vertex@test-project.iam.gserviceaccount.com")
    vi.stubEnv("GCP_OIDC_AUDIENCE", "")
    const result = await getVertexGenerateRequest("gemini-2.5-flash", false, new AbortController().signal)
    expect(result.headers.Authorization).toBe("Bearer test-oidc-access-token")
    const config = auth.external.mock.calls[0][0]
    expect(config.audience).toBe("//iam.googleapis.com/projects/123456/locations/global/workloadIdentityPools/vercel-pool/providers/vercel-provider")
    expect(await config.subject_token_supplier.getSubjectToken()).toBe("test-oidc-token")
    await getVertexGenerateRequest("gemini-2.5-flash", true, new AbortController().signal)
    expect(auth.external).toHaveBeenCalledTimes(1)
  })

  it("supports the GCP default audience without permitting arbitrary audience URLs", async () => {
    vi.stubEnv("VERTEX_AUTH_MODE", "vercel_oidc")
    vi.stubEnv("GCP_PROJECT_NUMBER", "123456")
    vi.stubEnv("GCP_WORKLOAD_IDENTITY_POOL_ID", "vercel-pool")
    vi.stubEnv("GCP_WORKLOAD_IDENTITY_POOL_PROVIDER_ID", "vercel-provider")
    vi.stubEnv("GCP_SERVICE_ACCOUNT_EMAIL", "vertex@test-project.iam.gserviceaccount.com")
    const audience = "https://iam.googleapis.com/projects/123456/locations/global/workloadIdentityPools/vercel-pool/providers/vercel-provider"
    vi.stubEnv("GCP_OIDC_AUDIENCE", audience)
    await getVertexGenerateRequest("gemini-2.5-flash", false, new AbortController().signal)
    await auth.external.mock.calls[0][0].subject_token_supplier.getSubjectToken()
    expect(auth.oidc).toHaveBeenCalledWith({ audience })
    vi.stubEnv("GCP_OIDC_AUDIENCE", "https://example.com")
    await expect(getVertexGenerateRequest("gemini-2.5-flash", false, new AbortController().signal)).rejects.toThrow("audience")
  })

  it("fails closed on invalid project or unsupported auth mode", async () => {
    vi.stubEnv("GOOGLE_CLOUD_PROJECT", "invalid/project")
    await expect(getVertexGenerateRequest("gemini-2.5-flash", false, new AbortController().signal)).rejects.toThrow("GOOGLE_CLOUD_PROJECT")
    vi.stubEnv("GOOGLE_CLOUD_PROJECT", "test-project")
    vi.stubEnv("VERTEX_AUTH_MODE", "unknown")
    await expect(getVertexGenerateRequest("gemini-2.5-flash", false, new AbortController().signal)).rejects.toThrow("인증 모드")
    expect(auth.adc).not.toHaveBeenCalled()
  })
})
