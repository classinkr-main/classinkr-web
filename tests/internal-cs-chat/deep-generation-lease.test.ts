import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const db = vi.hoisted(() => ({ rpc: vi.fn(), response: vi.fn() }))
vi.mock("@/lib/supabase/admin", () => ({ createSupabaseAdminClient: () => ({ rpc: db.rpc }) }))
import { claimDeepGeneration, finishDeepGeneration } from "@/lib/internal-cs-chat/deep-generation-lease"

const conversationId = "12345678-1234-1234-1234-123456789abc"
const requestId = "abcdefab-abcd-abcd-abcd-abcdefabcdef"

beforeEach(() => {
  db.rpc.mockImplementation(() => ({ abortSignal: (signal: AbortSignal) => db.response(signal) }))
  db.response.mockResolvedValue({ data: "claimed", error: null })
})
afterEach(() => { vi.useRealTimers(); vi.resetAllMocks() })

describe("deep generation lease", () => {
  it("claims using a fresh holder, then releases only that holder", async () => {
    const claim = await claimDeepGeneration({ conversationId, requestId })
    expect(claim.status).toBe("claimed")
    if (claim.status !== "claimed") throw new Error("expected lease")
    expect(db.rpc).toHaveBeenCalledWith("claim_internal_cs_deep_generation", { target_conversation_id: conversationId, target_request_id: requestId, lease_holder: claim.lease.holder })
    db.response.mockResolvedValue({ data: true, error: null })
    expect(await finishDeepGeneration(claim.lease)).toBe(true)
    expect(db.rpc).toHaveBeenLastCalledWith("release_internal_cs_deep_generation", { target_conversation_id: conversationId, lease_holder: claim.lease.holder })
  })

  it.each(["busy", "duplicate"] as const)("returns %s without starting work", async (status) => {
    db.response.mockResolvedValue({ data: status, error: null })
    expect(await claimDeepGeneration({ conversationId, requestId })).toEqual({ status })
  })

  it("fails closed for invalid IDs, DB errors and unexpected response shapes", async () => {
    expect(await claimDeepGeneration({ conversationId: "invalid", requestId })).toEqual({ status: "unavailable" })
    expect(db.rpc).not.toHaveBeenCalled()
    db.response.mockResolvedValue({ data: null, error: { message: "private" } })
    expect(await claimDeepGeneration({ conversationId, requestId })).toEqual({ status: "unavailable" })
    db.response.mockResolvedValue({ data: "unexpected", error: null })
    expect(await claimDeepGeneration({ conversationId, requestId })).toEqual({ status: "unavailable" })
  })

  it("returns unavailable after 1.5 seconds even if the DB ignores abort", async () => {
    vi.useFakeTimers()
    let signal: AbortSignal | undefined
    db.response.mockImplementation((value: AbortSignal) => { signal = value; return new Promise(() => {}) })
    const promise = claimDeepGeneration({ conversationId, requestId })
    await vi.advanceTimersByTimeAsync(1501)
    expect(await promise).toEqual({ status: "unavailable" })
    expect(signal?.aborted).toBe(true)
    expect(db.rpc).toHaveBeenCalledTimes(1)
  })

  it("bounds release and does not retry an ambiguous error", async () => {
    vi.useFakeTimers()
    db.response.mockImplementation(() => new Promise(() => {}))
    const promise = finishDeepGeneration({ conversationId, requestId, holder: conversationId })
    await vi.advanceTimersByTimeAsync(1501)
    expect(await promise).toBe(false)
    expect(db.rpc).toHaveBeenCalledTimes(1)
  })
})
