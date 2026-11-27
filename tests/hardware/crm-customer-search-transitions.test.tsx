/** Executes real component handlers/effects with an explicit hook harness, not a browser renderer. */
import {afterEach,beforeEach,describe,it,expect,vi} from "vitest"
import type {ReactElement} from "react"
const h=vi.hoisted(()=>({states:[] as unknown[],refs:[] as {current:number}[],si:0,ri:0,effect:null as null|(()=>void|(()=>void)),search:vi.fn()}))
vi.mock("react",async(original)=>({...await original<typeof import("react")>(),
 useId:()=>"synthetic-list",useRef:(v:number)=>h.refs[h.ri++]??(h.refs[h.ri-1]={current:v}),
 useState:(initial:unknown)=>{const index=h.si++;if(h.states[index]===undefined)h.states[index]=initial;return[h.states[index],(v:unknown)=>{h.states[index]=v}]},
 useEffect:(fn:()=>void|(()=>void))=>{h.effect=fn},
}))
vi.mock("@/lib/admin-client",()=>({adminFetchJson:()=>{throw Error("real network forbidden")}}))
vi.mock("@/components/admin/hardware/inventory/stock-admin-model",()=>({searchHardwareCustomers:(...a:unknown[])=>h.search(...a)}))
import Field from "@/components/admin/hardware/inventory/CrmCustomerSearchField"
function render(){h.si=0;h.ri=0;return Field({value:null,onChange:vi.fn()})}
function input(node:unknown): ReactElement<{onChange:(e:{target:{value:string}})=>void}>|undefined{
 if(!node||typeof node!=="object")return
 const el=node as ReactElement<{children?:unknown}>
 if(el.type==="input")return el as ReturnType<typeof input>
 for(const child of Array.isArray(el.props?.children)?el.props.children:[el.props?.children]){const found=input(child);if(found)return found}
}
function retry(node:unknown): ReactElement<{onClick:()=>void;disabled?:boolean}>|undefined{
 if(!node||typeof node!=="object")return
 const el=node as ReactElement<{children?:unknown}>
 if(el.type==="button" && el.props.children==="다시 확인")return el as ReturnType<typeof retry>
 for(const child of Array.isArray(el.props?.children)?el.props.children:[el.props?.children]){const found=retry(child);if(found)return found}
}
const change=(text:string)=>input(render())!.props.onChange({target:{value:text}})
function deferred(){let resolve!:(v:unknown)=>void;let reject!:(e:unknown)=>void;const promise=new Promise((r,j)=>{resolve=r;reject=j});return{promise,resolve,reject}}
beforeEach(()=>{vi.useFakeTimers();vi.stubGlobal("window",{setTimeout,clearTimeout});h.states=[];h.refs=[];h.search.mockReset();h.effect=null})
afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers()})
describe("real customer search handler/effect transitions",()=>{
 it("A→B→A clears previous successful A immediately before debounce",async()=>{
  h.search.mockResolvedValue([{id:"old",name:"old A"}]);change("A");render();const cleanup=h.effect!();await vi.advanceTimersByTimeAsync(250)
  expect((h.states[1] as {results:unknown[]}).results).toHaveLength(1)
  change("B");if(typeof cleanup==="function")cleanup();change("A")
  expect(h.states[1]).toEqual({query:"A",status:"loading",results:[]})
 })
 it.each(["resolve","reject"] as const)("old A %s cannot publish after new input even before effect cleanup",async(action)=>{
  const d=deferred();h.search.mockReturnValue(d.promise);change("A");render();const cleanup=h.effect!();await vi.advanceTimersByTimeAsync(250)
  change("B");change("A");d[action](action==="resolve"?[{id:"old",name:"old A"}]:Error("old failure"));await vi.advanceTimersByTimeAsync(0)
  expect(h.states[1]).toEqual({query:"A",status:"loading",results:[]})
  if(typeof cleanup==="function")cleanup()
 })
 it("cancelled debounce performs no request and current delayed response succeeds",async()=>{
  change("A");render();const cleanup=h.effect!();if(typeof cleanup==="function")cleanup();await vi.advanceTimersByTimeAsync(250);expect(h.search).not.toHaveBeenCalled()
  const d=deferred();h.search.mockReturnValue(d.promise);change("B");render();h.effect!();await vi.advanceTimersByTimeAsync(249);expect(h.search).not.toHaveBeenCalled();await vi.advanceTimersByTimeAsync(1)
  d.resolve([{id:"new",name:"new B"}]);await vi.advanceTimersByTimeAsync(0);expect(h.states[1]).toEqual({query:"B",status:"idle",results:[{id:"new",name:"new B"}]})
 })
 it("identical input event does not orphan an active request",async()=>{
  const d=deferred();h.search.mockReturnValue(d.promise);change("A");render();h.effect!();await vi.advanceTimersByTimeAsync(250)
  change("A");d.resolve([{id:"current",name:"A"}]);await vi.advanceTimersByTimeAsync(0)
  expect(h.states[1]).toEqual({query:"A",status:"idle",results:[{id:"current",name:"A"}]})
 })

 it("retries the same failed query without clearing user input",async()=>{
  h.search.mockRejectedValueOnce(Error("synthetic failure")).mockResolvedValueOnce([{id:"recovered",name:"A"}])
  change("A");render();const cleanup=h.effect!();await vi.advanceTimersByTimeAsync(250)
  expect(h.states[1]).toEqual({query:"A",status:"error",results:[]})
  const button=retry(render());expect(button).toBeDefined();button!.props.onClick()
  expect(h.states[0]).toBe("A");expect(h.states[1]).toEqual({query:"A",status:"loading",results:[]})
  expect(retry(render())).toBeUndefined()
  if(typeof cleanup==="function")cleanup();render();h.effect!();await vi.advanceTimersByTimeAsync(250)
  expect(h.search).toHaveBeenCalledTimes(2)
  expect(h.states[1]).toEqual({query:"A",status:"idle",results:[{id:"recovered",name:"A"}]})
 })

})
