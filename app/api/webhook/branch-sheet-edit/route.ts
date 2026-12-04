import { after, NextRequest, NextResponse } from "next/server"

import { currentRevSheetLock, isRevSheetLockActive } from "@/lib/branch/rev-sheet-lock"
import { completeBranchSync } from "@/lib/branch/sync/complete"
import { notifyBranchSyncImmediateFailures } from "@/lib/branch/sync/failure-alert"
import { hasImmediateSyncFailure } from "@/lib/branch/sync/failure-streak"
import { runAll } from "@/lib/branch/sync/run-all"
import {
  decideSheetPush,
  parseSheetPushBody,
  revSheetGid,
  SHEET_PUSH_DEBOUNCE_MS,
  SHEET_PUSH_MAX_BODY_BYTES,
} from "@/lib/branch/sync/sheet-push"
import { checkSyncWriteAllowed } from "@/lib/branch/sync/write-guard"
import { listRecentSyncRunsFresh } from "@/lib/repositories/branch-sync"
import { checkCronAuth } from "@/lib/server/cron-auth"

// 매출시트 편집 알림(push) — 시트의 설치형 트리거(scripts/apps-script/branch-sheet-push.gs)가 '2. 매출' 수정 뒤 부른다.
// 양방향 싱크 기획 P2-4(2026-12-04). 15분 크론(app/api/cron/sync-branch)은 놓친 것을 채우는 용도로 남는다.
//
// POST /api/webhook/branch-sheet-edit
//   Authorization: Bearer <BRANCH_SHEET_PUSH_TOKEN>  (timing-safe — lib/server/cron-auth 의 checkCronAuth 에 비밀값을 넘겨 쓴다)
//   { spreadsheetId, sheetId(gid), range?, editedAt?, user? }
// 응답
//   503 BRANCH_SHEET_PUSH_TOKEN 또는 GOOGLE_BRANCH_DASHBOARD_SHEET_ID 없음 · 401 토큰 틀림 · 413 본문 큼 · 400 본문 · 스프레드시트 불일치
//   202 { status: "accepted" }   REV 만 동기화를 응답 뒤(after)에 돌린다
//   202 { status: "debounced" }  REV 를 읽은 런이 60초 안에 시작 · 끝났다(진행 중 포함) — 스크립트가 75초 뒤 한 번 더 보낸다
//   202 { status: "ignored" }    '2. 매출' 이 아닌 탭
//   202 { status: "locked" }     시트 고정(BRANCH_REV_SHEET_LOCKED_AT) 중 — REV 를 읽지 않는다
//   202 { status: "skipped" }    운영 밖 환경(쓰기 가드)
// 새 표는 없다 — 간격 제한은 branch_sync_runs(REV 를 읽은 런의 시작 · 끝)와 인스턴스 안 마지막 접수 시각으로 본다.
// user(편집자)는 받기만 하고 기록 · 로그에 남기지 않는다.

export const maxDuration = 300

const RUN_WINDOW = 20

// 같은 인스턴스에 몰려 온 push 를 DB 조회 전에 거른다(여러 인스턴스 사이는 branch_sync_runs 가 거른다).
let lastAcceptedAtMs = 0

function runAfterResponse(task: () => Promise<unknown>) {
  try {
    after(task)
  } catch {
    // 요청 밖(시험 · 스크립트)에서는 after 가 던진다 — 그대로 돌린다.
    void task()
  }
}

async function runPushSync(): Promise<void> {
  try {
    const result = await runAll({ trigger: "push", sources: ["rev"] })
    await completeBranchSync(result, ["rev"])
    if (!result.ok && !result.skipped && hasImmediateSyncFailure(result.error)) {
      await notifyBranchSyncImmediateFailures(result.error, { trigger: "push" })
    }
  } catch (error) {
    console.error("[webhook/branch-sheet-edit] REV sync failed", error instanceof Error ? error.message : String(error))
  }
}

export async function POST(req: NextRequest) {
  const token = process.env.BRANCH_SHEET_PUSH_TOKEN?.trim()
  const dashboardSheetId = process.env.GOOGLE_BRANCH_DASHBOARD_SHEET_ID?.trim()
  if (!token || !dashboardSheetId) {
    return NextResponse.json({ error: "Sheet push is not configured" }, { status: 503 })
  }
  if (checkCronAuth(req, token) !== "ok") {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 })
  }

  const contentLength = Number(req.headers.get("content-length") ?? 0)
  if (Number.isFinite(contentLength) && contentLength > SHEET_PUSH_MAX_BODY_BYTES) {
    return NextResponse.json({ error: "body_too_large" }, { status: 413 })
  }
  const raw = await req.text()
  if (Buffer.byteLength(raw, "utf8") > SHEET_PUSH_MAX_BODY_BYTES) {
    return NextResponse.json({ error: "body_too_large" }, { status: 413 })
  }
  const parsed = parseSheetPushBody(raw)
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
  if (parsed.body.spreadsheetId !== dashboardSheetId) {
    return NextResponse.json({ error: "unknown_spreadsheet" }, { status: 400 })
  }

  const now = new Date()
  const lockActive = isRevSheetLockActive(currentRevSheetLock(now))
  // 다른 탭 · 고정은 DB 를 보지 않고 끝낸다.
  const early = decideSheetPush({ body: parsed.body, revGid: revSheetGid(), lockActive, runs: [], now })
  if (early.action !== "run") return NextResponse.json({ status: early.status }, { status: 202 })

  const guard = checkSyncWriteAllowed()
  if (!guard.allowed) return NextResponse.json({ status: "skipped", reason: guard.outcomeReason }, { status: 202 })

  if (now.getTime() - lastAcceptedAtMs < SHEET_PUSH_DEBOUNCE_MS) {
    return NextResponse.json({ status: "debounced" }, { status: 202 })
  }
  const runs = await listRecentSyncRunsFresh(RUN_WINDOW)
  const decision = decideSheetPush({ body: parsed.body, revGid: revSheetGid(), lockActive, runs, now })
  if (decision.action !== "run") return NextResponse.json({ status: decision.status }, { status: 202 })

  lastAcceptedAtMs = now.getTime()
  runAfterResponse(runPushSync)
  return NextResponse.json({ status: "accepted" }, { status: 202 })
}
