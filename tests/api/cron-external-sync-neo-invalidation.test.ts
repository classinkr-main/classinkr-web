import { beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"
const mocks = vi.hoisted(() => ({ auth: vi.fn(), chain: vi.fn(), after: vi.fn(), notify: vi.fn(), revenue: vi.fn(), neo: vi.fn(), region: vi.fn() }))
vi.mock("next/server", async original => ({ ...await original<typeof import("next/server")>(), after: mocks.after }))
vi.mock("next/cache", () => ({ revalidateTag: mocks.revenue }))
vi.mock("@/lib/server/cron-auth", () => ({ checkCronAuth: mocks.auth }))
vi.mock("@/lib/admin-crm-revenue", () => ({ ADMIN_CRM_REVENUE_CACHE_TAG: "revenue" }))
vi.mock("@/lib/admin-crm-customers-neo", () => ({ invalidateNeoCrmCustomersCache: mocks.neo }))
vi.mock("@/lib/repositories/crm-region-map", () => ({ invalidateCrmRegionMapCache: mocks.region }))
vi.mock("@/lib/external-crm/sync-chain", () => ({ runExternalCrmSyncChain: mocks.chain, notifyExternalCrmSyncOutcome: mocks.notify }))
import { GET } from "@/app/api/cron/sync-external-crm/route"
const request = () => new NextRequest("https://example.test/api/cron/sync-external-crm")
const sync = { ok: true, objects: [{ status: "success", rowsUpserted: 1 }] }
describe("cron snapshot cache invalidation", () => {
 beforeEach(() => { vi.resetAllMocks(); mocks.auth.mockReturnValue("ok") })
 it.each([false, true])("invalidates derived caches after snapshot success, cached raw=%s", async cached => {
  mocks.chain.mockResolvedValue({ sync: { ...sync, cached }, neoCustomerSnapshots: { refreshed: 1 } })
  expect((await GET(request())).status).toBe(200)
  expect(mocks.neo).toHaveBeenCalledOnce(); expect(mocks.region).toHaveBeenCalledOnce()
  expect(mocks.chain).toHaveBeenCalledWith("cron")
  expect(mocks.after).toHaveBeenCalledOnce(); expect(mocks.notify).not.toHaveBeenCalled()
  if (cached) expect(mocks.revenue).not.toHaveBeenCalled()
 })
 it.each([{}, { neoCustomerSnapshotsError: "synthetic failure" }])("does not invalidate without successful derived refresh: %j", async extra => {
  mocks.chain.mockResolvedValue({ sync, ...extra }); await GET(request())
  expect(mocks.neo).not.toHaveBeenCalled(); expect(mocks.region).not.toHaveBeenCalled()
 })
 it("unauthorized cron cannot sync, invalidate or queue notifications", async () => {
  mocks.auth.mockReturnValue("unauthorized"); expect((await GET(request())).status).toBe(401)
  for (const fn of [mocks.chain,mocks.neo,mocks.region,mocks.revenue,mocks.after]) expect(fn).not.toHaveBeenCalled()
 })
 it.each([
  [207, { ok: false, objects: [{ status: "success" }, { status: "failed" }] }],
  [409, { ok: false, skipped: true, objects: [{ status: "skipped" }] }],
  [502, { ok: false, objects: [{ status: "failed" }] }],
 ])("preserves raw status %s without claiming derived success", async (status, raw) => {
  mocks.chain.mockResolvedValue({ sync: raw })
  expect((await GET(request())).status).toBe(status)
  expect(mocks.neo).not.toHaveBeenCalled(); expect(mocks.region).not.toHaveBeenCalled()
  expect(mocks.after).toHaveBeenCalledOnce()
 })
})
