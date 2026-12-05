import "server-only"

import { createSupabaseAdminClient } from "@/lib/supabase/admin"

// 장부 알림 탭의 매니저 확인(체크) 기록 — supabase/migrations/20261205_branch_ledger_alert_checks.sql.
// 표가 아직 없으면(수동 적용 전) AlertChecksNotReadyError 를 던진다 — 라우트가 available:false 로 바꿔 화면이 브라우저 저장으로 버틴다.

const TABLE = "branch_ledger_alert_checks"
/** 오래된 확인은 읽지 않는다 — 알림은 이번 달 · 지난달 위주라 넉넉히 120일. */
const READ_WINDOW_DAYS = 120
const READ_LIMIT = 5000

export type AlertCheckStatusValue = "fixed" | "hq_requested" | "not_issue"

export interface AlertCheckRecord {
  alertKey: string
  status: AlertCheckStatusValue
  fingerprint: string
  manager: string | null
  checkedBy: string
  checkedAt: string
}

export class AlertChecksNotReadyError extends Error {
  constructor() {
    super("branch_ledger_alert_checks 표가 아직 없습니다(마이그레이션 적용 전).")
  }
}

type PostgrestErrorLike = { code?: string; message?: string; details?: string; hint?: string }

function isMissingTable(error: PostgrestErrorLike): boolean {
  const code = (error.code ?? "").toUpperCase()
  if (code === "42P01" || code === "PGRST205" || code === "42703" || code === "PGRST204") return true
  const text = [error.message, error.details, error.hint].filter(Boolean).join(" ").toLowerCase()
  return text.includes(TABLE) && (text.includes("does not exist") || text.includes("could not find") || text.includes("schema cache"))
}

function fail(error: PostgrestErrorLike): never {
  if (isMissingTable(error)) throw new AlertChecksNotReadyError()
  throw new Error(`[alert-checks] ${error.message ?? "DB 오류"}`)
}

type Row = { alert_key: string; status: AlertCheckStatusValue; fingerprint: string; manager: string | null; checked_by: string; checked_at: string }

export async function listAlertChecks(): Promise<AlertCheckRecord[]> {
  const since = new Date(Date.now() - READ_WINDOW_DAYS * 86_400_000).toISOString()
  const { data, error } = await createSupabaseAdminClient()
    .from(TABLE)
    .select("alert_key, status, fingerprint, manager, checked_by, checked_at")
    .gte("checked_at", since)
    .order("checked_at", { ascending: false })
    .limit(READ_LIMIT)
  if (error) fail(error)
  return ((data ?? []) as Row[]).map((row) => ({
    alertKey: row.alert_key,
    status: row.status,
    fingerprint: row.fingerprint,
    manager: row.manager,
    checkedBy: row.checked_by,
    checkedAt: row.checked_at,
  }))
}

export interface AlertCheckWrite {
  alertKey: string
  status: AlertCheckStatusValue
  fingerprint: string
  manager: string | null
}

/** 확인 — 같은 알림을 다시 확인하면 결과 · 숫자 · 사람 · 시각을 새로 덮는다. */
export async function upsertAlertChecks(items: readonly AlertCheckWrite[], actor: { name: string; userId: string | null }): Promise<void> {
  if (items.length === 0) return
  const now = new Date().toISOString()
  const { error } = await createSupabaseAdminClient()
    .from(TABLE)
    .upsert(
      items.map((item) => ({
        alert_key: item.alertKey,
        status: item.status,
        fingerprint: item.fingerprint,
        manager: item.manager,
        checked_by: actor.name,
        checked_by_user_id: actor.userId,
        checked_at: now,
      })),
      { onConflict: "alert_key" },
    )
  if (error) fail(error)
}

/** 확인 풀기 */
export async function deleteAlertChecks(keys: readonly string[]): Promise<void> {
  if (keys.length === 0) return
  const { error } = await createSupabaseAdminClient().from(TABLE).delete().in("alert_key", [...keys])
  if (error) fail(error)
}
