import { NextRequest, NextResponse } from "next/server"
import {
  BRANCH_READ_ADMIN_API_ROLES,
  requireVerifiedAdminContext,
  toAdminActorSnapshot,
  type AdminApiRole,
  type VerifiedAdminContext,
} from "@/lib/admin-auth"
import { resolvePersonalBranchManager } from "@/lib/admin/personal-branch"
import { ledgerDefaultManager } from "@/lib/branch/personal-scope"
import { alertVisibilityFor, canSeeAlertManager, type AlertVisibility } from "@/lib/branch/alert-visibility"
import {
  AlertChecksNotReadyError,
  type AlertCheckRecord,
  deleteAlertChecks,
  listAlertChecks,
  upsertAlertChecks,
  type AlertCheckWrite,
} from "@/lib/repositories/branch-ledger-alert-checks"

// 장부 "알림" 탭의 매니저 확인(체크) — 알림은 시트에서 매번 다시 읽고, 여기는 "누가 언제 봤다"만 남긴다.
// 표(20261205_branch_ledger_alert_checks.sql)가 아직 없으면 200 + available:false — 화면은 이 브라우저에만 저장한다.
// 확인 결과는 셋 — fixed(수정함) · hq_requested(본사에 수정 요청) · not_issue(문제 없음).
// 보는 범위(alert-visibility)를 읽기 · 쓰기 모두에 건다.
// 쓰기는 매니저(BRANCH)도 한다 — 시트 · 장부 금액은 건드리지 않는 확인 표시뿐이다.

const WRITE_ROLES: readonly AdminApiRole[] = ["SUPER_ADMIN", "ADMIN", "BRANCH"]
const MAX_ITEMS = 200
const KEY_RE = /^[^\s][\s\S]{0,299}$/
const STATUSES = new Set(["fixed", "hq_requested", "not_issue"])

function noStore(body: unknown, status = 200) {
  const response = NextResponse.json(body, { status })
  response.headers.set("Cache-Control", "no-store")
  return response
}

/** 보는 범위 밖 담당의 확인 기록은 싣지 않는다(매니저 = 자기 것 · 팀장 = 팀원까지 · 지사장 · 관리자 = 전체). */
function visibleChecks(visibility: AlertVisibility, rows: AlertCheckRecord[]): AlertCheckRecord[] {
  return visibility.kind === "all" ? rows : rows.filter((row) => canSeeAlertManager(visibility, row.manager))
}

async function visibilityOf(admin: VerifiedAdminContext) {
  return alertVisibilityFor({ role: admin.role, manager: ledgerDefaultManager(await resolvePersonalBranchManager(admin)) })
}

export async function GET(req: NextRequest) {
  const admin = await requireVerifiedAdminContext(req, BRANCH_READ_ADMIN_API_ROLES)
  if (admin instanceof NextResponse) return admin
  const visibility = await visibilityOf(admin)
  try {
    return noStore({ available: true, checks: visibleChecks(visibility, await listAlertChecks()) })
  } catch (error) {
    if (error instanceof AlertChecksNotReadyError) return noStore({ available: false, checks: [] })
    console.error("[api/admin/branch/alerts/checks] list failed", error)
    return noStore({ error: "확인 기록을 읽지 못했습니다." }, 500)
  }
}

function parseWrites(value: unknown): AlertCheckWrite[] | null {
  if (value == null) return []
  if (!Array.isArray(value) || value.length > MAX_ITEMS) return null
  const out: AlertCheckWrite[] = []
  for (const raw of value) {
    if (!raw || typeof raw !== "object") return null
    const { alertKey, fingerprint, manager, status } = raw as Record<string, unknown>
    if (typeof alertKey !== "string" || !KEY_RE.test(alertKey)) return null
    if (typeof status !== "string" || !STATUSES.has(status)) return null
    if (typeof fingerprint !== "string" || fingerprint.length > 200) return null
    if (manager != null && (typeof manager !== "string" || manager.length > 100)) return null
    out.push({ alertKey, status: status as AlertCheckWrite["status"], fingerprint, manager: (manager as string | null | undefined) ?? null })
  }
  return out
}

function parseKeys(value: unknown): string[] | null {
  if (value == null) return []
  if (!Array.isArray(value) || value.length > MAX_ITEMS) return null
  return value.every((key) => typeof key === "string" && KEY_RE.test(key)) ? (value as string[]) : null
}

export async function POST(req: NextRequest) {
  const admin = await requireVerifiedAdminContext(req, WRITE_ROLES)
  if (admin instanceof NextResponse) return admin
  let body: unknown
  try {
    body = await req.json()
  } catch {
    return noStore({ error: "잘못된 요청입니다." }, 400)
  }
  const record = (body && typeof body === "object" ? body : {}) as Record<string, unknown>
  const check = parseWrites(record.check)
  const uncheck = parseKeys(record.uncheck)
  if (!check || !uncheck || check.length + uncheck.length === 0) return noStore({ error: "잘못된 요청입니다." }, 400)
  const visibility = await visibilityOf(admin)
  // 남의 담당 알림은 확인할 수 없다(보는 범위와 같은 규칙).
  if (check.some((item) => !canSeeAlertManager(visibility, item.manager))) {
    return noStore({ error: "볼 수 없는 담당의 알림은 확인할 수 없습니다." }, 403)
  }
  const actor = toAdminActorSnapshot(admin)
  try {
    if (uncheck.length > 0 && visibility.kind !== "all") {
      const existing = new Map((await listAlertChecks()).map((row) => [row.alertKey, row]))
      if (uncheck.some((key) => existing.has(key) && !canSeeAlertManager(visibility, existing.get(key)?.manager))) {
        return noStore({ error: "볼 수 없는 담당의 확인은 풀 수 없습니다." }, 403)
      }
    }
    await upsertAlertChecks(check, { name: actor.actor_display_name, userId: actor.actor_user_id })
    await deleteAlertChecks(uncheck)
    return noStore({ available: true, checks: visibleChecks(visibility, await listAlertChecks()) })
  } catch (error) {
    if (error instanceof AlertChecksNotReadyError) return noStore({ available: false, checks: [] })
    console.error("[api/admin/branch/alerts/checks] write failed", error)
    return noStore({ error: "확인을 저장하지 못했습니다." }, 500)
  }
}
