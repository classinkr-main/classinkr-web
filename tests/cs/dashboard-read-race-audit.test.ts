import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import {it,expect,vi,afterEach} from 'vitest'
afterEach(()=>vi.unstubAllGlobals())
const sf=ts.createSourceFile('cs.tsx',readFileSync('components/admin/cs/CsInquiryDashboard.tsx','utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX)
let loader:ts.Node|undefined,sync:ts.Node|undefined
function walk(n:ts.Node){
 if(ts.isVariableDeclaration(n)&&n.name.getText(sf)==='loadData'&&n.initializer&&ts.isCallExpression(n.initializer))loader=n.initializer.arguments[0]
 if(ts.isFunctionDeclaration(n)&&n.name?.text==='handleSyncChannelTalk')sync=n
 ts.forEachChild(n,walk)
}walk(sf)
if(!loader||!sync)throw Error('missing actual callbacks')
const loadCode=ts.transpileModule(`(${loader.getText(sf)})`,{compilerOptions:{target:ts.ScriptTarget.ES2020}}).outputText
const syncCode=ts.transpileModule(sync.getText(sf)+';handleSyncChannelTalk',{compilerOptions:{target:ts.ScriptTarget.ES2020}}).outputText
function deferred(){let resolve!:(v:unknown)=>void,reject!:(v:unknown)=>void;const promise=new Promise((a,b)=>{resolve=a;reject=b});return{resolve,reject,promise}}
function setup(){
 const state={data:undefined as unknown,error:undefined as unknown,loading:false},read=vi.fn(),write=vi.fn()
 const common={setData:(v:unknown)=>{state.data=v},setError:(v:unknown)=>{state.error=v},setLoading:(v:boolean)=>{state.loading=v},adminFetchJsonCached:read,adminFetchJson:write,setSyncing:vi.fn(),setSyncNotice:vi.fn(),Error,console:{error:vi.fn()}}
 function render(period:string){const load=vm.runInNewContext(loadCode,{...common,period});const sync=vm.runInNewContext(syncCode,{...common,loadData:load});return{load,sync}}
 return{state,read,write,render}
}
it('callback-only audit: distinct mocked same-period reads can overwrite (helper integration assessed separately)',async()=>{
 const h=setup(),old=deferred(),r=h.render('7d');h.read.mockReturnValueOnce(old.promise).mockResolvedValueOnce({revision:'after-sync'});h.write.mockResolvedValue({ok:true,configured:true})
 const p=r.load();await r.sync();expect(h.state.data).toEqual({revision:'after-sync'});old.resolve({revision:'before-sync'});await p
 expect(h.state.data).toEqual({revision:'before-sync'}) // known defect, not desired behavior
})
it('audit: sync started on old period invokes its captured old-period refresh after the new render',async()=>{
 const h=setup(),ack=deferred(),a=h.render('7d');h.write.mockReturnValueOnce(ack.promise);const pending=a.sync()
 const b=h.render('30d');h.read.mockResolvedValueOnce({period:'30d'}).mockResolvedValueOnce({period:'7d'});await b.load();expect(h.state.data).toEqual({period:'30d'})
 ack.resolve({ok:true,configured:true});await pending;expect(h.read.mock.calls.map(c=>c[0])).toEqual(['/api/admin/cs/dashboard?period=30d','/api/admin/cs/dashboard?period=7d']);expect(h.state.data).toEqual({period:'7d'})
})
it('audit: old rejection after latest success adds an obsolete error',async()=>{
 const h=setup(),old=deferred(),r=h.render('7d');h.read.mockReturnValueOnce(old.promise).mockResolvedValueOnce({revision:'new'});const p=r.load();await r.load(true);old.reject(Error('synthetic-old-read'));await p;expect(h.state.data).toEqual({revision:'new'});expect(h.state.error).toBe('synthetic-old-read')
})

it('actual cache helper joins the pre-sync CS read even after successful channel sync',async()=>{
 vi.resetModules()
 const {adminFetchJsonCached,adminFetchJson}=await import('@/lib/admin-client')
 const pending=deferred(),fetchMock=vi.fn().mockReturnValueOnce(pending.promise).mockResolvedValueOnce(new Response(JSON.stringify({ok:true,configured:true}),{status:200}))
 vi.stubGlobal('fetch',fetchMock)
 const first=adminFetchJsonCached('/api/admin/cs/dashboard?period=7d',undefined,{ttlMs:30000,persist:false})
 await adminFetchJson('/api/admin/channel-talk/sync',{method:'POST'})
 const refreshed=adminFetchJsonCached('/api/admin/cs/dashboard?period=7d',undefined,{ttlMs:30000,persist:false,force:true})
 expect(fetchMock).toHaveBeenCalledTimes(2) // one GET, one POST, no post-sync GET
 pending.resolve(new Response(JSON.stringify({revision:'before-sync'}),{status:200}))
 expect(await first).toEqual({revision:'before-sync'});expect(await refreshed).toEqual({revision:'before-sync'})
})
