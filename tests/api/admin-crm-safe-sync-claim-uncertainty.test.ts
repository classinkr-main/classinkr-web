import { beforeEach, afterEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"
const m = vi.hoisted(() => ({ auth: vi.fn(), preflight: vi.fn(), ready: vi.fn(), claim: vi.fn(), post: vi.fn(), settle: vi.fn(), receipt: vi.fn() }))
vi.mock("@/lib/admin-auth", () => ({ verifyAdmin: m.auth }))
vi.mock("@/lib/external-crm/xiaoshouyi-sync", () => ({ getXiaoshouyiSyncRuntimePreflight: m.preflight }))
vi.mock("@/app/api/admin/crm/external-sync/route", () => ({ POST: m.post }))
vi.mock("@/lib/external-crm/safe-sync-receipts", () => ({ safeSyncReceiptsReady: m.ready, claimSafeSyncReceipt: m.claim, settleSafeSyncReceipt: m.settle, getSafeSyncReceipt: m.receipt, validSafeSyncRequestId: () => true }))
import { POST } from "@/app/api/admin/crm/external-sync-safe/route"
const requestId = "22222222-2222-4222-8222-222222222222"
const req = () => new NextRequest("https://example.test/api/admin/crm/external-sync-safe", { method: "POST", body: JSON.stringify({ safeSyncContract: 2, requestId }) })
describe("safe-sync claim acknowledgement uncertainty", () => {
 beforeEach(() => { vi.resetAllMocks(); vi.stubEnv("CRM_SAFE_SYNC_READY", "true"); m.auth.mockResolvedValue(null); m.preflight.mockResolvedValue({ configured: true }); m.ready.mockResolvedValue(true) })
 afterEach(() => vi.unstubAllEnvs())
 it("reports unknown when durable claim may have committed but acknowledgement was lost", async () => {
  let durableState: string | null = null
  m.claim.mockImplementation(async () => { durableState = "running"; throw Error("synthetic ack loss") })
  const response = await POST(req())
  expect(response.status).toBe(503); expect((await response.json()).outcomeUnknown).toBe(true)
  expect(durableState).toBe("running"); expect(m.claim).toHaveBeenCalledTimes(1)
  expect(m.post).not.toHaveBeenCalled(); expect(m.settle).not.toHaveBeenCalled()
 })
 it("does not claim execution uncertainty for preflight errors before claim", async () => {
  m.preflight.mockRejectedValue(Error("synthetic preflight failure"))
  const response = await POST(req())
  expect((await response.json()).outcomeUnknown).toBe(false)
  expect(m.claim).not.toHaveBeenCalled(); expect(m.post).not.toHaveBeenCalled(); expect(m.settle).not.toHaveBeenCalled()
 })
 it("failed lookup after duplicate response remains uncertain without stealing ownership", async () => {
  m.claim.mockResolvedValue(false); m.receipt.mockRejectedValue(Error("synthetic lookup failure"))
  const response = await POST(req())
  expect((await response.json()).outcomeUnknown).toBe(true)
  expect(m.post).not.toHaveBeenCalled(); expect(m.settle).not.toHaveBeenCalled()
 })
 it("definitive duplicate receipt keeps existing conflict response", async () => {
  m.claim.mockResolvedValue(false); m.receipt.mockResolvedValue("completed")
  const response = await POST(req())
  expect(response.status).toBe(409); expect(await response.json()).toMatchObject({ duplicateOrBusy: true, state: "completed" })
  expect(m.post).not.toHaveBeenCalled(); expect(m.settle).not.toHaveBeenCalled()
 })
})
