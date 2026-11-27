import {beforeEach,afterEach,describe,it,expect,vi} from "vitest"
import {NextRequest,NextResponse} from "next/server"
const m=vi.hoisted(()=>({auth:vi.fn(),preflight:vi.fn(),post:vi.fn(),ready:vi.fn(),claim:vi.fn(),settle:vi.fn(),receipt:vi.fn()}))
vi.mock("@/lib/admin-auth",()=>({verifyAdmin:m.auth}))
vi.mock("@/lib/external-crm/xiaoshouyi-sync",()=>({getXiaoshouyiSyncRuntimePreflight:m.preflight}))
vi.mock("@/app/api/admin/crm/external-sync/route",()=>({POST:m.post}))
vi.mock("@/lib/external-crm/safe-sync-receipts",()=>({safeSyncReceiptsReady:m.ready,claimSafeSyncReceipt:m.claim,settleSafeSyncReceipt:m.settle,getSafeSyncReceipt:m.receipt,validSafeSyncRequestId:(v:unknown)=>v==="11111111-1111-4111-8111-111111111111"}))
import {GET,POST} from "@/app/api/admin/crm/external-sync-safe/route"
const requestId="11111111-1111-4111-8111-111111111111"
const body={safeSyncContract:2,requestId}
const req=(data:unknown)=>new NextRequest("https://example.test/api/admin/crm/external-sync-safe",{method:"POST",body:JSON.stringify(data)})
describe("safe dedicated endpoint",()=>{
 beforeEach(()=>{vi.resetAllMocks();vi.stubEnv("CRM_SAFE_SYNC_READY","true");m.auth.mockResolvedValue(null);m.preflight.mockResolvedValue({configured:true,secret:"MUST_NOT_RETURN"});m.ready.mockResolvedValue(true);m.claim.mockResolvedValue(true);m.receipt.mockResolvedValue(null);m.post.mockResolvedValue(NextResponse.json({ok:true,mode:"snapshots-only",neoCustomerSnapshots:{refreshed:1}}))})
 afterEach(()=>vi.unstubAllEnvs())
 it("returns minimal uncached supported contract",async()=>{const r=await GET(req({}));expect(await r.json()).toEqual({safeSyncContract:2,configured:true,receiptsReady:true,operationallyReady:true});expect(r.headers.get("Cache-Control")).toBe("no-store")})
 it("forces snapshot mode and settles completion",async()=>{await POST(req(body));expect(await m.post.mock.calls[0][0].json()).toEqual({mode:"snapshots-only"});expect(m.settle).toHaveBeenCalledWith(requestId,"completed")})
 it.each([{},null,{...body,safeSyncContract:1},{...body,mode:"full"},{...body,force:true},{...body,requestId:"bad"}])("rejects unknown contract/options %j",async value=>{expect((await POST(req(value))).status).toBe(400);expect(m.post).not.toHaveBeenCalled()})
 it("rechecks readiness on POST before writes",async()=>{m.preflight.mockResolvedValue({configured:false});expect((await POST(req(body))).status).toBe(409);expect(m.post).not.toHaveBeenCalled()})
 it("does not run without operational approval configuration",async()=>{vi.stubEnv("CRM_SAFE_SYNC_READY","");expect((await POST(req(body))).status).toBe(409);expect(m.claim).not.toHaveBeenCalled()})
 it("does not claim or execute with a missing schema contract",async()=>{m.ready.mockResolvedValue(false);expect((await POST(req(body))).status).toBe(503);expect(m.claim).not.toHaveBeenCalled();expect(m.post).not.toHaveBeenCalled()})
 it("does not repeat an existing or globally busy operation",async()=>{m.claim.mockResolvedValue(false);expect((await POST(req(body))).status).toBe(409);expect(m.post).not.toHaveBeenCalled();expect(m.settle).not.toHaveBeenCalled()})
 it("fails closed when receipt storage is absent",async()=>{m.claim.mockRejectedValue(new Error("synthetic"));expect((await POST(req(body))).status).toBe(503);expect(m.post).not.toHaveBeenCalled()})
 it("retains unknown state on an unconfirmed execution",async()=>{m.post.mockRejectedValue(new Error("synthetic"));expect((await POST(req(body))).status).toBe(503);expect(m.settle).toHaveBeenCalledWith(requestId,"unknown")})
 it("does not announce success when receipt settlement fails",async()=>{m.settle.mockRejectedValue(new Error("synthetic"));expect((await POST(req(body))).status).toBe(503);expect(m.post).toHaveBeenCalledTimes(1)})
 it("checks permissions before preflight or writes",async()=>{m.auth.mockResolvedValue(NextResponse.json({}, {status:403}));expect((await GET(req({}))).status).toBe(403);expect((await POST(req(body))).status).toBe(403);expect(m.preflight).not.toHaveBeenCalled();expect(m.post).not.toHaveBeenCalled()})
})
