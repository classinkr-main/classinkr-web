import { beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest, NextResponse } from "next/server"
const m = vi.hoisted(() => ({ auth: vi.fn(), detail: vi.fn(), supplement: vi.fn() }))
vi.mock("@/lib/admin-auth", () => ({ CRM_STAFF_ADMIN_API_ROLES: ["ADMIN", "BRANCH", "EDITOR"], STAFF_ADMIN_API_ROLES: ["ADMIN", "SUPER_ADMIN"], requireVerifiedAdminContext: m.auth }))
vi.mock("@/lib/admin-crm-customers-neo", () => ({ getNeoCrmCustomerDetail: m.detail }))
vi.mock("@/lib/compass/neo-supplement", () => ({ readCompassNeoSupplements: m.supplement }))
import { GET } from "@/app/api/admin/crm/customers-neo/[accountId]/route"
const request = new NextRequest("https://example.test/api/admin/crm/customers-neo/123")
const ctx = (id="123") => ({ params: Promise.resolve({ accountId: id }) })
describe("authorized NEO detail secondary Compass context", () => {
  beforeEach(() => { vi.resetAllMocks(); m.auth.mockResolvedValue({ role:"ADMIN" }); m.detail.mockResolvedValue({ ok:true, account:{name:"Original NEO"}, sourceSyncedAt:"old" }); m.supplement.mockResolvedValue([{accountId:"123",status:"available",source:"compass",academy:"Secondary",neoSourceSyncedAt:null}]) })
  it("keeps original fields and timestamps unchanged, separate secondary object", async () => {
    const response = await GET(request,ctx()); const body = await response.json()
    expect(response.status).toBe(200)
    expect(body.account.name).toBe("Original NEO"); expect(body.sourceSyncedAt).toBe("old")
    expect(body.compassSupplement.academy).toBe("Secondary")
    expect(m.supplement).toHaveBeenCalledWith(["123"])
  })
  it("does not query either source when auth fails", async () => {
    m.auth.mockResolvedValue(NextResponse.json({error:"unauthorized"},{status:401}))
    expect((await GET(request,ctx())).status).toBe(401)
    expect(m.detail).not.toHaveBeenCalled(); expect(m.supplement).not.toHaveBeenCalled()
  })
  it.each(["BRANCH", "EDITOR"])("does not expand secondary visibility for %s", async (role) => {
    m.auth.mockResolvedValue({role})
    const r = await GET(request,ctx())
    expect(r.status).toBe(200)
    expect((await r.json()).compassSupplement).toBeNull()
    expect(m.supplement).not.toHaveBeenCalled()
  })
  it("rejects invalid IDs before either read", async () => {
    expect((await GET(request,ctx("bad"))).status).toBe(400)
    expect(m.supplement).not.toHaveBeenCalled()
  })
  it("does not expose Compass data for missing NEO accounts", async () => {
    m.detail.mockResolvedValue({ok:false,account:null})
    expect((await GET(request,ctx())).status).toBe(404)
    expect(m.supplement).not.toHaveBeenCalled()
  })
  it("keeps the primary detail available if supplemental bridge is unavailable", async () => {
    m.supplement.mockResolvedValue([{accountId:"123",status:"unavailable",source:"compass",neoSourceSyncedAt:null}])
    const r=await GET(request,ctx()); expect(r.status).toBe(200); expect((await r.json()).compassSupplement.status).toBe("unavailable")
  })
})
