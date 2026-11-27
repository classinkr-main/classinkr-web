import { describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({ insert: vi.fn(), update: vi.fn(), rpc: vi.fn() }))
vi.mock("@/lib/supabase/admin", () => ({ createSupabaseAdminClient: () => ({ from: (table: string) => table === "internal_cs_messages" ? mocks.insert() : mocks.update(), rpc: mocks.rpc }) }))
import { createInternalCsMessage, isInternalCsMessagePartialSaveError } from "@/lib/repositories/internal-cs-chat"

describe("internal CS partial message save", () => {
  it("returns the committed row through a classified error when the conversation update fails", async () => {
    const saved = { id: "saved-id", created_at: "2026-01-01T00:00:00Z" }
    const insertChain = { insert: vi.fn().mockReturnThis(), select: vi.fn().mockReturnThis(), single: vi.fn().mockResolvedValue({ data: saved, error: null }) }
    const updateChain = { update: vi.fn().mockReturnThis(), eq: vi.fn().mockRejectedValue(new Error("secret and customer text")) }
    mocks.insert.mockReturnValue(insertChain)
    mocks.update.mockReturnValue(updateChain)
    try {
      await createInternalCsMessage({ conversationId: "conversation", role: "user", content: "합성 질문", actor: "tester" })
      throw new Error("expected rejection")
    } catch (error) {
      expect(isInternalCsMessagePartialSaveError(error)).toBe(true)
      if (isInternalCsMessagePartialSaveError(error)) {
        expect(error.savedMessage.id).toBe("saved-id")
        expect(error.message).not.toContain("secret")
      }
    }
  })

  it("does not start the conversation update after the request was aborted", async () => {
    const controller = new AbortController()
    const saved = { id: "saved-id", created_at: "2026-01-01T00:00:00Z" }
    const insertChain = { insert: vi.fn().mockReturnThis(), select: vi.fn().mockReturnThis(), abortSignal: vi.fn().mockReturnThis(), single: vi.fn().mockImplementation(async () => { controller.abort(); return { data: saved, error: null } }) }
    mocks.insert.mockReturnValue(insertChain)
    mocks.update.mockClear()
    await expect(createInternalCsMessage({ conversationId: "conversation", role: "user", content: "합성 질문", actor: "tester" }, { signal: controller.signal })).rejects.toMatchObject({ name: "InternalCsMessagePartialSaveError", savedMessage: saved })
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it("uses the atomic fenced RPC instead of separate writes for a leased request", async () => {
    const saved = { id: "saved-id", created_at: "2026-01-01T00:00:00Z" }
    const chain = { abortSignal: vi.fn().mockReturnThis(), single: vi.fn().mockResolvedValue({ data: saved, error: null }) }
    mocks.rpc.mockReturnValue(chain)
    mocks.insert.mockClear()
    mocks.update.mockClear()
    const signal = new AbortController().signal
    const fence = { conversationId: "conversation", requestId: "request", holder: "holder", deadlineAt: "2026-01-01T00:00:00Z" }
    const result = await createInternalCsMessage({ conversationId: "conversation", role: "user", content: "합성 질문", actor: "tester" }, { signal, fence })
    expect(result.id).toBe("saved-id")
    expect(mocks.rpc).toHaveBeenCalledWith("store_internal_cs_deep_message", expect.objectContaining({ stage: "user", target_request_id: "request", lease_holder: "holder", request_deadline: fence.deadlineAt }))
    expect(mocks.insert).not.toHaveBeenCalled()
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it("does not fall back to separate writes when the fenced RPC is unavailable", async () => {
    const chain = { single: vi.fn().mockResolvedValue({ data: null, error: { code: "PGRST202", message: "missing function" } }) }
    mocks.rpc.mockReturnValue(chain)
    mocks.insert.mockClear()
    mocks.update.mockClear()
    const fence = { conversationId: "conversation", requestId: "request", holder: "holder", deadlineAt: "2026-01-01T00:00:00Z" }
    await expect(createInternalCsMessage({ conversationId: "conversation", role: "user", content: "합성 질문", actor: "tester" }, { fence })).rejects.toThrow()
    expect(mocks.insert).not.toHaveBeenCalled()
    expect(mocks.update).not.toHaveBeenCalled()
  })
})
