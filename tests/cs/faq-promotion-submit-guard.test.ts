import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import {it,expect,vi} from 'vitest'
function deferred(){let resolve!:(v:unknown)=>void,reject!:(v:unknown)=>void;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}}
function setup(){
 const sf=ts.createSourceFile('cs.tsx',readFileSync('components/admin/cs/CsInquiryDashboard.tsx','utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);let fn:ts.Node|undefined
 function walk(n:ts.Node){if(ts.isFunctionDeclaration(n)&&n.name?.text==='handlePromoteToFaq')fn=n;ts.forEachChild(n,walk)}walk(sf);if(!fn)throw Error('missing')
 let pending=new Set<string>();const promotionClaimsRef={current:new Set<string>()},setPromotedMap=vi.fn(),alert=vi.fn(),adminFetchJson=vi.fn()
 const run=vm.runInNewContext(ts.transpileModule(fn.getText(sf)+';handlePromoteToFaq',{compilerOptions:{target:ts.ScriptTarget.ES2020}}).outputText,{setPromotingId:vi.fn(),setPromotingIds:(f:(s:Set<string>)=>Set<string>)=>{pending=f(pending)},promotionClaimsRef,setPromotedMap,alert,adminFetchJson,JSON,Error,Set})
 return {run,adminFetchJson,setPromotedMap,alert,promotionClaimsRef,pending:()=>[...pending].sort()}
}
const issue=(id:string)=>({id,title:'synthetic',category:'general',sampleQuestions:[]})
it('same issue sends once while pending and after acknowledgment, different issues remain independent',async()=>{
 const h=setup(),a=deferred(),b=deferred();h.adminFetchJson.mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise)
 const x=h.run(issue('A'));const duplicate=h.run(issue('A'));const y=h.run(issue('B'));expect(h.adminFetchJson).toHaveBeenCalledTimes(2);expect(h.pending()).toEqual(['A','B'])
 a.resolve({id:'syntheticA'});await x;await duplicate;expect(h.pending()).toEqual(['B']);await h.run(issue('A'));expect(h.adminFetchJson).toHaveBeenCalledTimes(2)
 b.resolve({id:'syntheticB'});await y;expect(h.pending()).toEqual([])
})
for(const mode of ['rejected','synchronous'])it(`failure ${mode} releases only its issue for existing explicit retry`,async()=>{
 const h=setup();h.adminFetchJson.mockImplementationOnce(()=>{if(mode==='synchronous')throw Error('synthetic');return Promise.reject(Error('synthetic'))}).mockResolvedValue({id:'synthetic'})
 await h.run(issue('A'));expect(h.pending()).toEqual([]);expect(h.promotionClaimsRef.current.has('A')).toBe(false);expect(h.setPromotedMap).not.toHaveBeenCalled();await h.run(issue('A'));expect(h.adminFetchJson).toHaveBeenCalledTimes(2);expect(h.setPromotedMap).toHaveBeenCalledTimes(1)
})
it('failure of one issue does not unlock a different pending claim',async()=>{
 const h=setup(),a=deferred(),b=deferred();h.adminFetchJson.mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise);const x=h.run(issue('A'));const y=h.run(issue('B'));a.reject(Error('synthetic'));await x;await h.run(issue('B'));expect(h.adminFetchJson).toHaveBeenCalledTimes(2);expect(h.pending()).toEqual(['B']);b.resolve({});await y
})
