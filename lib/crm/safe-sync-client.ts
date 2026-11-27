export type SafeSyncFetch = <T>(url: string, init?: RequestInit) => Promise<T>
export type SafeSyncOutcome = { kind: "preflight-blocked" | "submitted-unknown" | "skipped" | "completed"; message: string }
export async function requestSafeCrmSync(fetchJson: SafeSyncFetch, requestId: string): Promise<SafeSyncOutcome> {
  const url = "/api/admin/crm/external-sync-safe"
  const check = await fetchJson<{safeSyncContract?:number;configured?:boolean;receiptsReady?:boolean;operationallyReady?:boolean}>(url, {cache:"no-store"})
  if (check.safeSyncContract !== 2) return {kind:"preflight-blocked",message:"안전 모드 지원을 확인할 수 없어 실행하지 않았습니다."}
  if (check.configured !== true || check.receiptsReady !== true || check.operationallyReady !== true) return {kind:"preflight-blocked",message:"원천 연결 설정이 준비되지 않아 실행하지 않았습니다."}
  const prior = await fetchJson<{state?:string|null}>(`${url}?requestId=${encodeURIComponent(requestId)}`, {cache:"no-store"})
  if(prior.state) return {kind:"submitted-unknown",message:`기존 요청 상태: ${prior.state}. 새 요청 없이 결과를 확인하세요.`}
  try {
    const result = await fetchJson<{mode?:string;ok?:boolean;skipped?:boolean;cached?:boolean;neoCustomerSnapshots?:unknown;neoCustomerSnapshotsError?:unknown}>(url, {
      method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({safeSyncContract:2,requestId}),
    })
    if(result.mode!=="snapshots-only") return {kind:"submitted-unknown",message:"실행 결과 계약을 확인할 수 없습니다. 재실행 전 상태 확인이 필요합니다."}
    if(result.skipped) return {kind:"skipped",message:"이번 요청은 건너뛰었습니다. 원천 갱신 완료를 뜻하지 않습니다."}
    if(result.ok===true && result.neoCustomerSnapshots && !result.neoCustomerSnapshotsError) return {kind:"completed",message:result.cached ? "기존 원본을 재사용해 파생 갱신했습니다. 새 원천 조회는 하지 않았습니다." : "원본·파생 갱신이 완료됐습니다. 원천별 동기화 시각을 확인하세요."}
    return {kind:"submitted-unknown",message:"전체 갱신 완료를 확인하지 못했습니다. 일부 반영 여부를 확인한 뒤 진행하세요."}
  } catch {
    return {kind:"submitted-unknown",message:"응답을 확인하지 못했습니다. 일부 반영됐을 수 있으므로 재실행 전 상태 확인이 필요합니다."}
  }
}
