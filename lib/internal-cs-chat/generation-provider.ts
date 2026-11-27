import "server-only"

import { getVertexGenerateRequest } from "@/lib/server/vertex-ai"

/** Text and image generation share a provider, independently of RAG embeddings. */
export function hasInternalCsGenerationProvider() {
  const provider = process.env.INTERNAL_CS_GENERATION_PROVIDER?.trim() || "gemini"
  return provider !== "gemini" || Boolean(process.env.GEMINI_API_KEY?.trim())
}

export async function internalCsGenerationRequest(model: string, signal: AbortSignal) {
  const provider = process.env.INTERNAL_CS_GENERATION_PROVIDER?.trim() || "gemini"
  if (provider === "vertex") {
    try {
      return await getVertexGenerateRequest(model, false, signal)
    } catch {
      // Authentication errors can contain deployment details. Never relay them to callers.
      throw new Error("Vertex AI 인증 또는 설정에 실패했습니다")
    }
  }
  if (provider !== "gemini") throw new Error("내부 CS AI 공급자 설정이 올바르지 않습니다")
  const apiKey = process.env.GEMINI_API_KEY?.trim()
  if (!apiKey) throw new Error("내부 CS AI 인증이 설정되지 않았습니다")
  return {
    url: `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
  }
}
