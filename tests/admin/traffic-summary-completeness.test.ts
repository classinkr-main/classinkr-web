import {beforeEach,describe,it,expect,vi} from "vitest"
import {NextRequest} from "next/server"
const h=vi.hoisted(()=>({select:vi.fn(),events:{data:[] as unknown[],count:0 as number|null,error:null},leads:{data:[] as unknown[],count:0 as number|null,error:null}}))
vi.mock("next/cache",()=>({unstable_cache:(fn:unknown)=>fn}))
vi.mock("@/lib/admin-auth",()=>({verifyAdmin:async()=>null}))
vi.mock("@/lib/supabase/admin",()=>({createSupabaseAdminClient:()=>({from:(table:string)=>{
 const q={select:(...args:unknown[])=>{h.select(table,...args);return q},gte:()=>q,order:()=>q,limit:async()=>table==="leads"?h.leads:h.events};return q
}})}))
import {GET} from "@/app/api/admin/traffic-summary/route"
const get=()=>GET(new NextRequest("https://synthetic.invalid/api/admin/traffic-summary?range=7"))
beforeEach(()=>{h.select.mockClear();h.events={data:[],count:0,error:null};h.leads={data:[],count:0,error:null}})
describe("traffic summary does not certify truncated scans",()=>{
 it.each([1,null])("rejects incomplete events count %s",async(count)=>{
  h.events.count=count;const spy=vi.spyOn(console,"error").mockImplementation(()=>{});
  try{expect((await get()).status).toBe(500)}finally{spy.mockRestore()}
 })
 it.each([1,null])("keeps visitors but marks incomplete leads %s unavailable",async(count)=>{
  h.leads.count=count;const response=await get();expect(response.status).toBe(200)
  expect((await response.json()).leadConversionsUnavailable).toBe(true)
 })
 it("verified empty scans remain legitimate zeros",async()=>{
  const response=await get();expect(response.status).toBe(200);const data=await response.json()
  expect(data.leadConversionsUnavailable).toBe(false);expect(data.eventCounts.total).toBe(0)
  expect(h.select).toHaveBeenCalledWith("client_events","event_name, page, params, anonymous_id, button, created_at",{count:"exact"})
  expect(h.select).toHaveBeenCalledWith("leads","source, created_at",{count:"exact"})
 })
 it("discards a real partial lead row rather than leaking an undercount",async()=>{
  h.leads={data:[{source:"contact_page",created_at:new Date().toISOString()}],count:2,error:null}
  const data=await (await get()).json();expect(data.leadConversionsUnavailable).toBe(true)
  expect(data.leadConversions.total).toBe(0)
 })

})
