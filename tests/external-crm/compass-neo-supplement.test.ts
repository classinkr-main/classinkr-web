import { beforeEach, describe, expect, it, vi } from "vitest"
const create = vi.hoisted(() => vi.fn())
vi.mock("@/lib/supabase/admin", () => ({ createSupabaseAdminClient: create }))
import { buildCompassNeoSupplements as build, readCompassNeoSupplements as read } from "@/lib/compass/neo-supplement"
import { __resetCompassBridgeMemoForTests, getCompassNeoSupplementContext } from "@/lib/compass/bridge"
beforeEach(() => { __resetCompassBridgeMemoForTests(); create.mockReset() })
const lead = { id: 1, academy: "Synthetic academy", owner: "Synthetic owner", stage: "new", updated_at: "2026-11-13T00:00:00Z" }
describe("Compass secondary context without circular NEO freshness", () => {
  it("keeps Compass identity separate and drops finance, contacts and NEO freshness", () => {
    const data = { ...lead, balance: 100, phone: "synthetic", source_synced_at: "2026-11-13T00:00:00Z" }
    expect(build(["a"], [{ external_id: "a", lead_id: 1 }], [data])).toEqual([{ accountId: "a", source: "compass", status: "available", academy: lead.academy, owner: lead.owner, stage: lead.stage, compassUpdatedAt: lead.updated_at, neoSourceSyncedAt: null }])
  })
  it("does not fuzzy match or make new links", () => { expect(build(["a"], [], [lead])[0].status).toBe("unlinked") })
  it("holds ambiguous links instead of choosing a representative", () => { expect(build(["a"], [{ external_id: "a", lead_id: 1 }, { external_id: "a", lead_id: 2 }], [lead])[0].status).toBe("ambiguous") })
  it("does not invent missing row data or timestamps", () => {
    expect(build(["a"], [{ external_id: "a", lead_id: 2 }], [lead])[0].status).toBe("unavailable")
    expect(build(["a"], [{ external_id: "a", lead_id: 1 }], [{ ...lead, updated_at: "bad" }])[0].compassUpdatedAt).toBeNull()
  })
  it("bounds inputs before connecting", async () => {
    create.mockClear()
    await expect(read(["bad,id"])).rejects.toThrow()
    await expect(read(Array.from({length:101}, (_, i) => String(i)))).rejects.toThrow()
    expect(await read([])).toEqual([])
    expect(create).not.toHaveBeenCalled()
  })
  it("fails closed without logging or alternate source access", async () => {
    create.mockImplementationOnce(() => { throw new Error("synthetic connection failure") })
    expect(await read(["a"])).toEqual([{ accountId: "a", status: "unavailable", source: "compass", neoSourceSyncedAt: null }])
  })
})

describe("existing read-only bridge query contract", () => {
  function fixture(refData: unknown[], error: unknown = null) {
    const refQuery = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue({ data: refData, error }) }
    const leadQuery = { select: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue({ data: [lead], error: null }) }
    const from = vi.fn((table: string) => table === "compass_lead_refs_v" ? refQuery : leadQuery)
    create.mockReturnValueOnce({ from })
    return { from, refQuery, leadQuery }
  }
  it("reads only the approved views and minimal allowlisted fields", async () => {
    const f = fixture([{ external_id: "a", lead_id: 1 }])
    expect((await read(["a"]))[0].status).toBe("available")
    expect(f.from.mock.calls).toEqual([["compass_lead_refs_v"], ["compass_leads_v"]])
    expect(f.refQuery.eq).toHaveBeenCalledWith("system", "neocrm_account")
    expect(f.refQuery.in).toHaveBeenCalledWith("external_id", ["a"])
    expect(f.leadQuery.select).toHaveBeenCalledWith("id,academy,owner,stage,updated_at")
  })
  it("rejects unrequested reference rows before fetching leads", async () => {
    const f = fixture([{external_id:"other",lead_id:1}])
    expect((await read(["a"]))[0].status).toBe("unavailable")
    expect(f.from).toHaveBeenCalledTimes(1)
  })
  it("rejects unrequested lead rows", async () => {
    const f = fixture([{external_id:"a",lead_id:2}])
    expect((await read(["a"]))[0].status).toBe("unavailable")
    expect(f.from).toHaveBeenCalledTimes(2)
  })
  it("rejects duplicate lead rows rather than picking one", async () => {
    const f = fixture([{external_id:"a",lead_id:1}])
    f.leadQuery.limit.mockResolvedValue({data:[lead,lead],error:null})
    expect((await read(["a"]))[0].status).toBe("unavailable")
  })
  it("stops at denied bridge access without querying raw CRM", async () => {
    const f = fixture([], { code: "42501" })
    expect((await read(["a"]))[0].status).toBe("unavailable")
    expect(f.from).toHaveBeenCalledTimes(1)
  })
  it("does not treat a capped relationship set as an unambiguous match", async () => {
    const f = fixture(Array.from({ length: 1001 }, (_, i) => ({ external_id: "a", lead_id: i })))
    expect((await read(["a"]))[0].status).toBe("unavailable")
    expect(f.from).toHaveBeenCalledTimes(1)
  })
  it("coalesces concurrent reads and keeps retrieval time stable on cache hits", async () => {
    const f = fixture([{ external_id: "a", lead_id: 1 }])
    const [first, second] = await Promise.all([getCompassNeoSupplementContext(["a"]), getCompassNeoSupplementContext(["a"])])
    expect(f.from).toHaveBeenCalledTimes(2)
    expect(first.checkedAt).toBe(second.checkedAt)
    first.leads[0].academy = "mutated"
    expect(second.leads[0].academy).toBe(lead.academy)
    const cached = await getCompassNeoSupplementContext(["a"])
    expect(cached.checkedAt).toBe(second.checkedAt)
    expect(cached.leads[0].academy).toBe(lead.academy)
    expect(f.from).toHaveBeenCalledTimes(2)
  })
  it("does not let a timed-out late response replace a newer cache entry", async () => {
    vi.useFakeTimers()
    try {
      const f = fixture([{external_id:"a",lead_id:1}])
      let finish!: (value: {data: typeof lead[]; error: null}) => void
      f.leadQuery.limit.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
      const pending = read(["a"])
      await vi.advanceTimersByTimeAsync(10_001)
      expect((await pending)[0].status).toBe("unavailable")
      const fresh = fixture([{external_id:"a",lead_id:1}])
      fresh.leadQuery.limit.mockResolvedValue({data:[{...lead,academy:"new synthetic"}],error:null})
      expect((await read(["a"]))[0].academy).toBe("new synthetic")
      finish({data:[{...lead,academy:"late synthetic"}],error:null})
      await vi.advanceTimersByTimeAsync(1)
      expect((await read(["a"]))[0].academy).toBe("new synthetic")
    } finally { vi.useRealTimers() }
  })
  it("expires successful cache after 60 seconds without relabeling origin freshness", async () => {
    vi.useFakeTimers()
    try {
      const f = fixture([{ external_id: "a", lead_id: 1 }])
      const first = await read(["a"])
      await vi.advanceTimersByTimeAsync(60_001)
      fixture([{ external_id: "a", lead_id: 1 }])
      const second = await read(["a"])
      expect(second[0].bridgeCheckedAt).not.toBe(first[0].bridgeCheckedAt)
      expect(second[0].neoSourceSyncedAt).toBeNull()
      expect(second[0].compassUpdatedAt).toBe(first[0].compassUpdatedAt)
      expect(f.from).toHaveBeenCalledTimes(2)
    } finally { vi.useRealTimers() }
  })
  it("rechecks a failed bridge after 10 seconds", async () => {
    vi.useFakeTimers()
    try {
      fixture([], {code:"synthetic"})
      expect((await read(["a"]))[0].status).toBe("unavailable")
      await vi.advanceTimersByTimeAsync(10_001)
      fixture([{external_id:"a",lead_id:1}])
      expect((await read(["a"]))[0].status).toBe("available")
    } finally { vi.useRealTimers() }
  })

})
