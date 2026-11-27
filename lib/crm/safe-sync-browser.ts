import { requestSafeCrmSync, type SafeSyncFetch } from "./safe-sync-client"
export const SAFE_SYNC_STORAGE_KEY="crm-safe-sync-request-v2"
type StorageLike=Pick<Storage,"getItem"|"setItem">
type BrowserLocks={request<T>(name:string,callback:()=>Promise<T>):Promise<T>}
function exclusive<T>(locks:BrowserLocks|undefined,callback:()=>Promise<T>):Promise<T> {
  // No localStorage-only fallback: its read/modify/write is not atomic across tabs.
  if(!locks) return Promise.reject(new Error("Cross-tab coordination unavailable"))
  return locks.request("crm-safe-sync-v2",callback)
}
export function runCoordinatedSafeSync(fetchJson:SafeSyncFetch,storage:StorageLike,locks:BrowserLocks|undefined,newId:()=>string) {
  return exclusive(locks,async()=>{
    const id=storage.getItem(SAFE_SYNC_STORAGE_KEY) ?? newId()
    storage.setItem(SAFE_SYNC_STORAGE_KEY,id)
    return requestSafeCrmSync(fetchJson,id)
  })
}
export function prepareNextSafeSyncRequest(expectedId:string,fetchJson:SafeSyncFetch,storage:StorageLike,locks:BrowserLocks|undefined,newId:()=>string) {
  return exclusive(locks,async()=>{
    if(storage.getItem(SAFE_SYNC_STORAGE_KEY)!==expectedId) throw new Error("Logical request changed")
    const receipt=await fetchJson<{state?:string|null}>(`/api/admin/crm/external-sync-safe?requestId=${encodeURIComponent(expectedId)}`,{cache:"no-store"})
    if(receipt.state!=="completed" && receipt.state!=="skipped") throw new Error("Previous operation unresolved")
    storage.setItem(SAFE_SYNC_STORAGE_KEY,newId())
    // Preparing is not submitting. The user must explicitly start the new operation.
  })
}
