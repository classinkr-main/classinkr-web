import { NextRequest, NextResponse } from "next/server"
import { checkCronAuth } from "@/lib/server/cron-auth"
import { runInsights } from "@/lib/branch/insights/runner"
import type { TeamScope } from "@/lib/branch/insights/input-builder"
import { getRecentSyncRuns } from "@/lib/repositories/branch-sync"
import { CURRENT_BRANCH_TEAMS } from "@/lib/branch/current-organization"

export const maxDuration = 300

// 팀 하나의 최악 시간(Claude 120s + Gemini 60s) 이하로 남으면 새 팀을 시작하지 않는다.
const WORST_CASE_TEAM_MS = 180_000
const TIME_BUDGET_MS = maxDuration * 1000

const TEAMS: TeamScope[] = ["ALL", ...CURRENT_BRANCH_TEAMS]

const ONE_DAY_MS = 24 * 60 * 60 * 1000
// 최근 실행 목록에서 그날의 branch sync 성공 여부를 확인하기에 넉넉한 창.
const RECENT_RUNS_LOOKBACK = 20
// 시트를 읽은 런(lib/branch/sync/sync-parts.ts syncRunSourceFor). "dsh"·"dsh+hw" 는 시트 고정(lib/branch/rev-sheet-lock.ts)
// 뒤의 런이다 — 같은 스프레드시트의 DSH·KPI 만 읽고 REV 는 12/1 스냅샷 + 장부로 센다(R-09). failure-streak 의
// syncRunCoversSource 는 모르는 값(예: "insights")을 true 로 읽어 게이트가 느슨해지므로 쓰지 않는다.
const SHEET_RUN_SOURCES = new Set(["all", "rev", "dsh", "dsh+hw"])

export async function GET(req: NextRequest) {
  // 인증은 아래 CRON_SECRET Bearer 하나뿐이다 — Vercel 이 크론에 붙이는 건 그 헤더이지
  // x-vercel-cron 이 아니다. 근거는 app/api/cron/sync-branch/route.ts 주석 참조. (2026-08-28)
  // 비교는 lib/server/cron-auth 의 timing-safe 헬퍼로 한다.
  const authResult = checkCronAuth(req)
  if (authResult !== "ok") {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 })
  }

  // 크론 사이의 실행 순서·간격은 플랜(Hobby·Pro)과 무관하게 보장되지 않는다(T11).
  // sync-branch(08:00)와 이 크론(09:30)을 다른 시로 분리해 뒀지만,
  // 그것만으로는 sync-branch가 그날 실제로 "끝났다"는 보장이 안 된다(동기화가 오래 걸리거나
  // 그날 실패한 경우) — 그래서 인사이트를 돌리기 전에 최근 24시간 안에 성공한 branch sync가
  // 있는지 직접 확인하는 자기 방어를 둔다. 크론 순서에 기대지 않는다.
  const recentRuns = await getRecentSyncRuns(RECENT_RUNS_LOOKBACK)
  const cutoff = Date.now() - ONE_DAY_MS
  // 인사이트는 시트(REV·DSH·KPI) 데이터로 만든다 — 시트를 돌린 성공 런(SHEET_RUN_SOURCES)이면 된다.
  // 2026-09-25 전에는 REV 단독 수동 동기화도 "all"로 기록돼 이 게이트를 통과했다. 실행 기록이 실제 원천을
  // 남기게 된 뒤에도 같은 동작을 유지한다(HW 단독 런은 시트를 읽지 않아 인정하지 않는다).
  const hasRecentSuccessfulSync = recentRuns.some(
    (run) =>
      SHEET_RUN_SOURCES.has(run.source) &&
      run.status === "success" &&
      run.finished_at !== null &&
      new Date(run.finished_at).getTime() >= cutoff
  )
  if (!hasRecentSuccessfulSync) {
    console.warn(
      "[cron/sync-branch-insights] skipped — no successful sheet sync (source=all|rev|dsh|dsh+hw) within the last 24h"
    )
    return NextResponse.json({ ok: false, skipped: true, reason: "branch sync not completed today" })
  }

  const results: Record<string, unknown> = {}
  const startedAt = Date.now()
  for (const t of TEAMS) {
    if (TIME_BUDGET_MS - (Date.now() - startedAt) < WORST_CASE_TEAM_MS) {
      console.warn(`[cron/sync-branch-insights] ${t} skipped — time budget exhausted`)
      results[t] = { from: "skipped", error: "time-budget" }
      continue
    }
    const r = await runInsights(t, true)
    results[t] = { from: r.from, error: r.error }
  }
  return NextResponse.json(results)
}
