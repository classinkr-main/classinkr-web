import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { callMarketingGemini } from "@/lib/marketing/insights/gemini-runner"
import type { MarketingInsightInput } from "@/lib/marketing/insights/input-builder"
import { callCreativeSuggestGemini } from "@/lib/marketing/creative-suggest"

const mocks = vi.hoisted(() => ({ vertex: vi.fn() }))
vi.mock("@/lib/server/vertex-ai", () => ({ getVertexGenerateRequest: mocks.vertex }))

const request = {
  insight: () => callMarketingGemini({} as MarketingInsightInput, "fast"),
  creative: () => callCreativeSuggestGemini({ period: "30d", top: [], bottom: [], intentContext: [], spendMatchedCount: 0 }),
}
const outputs = {
  insight: { headline: "테스트", highlights: [], next_actions: [] },
  creative: { patterns: [], suggestions: [] },
}
type Kind = keyof typeof request

function response(kind: Kind) {
  return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(outputs[kind]) }] } }] }), { status: 200 })
}

beforeEach(() => {
  vi.stubEnv("ADMIN_MARKETING_GEMINI_PROVIDER", "")
  vi.stubEnv("GEMINI_API_KEY", "test-key")
  vi.stubEnv("GEMINI_MODEL", "")
  vi.stubEnv("GEMINI_FAST_MODEL", "")
  vi.stubEnv("ADMIN_MARKETING_VERTEX_MODEL", "")
  mocks.vertex.mockReset()
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe.each(["insight", "creative"] as const)("marketing %s Gemini transport", (kind) => {
  it("uses a Vertex-only model and matching thinking config", async () => {
    vi.stubEnv("ADMIN_MARKETING_GEMINI_PROVIDER", "vertex")
    vi.stubEnv("ADMIN_MARKETING_VERTEX_MODEL", "gemini-3-flash-preview")
    mocks.vertex.mockResolvedValue({ url: "https://vertex.example/generate", headers: {} })
    const fetchMock = vi.fn().mockResolvedValue(response(kind))
    vi.stubGlobal("fetch", fetchMock)
    const result = await request[kind]()
    expect(result.model).toBe("gemini-3-flash-preview")
    expect(mocks.vertex).toHaveBeenCalledWith("gemini-3-flash-preview", false, expect.any(AbortSignal))
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).generationConfig.thinkingConfig).toEqual({ thinkingLevel: "minimal" })
  })

  it("uses the existing Developer API by default", async () => {
    vi.stubEnv("ADMIN_MARKETING_VERTEX_MODEL", "gemini-3-flash-preview")
    const fetchMock = vi.fn().mockResolvedValue(response(kind))
    vi.stubGlobal("fetch", fetchMock)
    const result = await request[kind]()
    expect(result.result).toEqual(outputs[kind])
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(fetchMock.mock.calls[0][0]).toMatch(/^https:\/\/generativelanguage\.googleapis\.com\/v1beta\/models\/.*:generateContent\?key=test-key$/)
    expect(mocks.vertex).not.toHaveBeenCalled()
  })

  it("uses Vertex without a Developer API key and shares the authentication deadline with fetch", async () => {
    vi.stubEnv("ADMIN_MARKETING_GEMINI_PROVIDER", "vertex")
    vi.stubEnv("GEMINI_API_KEY", "")
    const signal = new AbortController().signal
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(signal)
    mocks.vertex.mockResolvedValue({ url: "https://vertex.example/generate", headers: { Authorization: "Bearer test-token" } })
    const fetchMock = vi.fn().mockResolvedValue(response(kind))
    vi.stubGlobal("fetch", fetchMock)
    const result = await request[kind]()
    expect(result.result).toEqual(outputs[kind])
    expect(timeout).toHaveBeenCalledWith(25_000)
    expect(mocks.vertex).toHaveBeenCalledWith(result.model, false, signal)
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(fetchMock.mock.calls[0][0]).toBe("https://vertex.example/generate")
    expect(fetchMock.mock.calls[0][1].signal).toBe(signal)
    const payload = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(payload.generationConfig.responseMimeType).toBe("application/json")
    expect(payload.generationConfig.responseSchema).toBeDefined()
  })

  it("does not fall back or expose a credential when Vertex authentication fails", async () => {
    vi.stubEnv("ADMIN_MARKETING_GEMINI_PROVIDER", "vertex")
    mocks.vertex.mockRejectedValue(new Error("private-token authentication error"))
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    await expect(request[kind]()).rejects.toThrow(/^Vertex AI 인증 또는 설정에 실패했습니다$/)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("does not expose upstream HTTP error bodies", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("private prompt and test-key", { status: 403 }))
    vi.stubGlobal("fetch", fetchMock)
    await expect(request[kind]()).rejects.toThrow(/^Gemini HTTP 403$/)
  })

  it("does not expose malformed model output", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "private invalid JSON" }] } }] }), { status: 200 }))
    vi.stubGlobal("fetch", fetchMock)
    await expect(request[kind]()).rejects.toThrow(/^Gemini 결과 JSON이 올바르지 않습니다$/)
  })

  it("fails closed when the provider setting is unknown", async () => {
    vi.stubEnv("ADMIN_MARKETING_GEMINI_PROVIDER", "vertx")
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    await expect(request[kind]()).rejects.toThrow("공급자 설정이 올바르지 않습니다")
    expect(fetchMock).not.toHaveBeenCalled()
    expect(mocks.vertex).not.toHaveBeenCalled()
  })

  it("reports an authentication timeout without making a model request", async () => {
    vi.stubEnv("ADMIN_MARKETING_GEMINI_PROVIDER", "vertex")
    mocks.vertex.mockRejectedValue(new DOMException("secret", "TimeoutError"))
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    await expect(request[kind]()).rejects.toThrow("타임아웃")
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("reports a timeout while reading the response body", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: vi.fn().mockRejectedValue(new DOMException("private", "AbortError")),
    })
    vi.stubGlobal("fetch", fetchMock)
    await expect(request[kind]()).rejects.toThrow("타임아웃")
  })
})
