import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"
const m = vi.hoisted(() => ({ auth: vi.fn(), preflight: vi.fn(), raw: vi.fn(), derived: vi.fn(), matching: vi.fn(), renewal: vi.fn(), emit: vi.fn(), ready: vi.fn(), claim: vi.fn(), settle: vi.fn(), lookup: vi.fn(), neo: vi.fn(), region: vi.fn(), revenue: vi.fn(), after: vi.fn() }))
vi.mock("next/server", async original => ({ ...await original<typeof import("next/server")>(), after: m.after }))
vi.mock("next/cache", () => ({ revalidateTag: m.revenue }))
vi.mock("@/lib/admin-auth", () => ({ verifyAdmin: m.auth, requireVerifiedAdminContext: m.auth, CRM_STAFF_ADMIN_API_ROLES: [] }))
vi.mock("@/lib/admin-crm-revenue", () => ({ ADMIN_CRM_REVENUE_CACHE_TAG: "revenue" }))
vi.mock("@/lib/admin-crm-customers-neo", () => ({ invalidateNeoCrmCustomersCache: m.neo }))
vi.mock("@/lib/repositories/crm-region-map", () => ({ invalidateCrmRegionMapCache: m.region }))
vi.mock("@/lib/external-crm/xiaoshouyi-sync", () => ({ getXiaoshouyiSyncRuntimePreflight: m.preflight, syncXiaoshouyiSnapshots: m.raw }))
vi.mock("@/lib/repositories/crm-neo-customer-snapshots", () => ({ refreshCrmNeoCustomerSnapshotsFromExternalRecords: m.derived }))
vi.mock("@/lib/repositories/crm-source-links", () => ({ generateExternalCrmLinkCandidates: m.matching }))
vi.mock("@/lib/crm/renewal-alert-dispatch", () => ({ dispatchRenewalAlerts: m.renewal }))
vi.mock("@/lib/notifications/emit-event", () => ({ emitNotificationEvent: m.emit }))
vi.mock("@/lib/external-crm/safe-sync-receipts", () => ({ safeSyncReceiptsReady: m.ready, claimSafeSyncReceipt: m.claim, settleSafeSyncReceipt: m.settle, getSafeSyncReceipt: m.lookup, validSafeSyncRequestId: (v: unknown) => v === "33333333-3333-4333-8333-333333333333" }))
// Real dedicated route -> real manual route -> real chain; every IO dependency above is mocked.
import { POST as safePost } from "@/app/api/admin/crm/external-sync-safe/route"
import { POST as manualPost } from "@/app/api/admin/crm/external-sync/route"
const id = "33333333-3333-4333-8333-333333333333"
const req = (body: unknown) => new NextRequest("https://example.test/api/admin/crm/external-sync-safe", { method: "POST", body: JSON.stringify(body) })
const safeRequest = () => req({ safeSyncContract: 2, requestId: id })
describe("isolated safe route/manual route/chain integration", () => {
 beforeEach(() => {
  vi.resetAllMocks(); vi.stubEnv("CRM_SAFE_SYNC_READY", "true"); m.auth.mockResolvedValue(null)
  m.preflight.mockResolvedValue({ configured: true }); m.ready.mockResolvedValue(true); m.claim.mockResolvedValue(true)
  m.raw.mockResolvedValue({ ok: true, complete: true, objects: [{ status: "success", rowsUpserted: 1 }] })
  m.derived.mockResolvedValue({ refreshed: 1 }); m.matching.mockResolvedValue({ insertedCandidates: 1, autoConfirmed: 0 }); m.renewal.mockResolvedValue({ ownersNotified: 0 })
 })
 afterEach(() => vi.unstubAllEnvs())
 it.each([false, true])("safe success updates derived caches and receipt without alerts; cached=%s", async cached => {
  m.raw.mockResolvedValue({ ok: true, complete: true, cached, objects: [{ status: "success" }] })
  expect((await safePost(safeRequest())).status).toBe(200)
  expect(m.raw).toHaveBeenCalledWith("manual", { force: false, recentSyncTtlMs: 60000 })
  expect(m.derived).toHaveBeenCalledOnce(); expect(m.neo).toHaveBeenCalledOnce(); expect(m.region).toHaveBeenCalledOnce()
  expect(m.settle).toHaveBeenCalledWith(id, "completed")
  for (const fn of [m.matching,m.renewal,m.emit,m.after]) expect(fn).not.toHaveBeenCalled()
 })
 it("claim acknowledgement loss never reaches real manual route or chain", async () => {
  m.claim.mockRejectedValue(Error("synthetic ack loss")); const response = await safePost(safeRequest())
  expect((await response.json()).outcomeUnknown).toBe(true)
  for (const fn of [m.raw,m.derived,m.neo,m.region,m.matching,m.renewal,m.emit,m.settle]) expect(fn).not.toHaveBeenCalled()
 })
 it("incomplete raw cannot produce derived caches or completed receipt", async () => {
  m.raw.mockResolvedValue({ ok: true, complete: false, objects: [{ status: "success", truncated: true }] })
  await safePost(safeRequest()); expect(m.settle).toHaveBeenCalledWith(id, "unknown")
  for (const fn of [m.derived,m.neo,m.region,m.matching,m.renewal,m.emit,m.after]) expect(fn).not.toHaveBeenCalled()
 })
 it("closed operational gate cannot reach underlying sync", async () => {
  vi.stubEnv("CRM_SAFE_SYNC_READY", ""); expect((await safePost(safeRequest())).status).toBe(409)
  for (const fn of [m.claim,m.raw,m.derived,m.neo,m.region]) expect(fn).not.toHaveBeenCalled()
 })
 it("default full manual behavior remains matching, renewal and deferred notification", async () => {
  await manualPost(req({})); expect(m.matching).toHaveBeenCalledOnce(); expect(m.renewal).toHaveBeenCalledOnce()
  expect(m.neo).toHaveBeenCalledOnce(); expect(m.region).toHaveBeenCalledOnce(); expect(m.after).toHaveBeenCalledOnce()
  expect(m.emit).not.toHaveBeenCalled(); await m.after.mock.calls[0][0](); expect(m.emit).toHaveBeenCalledOnce()
 })
})
