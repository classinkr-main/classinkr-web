import "server-only"

import { getBusinessDateParts } from "@/lib/business-time"
import { emitNotificationEvent } from "@/lib/notifications/emit-event"
import { listRecentSyncRunsFresh, type SyncTrigger } from "@/lib/repositories/branch-sync"
import { createSupabaseAdminClient } from "@/lib/supabase/admin"
import { BRANCH_SYNC_RUN_HISTORY_WINDOW } from "./schedule"
import {
  buildSyncFailureAlert,
  computeSyncFailureStreak,
  isFirstCronFailureOfKstDay,
  selectImmediateSyncFailures,
  shouldAlertSyncFailureStreak,
  type ImmediateSyncFailure,
  type SyncSourceKey,
} from "./failure-streak"

export { hasImmediateSyncFailure, selectImmediateSyncFailures } from "./failure-streak"

const SOURCES: SyncSourceKey[] = ["rev", "hw"]
// 크론이 15분마다(하루 56번, schedule.ts) 돌므로 실패가 이어지면 하루에 56행이 쌓인다. 600행이면 약 10일 —
// 알림 판정(2·5·8일째)을 덮는다. 창을 넘기면 streak.truncated로 드러난다(동기화 건강 띠 · 장부 요약과 같은 창).
const RECENT_RUN_WINDOW = BRANCH_SYNC_RUN_HISTORY_WINDOW

export interface SyncFailureAlertOutcome {
  source: SyncSourceKey
  failedDays: number
  delivered: boolean
}

// 크론이 동기화 실패 직후 호출한다. 수동 동기화에서는 부르지 않는다. 크론은 하루 여러 번 돌므로
// 원천별로 "그날 첫 크론 실패"일 때만 판정한다 — 그렇지 않으면 "2일째" 알림이 하루에 여러 번 나간다.
// 운영방(wecom_webhook, warning → ops)으로만 보내고, 발송 실패는 동기화 결과를 바꾸지 않는다.
export async function notifyBranchSyncFailureStreaks(now = new Date()): Promise<SyncFailureAlertOutcome[]> {
  const runs = await listRecentSyncRunsFresh(RECENT_RUN_WINDOW)
  const outcomes: SyncFailureAlertOutcome[] = []
  for (const source of SOURCES) {
    if (!isFirstCronFailureOfKstDay(runs, source, now)) continue
    const streak = computeSyncFailureStreak(runs, source)
    if (!shouldAlertSyncFailureStreak(streak.failedDays)) continue
    const { title, message } = buildSyncFailureAlert(streak, {
      now,
      serviceAccountEmail: process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL ?? null,
    })
    try {
      const event = await emitNotificationEvent({
        eventType: "branch.sync.failure_streak",
        notificationType: "warning",
        categoryTag: "system",
        severity: "warning",
        title,
        message,
        routeUrl: "/admin/branch/ledger",
        source: "branch_sync",
        sourceId: source,
        payload: {
          source,
          failedDays: streak.failedDays,
          failedRuns: streak.failedRuns,
          lastSuccessAt: streak.lastSuccessAt,
          lastFailureAt: streak.lastFailureAt,
          truncated: streak.truncated,
        },
        channels: ["wecom_webhook"],
      })
      // 웹훅 실패·꺼둠은 throw가 아니라 deliveryResults로 돌아온다 — 실제로 나갔는지는 여기서 본다.
      const delivered = ((event.deliveryResults ?? []) as Array<{ status: string }>).some((result) => result.status === "sent")
      outcomes.push({ source, failedDays: streak.failedDays, delivered })
    } catch (error) {
      console.error("[branch-sync] failure streak alert failed", error)
      outcomes.push({ source, failedDays: streak.failedDays, delivered: false })
    }
  }
  return outcomes
}

// ─── 첫 실패에 바로 알림(권한 끊김 · 구조 변경) ────────────────────────────────────────────────
//
// 왜(2026-12-04 알림 기획 §3.1 A-01 · A-03): 탭 이름이 바뀐 날(11:54 'Unable to parse range')도, 2026-08-28 REV 403 때도
// 연속 실패 규칙(2일째 첫 크론)은 다음 날에야 울렸다. 이 두 종류는 재시도로 풀리지 않고 사람이 시트 공유 · 탭 이름을
// 고쳐야 하므로 첫 실패에 바로 알린다 — 크론 · 수동 · 시트 push · 장부 "바뀌었으면 새로고침" 모두. 그 밖의 오류(네트워크 ·
// 5xx · 0행 가드)는 지금 규칙(notifyBranchSyncFailureStreaks) 그대로다.
//
// 중복 억제: 지문(원천 부분 + 종류, 예: "rev:permission" · "dsh:structure" · "hw:permission")마다 KST 하루 한 번.
// 새 표 없이 notification_events(event_type · source · source_id = "<지문>:<KST 날짜>")로 확인한다 — 이벤트 행이 있으면
// 벨은 이미 떴다. 15분 크론이 같은 오류로 계속 실패해도 운영방에는 하루 한 번만 간다.

export const IMMEDIATE_FAILURE_EVENT_TYPE = "branch.sync.failure_immediate"
const IMMEDIATE_FAILURE_EVENT_SOURCE = "branch_sync"

const PART_LABEL: Record<ImmediateSyncFailure["part"], string> = {
  rev: "매출 시트 REV 탭",
  dsh: "매출 시트 대시보드 · KPI 탭",
  hw: "하드웨어 시트",
}

const TRIGGER_LABEL: Record<SyncTrigger, string> = { cron: "자동 동기화", manual: "수동 동기화", push: "시트 수정 알림" }

export function buildImmediateSyncFailureAlert(
  failure: ImmediateSyncFailure,
  options: { trigger: SyncTrigger; serviceAccountEmail?: string | null },
): { title: string; message: string } {
  const label = PART_LABEL[failure.part]
  const title =
    failure.failureClass === "permission" ? `${label} 동기화 실패 — 권한 끊김` : `${label} 동기화 실패 — 탭 · 범위를 찾지 못함`
  const action =
    failure.failureClass === "permission"
      ? `조치: 시트를 ${options.serviceAccountEmail || "서비스 계정"}에 뷰어로 다시 공유한 뒤 매출 장부에서 새로고침하세요.`
      : "조치: 시트 탭 이름 · 위치가 바뀌었는지 확인하세요. 그동안 어드민 매출 화면은 마지막으로 성공한 데이터를 보여줍니다."
  return {
    title,
    message: [`${TRIGGER_LABEL[options.trigger]}에서 처음 실패했습니다.`, `오류: ${failure.error.slice(0, 180)}`, action].join("\n"),
  }
}

async function hasImmediateAlertEvent(sourceId: string): Promise<boolean> {
  const sb = createSupabaseAdminClient()
  const { data, error } = await sb
    .from("notification_events")
    .select("id")
    .eq("event_type", IMMEDIATE_FAILURE_EVENT_TYPE)
    .eq("source", IMMEDIATE_FAILURE_EVENT_SOURCE)
    .eq("source_id", sourceId)
    .limit(1)
  if (error) throw error
  return (data ?? []).length > 0
}

export interface ImmediateSyncFailureAlertOutcome {
  fingerprint: string
  /** 오늘 이미 알렸다 — 보내지 않았다. */
  deduped: boolean
  delivered: boolean
}

/**
 * 동기화가 실패한 직후 호출한다(크론 · 수동 · push · 장부 새로고침). 권한 · 구조 오류만 골라 지문마다 KST 하루 한 번
 * 운영방(WeCom, warning → ops) + 벨(관리자 역할)로 보낸다. 던지지 않는다 — 알림 경로 오류가 동기화 응답을 바꾸지 않게.
 */
export async function notifyBranchSyncImmediateFailures(
  error: string | null | undefined,
  options: { trigger: SyncTrigger; now?: Date },
): Promise<ImmediateSyncFailureAlertOutcome[]> {
  const failures = selectImmediateSyncFailures(error)
  if (failures.length === 0) return []
  const today = getBusinessDateParts(options.now ?? new Date()).date
  const outcomes: ImmediateSyncFailureAlertOutcome[] = []
  for (const failure of failures) {
    const sourceId = `${failure.fingerprint}:${today}`
    try {
      if (await hasImmediateAlertEvent(sourceId)) {
        outcomes.push({ fingerprint: failure.fingerprint, deduped: true, delivered: false })
        continue
      }
      const { title, message } = buildImmediateSyncFailureAlert(failure, {
        trigger: options.trigger,
        serviceAccountEmail: process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL ?? null,
      })
      const event = await emitNotificationEvent({
        eventType: IMMEDIATE_FAILURE_EVENT_TYPE,
        notificationType: "warning",
        categoryTag: "system",
        severity: "warning",
        title,
        message,
        routeUrl: "/admin/branch/ledger",
        source: IMMEDIATE_FAILURE_EVENT_SOURCE,
        sourceId,
        payload: { part: failure.part, failureClass: failure.failureClass, fingerprint: failure.fingerprint, trigger: options.trigger },
        channels: ["wecom_webhook"],
      })
      const delivered = ((event.deliveryResults ?? []) as Array<{ status: string }>).some((result) => result.status === "sent")
      outcomes.push({ fingerprint: failure.fingerprint, deduped: false, delivered })
    } catch (alertError) {
      console.error("[branch-sync] immediate failure alert failed", failure.fingerprint, alertError)
      outcomes.push({ fingerprint: failure.fingerprint, deduped: false, delivered: false })
    }
  }
  return outcomes
}
