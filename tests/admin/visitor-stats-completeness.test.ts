import {beforeEach,describe,it,expect,vi} from "vitest"
const h=vi.hoisted(()=>({result:{data:[] as unknown[],count:0 as number|null,error:null},select:vi.fn()}))
vi.mock("@/lib/supabase/admin",()=>({createSupabaseAdminClient:()=>({
 rpc:async()=>({error:{code:"missing"},data:null}),
 from:()=>{const q={select:h.select,eq:()=>q,gte:()=>q,order:()=>q,limit:async()=>h.result};h.select.mockImplementation(()=>q);return q;}
})}))
import {getAdminVisitorStats} from "@/lib/admin-visitor-stats"
beforeEach(()=>{h.result={data:[],count:0,error:null};h.select.mockClear()})
describe("visitor fallback completeness",()=>{
 it.each([1001,null])("refuses partial or unverifiable count %s",async(count)=>{
  h.result={data:[{page:"/",anonymous_id:"synthetic",created_at:new Date().toISOString()}],count,error:null}
  await expect(getAdminVisitorStats(7)).rejects.toThrow("Visitor statistics incomplete")
 })
 it("accepts verified empty data, not mistaken for missing proof",async()=>{
  const r=await getAdminVisitorStats(7);expect(r.totals.pageViews).toBe(0)
  expect(h.select).toHaveBeenCalledWith("page, anonymous_id, created_at",{count:"exact"})
 })
 it("keeps full verified fallback aggregation",async()=>{
  h.result={data:[{page:"/",anonymous_id:"synthetic",created_at:new Date().toISOString()}],count:1,error:null}
  expect((await getAdminVisitorStats(7)).totals.pageViews).toBe(1)
 })
})
