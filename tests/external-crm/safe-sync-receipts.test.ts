import {beforeEach,describe,it,expect,vi} from "vitest"
const m=vi.hoisted(()=>({from:vi.fn(),rpc:vi.fn()}))
vi.mock("@/lib/supabase/admin",()=>({createSupabaseAdminClient:()=>({from:m.from,rpc:m.rpc})}))
import {claimSafeSyncReceipt,settleSafeSyncReceipt,getSafeSyncReceipt,safeSyncReceiptsReady,validSafeSyncRequestId} from "@/lib/external-crm/safe-sync-receipts"
describe("durable safe sync receipts",()=>{
 beforeEach(()=>vi.resetAllMocks())
 it("accepts only UUID v4 request keys",()=>{expect(validSafeSyncRequestId("11111111-1111-4111-8111-111111111111")).toBe(true);expect(validSafeSyncRequestId("customer-name")).toBe(false)})
 it("atomic uniqueness conflicts never become new executions",async()=>{const insert=vi.fn().mockResolvedValue({error:{code:"23505"}});m.from.mockReturnValue({insert});expect(await claimSafeSyncReceipt("synthetic")).toBe(false);expect(insert).toHaveBeenCalledWith({request_id:"synthetic",state:"running"})})
 it("storage errors fail closed without raw provider leakage",async()=>{m.from.mockReturnValue({insert:vi.fn().mockResolvedValue({error:{code:"42501",message:"MUST_NOT_LEAK"}})});await expect(claimSafeSyncReceipt("synthetic")).rejects.toThrow("Safe sync receipt storage unavailable")})
 it("settles only a still-running receipt",async()=>{const q={update:vi.fn().mockReturnThis(),eq:vi.fn().mockReturnThis(),select:vi.fn().mockReturnThis(),maybeSingle:vi.fn().mockResolvedValue({data:{request_id:"synthetic"},error:null})};m.from.mockReturnValue(q);await settleSafeSyncReceipt("synthetic","unknown");expect(q.eq.mock.calls).toEqual([["request_id","synthetic"],["state","running"]])})
 it("missing settlement row is not success",async()=>{const q={update:vi.fn().mockReturnThis(),eq:vi.fn().mockReturnThis(),select:vi.fn().mockReturnThis(),maybeSingle:vi.fn().mockResolvedValue({data:null,error:null})};m.from.mockReturnValue(q);await expect(settleSafeSyncReceipt("synthetic","completed")).rejects.toThrow("unconfirmed")})
 it("status reads only receipt state",async()=>{const q={select:vi.fn().mockReturnThis(),eq:vi.fn().mockReturnThis(),maybeSingle:vi.fn().mockResolvedValue({data:{state:"unknown"},error:null})};m.from.mockReturnValue(q);expect(await getSafeSyncReceipt("synthetic")).toBe("unknown");expect(q.select).toHaveBeenCalledWith("state")})
 it.each([null,false,"true",{}])("does not accept loose readiness result %j",async data=>{m.rpc.mockResolvedValue({data,error:null});expect(await safeSyncReceiptsReady()).toBe(false)})
 it("requires verified schema RPC",async()=>{m.rpc.mockResolvedValue({data:true,error:null});expect(await safeSyncReceiptsReady()).toBe(true);expect(m.rpc).toHaveBeenCalledWith("crm_safe_sync_contract_ready");expect(m.from).not.toHaveBeenCalled()})
 it("missing migration is not ready",async()=>{m.rpc.mockResolvedValue({data:null,error:{code:"42883"}});expect(await safeSyncReceiptsReady()).toBe(false)})
})
