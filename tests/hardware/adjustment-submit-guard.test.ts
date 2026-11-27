/** Runs only the actual save callback AST with fake delta-write IO and validation fixtures. */
import {readFileSync} from "node:fs"
import {runInNewContext} from "node:vm"
import ts from "typescript"
import {describe,it,expect,vi} from "vitest"
const path="components/admin/hardware/inventory/AdjustmentSheet.tsx"
const source=ts.createSourceFile(path,readFileSync(path,"utf8"),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX)
let fn:ts.ArrowFunction|undefined
function find(n:ts.Node){if(ts.isVariableDeclaration(n)&&n.name.getText(source)==="save"&&n.initializer&&ts.isArrowFunction(n.initializer))fn=n.initializer;ts.forEachChild(n,find)}find(source)
if(!fn)throw Error("actual save callback missing")
const js=ts.transpileModule(`(${fn.getText(source)})`,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText
function harness(valid=true){const post=vi.fn(),saved=vi.fn(),close=vi.fn(),ref={current:false},state={error:null as string|null,saving:false};const run=runInNewContext(js,{saving:false,saveInFlight:ref,item:{id:"synthetic",name:"test"},validation:{},draft:{},adjustmentDraftIsValid:()=>valid,buildAdjustmentPayload:()=>({quantity:1,adjustDirection:"increase",memo:"synthetic"}),setAttempted:vi.fn(),setError:(v:string|null)=>{state.error=v},setSaving:(v:boolean)=>{state.saving=v},submitAdjustment:post,adminFetchJson:()=>{throw Error("unmocked network")},onSaved:saved,onClose:close,formatNumber:(v:number)=>String(v),Error}) as ()=>Promise<void>;return{post,saved,close,ref,state,run}}
describe("inventory adjustment immediate submit guard",()=>{
 it("sends one delta write for overlapping confirmations",async()=>{
  const h=harness();let resolve!:()=>void;h.post.mockReturnValue(new Promise<void>(r=>{resolve=r}));const first=h.run(),second=h.run();expect(h.post).toHaveBeenCalledTimes(1);resolve();await Promise.all([first,second]);expect(h.saved).toHaveBeenCalledTimes(1);expect(h.close).toHaveBeenCalledTimes(1);expect(h.state.saving).toBe(false)
 })
 it("preserves rejected-save retry and error handling",async()=>{
  const h=harness();h.post.mockRejectedValueOnce(Error("synthetic rejected")).mockResolvedValueOnce(undefined);await h.run();expect(h.state.error).toBe("synthetic rejected");expect(h.ref.current).toBe(false);await h.run();expect(h.post).toHaveBeenCalledTimes(2);expect(h.saved).toHaveBeenCalledTimes(1)
 })
 it("does not lock or submit invalid data",async()=>{
  const h=harness(false);await h.run();expect(h.ref.current).toBe(false);expect(h.post).not.toHaveBeenCalled();expect(h.state.saving).toBe(false)
 })
})
