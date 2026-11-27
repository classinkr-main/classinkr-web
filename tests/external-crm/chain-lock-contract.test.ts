import {describe,it,expect,vi} from "vitest"
import {runExclusiveCrmPipeline,type ChainLeaseStore,type ChainLease} from "@/lib/external-crm/chain-lock-contract"
// Deterministic adapter models atomic claim/CAS. Not proof of Postgres behavior.
function model(){let active:ChainLease|null=null;const seen=new Set<string>();let i=0
 const store:ChainLeaseStore={claim:async(id)=>{if(active||seen.has(id))return null;seen.add(id);return active={requestId:id,token:String(++i)}},settle:async(lease,state)=>{if(active?.token!==lease.token)return false;if(state==="completed")active=null;return true}}
 return store
}
describe("proposed pipeline-wide durable lock contract",()=>{
 it("blocks safe during full post-raw derived/notification work",async()=>{
  const store=model();let finish!:()=>void;const pending=new Promise<void>(r=>{finish=r});const events:string[]=[]
  const full=runExclusiveCrmPipeline(store,"full-1","full",async()=>{events.push("raw-complete");await pending;events.push("derived-and-notification-complete");return {value:true,terminalVerified:true}})
  await Promise.resolve();const safeWork=vi.fn();expect(await runExclusiveCrmPipeline(store,"safe-1","snapshots-only",safeWork)).toEqual({kind:"busy"});expect(safeWork).not.toHaveBeenCalled()
  finish();expect((await full).kind).toBe("completed")
  expect((await runExclusiveCrmPipeline(store,"safe-2","snapshots-only",async()=>({value:true,terminalVerified:true}))).kind).toBe("completed")
  expect(events).toEqual(["raw-complete","derived-and-notification-complete"])
 })
 it("blocks full throughout safe derived work",async()=>{const store=model();let finish!:()=>void;const p=new Promise<void>(r=>{finish=r});const safe=runExclusiveCrmPipeline(store,"s","snapshots-only",async()=>{await p;return {value:1,terminalVerified:true}});await Promise.resolve();expect((await runExclusiveCrmPipeline(store,"f","full",vi.fn())).kind).toBe("busy");finish();await safe})
 it.each(["exception","unverified"])("holds unresolved lease after %s",async failure=>{const store=model();await runExclusiveCrmPipeline(store,"a","full",async()=>{if(failure==="exception")throw Error("synthetic");return {value:0,terminalVerified:false}});expect((await runExclusiveCrmPipeline(store,"b","snapshots-only",vi.fn())).kind).toBe("busy")})
 it("cannot execute the same logical completed request again",async()=>{const store=model();await runExclusiveCrmPipeline(store,"a","full",async()=>({value:1,terminalVerified:true}));expect((await runExclusiveCrmPipeline(store,"a","full",vi.fn())).kind).toBe("busy")})
 it("does not execute when claim storage fails",async()=>{const work=vi.fn();await expect(runExclusiveCrmPipeline({claim:async()=>{throw Error("offline")},settle:vi.fn()},"a","full",work)).rejects.toThrow();expect(work).not.toHaveBeenCalled()})
 it("settlement cannot release a different owner",async()=>{const store=model();const lease=await store.claim("a","full");expect(await store.settle({...lease!,token:"wrong"},"completed")).toBe(false);expect(await store.claim("b","full")).toBeNull()})
 it("unconfirmed settlement is never reported complete",async()=>{const store=model();store.settle=async()=>false;expect((await runExclusiveCrmPipeline(store,"a","full",async()=>({value:1,terminalVerified:true}))).kind).toBe("unknown");expect(await store.claim("b","full")).toBeNull()})
})
