import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  evaluateChatbotQuery: vi.fn(),
  listChatbotRegressionEvalCases: vi.fn(),
  getVertexGenerateRequest: vi.fn(),
}))

vi.mock("@/lib/chatbot/service", () => ({
  evaluateChatbotQuery: mocks.evaluateChatbotQuery,
  listChatbotRegressionEvalCases: mocks.listChatbotRegressionEvalCases,
}))
vi.mock("@/lib/server/vertex-ai", () => ({ getVertexGenerateRequest: mocks.getVertexGenerateRequest }))

import { runGoldenEval } from "@/lib/chatbot/eval"

describe("chatbot evaluation Vertex provider", () => {
  beforeEach(() => {
    vi.stubEnv("CHATBOT_EVAL_GENERATION_PROVIDER", "vertex")
    vi.stubEnv("GEMINI_API_KEY", "existing-key")
    mocks.listChatbotRegressionEvalCases.mockResolvedValue([])
    mocks.evaluateChatbotQuery.mockResolvedValue({
      answer: "Classin은 수업 운영 흐름을 연결합니다.", answerMode: "direct_answer",
      confidence: 0.9, needsHandoff: false, handoffIntent: "demo", suggestedQuestions: [],
      unresolved: false, detectedCategory: "onboarding", detectedIntent: "onboarding",
      sources: [{ title: "안내", excerpt: "수업 운영", urlPath: "/docs/start" }],
    })
    mocks.getVertexGenerateRequest.mockResolvedValue({ url: "https://vertex.test/generate", headers: { Authorization: "Bearer fake" } })
  })
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.resetAllMocks() })

  it("uses Vertex without needing the Gemini key", async () => {
    vi.stubEnv("GEMINI_API_KEY", "")
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ addresses: true, faithful: true, hallucinated: false, score: 5 }) }] } }] })))
    vi.stubGlobal("fetch", fetchMock)
    const report = await runGoldenEval({ judge: true, limit: 1 })
    expect(report.judge.judged).toBe(1)
    expect(fetchMock.mock.calls[0][0]).toBe("https://vertex.test/generate")
  })

  it("does not fall back to Gemini after Vertex authentication fails", async () => {
    mocks.getVertexGenerateRequest.mockRejectedValue(new Error("auth failed"))
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    const report = await runGoldenEval({ judge: true, limit: 1 })
    expect(report.judge.judged).toBe(0)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("includes authentication in the judge timeout", async () => {
    vi.useFakeTimers()
    vi.stubEnv("CHATBOT_EVAL_JUDGE_TIMEOUT_MS", "500")
    mocks.getVertexGenerateRequest.mockImplementation(() => new Promise(() => {}))
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    const pending = runGoldenEval({ judge: true, limit: 1 })
    await vi.advanceTimersByTimeAsync(501)
    expect((await pending).judge.judged).toBe(0)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
