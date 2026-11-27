import {renderToStaticMarkup} from "react-dom/server"
import {describe,it,expect,vi} from "vitest"
const h=vi.hoisted(()=>({states:[] as unknown[]}))
vi.mock("react",async(importOriginal)=>({...await importOriginal<typeof import("react")>(),useState:()=>[h.states.shift(),vi.fn()]}))
vi.mock("@/lib/admin-client",()=>({adminFetchJson:()=>{throw Error("network forbidden")}}))
import Field from "@/components/admin/hardware/inventory/CrmCustomerSearchField"
const customer={id:"synthetic",name:"previous customer",campusName:null,regionLabel:null}
function render(query:string,lookup:unknown,disabled=false){h.states=[query,lookup];return renderToStaticMarkup(<Field value={null} onChange={vi.fn()} disabled={disabled}/>)}
describe("CRM customer lookup freshness",()=>{
 it("does not offer previous-query result or claim no matches while awaiting new search",()=>{
  const html=render("new",{query:"old",status:"idle",results:[customer]})
  expect(html).not.toContain("previous customer");expect(html).toContain("찾는 중");expect(html).not.toContain("맞는 CRM 고객이 없습니다")
 })
 it("does not display a previous query failure as the new search failure",()=>{
  expect(render("new",{query:"old",status:"error",results:[]})).not.toContain("불러오지 못했습니다")
 })
 it("disables current result selection when parent is disabled",()=>{
  const html=render("old",{query:"old",status:"idle",results:[customer]},true)
  expect(html.match(/<button[^>]*role="option"[^>]*>/)?.[0]).toContain('disabled=""')
 })
 it("keeps current successful empty and error states distinct",()=>{
  expect(render("new",{query:"new",status:"idle",results:[]})).toContain("맞는 CRM 고객이 없습니다")
  expect(render("new",{query:"new",status:"error",results:[]})).toContain("불러오지 못했습니다")
 })
 it("offers native disabled retry only for the current failed query",()=>{
  const html=render("new",{query:"new",status:"error",results:[]},true)
  expect(html).toMatch(/<button[^>]*disabled=""[^>]*>다시 확인<\/button>/)
  expect(render("new",{query:"old",status:"error",results:[]})).not.toContain("다시 확인")
  expect(render("new",{query:"new",status:"loading",results:[]})).not.toContain("다시 확인")
 })

})
