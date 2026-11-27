import {beforeEach,describe,it,expect,vi} from "vitest"
import {NextRequest} from "next/server"
const h=vi.hoisted(()=>({rows:[] as Record<string,unknown>[]}))
vi.mock("next/cache",()=>({unstable_cache:(fn:unknown)=>fn}))
vi.mock("@/lib/admin-auth",()=>({verifyAdmin:async()=>null}))
vi.mock("@/lib/supabase/admin",()=>({createSupabaseAdminClient:()=>({
 rpc:async()=>({error:{code:"missing"},data:null}),
 from:(table:string)=>{const q={select:()=>q,gte:()=>q,order:()=>q,limit:async()=>({data:table==="leads"?[]:h.rows,error:null,count:table==="leads"?0:h.rows.length})};return q}
})}))
import {GET as summary} from "@/app/api/admin/traffic-summary/route"
import {GET as counts} from "@/app/api/admin/event-counts/route"
beforeEach(()=>{h.rows=[]})
describe.each([["summary",summary],["counts",counts]] as const)("%s button tuple integrity",(_name,get)=>{
 it("preserves delimiter-bearing button names and distinct tuple groups",async()=>{
  const created_at=new Date().toISOString()
  h.rows=[{event_name:"click",button:"a::b",created_at},{event_name:"click::a",button:"b",created_at},{event_name:"click",button:"a::b",created_at}]
  const response=await get(new NextRequest("https://synthetic.invalid/api/admin/test?range=7"));expect(response.status).toBe(200)
  const body=await response.json();const data=body.eventCounts??body
  expect(data.byButton).toEqual([{event:"click",button:"a::b",count:2,lastSeen:created_at},{event:"click::a",button:"b",count:1,lastSeen:created_at}])
 })
})
