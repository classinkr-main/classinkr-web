import { NextRequest, NextResponse } from "next/server"
import { notifyBranchSyncFailureStreaks, notifyBranchSyncImmediateFailures } from "@/lib/branch/sync/failure-alert"
import { hasImmediateSyncFailure } from "@/lib/branch/sync/failure-streak"
import { checkCronAuth } from "@/lib/server/cron-auth"
import { runAll } from "@/lib/branch/sync/run-all"
import { completeBranchSync } from "@/lib/branch/sync/complete"

// 수동 동기화 라우트와 같은 작업(시트 읽기 + 미러 교체 + 재캡처 + 링크 유지보수)이다.
export const maxDuration = 300

export async function GET(req: NextRequest) {
  // 인증은 아래 CRON_SECRET Bearer 하나뿐이다. 예전에 그 앞에 x-vercel-cron 헤더를
  // 필수로 요구하는 게이트가 있었는데, Vercel 이 크론 요청에 실제로 붙이는 건
  // Authorization: Bearer $CRON_SECRET 이지 그 헤더가 아니다 — 그래서 크론 11종이
  // 본문 실행 전에 전부 401 로 잘렸다. 이 라우트만으로도 인과가 두 번 확인된다:
  // 게이트 추가(2026-06-24) 직후 정지 → 게이트 없는 배포(07-02) 에서 매일 부활 →
  // 재추가(07-07) 직후 다시 정지. 되살리지 말 것. (2026-08-28)
  // 비교는 lib/server/cron-auth 의 timing-safe 헬퍼로 한다.
  const authResult = checkCronAuth(req)
  if (authResult !== "ok") {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 })
  }
  // 시트 고정(BRANCH_REV_SHEET_LOCKED_AT) 날짜부터는 runAll 이 REV 를 건너뛰고 DSH·KPI·하드웨어만 읽는다(실행 기록 dsh+hw).
  // 완료 처리는 result.ranSources 로 실제로 돌린 부분의 캐시만 만료한다.
  // 2026-12-04: 15분마다(하루 56번, lib/branch/sync/schedule.ts) 돌므로 바뀐 시트만 읽는다(onlyIfChanged — Drive modifiedTime
  // 비교, lib/branch/sync/change-detection.ts). 그대로면 실행 기록 "unchanged" 만 남기고 캐시도 만료하지 않는다.
  // 겹침은 runAll 의 findActiveSyncRun 이 막는다(수동 버튼 · 시트 push 와 겹쳐도 한쪽은 "이미 진행 중"으로 끝난다).
  const result = await runAll({ trigger: "cron", onlyIfChanged: true })
  const completed = await completeBranchSync(result)
  // 연속 실패 알림은 이 크론에서만 판정한다(수동 재시도마다 판정하면 같은 날 중복 발송). 크론은 하루 여러 번
  // 돌므로 판정 함수가 원천별 "그날 첫 크론 실패"일 때만 알린다(failure-alert.ts).
  // 권한 끊김 · 탭/범위 못 찾음은 첫 실패에 바로, 지문마다 하루 한 번 알린다(notifyBranchSyncImmediateFailures).
  // 알림 경로의 오류가 동기화 응답을 500으로 바꾸지 않게 가둔다.
  let failureAlerts: Awaited<ReturnType<typeof notifyBranchSyncFailureStreaks>> | undefined
  let immediateAlerts: Awaited<ReturnType<typeof notifyBranchSyncImmediateFailures>> | undefined
  if (!result.ok && !result.skipped) {
    try {
      failureAlerts = await notifyBranchSyncFailureStreaks()
    } catch (error) {
      console.error("[cron/sync-branch] failure streak check failed", error)
    }
    if (hasImmediateSyncFailure(result.error)) {
      try {
        immediateAlerts = await notifyBranchSyncImmediateFailures(result.error, { trigger: "cron" })
      } catch (error) {
        console.error("[cron/sync-branch] immediate failure alert failed", error)
      }
    }
  }
  return NextResponse.json({
    ...completed,
    ...(failureAlerts ? { failureAlerts } : {}),
    ...(immediateAlerts?.length ? { immediateAlerts } : {}),
  })
}
