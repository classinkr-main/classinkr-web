import {describe,it,expect,vi} from "vitest"
import {runCoordinatedSafeSync,prepareNextSafeSyncRequest,SAFE_SYNC_STORAGE_KEY} from "@/lib/crm/safe-sync-browser"
function setup(){
 const map=new Map<string,string>();const storage={getItem:(key:string)=>map.get(key)??null,setItem:(key:string,value:string)=>{map.set(key,value)}}
 let tail=Promise.resolve()
 const locks={request<T>(_name:string,fn:()=>Promise<T>):Promise<T>{const task=tail.then(fn);tail=task.then(()=>{},()=>{});return task}}
 return {storage,locks}
}
describe("cross-tab logical sync request",()=>{
 it("fails closed if browser locks unavailable",async()=>{const {storage}=setup();const fetch=vi.fn();await expect(runCoordinatedSafeSync(fetch,storage,undefined,()=>"A")).rejects.toThrow();expect(fetch).not.toHaveBeenCalled()})
 it("two tabs reuse one key even when first completes before second starts",async()=>{
 const {storage,locks}=setup();let completed=false
 const newId=vi.fn().mockReturnValueOnce("A").mockReturnValueOnce("B")
 const fetch=vi.fn(async(url:string,init?:RequestInit)=>{
  if(init?.method==="POST"){completed=true;return {ok:true,mode:"snapshots-only",neoCustomerSnapshots:{refreshed:1}}}
  if(url.includes("requestId="))return {state:completed?"completed":null}
  return {safeSyncContract:2,configured:true,receiptsReady:true,operationallyReady:true}
 })
 await Promise.all([runCoordinatedSafeSync(fetch as any,storage,locks,newId),runCoordinatedSafeSync(fetch as any,storage,locks,newId)])
 expect(newId).toHaveBeenCalledTimes(1)
 expect(fetch.mock.calls.filter(([,init])=>init?.method==="POST")).toHaveLength(1)
 expect(storage.getItem(SAFE_SYNC_STORAGE_KEY)).toBe("A")
 })
 it.each(["running","unknown",null])("never rotates unresolved request %s",async state=>{const {storage,locks}=setup();storage.setItem(SAFE_SYNC_STORAGE_KEY,"A");await expect(prepareNextSafeSyncRequest("A",vi.fn().mockResolvedValue({state}),storage,locks,()=>"B")).rejects.toThrow();expect(storage.getItem(SAFE_SYNC_STORAGE_KEY)).toBe("A")})
 it.each(["completed","skipped"])("explicitly prepares next after %s without a POST",async state=>{const {storage,locks}=setup();storage.setItem(SAFE_SYNC_STORAGE_KEY,"A");const fetch=vi.fn().mockResolvedValue({state});await prepareNextSafeSyncRequest("A",fetch,storage,locks,()=>"B");expect(storage.getItem(SAFE_SYNC_STORAGE_KEY)).toBe("B");expect(fetch).toHaveBeenCalledTimes(1);expect(fetch.mock.calls[0][1]).toEqual({cache:"no-store"})})
 it("two stale rotate clicks cannot replace a newly prepared request",async()=>{const {storage,locks}=setup();storage.setItem(SAFE_SYNC_STORAGE_KEY,"A");const fetch=vi.fn().mockResolvedValue({state:"completed"});await prepareNextSafeSyncRequest("A",fetch,storage,locks,()=>"B");await expect(prepareNextSafeSyncRequest("A",fetch,storage,locks,()=>"C")).rejects.toThrow();expect(storage.getItem(SAFE_SYNC_STORAGE_KEY)).toBe("B")})
})
