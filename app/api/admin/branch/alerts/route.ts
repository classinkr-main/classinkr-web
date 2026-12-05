import { NextRequest, NextResponse } from "next/server"
import { BRANCH_READ_ADMIN_API_ROLES, requireVerifiedAdminContext } from "@/lib/admin-auth"
import { adminCachedJson } from "@/lib/admin-api-response"
import { resolvePersonalBranchManager } from "@/lib/admin/personal-branch"
import { ledgerDefaultManager } from "@/lib/branch/personal-scope"
import { alertVisibilityFor, canSeeAlertManager } from "@/lib/branch/alert-visibility"
import { readBranchAlertsPayload } from "@/lib/branch/read-crm-check"

// 장부 "알림" 탭의 서버 몫 — 매출 스프레드시트 CRM 대조 탭(gid 1900010)을 읽어 싣는다(읽기 전용, 쓰기 없음).
// "주차 확정이 필요해요"는 화면이 이미 가진 행으로 계산한다(ledger/alerts-logic.ts) — 여기서는 CRM 대조만.
// 탭을 못 읽어도 200 + crm.error(빈 목록) — 화면의 주차 확정 묶음은 그대로 돈다.
// 보는 범위(2026-12-05): 매니저는 자기 것만, 팀장은 팀원까지, 지사장 · 관리자는 전체(lib/branch/alert-visibility).
// 전체가 아니면 다른 사람 줄과 월별 합계(전사 숫자)를 빼고 보낸다.
export async function GET(req: NextRequest) {
  const admin = await requireVerifiedAdminContext(req, BRANCH_READ_ADMIN_API_ROLES)
  if (admin instanceof NextResponse) return admin
  const visibility = alertVisibilityFor({ role: admin.role, manager: ledgerDefaultManager(await resolvePersonalBranchManager(admin)) })
  const payload = await readBranchAlertsPayload()
  if (visibility.kind === "all") return adminCachedJson({ ...payload, visibility })
  return adminCachedJson({
    ...payload,
    crm: { ...payload.crm, diffs: payload.crm.diffs.filter((diff) => canSeeAlertManager(visibility, diff.manager)), monthTotals: [] },
    visibility,
  })
}
