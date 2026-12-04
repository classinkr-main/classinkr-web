import { NextRequest, NextResponse } from "next/server"
import { BRANCH_READ_ADMIN_API_ROLES, verifyAdmin } from "@/lib/admin-auth"
import { refreshRevIfChanged } from "@/lib/branch/sync/rev-refresh"

// 장부 화면 "시트가 바뀌었으면 REV 만 다시 읽기"(2026-12-04, 양방향 싱크 기획 P0-4 · W-3).
//
// ── 계약(화면이 부른다) ─────────────────────────────────────────────────────────────────
// POST /api/admin/branch/sync/rev-if-changed   본문 없음(무시한다)
//   부르는 때: 장부(/admin/branch/ledger)를 열 때 한 번 + 창에 다시 돌아올 때(window focus). 주기 폴링은 하지 않는다 —
//   크론이 15분마다 돌고(lib/branch/sync/schedule.ts), 서버가 60초에 한 번만 실제로 읽는다.
//   인증: 관리자 세션 + 같은 출처(verifyAdmin). 역할은 장부를 읽을 수 있는 BRANCH_READ_ADMIN_API_ROLES — 시트를 읽기만 하고
//   (바뀌었을 때만, 60초 간격) 수동 동기화 버튼처럼 사람이 고르는 원천 · 스냅샷 다시 읽기는 없다. 401 · 403 은 조용히 무시한다.
// 200 { ran, reason, sheetModifiedAt, lastSyncedAt, error? }
//   ran            이번 요청이 시트를 실제로 읽었나
//   reason
//     "unchanged"  시트가 마지막 REV 읽기 뒤 바뀌지 않았다 — 화면은 그대로 둔다(DB 쓰기 · 실행 기록 없음, 보통 1초 안)
//     "synced"     REV 를 다시 읽어 미러 · 캐시를 바꿨다 — 화면은 장부 데이터를 다시 불러온다
//     "locked"     시트 고정(BRANCH_REV_SHEET_LOCKED_AT) 중이거나 운영 밖 환경 — 읽지 않는다. 화면은 아무것도 안 한다
//     "busy"       다른 동기화가 도는 중이거나 60초 안에 REV 를 읽었다 — 다음 focus 때 다시 부르면 된다(재시도 루프 금지)
//     "failed"     읽다가 실패했다(error 에 사유). 화면은 이전 데이터를 그대로 두고 상태 줄로 알린다
//   sheetModifiedAt  시트 Drive 수정 시각(ISO) · 모르면 null
//   lastSyncedAt     REV 를 실제로 읽어 성공한 마지막 시각(ISO) · synced 면 방금 · 기록 없으면 null
// 같은 화면에서 겹쳐 부르지 않게(요청 중이면 건너뛰기) 하는 것은 화면 몫이다. 서버는 겹쳐도 한 번만 읽는다(잠금 + 60초).

export const maxDuration = 300

export async function POST(req: NextRequest) {
  const err = await verifyAdmin(req, BRANCH_READ_ADMIN_API_ROLES)
  if (err) return err
  try {
    return NextResponse.json(await refreshRevIfChanged())
  } catch (error) {
    // 실행 기록 조회 실패 등 — 계약 모양으로 돌려준다(화면이 한 갈래로 읽게).
    console.error("[admin/branch/sync/rev-if-changed] failed", error)
    return NextResponse.json(
      { ran: false, reason: "failed", sheetModifiedAt: null, lastSyncedAt: null, error: "동기화 상태를 확인하지 못했습니다." },
      { status: 500 },
    )
  }
}
