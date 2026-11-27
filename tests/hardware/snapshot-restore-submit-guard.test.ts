/** Actual confirmation callback only, extracted from AST; all restore IO is fake. */
import {readFileSync} from "node:fs"
import {runInNewContext} from "node:vm"
import ts from "typescript"
import {describe,it,expect,vi} from "vitest"
const path="components/admin/hardware/inventory/SnapshotRestorePanel.tsx"
const source=ts.createSourceFile(path,readFileSync(path,"utf8"),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX)
let fn:ts.ArrowFunction|undefined
function find(n:ts.Node){if(ts.isVariableDeclaration(n)&&n.name.getText(source)==="confirmRestore"&&n.initializer&&ts.isArrowFunction(n.initializer))fn=n.initializer;ts.forEachChild(n,find)}find(source)
if(!fn)throw Error("confirmation callback not found")
const js=ts.transpileModule(`(${fn.getText(source)})`,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText
function harness(){const post=vi.fn(),state={busy:null as string|null,error:null as string|null,notice:null as string|null,target:{} as unknown};const ref={current:false};const restored=vi.fn();const run=runInNewContext(js,{confirmTarget:{id:"synthetic-snapshot",createdAt:"2026-11-16"},restoringId:null,restoreInFlight:ref,adminFetchJson:post,setRestoringId:(v:string|null)=>{state.busy=v},setRestoreError:(v:string|null)=>{state.error=v},setRestoreNotice:(v:string|null)=>{state.notice=v},setConfirmTarget:(v:unknown)=>{state.target=v},setLoaded:vi.fn(),onRestored:restored,formatDate:(v:string)=>v,formatNumber:(v:number)=>String(v),Error}) as ()=>Promise<void>;return{post,state,ref,restored,run}}
describe("snapshot restore immediate submit guard",()=>{
 it("prevents a second POST before the confirming UI rerenders",async()=>{
  const h=harness();let resolve!:(v:unknown)=>void;h.post.mockReturnValue(new Promise(r=>{resolve=r}));const first=h.run(),second=h.run();expect(h.post).toHaveBeenCalledTimes(1)
  resolve({restore:{restoredCount:3}});await Promise.all([first,second]);expect(h.restored).toHaveBeenCalledTimes(1);expect(h.state.target).toBeNull();expect(h.state.busy).toBeNull()
 })
 it("releases the in-flight guard after a rejected attempt",async()=>{
  const h=harness();h.post.mockRejectedValueOnce(Error("synthetic reject")).mockResolvedValueOnce({restore:{restoredCount:2}});await h.run();expect(h.state.error).toBe("synthetic reject");expect(h.ref.current).toBe(false);await h.run();expect(h.post).toHaveBeenCalledTimes(2);expect(h.restored).toHaveBeenCalledTimes(1)
 })
})
