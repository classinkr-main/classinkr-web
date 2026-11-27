/** Actual three confirmation callbacks, AST extracted and isolated from application/IO. */
import {readFileSync} from "node:fs"
import {runInNewContext} from "node:vm"
import ts from "typescript"
import {describe,it,expect,vi} from "vitest"
const path="components/admin/hardware/HardwareInventoryClient.tsx"
const source=ts.createSourceFile(path,readFileSync(path,"utf8"),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX)
const names=["confirmPlannedMovement","confirmPlannedGroup","confirmPlannedSelection"]
const code:Record<string,string>={}
function find(n:ts.Node){if(ts.isVariableDeclaration(n)&&names.includes(n.name.getText(source))&&n.initializer&&ts.isCallExpression(n.initializer)){const f=n.initializer.arguments[0];if(ts.isArrowFunction(f))code[n.name.getText(source)]=ts.transpileModule(`(${f.getText(source)})`,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText}ts.forEachChild(n,find)}find(source)
if(Object.keys(code).length!==3)throw Error("missing actual confirmation callback")
const movement={id:"synthetic",product_name:"test",quantity:1}
function harness(){let resolve!:(v:Map<string,unknown>|null)=>void;const pick=vi.fn().mockReturnValue(new Promise(r=>{resolve=r}));const write=vi.fn().mockResolvedValue(1);const ref={current:false};const ctx={busy:null,confirmingGroupKey:null,confirmingId:null,plannedConfirmLocked:false,plannedConfirmInFlight:ref,setConfirmingId:vi.fn(),setConfirmingGroupKey:vi.fn(),setNotice:vi.fn(),setError:vi.fn(),setPlannedConfirmResults:vi.fn(),setSelectionConfirmProgress:vi.fn(),pickConfirmLots:pick,readPlannedConfirmInput:()=>({qty:1,occurredAt:"2026-11-16"}),confirmPlannedMovementRequest:write,invalidateLots:vi.fn(),refresh:vi.fn().mockResolvedValue(undefined),formatNumber:String,window:{confirm:vi.fn().mockReturnValue(true)},Error};const run=Object.fromEntries(Object.entries(code).map(([n,c])=>[n,runInNewContext(c,ctx)]));const call=(kind:string)=>kind==="single"?run.confirmPlannedMovement(movement):kind==="group"?run.confirmPlannedGroup({key:"group",customer:"synthetic",items:[movement]}):run.confirmPlannedSelection([{movement,quantity:1}],"2026-11-16");return{call,pick,write,ref,ctx,resolve:(v:Map<string,unknown>|null)=>resolve(v)}}
describe("planned confirm shared in-flight ownership",()=>{
 it.each([["single","single"],["single","group"],["group","selection"],["selection","single"]])("blocks overlapping %s then %s before lot picker resolves",async(first,second)=>{
  const h=harness();const a=h.call(first),b=h.call(second);expect(h.pick).toHaveBeenCalledTimes(1);h.resolve(new Map());await Promise.all([a,b]);expect(h.write).toHaveBeenCalledTimes(1);expect(h.ref.current).toBe(false)
 })
 it.each(["single","group","selection"])("releases %s ownership after picker cancellation without writing",async(kind)=>{
  const h=harness();const pending=h.call(kind);h.resolve(null);await pending;expect(h.write).not.toHaveBeenCalled();expect(h.ref.current).toBe(false)
 })
 it.each(["single","group","selection"])("releases %s after write failure and permits an explicit subsequent retry",async(kind)=>{
  const h=harness();h.pick.mockResolvedValue(new Map());h.write.mockRejectedValueOnce(Error("synthetic write failure")).mockResolvedValueOnce(1)
  await h.call(kind);expect(h.ref.current).toBe(false);expect(h.write).toHaveBeenCalledTimes(1)
  await h.call(kind);expect(h.ref.current).toBe(false);expect(h.write).toHaveBeenCalledTimes(2)
 })
 it.each(["single","group","selection"])("releases %s even if lot preparation throws before writing",async(kind)=>{
  const h=harness();h.pick.mockRejectedValueOnce(Error("synthetic picker failure")).mockResolvedValueOnce(new Map())
  try{await h.call(kind)}catch(e){expect((e as Error).message).toBe("synthetic picker failure")}
  expect(h.ref.current).toBe(false);expect(h.write).not.toHaveBeenCalled();await h.call(kind);expect(h.write).toHaveBeenCalledTimes(1)
 })
 it("retains group confirmation decline without preparation or write",async()=>{
  const h=harness();h.ctx.window.confirm.mockReturnValue(false);await h.call("group");expect(h.pick).not.toHaveBeenCalled();expect(h.write).not.toHaveBeenCalled();expect(h.ref.current).toBe(false)
 })
 it.each(["single","group","selection"])("clears %s UI progress after success",async(kind)=>{
  const h=harness();h.pick.mockResolvedValue(new Map());await h.call(kind)
  if(kind==="single")expect(h.ctx.setConfirmingId).toHaveBeenLastCalledWith(null)
  if(kind==="group")expect(h.ctx.setConfirmingGroupKey).toHaveBeenLastCalledWith(null)
  if(kind==="selection")expect(h.ctx.setSelectionConfirmProgress).toHaveBeenLastCalledWith(null)
  expect(h.ref.current).toBe(false)
 })

})
