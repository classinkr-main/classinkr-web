import { NextRequest, NextResponse } from "next/server"
import { verifyAdmin } from "@/lib/admin-auth"
import { getXiaoshouyiSyncRuntimePreflight } from "@/lib/external-crm/xiaoshouyi-sync"
import { POST as runSync } from "@/app/api/admin/crm/external-sync/route"
import { claimSafeSyncReceipt, getSafeSyncReceipt, safeSyncReceiptsReady, settleSafeSyncReceipt, validSafeSyncRequestId } from "@/lib/external-crm/safe-sync-receipts"
const json = (body: unknown,status=200) => NextResponse.json(body,{status,headers:{"Cache-Control":"no-store"}})
// Dedicated URL: an older deployment must return 404, never fallback to full.
export async function GET(req: NextRequest) {
  const denied = await verifyAdmin(req)
  if (denied) return denied
  const requestId = new URL(req.url).searchParams.get("requestId")
  try {
    if(requestId !== null) {
      if(!validSafeSyncRequestId(requestId)) return json({error:"Invalid request id"},400)
      return json({safeSyncContract:2,state:await getSafeSyncReceipt(requestId)})
    }
    const preflight = await getXiaoshouyiSyncRuntimePreflight()
    return json({safeSyncContract:2,configured:preflight.configured,receiptsReady:await safeSyncReceiptsReady(),operationallyReady:process.env.CRM_SAFE_SYNC_READY === "true"})
  } catch {return json({ok:false,error:"안전 동기화 상태 확인 불가"},503)}
}
export async function POST(req: NextRequest) {
  const denied = await verifyAdmin(req)
  if (denied) return denied
  const body = await req.json().catch(() => null)
  if (!body || body.safeSyncContract !== 2 || !validSafeSyncRequestId(body.requestId) || Object.keys(body).some((key) => !["safeSyncContract","requestId"].includes(key))) {
    return json({ok:false,error:"안전 동기화 계약 확인이 필요합니다."},400)
  }
  let claimed=false
  let claimAttempted=false
  try {
    if(process.env.CRM_SAFE_SYNC_READY !== "true") return json({ok:false,error:"운영 안전성 확인 전에는 실행할 수 없습니다."},409)
    const preflight = await getXiaoshouyiSyncRuntimePreflight()
    if (!preflight.configured) return json({ok:false,error:"원천 연결 설정이 준비되지 않았습니다."},409)
    if(!await safeSyncReceiptsReady()) return json({ok:false,error:"서버 중복 방지 계약이 검증되지 않았습니다."},503)
    // Insert may commit before its acknowledgement is lost. Never infer no receipt from a throw.
    claimAttempted = true
    claimed = await claimSafeSyncReceipt(body.requestId)
    if(!claimed) return json({ok:false,duplicateOrBusy:true,state:await getSafeSyncReceipt(body.requestId)},409)
    const response = await runSync(new NextRequest(req.url, {method:"POST",headers:req.headers,body:JSON.stringify({mode:"snapshots-only"})}))
    const result = await response.clone().json()
    const state = result.mode === "snapshots-only" && result.skipped ? "skipped"
      : response.ok && result.mode === "snapshots-only" && result.ok === true && result.neoCustomerSnapshots && !result.neoCustomerSnapshotsError ? "completed" : "unknown"
    await settleSafeSyncReceipt(body.requestId,state)
    return response
  } catch {
    if(claimed) { try { await settleSafeSyncReceipt(body.requestId,"unknown") } catch { /* leave running: never release an unconfirmed operation */ } }
    return json({ok:false,outcomeUnknown:claimAttempted,error:"실행 상태를 확인해야 합니다. 자동 재시도하지 마세요."},503)
  }
}
