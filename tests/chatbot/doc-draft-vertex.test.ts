import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({ evaluateChatbotQuery: vi.fn(), getVertexGenerateRequest: vi.fn() }))
vi.mock("@/lib/chatbot/service", () => ({ evaluateChatbotQuery: mocks.evaluateChatbotQuery }))
vi.mock("@/lib/server/vertex-ai", () => ({ getVertexGenerateRequest: mocks.getVertexGenerateRequest }))
vi.mock("next/cache", () => ({ unstable_cache: (fn: unknown) => fn }))

describe("document gap draft Vertex generation", () => {
  beforeEach(() => {
    vi.stubEnv("DOC_DRAFT_GENERATION_PROVIDER", "vertex")
    vi.stubEnv("GEMINI_API_KEY", "existing-key")
    mocks.evaluateChatbotQuery.mockResolvedValue({ sources: [{ title: "문서", urlPath: "/docs/start", excerpt: "근거" }] })
    mocks.getVertexGenerateRequest.mockResolvedValue({ url: "https://vertex.test/generate", headers: { Authorization: "Bearer fake" } })
  })
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.resetAllMocks(); vi.resetModules() })

  it("generates a grounded draft without a Gemini key", async () => {
    vi.stubEnv("GEMINI_API_KEY", "")
    vi.stubEnv("DOC_DRAFT_VERTEX_MODEL", "gemini-3-flash-preview")
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ title: "제목", contentMarkdown: "본문", suggestedCategory: "software" }) }] } }] })))
    vi.stubGlobal("fetch", fetchMock)
    const { generateDocDraft } = await import("@/lib/chatbot/doc-gaps")
    expect(await generateDocDraft("질문")).toEqual({ title: "제목", contentMarkdown: "본문", suggestedCategory: "software", grounding: [{ title: "문서", urlPath: "/docs/start" }] })
    expect(fetchMock.mock.calls[0][0]).toBe("https://vertex.test/generate")
    expect(mocks.getVertexGenerateRequest).toHaveBeenCalledWith("gemini-3-flash-preview", false, expect.any(AbortSignal))
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).contents[0].parts[0].text).toContain("근거")
  })

  it("does not fall back to the Gemini key when Vertex authentication fails", async () => {
    mocks.getVertexGenerateRequest.mockRejectedValue(new Error("auth failed"))
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    const { generateDocDraft } = await import("@/lib/chatbot/doc-gaps")
    expect(await generateDocDraft("질문")).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("bounds Vertex authentication and does not start generation after a timeout", async () => {
    vi.useFakeTimers()
    mocks.getVertexGenerateRequest.mockImplementation((_model, _stream, signal: AbortSignal) => new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true })
    }))
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    const { generateDocDraft } = await import("@/lib/chatbot/doc-gaps")
    const pending = generateDocDraft("질문")
    await vi.advanceTimersByTimeAsync(8_001)
    expect(await pending).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
