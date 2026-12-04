import "server-only"

// 동기화 뒤 빈 Row ID 칸 채우기(P1-2) — 서버 진입점. 계획·허용 목록은 row-id-fill.ts(순수), 쓰기는 sheets-client.ts.
//
// 호출부: A2 의 lib/branch/sync/run-all.ts — REV 동기화가 성공한 뒤에만, 결과는 경고로만 싣는다(동기화 실패로 치지 않는다).
// 이 함수는 던지지 않는다 — 결과(status)로 돌려준다.
//   disabled  쓰기 모드 꺼짐(BRANCH_REV_SHEET_WRITE_ENABLED·Production·시트 고정) — 시트 호출 0
//   skipped   Row ID 열 없음(no_row_id_column — 사람이 CZ 머리를 먼저 넣는다) · 머리 구조 이상(layout_changed) · 대상 불일치
//   none      채울 행 없음(읽기 2회 — 메타·칸, 쓰기 0)
//   filled    채웠고 되읽어 확인함(mismatchedRows 가 있으면 그 행은 사람이 본다)
//   failed    읽기·쓰기 실패(code: sheet_permission·sheet_locked·sheet_error·outcome_unknown) — 다시 보내지 않는다
// 채운 행은 다음 동기화부터 미러 raw.rowId 에 실린다(그 전까지 그 행 장부 칸은 no_row_id).

import { fiscalYearOfYm } from "@/lib/branch/fiscal"
import { getBusinessDateParts } from "@/lib/business-time"

import { currentSheetWriteMode, REV_WRITE_TARGET } from "./config"
import { assignMissingRevRowIds, rowIdFillContext, verifyRowIdFill, type RowIdFillSkipReason } from "./row-id-fill"
import {
  assertWriteTarget,
  classifyGoogleError,
  classifyGoogleWriteError,
  fillRowIdsAndReadBack,
  readLiveGrid,
} from "./sheets-client"

const LOG_LABEL = "[branch/sheet-writeback/row-id-fill]"

export type FillMissingRevRowIdsResult =
  | { status: "disabled" }
  | { status: "skipped"; reason: RowIdFillSkipReason | "not_allowed" }
  | { status: "none" }
  | { status: "filled"; filled: number; deferred: number; sheetRows: number[]; mismatchedRows: number[] }
  | { status: "failed"; stage: "read" | "write"; code: "sheet_permission" | "sheet_locked" | "sheet_error" | "outcome_unknown" | "not_allowed" }

export async function fillMissingRevRowIds(opts: { signal?: AbortSignal } = {}): Promise<FillMissingRevRowIdsResult> {
  if (currentSheetWriteMode() !== "on") return { status: "disabled" }
  try {
    assertWriteTarget(REV_WRITE_TARGET.spreadsheetId)
  } catch {
    return { status: "skipped", reason: "not_allowed" }
  }

  let live
  try {
    live = await readLiveGrid(REV_WRITE_TARGET.spreadsheetId, opts.signal)
  } catch (e) {
    const code = classifyGoogleError(e) === "sheet_permission" ? "sheet_permission" : "sheet_error"
    console.error(LOG_LABEL, "시트 읽기 실패", e)
    return { status: "failed", stage: "read", code }
  }
  if (live.sheetId !== REV_WRITE_TARGET.sheetId) return { status: "skipped", reason: "not_allowed" }

  const today = getBusinessDateParts().date
  const plan = assignMissingRevRowIds(live, { refFy: fiscalYearOfYm(today) })
  if (!plan.ok || plan.rowIdCol == null) return { status: "skipped", reason: plan.reason ?? "no_row_id_column" }
  if (plan.requests.length === 0) return { status: "none" }

  try {
    const after = await fillRowIdsAndReadBack(
      REV_WRITE_TARGET.spreadsheetId,
      plan.requests,
      rowIdFillContext(live, plan.rowIdCol),
      opts.signal,
      { tabTitle: live.title || undefined },
    )
    const mismatchedRows = verifyRowIdFill(after, plan)
    if (mismatchedRows.length > 0) console.error(LOG_LABEL, "채운 뒤 확인 불일치 — 사람 확인", mismatchedRows)
    return {
      status: "filled",
      filled: plan.assignments.length,
      deferred: plan.deferred,
      sheetRows: plan.assignments.map((item) => item.sheetRow),
      mismatchedRows,
    }
  } catch (e) {
    const code = e instanceof Error && e.message === "not_allowed" ? "not_allowed" : classifyGoogleWriteError(e)
    console.error(LOG_LABEL, "Row ID 채우기 실패", code, e)
    return { status: "failed", stage: "write", code }
  }
}
