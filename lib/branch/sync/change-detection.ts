// 시트가 마지막 읽기 뒤 바뀌었나 — 순수 모듈(server-only 없음, 단위 테스트 대상).
//
// 왜(2026-12-04, 양방향 싱크 기획 P2-3 · 알림 기획 §2.2 Q2): 크론을 15분마다로 줄이면 하루 56번 돈다. 바뀐 것이 없는데도
// 매번 시트 범위를 읽고 미러를 갈아 끼우고 장부 · KR Team · CRM 캐시를 즉시 만료하면 화면 첫 열기가 느려지고 Sheets
// 호출만 늘어난다. Drive modifiedTime(google-sheets.ts getSheetModifiedTime — 값은 안 읽는 메타 호출 1번)을 그 부분을
// 마지막으로 "실제로 읽어 성공한" 런의 시작 시각과 비교해, 바뀌지 않았으면 읽기와 캐시 만료를 둘 다 건너뛴다.
//
// 기준 시각을 고르는 규칙(안전한 쪽 — 애매하면 읽는다):
//   - 기준 = 그 부분을 실제로 읽어 성공한 마지막 런의 started_at. 끝난 시각이 아니라 시작 시각이다 — 읽는 도중 들어온
//     수정은 modifiedTime 이 시작 시각보다 늦으므로 다음 판정에서 다시 읽힌다.
//   - "unchanged"(건너뛴) 런은 기준이 되지 않는다. Drive modifiedTime 은 수정 뒤 몇 초 늦게 보일 수 있어, 건너뛴 런의
//     시각을 기준으로 삼으면 늦게 보인 수정이 영원히 묻힐 수 있다.
//   - 그 부분의 가장 최근 실제 읽기가 실패했으면 읽는다(실패를 "안 바뀜"으로 덮어 연속 실패 판정이 멈추지 않게).
//   - modifiedTime 을 모르면(조회 실패 · 값 없음) 읽는다. 권한이 끊겼으면 Drive 조회도 실패하므로 실제 읽기가 같은
//     오류로 실패해 기록 · 알림으로 이어진다.
//   - Google 과 우리 서버 시계 차이를 감안해 기준보다 SKEW_MARGIN 만큼 앞선 수정도 "바뀜"으로 본다.
//   - 마지막 실제 읽기가 MAX_SKIP_AGE 보다 오래됐으면 읽는다 — 수식(TODAY() 등)만으로 값이 바뀌어 modifiedTime 이 안
//     움직이는 탭(DSH · KPI)도 하루 몇 번은 다시 읽히게. 업무 시간 첫 크론(09:00 KST)은 밤사이 공백으로 늘 읽는다.
//
// 부분(part)과 읽은 기록(branch_sync_runs.source):
//   rev — REV 를 읽은 런만(all · rev). 시트 고정 뒤의 dsh 런은 REV 를 읽지 않았으므로 기준이 될 수 없다 — 고정을 풀었을 때
//         첫 런이 DSH 읽기 시각을 기준으로 REV 를 건너뛰면 미러가 12/1 스냅샷에 머문다.
//   dsh — 같은 스프레드시트의 DSH · KPI. syncRev 도 DSH · KPI 를 함께 읽으므로 all · rev · dsh · dsh+hw.
//   hw  — 하드웨어 스프레드시트(all · hw · dsh+hw).

import type { BranchSyncPart } from "./sync-parts"

export type SheetKind = "dashboard" | "hardware"

/** 부분 → 스프레드시트. rev · dsh 는 같은 매출 대시보드 파일이다. */
export const PART_SHEET: Record<BranchSyncPart, SheetKind> = { rev: "dashboard", dsh: "dashboard", hw: "hardware" }

/** branch_sync_runs.source 중 이 부분을 실제로 읽은 런. "unchanged" 는 어디에도 없다. */
const READ_SOURCES: Record<BranchSyncPart, ReadonlySet<string>> = {
  rev: new Set(["all", "rev"]),
  dsh: new Set(["all", "rev", "dsh", "dsh+hw"]),
  hw: new Set(["all", "hw", "dsh+hw"]),
}

/**
 * 실패 오류의 원천 접두사(run-all.ts — "rev: …" · "rev: [DSH·KPI] …" · "hw: …"). DSH · KPI 를 REV 와 따로 실패시키는
 * 접두사("dsh:")가 생겨도 dsh 부분은 그것을 자기 실패로 읽는다.
 */
const ERROR_PREFIXES: Record<BranchSyncPart, readonly string[]> = { rev: ["rev:"], dsh: ["rev:", "dsh:"], hw: ["hw:"] }

/** 시트 · 서버 시계 차이 여유. */
export const CHANGE_DETECTION_SKEW_MARGIN_MS = 60_000
/** 이보다 오래 실제로 안 읽었으면 바뀌지 않아도 읽는다. */
export const CHANGE_DETECTION_MAX_SKIP_AGE_MS = 6 * 60 * 60_000

export interface ChangeDetectionRun {
  started_at: string
  finished_at?: string | null
  status: string
  source?: string | null
  error?: string | null
}

export interface PartReadState {
  /** 이 부분을 실제로 읽어 성공한 마지막 런의 시작 시각(기준). 없으면 null. */
  lastSuccessStartedAt: string | null
  /** 같은 런의 끝난 시각(없으면 시작 시각) — 화면의 "마지막 동기화". */
  lastSuccessFinishedAt: string | null
  /** 이 부분을 실제로 읽은 가장 최근 런이 이 부분에서 실패했다. */
  lastAttemptFailed: boolean
}

function runFailedForPart(run: ChangeDetectionRun, part: BranchSyncPart): boolean {
  if (run.status !== "failed") return false
  const segments = (run.error ?? "").split(" | ").map((segment) => segment.trim()).filter(Boolean)
  // 접두사 없는 오류(런 전체 실패)는 이 부분의 실패로 본다.
  const prefixed = segments.filter((segment) => /^[a-z+]+:/.test(segment))
  if (segments.length === 0 || prefixed.length < segments.length) return true
  return segments.some((segment) => ERROR_PREFIXES[part].some((prefix) => segment.startsWith(prefix)))
}

/** 최근 런(순서 무관)에서 이 부분의 마지막 실제 읽기 상태. running 행은 건너뛴다. */
export function partReadState(runs: readonly ChangeDetectionRun[], part: BranchSyncPart): PartReadState {
  const ordered = runs
    .filter((run) => run.status !== "running" && READ_SOURCES[part].has(run.source ?? ""))
    .slice()
    .sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at))
  let lastAttemptFailed = false
  for (const [index, run] of ordered.entries()) {
    if (runFailedForPart(run, part)) {
      if (index === 0) lastAttemptFailed = true
      continue
    }
    return {
      lastSuccessStartedAt: run.started_at,
      lastSuccessFinishedAt: run.finished_at ?? run.started_at,
      lastAttemptFailed,
    }
  }
  return { lastSuccessStartedAt: null, lastSuccessFinishedAt: null, lastAttemptFailed }
}

export type ChangeDecisionReason =
  | "modified" // modifiedTime 이 기준보다 늦다
  | "no_baseline" // 이 부분을 읽어 성공한 기록이 없다
  | "last_failed" // 가장 최근 실제 읽기가 실패했다
  | "modified_unknown" // modifiedTime 을 모른다
  | "max_age" // 마지막 실제 읽기가 너무 오래됐다
  | "unchanged"

export interface ChangeDecision {
  changed: boolean
  reason: ChangeDecisionReason
}

export function decideSheetChange(input: {
  state: PartReadState
  modifiedAt: string | null
  now: Date
  maxSkipAgeMs?: number
}): ChangeDecision {
  const { state, modifiedAt, now } = input
  if (state.lastAttemptFailed) return { changed: true, reason: "last_failed" }
  const baseline = state.lastSuccessStartedAt ? Date.parse(state.lastSuccessStartedAt) : NaN
  if (!Number.isFinite(baseline)) return { changed: true, reason: "no_baseline" }
  const modified = modifiedAt ? Date.parse(modifiedAt) : NaN
  if (!Number.isFinite(modified)) return { changed: true, reason: "modified_unknown" }
  if (modified > baseline - CHANGE_DETECTION_SKEW_MARGIN_MS) return { changed: true, reason: "modified" }
  if (now.getTime() - baseline > (input.maxSkipAgeMs ?? CHANGE_DETECTION_MAX_SKIP_AGE_MS)) {
    return { changed: true, reason: "max_age" }
  }
  return { changed: false, reason: "unchanged" }
}

/**
 * REV 를 실제로 읽은 런(source all · rev) 중 시작했거나 끝난 지 windowMs 안인 것이 있나 — 시트 push · 장부 "바뀌었으면
 * 새로고침"의 60초 간격 제한. 실패 · 진행 중인 런도 센다(같은 오류로 1분에 여러 번 시트를 두드리지 않게).
 */
export function recentRevReadWithin(runs: readonly ChangeDetectionRun[], now: Date, windowMs: number): ChangeDetectionRun | null {
  const cutoff = now.getTime() - windowMs
  for (const run of runs) {
    if (!READ_SOURCES.rev.has(run.source ?? "")) continue
    const started = Date.parse(run.started_at)
    const finished = run.finished_at ? Date.parse(run.finished_at) : NaN
    if ((Number.isFinite(started) && started >= cutoff) || (Number.isFinite(finished) && finished >= cutoff)) return run
  }
  return null
}
