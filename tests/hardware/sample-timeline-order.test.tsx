/** Invokes the real component's captured effects; no network, browser or production data. */
import type {ReactElement} from "react"
import {beforeEach,describe,expect,it,vi} from "vitest"
const h=vi.hoisted(()=>({states:[] as unknown[],refs:[] as {current:unknown}[],si:0,ri:0,effects:[] as (()=>void|(()=>void))[],callbacks:[] as (()=>Promise<void>)[],get:vi.fn(),changed:vi.fn()}))
vi.mock("react",async(original)=>({...await original<typeof import("react")>(),memo:(c:unknown)=>c,
 useState:(initial:unknown)=>{const i=h.si++;if(h.states[i]===undefined)h.states[i]=typeof initial==="function"?initial():initial;return[h.states[i],(v:unknown)=>{h.states[i]=typeof v==="function"?v(h.states[i]):v}]},
 useRef:(initial:unknown)=>{const i=h.ri++;return h.refs[i]??(h.refs[i]={current:initial})},
 useCallback:(fn:()=>Promise<void>)=>{h.callbacks.push(fn);return fn},useEffect:(fn:()=>void|(()=>void))=>{h.effects.push(fn)},
}))
vi.mock("@/lib/admin-client",()=>({adminFetchJson:(...a:unknown[])=>h.get(...a)}))
import Sheet from "@/components/admin/hardware/inventory/SampleUnitSheet"
import type {HardwareSampleUnit} from "@/components/admin/hardware/inventory/shared"
function render(id:string|null){h.si=0;h.ri=0;h.effects=[];h.callbacks=[];return Sheet({unit:id?{id,status:"office",asset_code:id,product_name:"synthetic",item_id:null,serial_no:null,current_customer:null,current_owner:null,loaned_at:null,expected_return_at:null,created_by:null,created_at:"2026-11-16",updated_at:"2026-11-16"} satisfies HardwareSampleUnit:null,onClose:vi.fn(),onChanged:h.changed,reduceMotion:true})}
function memoSave(node:unknown):ReactElement<{onClick:()=>void}>|undefined{
 if(!node||typeof node!=="object")return
 const el=node as ReactElement<{children?:unknown}>
 if(el.type==="button"&&el.props.children==="메모 저장")return el as ReturnType<typeof memoSave>
 for(const c of Array.isArray(el.props?.children)?el.props.children:[el.props?.children]){const found=memoSave(c);if(found)return found}
}
function deferred(){let resolve!:(v:unknown)=>void,reject!:(e:unknown)=>void;const promise=new Promise((r,j)=>{resolve=r;reject=j});return{promise,resolve,reject}}
const flush=async()=>{for(let i=0;i<6;i++)await Promise.resolve()}
beforeEach(()=>{h.states=[];h.refs=[];h.get.mockReset();h.changed.mockReset()})
describe("sample timeline request ordering",()=>{
 it.each(["resolve","reject"] as const)("old A %s cannot overwrite B after unit switch",async(action)=>{
  const a=deferred(),b=deferred();h.get.mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise)
  render("A");const cleanup=h.effects[0]();if(typeof cleanup==="function")cleanup();render("B");h.effects[0]()
  b.resolve({events:[{id:"B-event"}]});await flush();a[action](action==="resolve"?{events:[{id:"A-event"}]}:Error("A-error"));await flush()
  expect(h.states[0]).toEqual([{id:"B-event"}]);expect(h.states[1]).toBeNull()
 })
 it("ignores earlier same-unit read and keeps latest timeline",async()=>{
  const a=deferred(),b=deferred();h.get.mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise)
  render("A");h.effects[0]();void h.callbacks[0]();b.resolve({events:[{id:"latest"}]});await flush();a.resolve({events:[{id:"old"}]});await flush();expect(h.states[0]).toEqual([{id:"latest"}])
 })
 it("does not repopulate timeline after close cleanup",async()=>{
  const a=deferred();h.get.mockReturnValue(a.promise);render("A");const cleanup=h.effects[0]();if(typeof cleanup==="function")cleanup();render(null);h.effects[0]();a.resolve({events:[{id:"closed"}]});await flush();expect(h.states[0]).toBeNull()
 })
 it("does not let a captured old-unit refresh start after switching",async()=>{
  h.get.mockResolvedValue({events:[]});render("A");const cleanup=h.effects[0]();const oldLoad=h.callbacks[0];await flush()
  if(typeof cleanup==="function")cleanup();render("B");h.effects[0]();await flush();await oldLoad()
  expect(h.get).toHaveBeenCalledTimes(2)
  expect(h.get.mock.calls[1][0]).toContain("unit=B")
 })
 it("clears old error on close and allows new current errors",async()=>{
  h.get.mockRejectedValue(Error("A-failed"));render("A");const cleanup=h.effects[0]();await flush();expect(h.states[1]).toBe("A-failed")
  if(typeof cleanup==="function")cleanup();render(null);h.effects[0]();expect(h.states[1]).toBeNull()
  h.get.mockRejectedValue(Error("B-failed"));render("B");h.effects[0]();await flush();expect(h.states[1]).toBe("B-failed")
 })

 it.each(["resolve","reject"] as const)("old A POST %s preserves B input/error/busy while refreshing global state only on success",async(action)=>{
  const post=deferred();h.get.mockImplementation((_url,options)=>options?.method==="POST"?post.promise:Promise.resolve({events:[]}))
  render("A");const cleanup=h.effects[0]();await flush();h.states[9]="A memo";memoSave(render("A"))!.props.onClick()
  if(typeof cleanup==="function")cleanup();render("B");h.effects[0]();await flush()
  expect(h.states[10]).toBeNull()
  h.states[9]="B unsaved memo";h.states[2]="loan";h.states[11]="B validation";h.states[10]="action"
  post[action](action==="resolve"?{ok:true}:Error("A write failed"));await flush()
  expect(h.states[9]).toBe("B unsaved memo");expect(h.states[2]).toBe("loan");expect(h.states[11]).toBe("B validation");expect(h.states[10]).toBe("action")
  expect(h.changed).toHaveBeenCalledTimes(action==="resolve"?1:0)
  expect(h.get.mock.calls.filter((c)=>c[1]?.method==="POST")).toHaveLength(1)
 })

 it("old A save cannot clear a newly reopened A draft after A→B→A",async()=>{
  const post=deferred();h.get.mockImplementation((_url,options)=>options?.method==="POST"?post.promise:Promise.resolve({events:[]}))
  render("A");let cleanup=h.effects[0]();await flush();h.states[9]="old A";memoSave(render("A"))!.props.onClick()
  if(typeof cleanup==="function")cleanup();render("B");cleanup=h.effects[0]();if(typeof cleanup==="function")cleanup();render("A");h.effects[0]();await flush();h.states[9]="new A unsaved"
  post.resolve({ok:true});await flush();expect(h.states[9]).toBe("new A unsaved");expect(h.changed).toHaveBeenCalledTimes(1)
 })
 it.each(["resolve","reject"] as const)("current-unit POST %s keeps normal completion behavior",async(action)=>{
  const post=deferred();h.get.mockImplementation((_url,options)=>options?.method==="POST"?post.promise:Promise.resolve({events:[]}))
  render("A");h.effects[0]();await flush();h.states[9]="memo";memoSave(render("A"))!.props.onClick();post[action](action==="resolve"?{ok:true}:Error("current failure"));await flush()
  expect(h.states[9]).toBe(action==="resolve"?"":"memo");expect(h.states[10]).toBeNull();expect(h.states[11]).toBe(action==="resolve"?null:"current failure");expect(h.changed).toHaveBeenCalledTimes(action==="resolve"?1:0)
 })

 it("does not clear B when switching while global refresh awaits",async()=>{
  const refresh=deferred();h.changed.mockReturnValue(refresh.promise);h.get.mockResolvedValue({events:[]})
  render("A");const cleanup=h.effects[0]();await flush();h.states[9]="A memo";memoSave(render("A"))!.props.onClick();await flush();expect(h.changed).toHaveBeenCalledTimes(1)
  if(typeof cleanup==="function")cleanup();render("B");h.effects[0]();await flush();h.states[9]="B draft";refresh.resolve(undefined);await flush();expect(h.states[9]).toBe("B draft")
 })

})
