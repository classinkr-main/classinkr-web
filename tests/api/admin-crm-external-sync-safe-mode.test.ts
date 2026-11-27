import { beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"
const mocks = vi.hoisted(() => ({ verify: vi.fn(), chain: vi.fn(), notify: vi.fn(), after: vi.fn(), refresh: vi.fn(), invalidate: vi.fn() }))
vi.mock("next/server", async (original) => ({ ...await original<typeof import("next/server")>(), after: mocks.after }))
vi.mock("next/cache", () => ({ revalidateTag: mocks.invalidate }))
vi.mock("@/lib/admin-auth", () => ({ verifyAdmin: mocks.verify, requireVerifiedAdminContext: vi.fn(), CRM_STAFF_ADMIN_API_ROLES: [] }))
vi.mock("@/lib/admin-crm-revenue", () => ({ ADMIN_CRM_REVENUE_CACHE_TAG: "test" }))
vi.mock("@/lib/admin-crm-customers-neo", () => ({ invalidateNeoCrmCustomersCache: mocks.invalidate }))
vi.mock("@/lib/repositories/crm-region-map", () => ({ invalidateCrmRegionMapCache: mocks.invalidate }))
vi.mock("@/lib/external-crm/sync-chain", () => ({ runExternalCrmSyncChain: mocks.chain, notifyExternalCrmSyncOutcome: mocks.notify }))
vi.mock("@/lib/external-crm/xiaoshouyi-sync", () => ({ getXiaoshouyiSyncRuntimePreflight: vi.fn() }))
vi.mock("@/lib/repositories/crm-neo-customer-snapshots", () => ({ refreshCrmNeoCustomerSnapshotsFromExternalRecords: mocks.refresh }))
import { POST } from "@/app/api/admin/crm/external-sync/route"
const request = (body: unknown) => new NextRequest("https://example.test/api/admin/crm/external-sync", { method: "POST", body: JSON.stringify(body) })
describe("external-sync safe mode route", () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mocks.verify.mockResolvedValue(null)
    mocks.chain.mockResolvedValue({ sync: { ok: true, objects: [] }, neoCustomerSnapshots: { refreshed: 1 } })
  })
  it("passes snapshot-only mode and never schedules a notification", async () => {
    const response = await POST(request({ mode: "snapshots-only" }))
    expect(response.status).toBe(200)
    expect((await response.json()).mode).toBe("snapshots-only")
    expect(mocks.chain).toHaveBeenCalledWith("manual", { mode: "snapshots-only", force: false, recentSyncTtlMs: 60000 })
    expect(mocks.after).not.toHaveBeenCalled()
    expect(mocks.invalidate).toHaveBeenCalled()
  })
  it.each([{ mode: "snapshot-only" }, { mode: true }, { mode: "snapshots-only", refreshSnapshotsOnly: true }])("rejects invalid or ambiguous mode before writes: %j", async (body) => {
    expect((await POST(request(body))).status).toBe(400)
    expect(mocks.chain).not.toHaveBeenCalled()
    expect(mocks.refresh).not.toHaveBeenCalled()
  })
  it("keeps authentication ahead of all writes", async () => {
    mocks.verify.mockResolvedValue(new Response("Unauthorized", { status: 401 }))
    expect((await POST(request({ mode: "snapshots-only" }))).status).toBe(401)
    expect(mocks.chain).not.toHaveBeenCalled()
  })
  it("preserves existing default full mode", async () => {
    expect((await POST(request({}))).status).toBe(200)
    expect(mocks.chain).toHaveBeenCalledWith("manual", expect.objectContaining({ mode: "full" }))
    expect(mocks.after).toHaveBeenCalledOnce()
  })
})
