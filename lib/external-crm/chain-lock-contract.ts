/** Proposed whole-pipeline lease contract. NOT wired to production routes.
 * A durable adapter must implement an atomic unique active-source claim and
 * compare-and-set settlement. No timer/heartbeat alone may release uncertainty.
 */
export type ChainMode = "full" | "snapshots-only"
export type ChainLease = { requestId:string; token:string }
export interface ChainLeaseStore {
  claim(requestId:string,mode:ChainMode):Promise<ChainLease|null>
  settle(lease:ChainLease,state:"completed"|"unknown"):Promise<boolean>
}
export type PipelineResult<T>={value:T; terminalVerified:boolean}
export type ExclusivePipelineOutcome<T>={kind:"busy"}|{kind:"completed";value:T}|{kind:"unknown"}
/** Work MUST include raw, derived, matching, renewal and awaited final dispatch.
 * Returning while `after()` work is queued violates this contract.
 */
export async function runExclusiveCrmPipeline<T>(
  store:ChainLeaseStore,requestId:string,mode:ChainMode,work:()=>Promise<PipelineResult<T>>,
):Promise<ExclusivePipelineOutcome<T>> {
  // Claim rejection cannot fall back to uncoordinated execution.
  const lease=await store.claim(requestId,mode)
  if(!lease)return {kind:"busy"}
  try {
    const result=await work()
    if(!result.terminalVerified){await store.settle(lease,"unknown");return {kind:"unknown"}}
    if(!await store.settle(lease,"completed"))return {kind:"unknown"}
    return {kind:"completed",value:result.value}
  } catch {
    try {await store.settle(lease,"unknown")} catch {/* unknown ownership is never an unlock */}
    return {kind:"unknown"}
  }
}
