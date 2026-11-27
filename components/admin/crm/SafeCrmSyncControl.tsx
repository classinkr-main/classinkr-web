"use client"
import { useRef, useState } from "react"
import { adminFetchJson } from "@/lib/admin-client"
import { runCoordinatedSafeSync, prepareNextSafeSyncRequest, SAFE_SYNC_STORAGE_KEY } from "@/lib/crm/safe-sync-browser"
export function SafeCrmSyncControl({onCompleted}: {onCompleted?: () => void | Promise<void>}) {
  const lock = useRef(false)
  const [busy,setBusy] = useState(false)
  const [attempted,setAttempted] = useState(false)
  const [message,setMessage] = useState("")
  const [terminalId,setTerminalId] = useState<string|null>(null)
  async function run() {
    if(lock.current || attempted) return
    lock.current=true;setBusy(true)
    try {
      const outcome = await runCoordinatedSafeSync(adminFetchJson,localStorage,navigator.locks,()=>crypto.randomUUID())
      setMessage(outcome.message)
      const submitted = outcome.kind !== "preflight-blocked"
      setAttempted(submitted); lock.current=submitted
      if(outcome.kind === "completed") {
        try { await onCompleted?.() } catch { setMessage(`${outcome.message} 화면 갱신에 실패했습니다. 새로고침으로 확인하세요.`) }
      }
    }
    catch { setMessage("권한 또는 연결 상태를 확인할 수 없어 실행하지 않았습니다."); lock.current=false }
    finally {setBusy(false)}
  }
  async function checkStatus() {
    setTerminalId(null)
    setBusy(true)
    try {
      const id=localStorage.getItem(SAFE_SYNC_STORAGE_KEY)
      if(!id) {setMessage("이 브라우저에 보관된 요청이 없습니다.");return}
      const receipt=await adminFetchJson<{state?:string|null}>(`/api/admin/crm/external-sync-safe?requestId=${encodeURIComponent(id)}`,{cache:"no-store"})
      setTerminalId(receipt.state === "completed" || receipt.state === "skipped" ? id : null)
      const labels: Record<string,string>={running:"진행 중 또는 실행 종료 미확인",unknown:"결과 불명 · 재실행 전 확인 필요",completed:"해당 요청 완료 기록 확인",skipped:"해당 요청 건너뜀"}
      setMessage(receipt.state ? labels[receipt.state] ?? "알 수 없는 상태" : "요청 기록 없음. 다른 탭의 진행 여부는 별도 확인이 필요합니다.")
    } catch {setMessage("요청 상태 확인 실패. 재실행하지 말고 연결·권한을 확인하세요.")}
    finally {setBusy(false)}
  }
  async function prepareNext() {
    if(!terminalId || busy) return
    setBusy(true)
    try {
      await prepareNextSafeSyncRequest(terminalId,adminFetchJson,localStorage,navigator.locks,()=>crypto.randomUUID())
      setTerminalId(null);setAttempted(false);lock.current=false
      setMessage("다음 요청을 준비했습니다. 실행하려면 안전 동기화를 누르세요.")
    } catch {setMessage("이전 요청의 종결 또는 요청 일치를 확인하지 못해 새 요청을 만들지 않았습니다.")}
    finally {setBusy(false)}
  }
  return <section aria-label="원천 안전 동기화" className="rounded-xl border border-[#e8e8e4] bg-white p-3">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="text-sm font-semibold">원본·파생만 갱신</h2><p className="text-xs text-[#615D59]">앱의 자동 연결 확정·알림을 제외한 모드입니다. 화면 새로고침과는 다릅니다.</p></div>
      <button type="button" disabled={busy || attempted} onClick={() => void run()} className="min-h-10 rounded-lg border px-3 text-sm font-semibold disabled:opacity-50">{busy?"확인 및 동기화 중…":"안전 동기화"}</button>
    </div>
    <button type="button" disabled={busy} onClick={() => void checkStatus()} className="mt-2 min-h-10 text-xs underline disabled:opacity-50">기존 요청 상태 확인 (읽기 전용)</button>
    {terminalId ? <button type="button" disabled={busy} onClick={() => void prepareNext()} className="ml-3 min-h-10 text-xs underline">종결 확인 후 다음 요청 준비</button>:null}
    {message ? <p role="status" className="mt-2 text-xs">{message}</p>:null}
  </section>
}
