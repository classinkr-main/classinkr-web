import { afterEach, describe, expect, it, vi } from "vitest"
import { NextRequest, NextResponse } from "next/server"

const mocks = vi.hoisted(() => ({ verifyAdmin: vi.fn(), generateDocDraft: vi.fn() }))
vi.mock("@/lib/admin-auth", () => ({ verifyAdmin: mocks.verifyAdmin }))
vi.mock("@/lib/chatbot/doc-gaps", () => ({ generateDocDraft: mocks.generateDocDraft }))
import { POST } from "@/app/api/admin/docs/gaps/draft/route"

function request() {
  return new NextRequest("http://localhost/api/admin/docs/gaps/draft", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question: "질문" }),
  })
}

describe("document draft API", () => {
  afterEach(() => { vi.resetAllMocks(); vi.unstubAllEnvs() })

  it("requires admin authentication before generating", async () => {
    mocks.verifyAdmin.mockResolvedValue(NextResponse.json({ error: "unauthorized" }, { status: 401 }))
    expect((await POST(request())).status).toBe(401)
    expect(mocks.generateDocDraft).not.toHaveBeenCalled()
  })

  it.each(["vertex", "gemini"])("gives a provider-neutral error for %s failures", async (provider) => {
    vi.stubEnv("DOC_DRAFT_GENERATION_PROVIDER", provider)
    mocks.verifyAdmin.mockResolvedValue(null)
    mocks.generateDocDraft.mockResolvedValue(null)
    const response = await POST(request())
    expect(response.status).toBe(502)
    expect(await response.json()).toEqual({ error: "초안을 생성하지 못했습니다. AI 연결 상태와 모델 설정을 확인한 뒤 다시 시도하세요." })
  })
})
