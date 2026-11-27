/** Real sheet body handlers with deterministic hooks, not a browser/React scheduler. */
import type { ReactElement } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
const h = vi.hoisted(() => ({ states: [] as unknown[], refs: [] as { current: unknown }[], si: 0, ri: 0, post: vi.fn(), effects: [] as (()=>void|(()=>void))[] }))
vi.mock("react", async (original) => ({ ...await original<typeof import("react")>(),
  useState: (initial: unknown) => { const i=h.si++; if(h.states[i]===undefined)h.states[i]=typeof initial==="function"?initial():initial; return [h.states[i],(v:unknown)=>{h.states[i]=typeof v==="function"?v(h.states[i]):v}] },
  useRef: (initial:unknown)=> { const i=h.ri++; return h.refs[i]??(h.refs[i]={current:initial}) },
  useEffect: (fn:()=>void|(()=>void))=>{h.effects.push(fn)}, useMemo: (fn:()=>unknown)=>fn(),
}))
vi.mock("@/lib/admin-client",()=>({adminFetchJson:(...args:unknown[])=>h.post(...args)}))
vi.mock("@/components/admin/hardware/inventory/hardware-lookups",()=>({fetchReturnCandidates:()=>{throw Error("lookup forbidden")}}))
import Sheet from "@/components/admin/hardware/inventory/ReturnRecordSheet"
const row={id:"synthetic",productName:"test",quantity:5,returned:0,returnable:5,occurredAt:null,toLocation:null,customerId:null,outboundType:null,owner:null,lotNo:null}
function render(onSaved:()=>Promise<void>,onClose=vi.fn()){
  h.si=0;h.ri=0;h.effects=[]
  const outer=Sheet({open:true,onClose,onSaved,reduceMotion:true})
  const body=outer.props.children as ReactElement
  return (body.type as (props:unknown)=>ReactElement)(body.props)
}
function button(node:unknown): ReactElement<{onClick:()=>void;disabled:boolean}>|undefined{
  if(!node||typeof node!=="object")return
  const el=node as ReactElement<{children?:unknown}>
  if(el.type==="button"&&JSON.stringify(el.props.children).includes("회수 저장"))return el as ReturnType<typeof button>
  for(const c of Array.isArray(el.props?.children)?el.props.children:[el.props?.children]){const found=button(c);if(found)return found}
}
function fieldset(node:unknown): ReactElement<{disabled:boolean}>|undefined{
 if(!node||typeof node!=="object")return
 const el=node as ReactElement<{children?:unknown}>
 if(el.type==="fieldset")return el as ReturnType<typeof fieldset>
 for(const c of Array.isArray(el.props?.children)?el.props.children:[el.props?.children]){const found=fieldset(c);if(found)return found}
}
const flush=async()=>{for(let i=0;i<8;i++)await Promise.resolve()}
beforeEach(()=>{h.states=["",[row],false,null,{candidateId:row.id,quantity:"1",occurredAt:"2026-11-16",toLocation:"창고",memo:""},false,null,null];h.refs=[];h.post.mockReset()})
afterEach(()=>{vi.unstubAllGlobals()})
describe("return save acknowledgement vs refresh",()=>{
 it("never resubmits after acknowledged save if parent refresh fails",async()=>{
  h.post.mockResolvedValue({ok:true});const saved=vi.fn().mockRejectedValue(Error("refresh failed"))
  const old=button(render(saved))!;old.props.onClick();await flush()
  expect(h.states[6]).toContain("저장되었습니다")
  expect(button(render(saved))!.props.disabled).toBe(true)
  expect(fieldset(render(saved))!.props.disabled).toBe(true)
  old.props.onClick();await flush();expect(h.post).toHaveBeenCalledTimes(1)
 })
 it("blocks rapid duplicate clicks before React rerenders",async()=>{
  h.post.mockReturnValue(new Promise(()=>{}));const click=button(render(vi.fn()))!.props.onClick
  click();click();expect(h.post).toHaveBeenCalledTimes(1)
  expect(fieldset(render(vi.fn()))!.props.disabled).toBe(true)
 })
 it("retains retry on rejected POST and closes on subsequent acknowledged success",async()=>{
  h.post.mockRejectedValueOnce(Error("synthetic rejected")).mockResolvedValueOnce({ok:true})
  const saved=vi.fn().mockResolvedValue(undefined);const close=vi.fn()
  button(render(saved,close))!.props.onClick();await flush();expect(close).not.toHaveBeenCalled()
  expect(button(render(saved,close))!.props.disabled).toBe(false)
  expect(fieldset(render(saved,close))!.props.disabled).toBe(false)
  button(render(saved,close))!.props.onClick();await flush();expect(h.post).toHaveBeenCalledTimes(2);expect(saved).toHaveBeenCalledTimes(1);expect(close).toHaveBeenCalledTimes(1)
 })
 it.each([true,false])("Escape composing=%s preserves IME cancellation and normal close",(isComposing)=>{
  const close=vi.fn(),preventDefault=vi.fn();let handler!:(e:unknown)=>void
  vi.stubGlobal("document",{addEventListener:(_type:string,fn:(e:unknown)=>void)=>{handler=fn},removeEventListener:vi.fn()})
  render(vi.fn(),close);const cleanup=h.effects[1]()
  handler({key:"Escape",defaultPrevented:false,isComposing,preventDefault})
  expect(close).toHaveBeenCalledTimes(isComposing?0:1);expect(preventDefault).toHaveBeenCalledTimes(isComposing?0:1)
  if(typeof cleanup==="function")cleanup()
 })

})
