import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { expect, it, vi } from 'vitest'
function setup() {
 const sf=ts.createSourceFile('cs.tsx',readFileSync('components/admin/cs/CsInquiryDashboard.tsx','utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX)
 let fn:ts.Node|undefined
 function walk(n:ts.Node){if(ts.isFunctionDeclaration(n)&&n.name?.text==='handleSyncChannelTalk')fn=n;ts.forEachChild(n,walk)}walk(sf)
 if(!fn)throw Error('missing handler')
 const adminFetchJson=vi.fn(),setSyncNotice=vi.fn(),setSyncing=vi.fn(),loadData=vi.fn().mockResolvedValue(undefined)
 const run=vm.runInNewContext(ts.transpileModule(fn.getText(sf)+';handleSyncChannelTalk',{compilerOptions:{target:ts.ScriptTarget.ES2020}}).outputText,{adminFetchJson,setSyncNotice,setSyncing,loadData,Error})
 return {run,adminFetchJson,setSyncNotice,setSyncing,loadData,notice:()=>setSyncNotice.mock.calls.at(-1)?.[0]}
}
for(const configured of [false,true])it(`non-success configured=${configured} cannot claim completion or refresh`,async()=>{
 const h=setup();h.adminFetchJson.mockResolvedValue({ok:false,configured,warning:'private fixture',fetchedChats:0,newConversations:0});await h.run()
 expect(h.notice()).not.toContain('완료');expect(h.notice()).not.toContain('private fixture');expect(h.notice()).toContain(configured?'확인':'설정');expect(h.loadData).not.toHaveBeenCalled();expect(h.setSyncing).toHaveBeenLastCalledWith(false)
})
for(const count of [0,3])it(`acknowledged nonpartial success ${count} keeps counts and refresh`,async()=>{
 const h=setup();h.adminFetchJson.mockResolvedValue({ok:true,configured:true,fetchedChats:count,newConversations:count});await h.run();expect(h.notice()).toContain(`동기화 완료: 상담 ${count}건`);expect(h.loadData).toHaveBeenCalledWith(true);expect(h.setSyncing).toHaveBeenLastCalledWith(false)
})
for(const flags of [{locked:true,cached:true},{cached:true},{partial:true},{chunkFailures:1},{warnings:['private fixture']}])it(`qualified success ${JSON.stringify(flags)} is not unconditional completion`,async()=>{
 const h=setup();h.adminFetchJson.mockResolvedValue({ok:true,configured:true,fetchedChats:0,newConversations:0,...flags});await h.run();expect(h.notice()).not.toContain('동기화 완료:');expect(h.notice()).not.toContain('private fixture');expect(h.loadData).toHaveBeenCalledWith(true)
})
it('transport error is unconfirmed rather than false success and does not leak raw details',async()=>{
 const h=setup();h.adminFetchJson.mockRejectedValue(Error('private fixture'));await h.run();expect(h.notice()).toContain('확인');expect(h.notice()).not.toContain('private fixture');expect(h.loadData).not.toHaveBeenCalled();expect(h.setSyncing).toHaveBeenLastCalledWith(false)
})
