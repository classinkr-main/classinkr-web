import {readFileSync} from 'node:fs'
import ts from 'typescript'
import vm from 'node:vm'
import {it,expect,vi} from 'vitest'
function setup(){
 const sf=ts.createSourceFile('rail.tsx',readFileSync('components/admin/crm/rail/CrmActionRail.tsx','utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);let cb:ts.Node|undefined
 function walk(n:ts.Node){if(ts.isVariableDeclaration(n)&&n.name.getText(sf)==='runTaskAction'&&n.initializer&&ts.isCallExpression(n.initializer))cb=n.initializer.arguments[0];ts.forEachChild(n,walk)}walk(sf);if(!cb)throw Error('callback absent')
 const lock={current:false},setPendingTaskId=vi.fn(),setTasksError=vi.fn(),loadTasks=vi.fn(async()=>{}),adminFetch=vi.fn()
 const run=vm.runInNewContext(ts.transpileModule('('+cb.getText(sf)+')',{compilerOptions:{target:ts.ScriptTarget.ES2020}}).outputText,{taskActionInFlightRef:lock,setPendingTaskId,setTasksError,loadTasks,adminFetch,TASKS_URL:'/synthetic',JSON,Error,encodeURIComponent})
 return {run,lock,setPendingTaskId,setTasksError,loadTasks,adminFetch}
}
function deferred<T=unknown>(){let resolve!:(x:T)=>void;const promise=new Promise<T>(r=>resolve=r);return {promise,resolve}}
it('same-render complete and snooze including another task send once until refresh finishes',async()=>{
 const h=setup(),request=deferred(),refresh=deferred<void>();h.adminFetch.mockReturnValue(request.promise);h.loadTasks.mockReturnValue(refresh.promise)
 const a=h.run({id:'A'},'complete');void h.run({id:'A'},'snooze');void h.run({id:'B'},'complete');expect(h.adminFetch).toHaveBeenCalledTimes(1)
 request.resolve({ok:true,json:async()=>({})});await Promise.resolve();await Promise.resolve();await h.run({id:'B'},'snooze');expect(h.adminFetch).toHaveBeenCalledTimes(1)
 refresh.resolve(undefined);await a;expect(h.lock.current).toBe(false);expect(h.setPendingTaskId).toHaveBeenLastCalledWith(null)
})
for(const outcome of ['success','httpfailure','networkthrow','refreshthrow'])it(`lock releases after ${outcome} for explicit subsequent action`,async()=>{
 const h=setup();h.adminFetch.mockImplementation(async()=>{if(outcome==='networkthrow')throw Error('synthetic');return {ok:outcome!=='httpfailure',json:async()=>({error:'synthetic'})}})
 if(outcome==='refreshthrow')h.loadTasks.mockRejectedValue(Error('synthetic'))
 await h.run({id:'A'},'complete');expect(h.lock.current).toBe(false);await h.run({id:'B'},'snooze');expect(h.adminFetch).toHaveBeenCalledTimes(2)
 if(outcome==='success')expect(h.setTasksError).not.toHaveBeenCalled();else expect(h.setTasksError).toHaveBeenCalled()
})
