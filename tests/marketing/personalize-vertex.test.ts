import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest, NextResponse } from "next/server"

const mocks = vi.hoisted(() => ({ verifyAdmin: vi.fn(), fetchMarketingGemini: vi.fn(), generateContent: vi.fn() }))
vi.mock("@/lib/admin-auth", () => ({ verifyAdmin: mocks.verifyAdmin }))
vi.mock("@/lib/marketing/gemini-transport", () => ({ fetchMarketingGemini: mocks.fetchMarketingGemini }))
vi.mock("@google/generative-ai", () => ({
  GoogleGenerativeAI: class { getGenerativeModel() { return { generateContent: mocks.generateContent } } },
}))
import { POST } from "@/app/api/admin/marketing/ai/route"

function request() {
  return new NextRequest("http://localhost/api/admin/marketing/ai", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ promptOverride: "인사말", recipient: { name: "홍길동" } }),
  })
}

describe("admin email personalization provider", () => {
  beforeEach(() => {
    mocks.verifyAdmin.mockResolvedValue(null)
    vi.stubEnv("ADMIN_MARKETING_GEMINI_PROVIDER", "vertex")
    vi.stubEnv("GEMINI_API_KEY", "")
  })
  afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks() })

  it("keeps admin authentication before generation", async () => {
    mocks.verifyAdmin.mockResolvedValue(NextResponse.json({ error: "unauthorized" }, { status: 401 }))
    expect((await POST(request())).status).toBe(401)
    expect(mocks.fetchMarketingGemini).not.toHaveBeenCalled()
  })

  it("returns Vertex generated text with no Gemini key", async () => {
    vi.stubEnv("ADMIN_MARKETING_VERTEX_MODEL", "gemini-3-flash-preview")
    mocks.fetchMarketingGemini.mockResolvedValue({ candidates: [{ content: { parts: [{ text: "안녕하세요" }] } }] })
    const result = await POST(request())
    expect(result.status).toBe(200)
    expect(await result.json()).toEqual({ text: "안녕하세요" })
    expect(mocks.fetchMarketingGemini).toHaveBeenCalledWith("gemini-3-flash-preview", expect.any(Object))
    expect(mocks.generateContent).not.toHaveBeenCalled()
  })

  it("does not use the Gemini SDK if Vertex fails", async () => {
    vi.stubEnv("GEMINI_API_KEY", "existing-key")
    mocks.fetchMarketingGemini.mockRejectedValue(new Error("Vertex AI 인증 또는 설정에 실패했습니다"))
    expect((await POST(request())).status).toBe(500)
    expect(mocks.generateContent).not.toHaveBeenCalled()
  })

  it("keeps the existing SDK path by default", async () => {
    vi.stubEnv("ADMIN_MARKETING_GEMINI_PROVIDER", "")
    vi.stubEnv("GEMINI_API_KEY", "fake")
    mocks.generateContent.mockResolvedValue({ response: { text: () => "기존 경로" } })
    expect(await (await POST(request())).json()).toEqual({ text: "기존 경로" })
    expect(mocks.fetchMarketingGemini).not.toHaveBeenCalled()
  })
})
