import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"

const mocks = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn(), generation: vi.fn(), claim: vi.fn(), finish: vi.fn() }))
vi.mock("@/lib/admin-auth", () => ({ CRM_STAFF_ADMIN_API_ROLES: ["ADMIN"], requireVerifiedAdminContext: async () => ({ role: "ADMIN", name: "test" }) }))
vi.mock("@/lib/supabase/admin", () => ({ createSupabaseAdminClient: () => ({ from: mocks.from, rpc: mocks.rpc }) }))
vi.mock("@/lib/repositories/internal-cs-chat", () => ({
  getInternalCsConversation: async () => ({ conversation: { priority: "normal", tags: [] }, assets: [], messages: [] }),
  createInternalCsMessage: async ({ role }: { role: string }) => ({ id: role === "user" ? "user" : "assistant" }),
  isInternalCsChatNotReadyError: () => false,
  isInternalCsMessagePartialSaveError: () => false,
}))
vi.mock("@/lib/internal-cs-chat/deep-generation-lease", () => ({ claimDeepGeneration: mocks.claim, finishDeepGeneration: mocks.finish }))
vi.mock("@/lib/internal-cs-chat/gemini", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/internal-cs-chat/gemini")>(),
  generateInternalCsAnswer: mocks.generation,
}))
import { POST } from "@/app/api/admin/cs-chat/conversations/[id]/generate/route"

const requestId = "c9254041-d0f0-4a2a-a980-fb072ea45fa0"
function request() {
  return new NextRequest("http://localhost/api/admin/cs-chat/conversations/test/generate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question: "클래스인 통합 워크플로 절차", requestedMode: "deep", requestId }) })
}

beforeEach(() => {
  vi.stubEnv("INTERNAL_CS_VERTEX_DEEP_ENABLED", "1")
  vi.stubEnv("INTERNAL_CS_GENERATION_PROVIDER", "vertex")
  vi.stubEnv("INTERNAL_CS_VERTEX_DEEP_MODEL", "gemini-4-argon")
  vi.stubEnv("CHATBOT_DOCS_EMBEDDING_PROVIDER", "gemini")
  vi.stubEnv("GEMINI_API_KEY", "legacy-key")
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.invalid")
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "test")
  vi.stubEnv("SUPABASE_SECRET_KEY", "test")
  mocks.claim.mockResolvedValue({ status: "claimed", lease: { conversationId: "test", requestId, holder: "test" } })
  mocks.finish.mockResolvedValue(true)
  mocks.generation.mockResolvedValue({ answer: "합성 답변", origin: "model", model: "gemini-4-argon", mode: "deep", citations: [], guardrails: [], fallbackUsed: false, attemptedModels: ["gemini-4-argon"] })
  const row = { id: "chunk", heading: "워크플로", content: "클래스인 통합 워크플로 절차", metadata: {}, docs_articles: { id: "article", category_id: "software", slug: "workflow", title: "워크플로", canonical_path: "/docs/software/workflow" } }
  const chain = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(), or: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(), then: (resolve: (value: unknown) => unknown) => resolve({ data: [row], error: null }) }
  mocks.from.mockReturnValue(chain)
})
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.resetAllMocks() })

describe("deep route avoids legacy paid retrieval", () => {
  it("runs keyword lookup without calling either embedding API or vector RPC", async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    const response = await POST(request(), { params: Promise.resolve({ id: "test" }) })
    expect(response.status).toBe(201)
    expect((await response.json()).result.retrievalMode).toBe("keyword_only")
    expect(mocks.from).toHaveBeenCalled()
    expect(mocks.rpc).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("rejects a duplicate before starting any search", async () => {
    mocks.claim.mockResolvedValue({ status: "duplicate" })
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    const response = await POST(request(), { params: Promise.resolve({ id: "test" }) })
    expect(response.status).toBe(409)
    expect(mocks.from).not.toHaveBeenCalled()
    expect(mocks.rpc).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(mocks.generation).not.toHaveBeenCalled()
  })
})
