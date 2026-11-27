import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const vertex = vi.hoisted(() => vi.fn())
vi.mock("@/lib/server/vertex-ai", () => ({ getVertexGenerateRequest: vertex }))

import { generateInternalCsAnswer, getInternalCsModelChain } from "@/lib/internal-cs-chat/gemini"
import { judgeRegression } from "@/lib/internal-cs-chat/regression-eval"
import { analyzeInternalCsImage } from "@/lib/internal-cs-chat/vision"

function response(text: string) {
  return new Response(JSON.stringify({ candidates: [{ finishReason: "STOP", content: { parts: [{ text }] } }] }), { status: 200 })
}

describe("internal CS optional Vertex generation", () => {
  beforeEach(() => {
    vi.stubEnv("INTERNAL_CS_GENERATION_PROVIDER", "vertex")
    vi.stubEnv("INTERNAL_CS_VERTEX_DEEP_MODEL", "")
    vi.stubEnv("GEMINI_API_KEY", "")
    vertex.mockReset().mockImplementation(async (model: string) => ({
      url: `https://example.invalid/vertex/models/${model}:generateContent`,
      headers: { Authorization: "Bearer test-token", "Content-Type": "application/json" },
    }))
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it("keeps customer data redacted and the generated answer pending review", async () => {
    const fetchMock = vi.fn().mockResolvedValue(response("검토용 답변"))
    vi.stubGlobal("fetch", fetchMock)
    const result = await generateInternalCsAnswer({ question: "문의 010-1234-5678", internalContext: "이메일 customer@example.com" })
    expect(result).toMatchObject({ answer: "검토용 답변", origin: "model", reviewState: "pending" })
    expect(vertex).toHaveBeenCalledWith("gemini-3.8-flash", false, expect.any(AbortSignal))
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toContain("/vertex/")
    expect(init.headers.Authorization).toBe("Bearer test-token")
    expect(String(init.body)).not.toContain("010-1234-5678")
    expect(String(init.body)).not.toContain("customer@example.com")
    expect(JSON.parse(String(init.body)).generationConfig.thinkingConfig).toEqual({ thinkingLevel: "low" })
  })

  it("does not silently replace the Vertex 3.8 fast model when it fails", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("unavailable", { status: 503 }))
    vi.stubGlobal("fetch", fetchMock)
    const result = await generateInternalCsAnswer({ question: "테스트", requestedMode: "fast" })
    expect(result).toMatchObject({ origin: "deterministic", attemptedModels: ["gemini-3.8-flash"] })
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it("uses Gemini 4 Argon for deep Vertex work with high thinking", async () => {
    vi.stubEnv("INTERNAL_CS_VERTEX_DEEP_MODEL", "gemini-4-argon")
    const fetchMock = vi.fn().mockResolvedValue(response("검토용 답변"))
    vi.stubGlobal("fetch", fetchMock)
    const result = await generateInternalCsAnswer({ question: "근거를 비교해 주세요", requestedMode: "deep", useVertexDeepModel: true })
    expect(result).toMatchObject({ origin: "model", model: "gemini-4-argon", reviewState: "pending" })
    expect(vertex).toHaveBeenCalledWith("gemini-4-argon", false, expect.any(AbortSignal))
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).generationConfig).toEqual({ maxOutputTokens: 4096, thinkingConfig: { thinkingLevel: "high" } })
  })

  it.each(["MAX_TOKENS", "SAFETY", undefined])("does not present an incomplete deep Vertex answer (%s) as successful", async (finishReason) => {
    vi.stubEnv("INTERNAL_CS_VERTEX_DEEP_MODEL", "gemini-4-argon")
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ candidates: [{ finishReason, content: { parts: [{ text: "불완전한 응답" }] } }] })))
    vi.stubGlobal("fetch", fetchMock)
    const result = await generateInternalCsAnswer({ question: "근거 비교", requestedMode: "deep", useVertexDeepModel: true })
    expect(result.origin).toBe("deterministic")
    expect(result.answer).not.toContain("불완전한 응답")
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it("does not expose model thought parts in the deep answer", async () => {
    vi.stubEnv("INTERNAL_CS_VERTEX_DEEP_MODEL", "gemini-4-argon")
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: "내부 추론", thought: true }, { text: "검토용 답변" }] } }] }))))
    const result = await generateInternalCsAnswer({ question: "근거 비교", requestedMode: "deep", useVertexDeepModel: true })
    expect(result.answer).toBe("검토용 답변")
  })

  it("does not silently use another model if the configured deep Vertex model fails", async () => {
    vi.stubEnv("INTERNAL_CS_VERTEX_DEEP_MODEL", "gemini-4-argon")
    vi.stubEnv("GEMINI_API_KEY", "old-key")
    vertex.mockRejectedValue(new Error("auth failed"))
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    const result = await generateInternalCsAnswer({ question: "근거 비교", requestedMode: "deep", useVertexDeepModel: true })
    expect(result.origin).toBe("deterministic")
    expect(result.attemptedModels).toEqual(["gemini-4-argon"])
    expect(vertex).toHaveBeenCalledOnce()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("limits the deep Vertex override to the explicitly selected admin text path", () => {
    vi.stubEnv("INTERNAL_CS_VERTEX_DEEP_MODEL", "gemini-4-argon")
    expect(getInternalCsModelChain("deep", true)).toEqual(["gemini-4-argon"])
    expect(getInternalCsModelChain("deep")).not.toContain("gemini-4-argon")
    expect(getInternalCsModelChain("fast", true)).not.toContain("gemini-4-argon")
  })

  it("bounds the admin deep model to one 40-second attempt", async () => {
    vi.useFakeTimers()
    vi.stubEnv("INTERNAL_CS_VERTEX_DEEP_MODEL", "gemini-4-argon")
    vertex.mockImplementation((_model: string, _stream: boolean, signal: AbortSignal) => new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true })
    }))
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    const pending = generateInternalCsAnswer({ question: "근거 비교", requestedMode: "deep", useVertexDeepModel: true })
    await vi.advanceTimersByTimeAsync(39_999)
    expect(fetchMock).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(2)
    const result = await pending
    expect(result).toMatchObject({ origin: "deterministic", attemptedModels: ["gemini-4-argon"] })
    expect(vertex).toHaveBeenCalledOnce()
  })

  it("preserves image bytes and the human-review requirement", async () => {
    const payload = JSON.stringify({ summary: "화면", extractedText: [], observations: [], sensitiveDataWarnings: [], suggestedTags: [], followUpQuestions: [] })
    const fetchMock = vi.fn().mockResolvedValue(response(payload))
    vi.stubGlobal("fetch", fetchMock)
    const result = await analyzeInternalCsImage({ bytes: Uint8Array.from([0x89, 0x50, 0x4e, 0x47]), mimeType: "image/png", fileName: "010-1234-5678.png" })
    expect(result).toMatchObject({ summary: "화면", origin: "model", needsHumanReview: true })
    const body = String(fetchMock.mock.calls[0][1].body)
    expect(body).toContain("iVBORw==")
    expect(body).not.toContain("010-1234-5678")
    expect(vertex).toHaveBeenCalledWith("gemini-3.8-flash", false, expect.any(AbortSignal))
    expect(JSON.parse(body).generationConfig.thinkingConfig).toEqual({ thinkingLevel: "low" })
  })

  it("uses the same provider for regression judging and redacts its inputs", async () => {
    const fetchMock = vi.fn().mockResolvedValue(response('{"outcome":"pass","rationale":"일치"}'))
    vi.stubGlobal("fetch", fetchMock)
    const result = await judgeRegression({ question: "문의 010-1234-5678", reference: "검토 필요", regenerated: "확인 필요" })
    expect(result?.outcome).toBe("pass")
    expect(fetchMock.mock.calls[0][0]).toContain("/vertex/")
    expect(String(fetchMock.mock.calls[0][1].body)).not.toContain("010-1234-5678")
  })

  it("does not fall back to Developer API when Vertex authentication fails", async () => {
    vi.stubEnv("GEMINI_API_KEY", "old-key")
    vertex.mockRejectedValue(new Error("private credential detail"))
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    const answer = await generateInternalCsAnswer({ question: "문의", deterministicFallback: "직접 확인" })
    const image = await analyzeInternalCsImage({ bytes: Uint8Array.from([0x89]), mimeType: "image/png" })
    expect(answer).toMatchObject({ answer: "직접 확인", origin: "deterministic" })
    expect(image).toMatchObject({ origin: "deterministic", needsHumanReview: true })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("bounds stalled authentication by the existing attempt and total time budgets", async () => {
    vi.useFakeTimers()
    vi.stubEnv("INTERNAL_CS_GEMINI_TOTAL_TIMEOUT_MS", "2000")
    vi.stubEnv("INTERNAL_CS_GEMINI_ATTEMPT_TIMEOUT_MS", "1000")
    vertex.mockImplementation((_model: string, _stream: boolean, signal: AbortSignal) => new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true })
    }))
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    const pending = generateInternalCsAnswer({ question: "문의", deterministicFallback: "직접 확인" })
    await vi.advanceTimersByTimeAsync(2001)
    expect(await pending).toMatchObject({ answer: "직접 확인", origin: "deterministic" })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
