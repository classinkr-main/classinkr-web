/** Actual exported hook with deterministic refs/state and mocked read-only lots transport. */
import {beforeEach,describe,it,expect,vi} from "vitest"
const h=vi.hoisted(()=>({states:[] as unknown[],refs:[] as {current:unknown}[],si:0,ri:0,read:vi.fn()}))
vi.mock("react",async(original)=>({...await original<typeof import("react")>(),useState:(initial:unknown)=>{const i=h.si++;if(h.states[i]===undefined)h.states[i]=initial;return[h.states[i],(v:unknown)=>{h.states[i]=typeof v==="function"?v(h.states[i]):v}]},useRef:(initial:unknown)=>{const i=h.ri++;return h.refs[i]??(h.refs[i]={current:initial})},useCallback:(fn:unknown)=>fn}))
vi.mock("@/components/admin/hardware/inventory/hardware-lookups",()=>({fetchHardwareLots:(...a:unknown[])=>h.read(...a)}))
import {useLotAllocationPrompt,type LotAllocationRequestEntry} from "@/components/admin/hardware/inventory/LotAllocationDialog"
// Hooks are deliberately mocked above; this resets the deterministic test hook cursor.
// eslint-disable-next-line react-hooks/rules-of-hooks
function render(){h.si=0;h.ri=0;return useLotAllocationPrompt([])}
const entry=(id:string):LotAllocationRequestEntry=>({key:id,itemId:id,productName:id,destination:null,lotNo:null,quantity:1})
const flush=async()=>{for(let i=0;i<8;i++)await Promise.resolve()}
function deferred(){let resolve!:(v:unknown)=>void;const promise=new Promise(r=>{resolve=r});return{promise,resolve}}
beforeEach(()=>{h.states=[];h.refs=[];h.si=0;h.ri=0;h.read.mockReset()})
describe("lot prompt newest-request ownership",()=>{
 it("old slow load cannot replace newer picker or cancel its result",async()=>{
  const a=deferred(),b=deferred();h.read.mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise);const hook=render()
  const first=hook.request([entry("A")]);const second=hook.request([entry("B")]);let secondSettled=false;void second.then(()=>{secondSettled=true})
  b.resolve({lotTracked:true,lots:[]});await flush();a.resolve({lotTracked:true,lots:[]});await flush()
  expect((h.states[0] as {entry:LotAllocationRequestEntry}[])[0].entry.key).toBe("B");expect(secondSettled).toBe(false);expect(await first).toBeNull()
  const selected=new Map();render().dialog.close(selected);expect(await second).toBe(selected)
 })
 it("new no-picker request supersedes loading without leaving spinner",async()=>{
  const a=deferred();h.read.mockReturnValue(a.promise);const hook=render();const first=hook.request([entry("A")]);const second=hook.request([]);expect(await second).toEqual(new Map());expect(h.states[1]).toBe(false)
  a.resolve({lotTracked:true,lots:[]});await flush();expect(h.states[0]).toBeNull();expect(await first).toBeNull()
 })
 it("new request cancels an already-open picker before loading another",async()=>{
  h.read.mockResolvedValueOnce({lotTracked:true,lots:[]}).mockReturnValueOnce(new Promise(()=>{}));const hook=render();const first=hook.request([entry("A")]);await flush();let settled=false;void first.then(()=>{settled=true})
  void hook.request([entry("B")]);await flush();expect(h.states[0]).toBeNull();expect(settled).toBe(true);expect(await first).toBeNull()
 })
 it("preserves current picker cancellation without producing allocations",async()=>{
  h.read.mockResolvedValue({lotTracked:true,lots:[]});const hook=render();const result=hook.request([entry("A")]);await flush();render().dialog.close(null);expect(await result).toBeNull();expect(h.states[0]).toBeNull()
 })
 it("preserves existing server-validation fallback when lots read rejects",async()=>{
  h.read.mockRejectedValue(Error("synthetic unavailable"));const hook=render();expect(await hook.request([entry("A")])).toEqual(new Map());expect(h.states[1]).toBe(false)
 })

 it.each(["close","input","autofill"] as const)("old UI %s callback cannot alter a new picker",async(action)=>{
  h.read.mockResolvedValue({lotTracked:true,lots:[{lotNo:"LOT",remaining:5}]});const hook=render();const first=hook.request([entry("A")]);await flush();const old=render().dialog
  const second=hook.request([entry("B")]);await flush();expect(await first).toBeNull();let settled=false;void second.then(()=>{settled=true})
  if(action==="close")old.close(new Map([["A",[]]]));if(action==="input")old.setInput(0,"OLD","4");if(action==="autofill")old.autofill();await flush()
  expect(settled).toBe(false);expect((h.states[0] as {entry:LotAllocationRequestEntry,inputs:unknown}[])[0]).toMatchObject({entry:{key:"B"},inputs:{}});expect((h.states[0] as {inputs:unknown}[])[0].inputs).toEqual({})
  render().dialog.setInput(0,"LOT","1");expect((h.states[0] as {inputs:unknown}[])[0].inputs).toEqual({LOT:"1"});render().dialog.close(null);expect(await second).toBeNull()
 })

})
