import {describe,it,expect,vi} from "vitest"
import {requestSafeCrmSync} from "@/lib/crm/safe-sync-client"
const id="11111111-1111-4111-8111-111111111111"
const ready={safeSyncContract:2,configured:true,receiptsReady:true,operationallyReady:true}
const base=()=>vi.fn().mockResolvedValueOnce(ready).mockResolvedValueOnce({state:null})
describe("safe sync UI contract",()=>{
 it.each([{}, {...ready,configured:false},{...ready,receiptsReady:false},{...ready,operationallyReady:false}])("does not POST for unverified support/config %j",async value=>{const fetch=vi.fn().mockResolvedValue(value);expect((await requestSafeCrmSync(fetch,id)).kind).toBe("preflight-blocked");expect(fetch).toHaveBeenCalledTimes(1)})
 it("uses dedicated URL and stable request key",async()=>{const fetch=base().mockResolvedValueOnce({mode:"snapshots-only",ok:true,neoCustomerSnapshots:{refreshed:2}});expect((await requestSafeCrmSync(fetch,id)).kind).toBe("completed");expect(fetch.mock.calls[2][0]).toBe("/api/admin/crm/external-sync-safe");expect(JSON.parse(fetch.mock.calls[2][1].body)).toEqual({safeSyncContract:2,requestId:id})})
 it("does not label cached raw reuse as a new upstream fetch",async()=>{const fetch=base().mockResolvedValueOnce({mode:"snapshots-only",ok:true,cached:true,neoCustomerSnapshots:{refreshed:1}});expect((await requestSafeCrmSync(fetch,id)).message).toContain("새 원천 조회는 하지 않았습니다")})
 it("does not retry lost responses",async()=>{const fetch=base().mockRejectedValueOnce(new Error("synthetic"));expect((await requestSafeCrmSync(fetch,id)).message).toContain("일부 반영됐을 수");expect(fetch).toHaveBeenCalledTimes(3)})
 it.each(["running","unknown","completed"])("does not POST again for a persisted %s receipt",async state=>{const fetch=vi.fn().mockResolvedValueOnce(ready).mockResolvedValueOnce({state});expect((await requestSafeCrmSync(fetch,id)).kind).toBe("submitted-unknown");expect(fetch).toHaveBeenCalledTimes(2)})
 it.each([{mode:"full",ok:true},{mode:"snapshots-only",ok:true,skipped:true},{mode:"snapshots-only",ok:true,neoCustomerSnapshotsError:"synthetic"}])("does not announce complete on %j",async result=>{const fetch=base().mockResolvedValueOnce(result);expect((await requestSafeCrmSync(fetch,id)).message).not.toContain("완료됐습니다")})
})
