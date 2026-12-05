import { NextRequest } from "next/server"
import { BRANCH_READ_ADMIN_API_ROLES, verifyAdmin } from "@/lib/admin-auth"
import { adminCachedJson } from "@/lib/admin-api-response"
import { readBranchAlertsPayload } from "@/lib/branch/read-crm-check"

// 장부 "알림" 탭의 서버 몫 — 매출 스프레드시트 CRM 대조 탭(gid 1900010)을 읽어 그대로 싣는다(읽기 전용, 쓰기 없음).
// "주차 확정이 필요해요"는 화면이 이미 가진 행으로 계산한다(ledger/alerts-logic.ts) — 여기서는 CRM 대조만.
// 탭을 못 읽어도 200 + crm.error(빈 목록) — 화면의 주차 확정 묶음은 그대로 돈다.
export async function GET(req: NextRequest) {
  const err = await verifyAdmin(req, BRANCH_READ_ADMIN_API_ROLES); if (err) return err
  return adminCachedJson(await readBranchAlertsPayload())
}
