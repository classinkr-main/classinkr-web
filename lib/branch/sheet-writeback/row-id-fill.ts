// 매출 탭의 빈 Row ID 칸 채우기 — 순수 계획·허용 목록(P1-2, 2026-12-04).
//
// 시트에서 사람이 새 고객 행을 끼우면 그 행에는 숨김 "Row ID" 칸이 비어 있어 앱 쓰기가 no_row_id 로 거절한다.
// REV 동기화 뒤(쓰기 모드가 켜졌을 때) 이 계획으로 고객(A)이 있고 Row ID 칸이 빈 행에만 새 ID 를 쓴다.
//   - Row ID 열은 사람이 만든다(머리 "Row ID" — v2 는 CZ). 열이 없으면 아무것도 하지 않는다(no_row_id_column).
//     열 붙이기·필터 넓히기는 일괄 스크립트(scripts/assign-rev-row-ids.ts) 몫이다.
//   - 머리 구조가 이상하면(layout_changed) 아무것도 하지 않는다.
//   - 이미 글자가 있는 칸(형식 오류·중복 포함)은 건드리지 않는다 — 사람 정리 몫(동기화 경고).
//   - 요청은 칸 하나짜리 updateCells(값 stringValue 만, fields "userEnteredValue")뿐이다.
// 보내기·확인은 row-id-fill-service.ts(서버) → sheets-client.ts fillRowIdsAndReadBack.

import { isRevLayoutError, resolveRevLayout } from "./layout"
import { liveCell, liveRowId, liveText, type LiveGrid } from "./plan"
import { generateRowId, isValidRowId } from "./row-id"

const FIRST_DATA_ROW_INDEX = 2 // 3행
const CUSTOMER_COL = 0
/** 한 번에 채우는 행 상한 — 처음 일괄 부여는 스크립트로 한다(미리보기·필터 넓히기). 동기화 뒤 채우기는 새로 낀 몇 행이 대상이다. */
export const ROW_ID_FILL_MAX = 100

export interface RowIdFillAssignment {
  /** 0-based grid index(= 시트 행 - 1) */
  rowIndex: number
  sheetRow: number
  rowId: string
  /** 그 행 A열 고객(확인용 — 되읽기에서 같은 행인지 본다) */
  customer: string
}

export type RowIdFillSkipReason = "layout_changed" | "no_row_id_column"

export interface RowIdFillPlan {
  /** false 면 아무것도 보내지 않는다(reason). 채울 행이 없어도 ok:true · requests [] */
  ok: boolean
  reason?: RowIdFillSkipReason
  sheetId: number
  rowIdCol: number | null
  assignments: RowIdFillAssignment[]
  /** 상한(ROW_ID_FILL_MAX)을 넘어 이번에 채우지 않은 행 수 — 다음 동기화가 이어서 채운다. */
  deferred: number
  /** Sheets batchUpdate 요청(칸 하나짜리 updateCells) — assertRowIdFillRequestsAllowed 를 통과하는 꼴 */
  requests: unknown[]
}

export interface RowIdFillContext {
  sheetId: number
  rowIdCol: number
  /** 쓸 수 있는 행(grid index) — 고객이 있고 Row ID 칸이 빈 행. 계획이 아니라 읽은 그리드에서 따로 센다. */
  fillableRows: ReadonlySet<number>
}

function fillRequest(sheetId: number, rowIndex: number, rowIdCol: number, rowId: string): unknown {
  return {
    updateCells: {
      range: { sheetId, startRowIndex: rowIndex, endRowIndex: rowIndex + 1, startColumnIndex: rowIdCol, endColumnIndex: rowIdCol + 1 },
      rows: [{ values: [{ userEnteredValue: { stringValue: rowId } }] }],
      fields: "userEnteredValue",
    },
  }
}

/** 읽은 그리드에서 채울 수 있는 행(고객 있음 · Row ID 칸 비었음)을 다시 센다 — 허용 목록 문맥. */
export function rowIdFillContext(grid: LiveGrid, rowIdCol: number): RowIdFillContext {
  const fillableRows = new Set<number>()
  for (let rowIndex = FIRST_DATA_ROW_INDEX; rowIndex < grid.rows.length; rowIndex += 1) {
    if (!liveText(liveCell(grid, rowIndex, CUSTOMER_COL))) continue
    if (liveRowId(grid, rowIndex, rowIdCol)) continue
    fillableRows.add(rowIndex)
  }
  return { sheetId: grid.sheetId, rowIdCol, fillableRows }
}

/**
 * 고객(A)이 있는데 Row ID 가 빈 행에 새 ID 를 주는 updateCells 요청. 시트에 보내지 않는다(순수).
 * A2 run-all 은 REV 동기화가 성공하고 쓰기 모드가 켜졌을 때 row-id-fill-service.ts fillMissingRevRowIds 를 부른다
 * (그 함수가 이 계획을 만들고 sheets-client 로 보낸 뒤 되읽어 확인한다).
 */
export function assignMissingRevRowIds(
  grid: LiveGrid,
  opts: { refFy: number; rand?: (n: number) => Uint8Array; max?: number },
): RowIdFillPlan {
  const base: RowIdFillPlan = { ok: false, sheetId: grid.sheetId, rowIdCol: null, assignments: [], deferred: 0, requests: [] }
  const layout = resolveRevLayout(grid.header, opts.refFy)
  if (isRevLayoutError(layout)) return { ...base, reason: "layout_changed" }
  if (layout.rowIdCol == null) return { ...base, reason: "no_row_id_column" }
  const rowIdCol = layout.rowIdCol

  // 새 ID 는 열에 이미 있는 글자(형식 오류 포함)와도 겹치지 않게 뽑는다.
  const existing = new Set<string>()
  for (let rowIndex = FIRST_DATA_ROW_INDEX; rowIndex < grid.rows.length; rowIndex += 1) {
    const id = liveRowId(grid, rowIndex, rowIdCol)
    if (id) existing.add(id)
  }

  const context = rowIdFillContext(grid, rowIdCol)
  const max = opts.max ?? ROW_ID_FILL_MAX
  const assignments: RowIdFillAssignment[] = []
  let deferred = 0
  for (const rowIndex of [...context.fillableRows].sort((a, b) => a - b)) {
    if (assignments.length >= max) {
      deferred += 1
      continue
    }
    const rowId = generateRowId(existing, opts.rand)
    existing.add(rowId)
    assignments.push({ rowIndex, sheetRow: rowIndex + 1, rowId, customer: liveText(liveCell(grid, rowIndex, CUSTOMER_COL)) })
  }
  return {
    ok: true,
    sheetId: grid.sheetId,
    rowIdCol,
    assignments,
    deferred,
    requests: assignments.map((item) => fillRequest(grid.sheetId, item.rowIndex, rowIdCol, item.rowId)),
  }
}

function notAllowed(): never {
  throw new Error("not_allowed")
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v)
}

function onlyKeys(v: Record<string, unknown>, keys: string[]): boolean {
  return Object.keys(v).every((key) => keys.includes(key))
}

/**
 * 빈 Row ID 칸 채우기 요청만 통과시킨다 — 칸 하나짜리 updateCells, Row ID 열, 채울 수 있는 행(고객 있음 · 칸 비었음),
 * 값은 형식 맞는 행 ID(stringValue), fields "userEnteredValue". 같은 칸 두 번·같은 ID 두 번도 막는다.
 */
export function assertRowIdFillRequestsAllowed(requests: unknown[], ctx: RowIdFillContext): void {
  if (!Array.isArray(requests) || requests.length === 0) notAllowed()
  const rows = new Set<number>()
  const ids = new Set<string>()
  for (const request of requests) {
    if (!isPlainObject(request) || !onlyKeys(request, ["updateCells"])) notAllowed()
    const update = request.updateCells
    if (!isPlainObject(update) || !onlyKeys(update, ["range", "rows", "fields"])) notAllowed()
    if (update.fields !== "userEnteredValue") notAllowed()
    const range = update.range
    if (!isPlainObject(range) || !onlyKeys(range, ["sheetId", "startRowIndex", "endRowIndex", "startColumnIndex", "endColumnIndex"])) notAllowed()
    if (range.sheetId !== ctx.sheetId) notAllowed()
    const rowIndex = range.startRowIndex
    if (typeof rowIndex !== "number" || !Number.isSafeInteger(rowIndex) || range.endRowIndex !== rowIndex + 1) notAllowed()
    if (range.startColumnIndex !== ctx.rowIdCol || range.endColumnIndex !== ctx.rowIdCol + 1) notAllowed()
    if (!ctx.fillableRows.has(rowIndex) || rows.has(rowIndex)) notAllowed()
    rows.add(rowIndex)
    const data = update.rows
    if (!Array.isArray(data) || data.length !== 1) notAllowed()
    const row = data[0]
    if (!isPlainObject(row) || !onlyKeys(row, ["values"]) || !Array.isArray(row.values) || row.values.length !== 1) notAllowed()
    const cell = row.values[0]
    if (!isPlainObject(cell) || !onlyKeys(cell, ["userEnteredValue"])) notAllowed()
    const value = cell.userEnteredValue
    if (!isPlainObject(value) || !onlyKeys(value, ["stringValue"])) notAllowed()
    const text = value.stringValue
    if (!isValidRowId(text) || ids.has(text)) notAllowed()
    ids.add(text)
  }
}

/** 되읽은 그리드로 확인 — 채운 행이 같은 고객 · 같은 ID 인지. 다르면 그 행 번호(1-based) 목록. */
export function verifyRowIdFill(after: LiveGrid, plan: RowIdFillPlan): number[] {
  if (plan.rowIdCol == null) return []
  const problems: number[] = []
  for (const item of plan.assignments) {
    const id = liveRowId(after, item.rowIndex, plan.rowIdCol)
    const customer = liveText(liveCell(after, item.rowIndex, CUSTOMER_COL))
    if (id !== item.rowId || customer !== item.customer) problems.push(item.sheetRow)
  }
  return problems
}
