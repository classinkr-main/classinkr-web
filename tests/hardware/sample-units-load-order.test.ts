/** Extracts the actual callback AST; executes only that function with fake IO/setters, not the large page or app. */
import { readFileSync } from "node:fs"
import { runInNewContext } from "node:vm"
import ts from "typescript"
import { describe, expect, it, vi } from "vitest"
const path="components/admin/hardware/HardwareInventoryClient.tsx"
const source=ts.createSourceFile(path,readFileSync(path,"utf8"),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX)
let callback:ts.ArrowFunction|undefined
function find(node:ts.Node){if(ts.isVariableDeclaration(node)&&node.name.getText(source)==="loadSampleUnits"&&node.initializer&&ts.isCallExpression(node.initializer)){const first=node.initializer.arguments[0];if(ts.isArrowFunction(first))callback=first}ts.forEachChild(node,find)}
find(source)
if(!callback)throw Error("actual loadSampleUnits callback missing")
const js=ts.transpileModule(`(${callback.getText(source)})`,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText
function harness(){
 const state={units:[] as unknown[],latest:{} as unknown,error:null as string|null,loading:false}
 const read=vi.fn()
 const load=runInNewContext(js,{adminFetchJson:read,sampleUnitsRequestedRef:{current:false},sampleUnitsLoadSeqRef:{current:0},setSampleUnits:(v:unknown[])=>{state.units=v},setSampleLatestEvents:(v:unknown)=>{state.latest=v},setSampleUnitsError:(v:string|null)=>{state.error=v},setSampleUnitsLoading:(v:boolean)=>{state.loading=v},Error}) as ()=>Promise<void>
 return {state,read,load}
}
function deferred(){let resolve!:(v:unknown)=>void,reject!:(v:unknown)=>void;const promise=new Promise((r,j)=>{resolve=r;reject=j});return{promise,resolve,reject}}
describe("actual sample-unit list callback ordering",()=>{
 it.each(["resolve","reject"] as const)("old %s cannot replace new units/latest events/error",async(action)=>{
  const h=harness(),old=deferred(),fresh=deferred();h.read.mockReturnValueOnce(old.promise).mockReturnValueOnce(fresh.promise)
  const a=h.load(),b=h.load();fresh.resolve({units:[{id:"fresh"}],latestEvents:{fresh:"event"}});await b
  old[action](action==="resolve"?{units:[{id:"old"}],latestEvents:{old:"event"}}:Error("old failure"));await a
  expect(h.state).toEqual({units:[{id:"fresh"}],latest:{fresh:"event"},error:null,loading:false})
 })
 it("old completion cannot hide loading for a newer pending request",async()=>{
  const h=harness(),old=deferred(),fresh=deferred();h.read.mockReturnValueOnce(old.promise).mockReturnValueOnce(fresh.promise)
  const a=h.load(),b=h.load();old.resolve({units:[],latestEvents:{}});await a;expect(h.state.loading).toBe(true)
  fresh.resolve({units:[],latestEvents:{}});await b;expect(h.state.loading).toBe(false)
 })
 it("current failure is displayed and later success clears it",async()=>{
  const h=harness();h.read.mockRejectedValueOnce(Error("current failure")).mockResolvedValueOnce({units:[{id:"ok"}]})
  await h.load();expect(h.state.error).toBe("current failure");expect(h.state.loading).toBe(false)
  await h.load();expect(h.state).toEqual({units:[{id:"ok"}],latest:{},error:null,loading:false})
 })
})
