import { afterEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"

const mocks = vi.hoisted(() => ({ upload: vi.fn(), create: vi.fn(), analyze: vi.fn() }))
vi.mock("@/lib/admin-auth", () => ({ CRM_STAFF_ADMIN_API_ROLES: ["ADMIN"], requireVerifiedAdminContext: async () => ({ role: "ADMIN", name: "tester" }) }))
vi.mock("@/lib/server/rate-limit", () => ({ checkRateLimitDistributed: async () => ({ allowed: true }), getClientIp: () => "test" }))
vi.mock("@/lib/storage/internal-cs-assets", () => ({ INTERNAL_CS_ASSET_MAX_BYTES: 8 * 1024 * 1024, uploadInternalCsAsset: mocks.upload }))
vi.mock("@/lib/internal-cs-chat/vision", () => ({ analyzeInternalCsImage: mocks.analyze }))
vi.mock("@/lib/repositories/internal-cs-chat", () => ({
  getInternalCsConversation: async () => ({ conversation: {} }),
  findInternalCsAssetByHash: async () => null,
  getInternalCsAsset: async () => null,
  createInternalCsAsset: mocks.create,
  updateInternalCsAssetAnalysis: vi.fn(),
  isInternalCsChatNotReadyError: () => false,
}))
import { POST } from "@/app/api/admin/cs-chat/conversations/[id]/assets/route"

afterEach(() => { vi.restoreAllMocks(); vi.resetAllMocks() })

describe("internal CS asset request budget", () => {
  it("does not start database writes or analysis after an upload times out", async () => {
    const controller = new AbortController()
    vi.spyOn(AbortSignal, "timeout").mockReturnValue(controller.signal)
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    let completeUpload!: (value: unknown) => void
    mocks.upload.mockImplementation(() => new Promise((resolve) => { completeUpload = resolve }))
    const form = new FormData()
    form.append("file", new File([new Uint8Array([1, 2, 3])], "synthetic.png", { type: "image/png" }))
    const req = new NextRequest("http://localhost/api/admin/cs-chat/conversations/test/assets", { method: "POST", body: form })
    const pending = POST(req, { params: Promise.resolve({ id: "test" }) })
    await vi.waitFor(() => expect(mocks.upload).toHaveBeenCalledOnce())
    controller.abort()
    const response = await pending
    expect(response.status).toBe(504)
    completeUpload({ ok: true, path: "test", sha256: "test" })
    await Promise.resolve()
    expect(mocks.create).not.toHaveBeenCalled()
    expect(mocks.analyze).not.toHaveBeenCalled()
  })
})
