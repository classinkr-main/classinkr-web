import "server-only"

import { envSheetId, getSheetModifiedTime } from "@/lib/branch/google-sheets"
import { currentRevSheetLock, isRevSheetLockActive } from "@/lib/branch/rev-sheet-lock"
import { listRecentSyncRunsFresh } from "@/lib/repositories/branch-sync"
import { decideSheetChange, partReadState, recentRevReadWithin, type ChangeDetectionRun } from "./change-detection"
import { completeBranchSync } from "./complete"
import { notifyBranchSyncImmediateFailures } from "./failure-alert"
import { hasImmediateSyncFailure } from "./failure-streak"
import { runAll } from "./run-all"
import { checkSyncWriteAllowed } from "./write-guard"

// 장부 화면의 "시트가 바뀌었으면 REV 만 다시 읽기" — POST /api/admin/branch/sync/rev-if-changed 의 본체.
// 계약(화면 · C 담당이 부른다)은 라우트 파일 머리 주석에 있다. 여기서는 판정 순서만:
//   1) 시트 고정 active · 운영 밖 쓰기 가드 → locked(시트를 읽지 않는다 — 고정 중 REV 읽기는 관리자 스냅샷 다시 읽기뿐)
//   2) Drive modifiedTime ≤ 마지막 REV 실제 읽기(change-detection.ts 규칙) → unchanged. DB 쓰기 0회, 실행 기록도 안 남긴다
//      (화면을 열 때 · 창에 돌아올 때마다 불리므로).
//   3) 다른 실행이 도는 중이거나 REV 를 읽은 런이 60초 안에 시작 · 끝났다 → busy(1분에 한 번만 실제로 읽는다).
//   4) REV 만 동기화(runAll sources ['rev']) → synced · failed(권한 · 구조 오류는 바로 알림).

export const REV_REFRESH_MIN_INTERVAL_MS = 60_000
// 실행 잠금(findActiveSyncRun)과 같은 창 — 이보다 오래된 running 행은 죽은 런으로 본다.
const ACTIVE_RUN_WINDOW_MS = 10 * 60_000
const RUN_WINDOW = 120

export type RevIfChangedReason = "unchanged" | "synced" | "locked" | "busy" | "failed"

export interface RevIfChangedResponse {
  /** 이번 요청이 시트를 실제로 읽었나(synced · failed 일 때만 true). */
  ran: boolean
  reason: RevIfChangedReason
  /** 매출 시트 Drive modifiedTime(ISO). 고정 중이거나 조회 실패면 null. */
  sheetModifiedAt: string | null
  /** REV 를 실제로 읽어 성공한 마지막 동기화의 끝난 시각(ISO). synced 면 방금. 기록이 없으면 null. */
  lastSyncedAt: string | null
  /** failed · locked(운영 밖) 일 때 사람이 읽는 사유. 비밀값 · URL 은 싣지 않는다. */
  error?: string
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function hasActiveRun(runs: readonly ChangeDetectionRun[], now: Date): boolean {
  const cutoff = now.getTime() - ACTIVE_RUN_WINDOW_MS
  return runs.some((run) => run.status === "running" && Date.parse(run.started_at) >= cutoff)
}

export async function refreshRevIfChanged(options: { now?: Date } = {}): Promise<RevIfChangedResponse> {
  const now = options.now ?? new Date()
  const runs = (await listRecentSyncRunsFresh(RUN_WINDOW)) as ChangeDetectionRun[]
  const state = partReadState(runs, "rev")
  const lastSyncedAt = state.lastSuccessFinishedAt

  if (isRevSheetLockActive(currentRevSheetLock(now))) {
    return { ran: false, reason: "locked", sheetModifiedAt: null, lastSyncedAt }
  }
  const guard = checkSyncWriteAllowed()
  if (!guard.allowed) {
    return { ran: false, reason: "locked", sheetModifiedAt: null, lastSyncedAt, error: guard.outcomeReason }
  }

  let sheetModifiedAt: string | null = null
  try {
    sheetModifiedAt = await getSheetModifiedTime(envSheetId("dashboard"))
  } catch (error) {
    // 모르면 읽는다(change-detection.ts) — 권한이 끊겼으면 아래 동기화가 같은 오류로 실패해 기록 · 알림으로 간다.
    console.warn(`[branch-sync] rev-if-changed modifiedTime 조회 실패 — 읽고 비교합니다: ${describe(error)}`)
  }
  const decision = decideSheetChange({ state, modifiedAt: sheetModifiedAt, now })
  if (!decision.changed) return { ran: false, reason: "unchanged", sheetModifiedAt, lastSyncedAt }

  if (hasActiveRun(runs, now) || recentRevReadWithin(runs, now, REV_REFRESH_MIN_INTERVAL_MS)) {
    return { ran: false, reason: "busy", sheetModifiedAt, lastSyncedAt }
  }

  const result = await runAll({ trigger: "manual", sources: ["rev"] })
  await completeBranchSync(result, ["rev"])
  if (result.skipped) {
    // 운영 밖 가드는 위에서 걸렀으니 여기 skipped 는 거의 늘 잠금 충돌(다른 실행이 먼저 시작)이다.
    return result.outcome === "skipped"
      ? { ran: false, reason: "locked", sheetModifiedAt, lastSyncedAt, ...(result.outcomeReason ? { error: result.outcomeReason } : {}) }
      : { ran: false, reason: "busy", sheetModifiedAt, lastSyncedAt }
  }
  // 판정과 실행 사이에 고정 날짜가 됐다 — runAll 이 REV 대신 DSH 만 읽었다.
  if (result.revSheetLock && !result.revSheetLock.reread) {
    return { ran: true, reason: "locked", sheetModifiedAt, lastSyncedAt }
  }
  if (result.revOk === true) {
    return { ran: true, reason: "synced", sheetModifiedAt, lastSyncedAt: new Date().toISOString() }
  }
  if (hasImmediateSyncFailure(result.error)) {
    await notifyBranchSyncImmediateFailures(result.error, { trigger: "manual", now }).catch((error) => {
      console.error("[branch-sync] rev-if-changed immediate failure alert failed", error)
    })
  }
  return { ran: true, reason: "failed", sheetModifiedAt, lastSyncedAt, error: result.error ?? "REV 동기화 실패" }
}
