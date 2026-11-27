import "server-only"

import { getVertexGenerateRequest } from "@/lib/server/vertex-ai"
import { GEMINI_FETCH_TIMEOUT_MS, rethrowGeminiFetchError } from "./gemini-model"

/** Both marketing calls share one deadline across authentication and generation. */
export async function fetchMarketingGemini(model: string, body: unknown): Promise<unknown> {
  const provider = process.env.ADMIN_MARKETING_GEMINI_PROVIDER?.trim() || "gemini"
  if (provider !== "gemini" && provider !== "vertex") {
    throw new Error("관리자 마케팅 AI 공급자 설정이 올바르지 않습니다")
  }
  const signal = AbortSignal.timeout(GEMINI_FETCH_TIMEOUT_MS)
  let url: string
  let headers: Record<string, string>
  if (provider === "vertex") {
    try {
      ;({ url, headers } = await getVertexGenerateRequest(model, false, signal))
    } catch (error) {
      if (signal.aborted || (error instanceof Error && ["AbortError", "TimeoutError"].includes(error.name))) {
        rethrowGeminiFetchError(new DOMException("Timed out", "TimeoutError"), model)
      }
      throw new Error("Vertex AI 인증 또는 설정에 실패했습니다")
    }
  } else {
    const apiKey = process.env.GEMINI_API_KEY
    if (!apiKey) throw new Error("GEMINI_API_KEY not set")
    url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`
    headers = { "Content-Type": "application/json", Connection: "close" }
  }

  let response: Response
  try {
    response = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal,
    })
  } catch (error) {
    if (signal.aborted || (error instanceof Error && ["AbortError", "TimeoutError"].includes(error.name))) {
      rethrowGeminiFetchError(new DOMException("Timed out", "TimeoutError"), model)
    }
    // Network errors may contain URLs, keys, or upstream response details.
    throw new Error("Gemini 네트워크 요청에 실패했습니다")
  }
  // Never relay Google error bodies to the admin route or its callers.
  if (!response.ok) throw new Error(`Gemini HTTP ${response.status}`)
  try {
    return await response.json()
  } catch (error) {
    if (signal.aborted || (error instanceof Error && ["AbortError", "TimeoutError"].includes(error.name))) {
      rethrowGeminiFetchError(new DOMException("Timed out", "TimeoutError"), model)
    }
    throw new Error("Gemini 응답 형식이 올바르지 않습니다")
  }
}

export function parseMarketingGeminiJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    // SyntaxError messages can contain arbitrary model-generated text.
    throw new Error("Gemini 결과 JSON이 올바르지 않습니다")
  }
}
