// REV 시트 쓰기 결과 코드 → 고정 한국어 문구 — 순수 모듈(클라이언트 겸용).
//
// 코드 목록은 닫혀 있다. 화면(배지·결과 줄·칸 아래 힌트)과 API 응답이 같은 문구를 쓴다.
// 문구에 시트 값·고객명·오류 원문을 섞지 않는다(오류 원문은 감사 표의 error 칸에만).

export const SHEET_WRITE_CODES = [
  "written",
  "already_written",
  "conflict",
  "past_week",
  "week_ambiguous",
  "clear_not_supported",
  "amount_invalid",
  "no_row_id",
  "row_not_found",
  "row_id_duplicate",
  "identity_changed",
  "formula_cell",
  "month_formula_irregular",
  "no_baseline",
  "layout_changed",
  "not_allowed",
  "sheet_permission",
  "sheet_error",
  "outcome_unknown",
  "row_shifted",
  "verify_mismatch",
  "db_apply_failed",
  "new_row_app_only",
  "disabled",
  "month_not_in_sheet",
  "not_applied",
  "row_shifted_unrestored",
  "no_change",
  "active_correction",
  "draft_changed",
  "sheet_locked",
  "row_corrected",
  "confirmed_cell",
  "confirm_in_sheet",
  "not_own_row",
  "attribute_invalid",
  "attribute_not_writable",
] as const

export type SheetWriteCode = (typeof SHEET_WRITE_CODES)[number]

export const SHEET_WRITE_MESSAGES: Record<SheetWriteCode, string> = {
  written: "시트에 반영됨",
  already_written: "이미 시트에 같은 값이 있어 장부만 기록",
  conflict: "시트가 바뀌었습니다 — 새로고침 뒤 다시 입력해 주세요",
  past_week: "지난 달 이전 칸은 시트에서 직접 고쳐 주세요(팀장 확인) · 이번 달은 지난 주도 앱에서 고칠 수 있습니다",
  week_ambiguous: "주차가 여럿인 달 — ⋯에서 주차별로 고쳐 주세요",
  clear_not_supported: "달 전체 삭제는 시트에서 직접 해 주세요",
  amount_invalid: "정수 금액만 쓸 수 있습니다",
  no_row_id: "행 ID 없음 — 관리자가 행 ID 스크립트를 다시 돌려야 합니다",
  row_not_found: "시트에서 이 행을 찾지 못했습니다 — 새로고침해 주세요",
  row_id_duplicate: "같은 행 ID 가 여러 행에 있습니다 — 관리자 확인 필요",
  identity_changed: "시트의 이 행 고객이 바뀌었습니다 — 새로고침해 주세요",
  formula_cell: "수식이 든 칸 — 시트에서 직접 고쳐 주세요",
  month_formula_irregular: "이 달 합계 수식이 다른 칸을 더합니다 — 시트 수식부터 고쳐 주세요",
  no_baseline: "예전 방식으로 만든 초안 — 칸을 다시 입력해 주세요",
  layout_changed: "시트 머리 구조가 바뀌었습니다 — 관리자 확인 필요",
  not_allowed: "허용되지 않은 시트 대상",
  sheet_permission: "시트 쓰기 권한이 없습니다",
  sheet_error: "시트 호출 실패 — 바뀐 것은 없습니다",
  outcome_unknown: "시트 반영 여부 확인 중 — 잠시 뒤 다시 반영을 눌러 주세요",
  row_shifted: "쓰는 사이 시트 행이 움직였습니다 — 되돌렸습니다, 관리자 확인",
  verify_mismatch: "쓴 값이 확인과 다릅니다 — 관리자 확인",
  db_apply_failed: "시트에는 반영됐지만 장부 기록 실패 — 다시 반영을 눌러 주세요",
  new_row_app_only: "새 행은 장부에만 반영됨(시트 쓰기 대상 아님)",
  disabled: "시트 쓰기 꺼짐 — 장부에만 반영됨",
  // target.ts WriteRefusal 의 한 갈래 — 그 달 블록이 시트 머리에 없다(회계연도가 다른 달 등).
  month_not_in_sheet: "이 달은 시트에 없습니다 — 시트에서 직접 고쳐 주세요",
  // 시트에 손대기 전에 멈춘 경우(체크 완료가 아닌 초안·초안 조회 실패·감사 기록 실패·한 번에 50건 초과).
  not_applied: "장부 반영 안 됨 — 시트는 그대로입니다",
  // 쓰는 사이 행·열이 움직였는데 되돌리지 못한 경우(옮겨 온 행에 Row ID 가 없음·원래 칸이 수식이나 글자·되돌리기 호출 실패·
  // 머리 구조가 바뀜). row_shifted("되돌렸습니다")와 나눈다 — 남의 칸에 쓴 값이 남아 있으니 사람이 감사 기록 cells 로 복구한다.
  row_shifted_unrestored: "쓰는 사이 시트 행·열이 움직였고 되돌리지 못했습니다 — 관리자가 감사 기록으로 복구해야 합니다",
  // 시트에서 바뀌는 칸이 없었다(금액·색이 이미 그대로) — 시트에 쓴 것이 없으므로 장부 되돌리기를 막지 않는다.
  no_change: "시트에서 바뀌는 칸이 없어 장부만 기록",
  // 같은 딜·월에 이미 활성 정정 항목이 있다 — 장부 반영이 유일성 제약에 걸릴 것이 확실하므로 시트에 쓰기 전에 멈춘다.
  active_correction: "이 딜·월에 이미 적용된 정정이 있어 시트에 쓰지 않았습니다 — 새로고침 뒤 다시 입력하거나 기존 항목을 먼저 되돌려 주세요",
  // 시트에 쓰는 사이 초안이 고쳐졌다 — 시트에는 고치기 전 초안 값이 남을 수 있고, 장부에는 기록하지 않았다
  // (시트에 쓴 것과 다른 금액을 장부에 남기지 않는다).
  draft_changed: "반영하는 사이 초안이 바뀌어 장부에 기록하지 않았습니다 — 시트에는 바뀌기 전 초안 값이 들어갔을 수 있으니 새로고침 뒤 확인해 주세요",
  // 시트를 다시 읽을 수는 있는데 쓰기를 거부했다(보호된 칸·범위, 서비스계정이 뷰어로 내려감) — 시트 고정 스위치보다 시트를
  // 먼저 잠근 경우. 다시 눌러도 같다 — 관리자가 시트 쓰기를 꺼야(또는 고정 날짜를 넣어야) 장부에만 반영된다.
  sheet_locked: "시트가 잠겨 시트 쓰기를 할 수 없습니다 — 관리자에게 시트 쓰기 끄기를 요청하세요",
  // 같은 시트 행(Row ID)·월에 이미 활성 정정이 있다 — 동기화마다 바뀌는 딜 id 로는 못 막는 겹침(F-04). 겹쳐 적으면 두 정정이
  // 함께 읽힐 수 있어 반영하지 않는다(시트·장부 그대로).
  row_corrected: "이 시트 행·월에 이미 적용된 장부 정정이 있어 반영하지 않았습니다 — 기존 정정을 되돌린 뒤 다시 입력해 주세요",
  // 값이 있고 글자가 빨간(확정) 칸에 닿는 쓰기 — 확정은 시트의 ✓ 로만 생기고 풀린다(T-D4). 앱은 그 칸을 잠근다.
  confirmed_cell: "확정(빨간 글자) 칸은 앱에서 고칠 수 없습니다 — 시트에서 ✓ 를 풀고 고쳐 주세요",
  // 사용자가 확도로 '확정'을 직접 골랐다 — 앱은 빨강을 쓰지 않는다(사용자 결정 1).
  confirm_in_sheet: "확정은 시트에서 ✓ 로만 표시합니다 — 앱에서는 고확도(파랑)·예정(검정)만 고를 수 있습니다",
  // 매니저는 자기 행(시트 Manager 칸)만 고친다(T-D2). 관리자(ADMIN·SUPER_ADMIN)는 전체.
  not_own_row: "본인 담당 행만 고칠 수 있습니다 — 담당 매니저나 관리자에게 요청해 주세요",
  // 속성 칸(드롭다운) 값이 시트의 데이터 확인 목록에 없다(P2-2).
  attribute_invalid: "시트 드롭다운에 없는 값입니다 — 목록에 있는 값을 골라 주세요",
  // 앱이 고칠 수 없는 칸(Account·Manager·Team·Status·Sum) 또는 시트 머리에서 그 속성 칸을 찾지 못했다.
  attribute_not_writable: "이 칸은 앱에서 고칠 수 없습니다 — 시트에서 직접 고쳐 주세요",
}

/**
 * 시트에 쓴 정정의 장부 되돌리기를 막을 때의 문구(라우트 409·큐 버튼 title 이 같은 상수를 쓴다).
 * 판정은 ledger-rules.ts sheetWriteBlocksReverse.
 */
export const SHEET_WRITTEN_REVERSE_MESSAGE =
  "시트에 반영된 항목입니다 — 시트에서 직접 되돌리거나 원래 값으로 다시 입력해 주세요"
// 시트 고정 뒤의 같은 가드 문구는 lib/branch/rev-sheet-lock.ts sheetWrittenReverseLockedMessage(고정 날짜가 문구에 든다).

/**
 * 시트 쓰기 감사 행이 있는 초안(반영을 한 번이라도 시도 — 거절·실패 포함)의 하드 삭제를 막을 때의 문구. 감사 기록은
 * 지우지 않으므로(FK ON DELETE RESTRICT) 그 초안은 취소(cancelled)로 정리한다. DELETE 라우트 409 와 큐 화면이 같은 상수를
 * 쓴다 — 큐는 이 문구로 "레코드 오류"(그 행에만 안내)와 서버 장애(큐 전체 로컬 강등)를 가른다.
 */
export const SHEET_WRITE_HISTORY_DELETE_MESSAGE = "시트 반영 시도 기록이 있는 초안은 삭제할 수 없습니다 — 취소로 정리해 주세요."

export function isSheetWriteCode(v: unknown): v is SheetWriteCode {
  return typeof v === "string" && (SHEET_WRITE_CODES as readonly string[]).includes(v)
}

export function sheetWriteMessage(code: SheetWriteCode): string {
  return SHEET_WRITE_MESSAGES[code]
}
