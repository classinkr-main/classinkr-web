// 새 고객 행을 매출 탭에 끼우는 계획·허용 목록·확인 — 순수 모듈(양방향 싱크 P2-1, 2026-12-04).
//
// 장부의 new-row 초안(쓰기 모드 켜짐)은 장부에만 남기지 않고 시트에 행을 끼운다 — "시트에 없는 매출이 앱에만" 생기지 않게(G-6).
//   위치: 시트 Manager 칸이 초안 담당과 같은 마지막 행 바로 아래. 없으면 마지막 고객 행 다음. 고객 행이 하나도 없으면 3행.
//   쓰는 칸: Account(고객) · Manager · Team · 초안 metadata.attributes 의 속성(Branch·Location·Scale·Importance·Type·Product·
//     First Payment·Remark — 값이 있는 것만) · 그 달 주차 금액(파랑·검정, target.ts 규칙 — 빈 행 기준) · 숨김 Row ID.
//   쓰지 않는 칸: Status(H)·Sum(M)·월 합계(수식). 행을 끼우면 행별 수식이 따라오지 않으므로 바로 위 행(기준 행)에 수식이 있는
//     그 열만 copyPaste PASTE_FORMULA 로 한 칸씩 복사한다(상대 참조가 새 행으로 옮겨진다). 기준 행에 수식이 없으면 그 열은 비워 둔다.
//   Row ID: 초안 id 에서 정해지는 값(rowIdForDraft) — 결과 모름 뒤 다시 반영하면 이미 끼운 행을 그 ID 로 찾아 두 번 끼우지 않는다.
// 확인은 되읽은 그리드에서 그 Row ID 행을 찾아(행 번호가 아니라) 고객·담당·주차 값·색·(복사한 경우) 월 합계를 본다.

import { colToA1, isRevLayoutError, resolveRevLayout, type RevLayout, type RevMonthBlock } from "./layout"
import { attributeColumns, checkTextCell, formulaMetaColumns, parseAttributeMap, WRITABLE_ATTRIBUTE_KEYS } from "./attributes"
import { parseDraftConfidence, weekColorOf } from "./colors"
import type { SheetWriteCode } from "./messages"
import { isOwnManager } from "./ownership"
import {
  draftFirstPayment,
  draftWeekly,
  draftWeeklyConfidence,
  draftWeeklyConfidenceTouched,
  draftWeekToken,
  liveCell,
  liveRowId,
  liveText,
  type DraftForWrite,
  type LiveGrid,
  type PlannedCell,
} from "./plan"
import { assertRequestsAllowed, buildCellUpdateRequest } from "./requests"
import { isValidRowId } from "./row-id"
import { planWeekWrites } from "./target"

const FIRST_DATA_ROW_INDEX = 2 // 3행
const SHEET_CURRENCY = "CNY"
const CROCKFORD = "0123456789abcdefghjkmnpqrstvwxyz"
const SUM_TOLERANCE = 1e-6

/** 32비트 FNV-1a(시작값을 바꿔 두 갈래) — uuid 가 아닌 id 도 고르게 흩는다. */
function fnv1a(text: string, seed: number): string {
  let hash = seed >>> 0
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, "0")
}

/**
 * 초안 id → 행 ID(row-id.ts 형식 r_ + Crockford base32 12자 = 60비트). 같은 초안은 늘 같은 ID — 결과 모름 뒤 다시 반영해도
 * 이미 끼운 행을 찾는다. uuid 면 앞 60비트를, 아니면 id 글자의 해시 60비트를 쓴다.
 */
export function rowIdForDraft(draftId: string): string {
  const uuidHex = draftId.replace(/[^0-9a-f]/gi, "").toLowerCase()
  const source = uuidHex.length >= 32 ? uuidHex : `${fnv1a(draftId, 0x811c9dc5)}${fnv1a(draftId, 0x050c5d1f)}`
  const hex = source.padEnd(15, "0").slice(0, 15)
  let body = ""
  for (let index = 0; index < 12; index += 1) {
    const bitOffset = index * 5
    const nibble = Math.floor(bitOffset / 4)
    const shift = bitOffset % 4
    const chunk = parseInt(hex.slice(nibble, nibble + 2).padEnd(2, "0"), 16) // 8비트 창
    body += CROCKFORD[(chunk >> (3 - shift)) & 31]
  }
  return `r_${body}`
}

export interface NewRowAttributeCell {
  key: string
  col: number
  text: string
}

export type NewRowPlan =
  | { draftId: string; action: "refuse"; code: SheetWriteCode }
  | { draftId: string; action: "already"; rowIndex: number; rowId: string }
  | {
      draftId: string
      action: "insert"
      /** 끼우는 자리(0-based grid index = 시트 행 - 1) */
      rowIndex: number
      rowId: string
      /** 수식을 복사하는 기준 행(바로 위 고객 행) — 없으면 null */
      anchorRowIndex: number | null
      /** 기준 행에서 복사하는 수식 열 */
      formulaCols: number[]
      attributeCells: NewRowAttributeCell[]
      /** 주차 금액 칸(감사 행 cells) */
      cells: PlannedCell[]
      block: RevMonthBlock
      requests: unknown[]
    }

export interface NewRowContext {
  sheetId: number
  rowIndex: number
  anchorRowIndex: number | null
  layout: RevLayout
  /** 글자를 쓸 수 있는 열(Account·Manager·Team·고칠 수 있는 속성·Row ID) */
  textCols: ReadonlySet<number>
  rowIdCol: number
  formulaCols: ReadonlySet<number>
}

function lastDataRowIndex(live: LiveGrid): number {
  let last = -1
  for (let rowIndex = FIRST_DATA_ROW_INDEX; rowIndex < live.rows.length; rowIndex += 1) {
    if (liveText(liveCell(live, rowIndex, 0))) last = rowIndex
  }
  return last
}

function insertPosition(live: LiveGrid, managerCol: number | undefined, manager: string): number {
  if (managerCol != null && manager.trim()) {
    let lastOwn = -1
    for (let rowIndex = FIRST_DATA_ROW_INDEX; rowIndex < live.rows.length; rowIndex += 1) {
      if (!liveText(liveCell(live, rowIndex, 0))) continue
      if (isOwnManager(liveText(liveCell(live, rowIndex, managerCol)), manager)) lastOwn = rowIndex
    }
    if (lastOwn >= 0) return lastOwn + 1
  }
  const last = lastDataRowIndex(live)
  return last >= FIRST_DATA_ROW_INDEX ? last + 1 : FIRST_DATA_ROW_INDEX
}

function textRequest(sheetId: number, rowIndex: number, col: number, text: string): unknown {
  return {
    updateCells: {
      range: { sheetId, startRowIndex: rowIndex, endRowIndex: rowIndex + 1, startColumnIndex: col, endColumnIndex: col + 1 },
      rows: [{ values: [{ userEnteredValue: { stringValue: text } }] }],
      fields: "userEnteredValue",
    },
  }
}

function copyFormulaRequest(sheetId: number, fromRow: number, toRow: number, col: number): unknown {
  return {
    copyPaste: {
      source: { sheetId, startRowIndex: fromRow, endRowIndex: fromRow + 1, startColumnIndex: col, endColumnIndex: col + 1 },
      destination: { sheetId, startRowIndex: toRow, endRowIndex: toRow + 1, startColumnIndex: col, endColumnIndex: col + 1 },
      pasteType: "PASTE_FORMULA",
      pasteOrientation: "NORMAL",
    },
  }
}

export function planNewRowInsert(
  live: LiveGrid,
  draft: DraftForWrite,
  opts: { today: string; refFy: number; ownerManager?: string | null; sheetId: number },
): NewRowPlan {
  const refuse = (code: SheetWriteCode): NewRowPlan => ({ draftId: draft.id, action: "refuse", code })
  if (live.sheetId !== opts.sheetId) return refuse("not_allowed")
  const resolved = resolveRevLayout(live.header, opts.refFy)
  if (isRevLayoutError(resolved)) return refuse("layout_changed")
  const layout = resolved
  if (layout.rowIdCol == null) return refuse("no_row_id")
  const rowIdCol = layout.rowIdCol

  const customer = draft.customer.trim()
  const manager = (draft.manager ?? "").trim()
  if (!customer) return refuse("amount_invalid")
  if (opts.ownerManager != null && !isOwnManager(manager, opts.ownerManager)) return refuse("not_own_row")

  // 결과 모름 뒤 다시 반영: 이미 끼운 행이면 그 행을 확인만 한다.
  const rowId = rowIdForDraft(draft.id)
  const existing: number[] = []
  for (let rowIndex = FIRST_DATA_ROW_INDEX; rowIndex < live.rows.length; rowIndex += 1) {
    if (liveRowId(live, rowIndex, rowIdCol) === rowId) existing.push(rowIndex)
  }
  if (existing.length > 1) return refuse("row_id_duplicate")
  if (existing.length === 1) {
    if (liveText(liveCell(live, existing[0], 0)) !== customer) return refuse("row_id_duplicate")
    return { draftId: draft.id, action: "already", rowIndex: existing[0], rowId }
  }

  const block = layout.monthBlocks.find((candidate) => candidate.ym === draft.month)
  if (!block) return refuse("month_not_in_sheet")
  if (!Number.isFinite(draft.amount) || draft.currency !== SHEET_CURRENCY) return refuse("amount_invalid")

  const confidence = parseDraftConfidence(draft.metadata.confidence) ?? "expected"
  const planned = planWeekWrites({
    month: draft.month,
    baselineWeeks: block.weekCols.map(() => ({ value: 0, color: "k" as const })),
    draftAmount: draft.amount,
    draftWeekly: draftWeekly(draft.metadata),
    draftConfidence: confidence,
    draftWeeklyConfidence: draftWeeklyConfidence(draft.metadata),
    confidenceTouched: draft.metadata.confidenceTouched === true,
    draftWeeklyConfidenceTouched: draftWeeklyConfidenceTouched(draft.metadata),
    firstPayment: draftFirstPayment(draft),
    today: opts.today,
    draftWeek: draftWeekToken(draft.metadata),
  })
  if (!planned.ok) return refuse(planned.refusal)
  if (planned.writes.length === 0) return refuse("amount_invalid")

  const cols = attributeColumns(live.header)
  const attributes = draft.metadata.attributes == null ? {} : parseAttributeMap(draft.metadata.attributes)
  if (!attributes) return refuse("attribute_invalid")
  const attributeCells: NewRowAttributeCell[] = []
  const pushText = (key: string, col: number | undefined, text: string | null | undefined) => {
    const value = (text ?? "").trim()
    if (col == null || !value) return
    attributeCells.push({ key, col, text: value })
  }
  pushText("account", cols.account ?? 0, customer)
  pushText("manager", cols.manager, manager)
  pushText("team", cols.team, draft.team)
  for (const key of WRITABLE_ATTRIBUTE_KEYS) pushText(key, cols[key], attributes[key])
  if (cols.account == null) return refuse("layout_changed")

  const rowIndex = insertPosition(live, cols.manager, manager)
  const anchorRowIndex = rowIndex - 1 >= FIRST_DATA_ROW_INDEX && liveText(liveCell(live, rowIndex - 1, 0)) ? rowIndex - 1 : null
  const candidateFormulaCols = [...formulaMetaColumns(live.header), ...layout.monthBlocks.map((monthBlock) => monthBlock.totalCol)]
  const formulaCols = anchorRowIndex == null
    ? []
    : candidateFormulaCols.filter((col) => Boolean(liveCell(live, anchorRowIndex, col).formula))

  // 새 행은 빈 칸이라 주차 값에는 늘 색을 싣는다(target.ts 가 빈 칸 쓰기에 색을 준다).
  const cells: PlannedCell[] = planned.writes.map((write) => {
    const col = block.weekCols[write.weekIndex]
    return {
      a1: `${colToA1(col)}${rowIndex + 1}`,
      row: rowIndex,
      col,
      before: { value: null, color: "k" },
      after: { value: write.value, color: write.color ?? "k" },
      writeValue: true,
      writeColor: true,
    }
  })

  const sheetId = opts.sheetId
  const requests: unknown[] = [
    { insertDimension: { range: { sheetId, dimension: "ROWS", startIndex: rowIndex, endIndex: rowIndex + 1 }, inheritFromBefore: anchorRowIndex != null } },
    ...formulaCols.map((col) => copyFormulaRequest(sheetId, rowIndex - 1, rowIndex, col)),
    ...attributeCells.map((cell) => textRequest(sheetId, rowIndex, cell.col, cell.text)),
    textRequest(sheetId, rowIndex, rowIdCol, rowId),
    ...cells.map((cell) =>
      buildCellUpdateRequest(
        { row: cell.row, col: cell.col, value: cell.after.value, color: cell.after.color, writeValue: true, writeColor: true },
        sheetId,
      ),
    ),
  ]
  return { draftId: draft.id, action: "insert", rowIndex, rowId, anchorRowIndex, formulaCols, attributeCells, cells, block, requests }
}

/** 허용 목록 문맥 — 계획이 아니라 읽은 머리에서 다시 센다(쓸 수 있는 글자 열·수식 열). */
export function newRowContext(live: LiveGrid, layout: RevLayout, plan: Extract<NewRowPlan, { action: "insert" }>, sheetId: number): NewRowContext {
  const cols = attributeColumns(live.header)
  const textCols = new Set<number>()
  for (const key of ["account", "manager", "team", ...WRITABLE_ATTRIBUTE_KEYS] as const) {
    const col = cols[key]
    if (col != null) textCols.add(col)
  }
  const formulaCols = new Set([...formulaMetaColumns(live.header), ...layout.monthBlocks.map((block) => block.totalCol)])
  return { sheetId, rowIndex: plan.rowIndex, anchorRowIndex: plan.anchorRowIndex, layout, textCols, rowIdCol: layout.rowIdCol as number, formulaCols }
}

function notAllowed(): never {
  throw new Error("not_allowed")
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v)
}

function sameRange(v: unknown, sheetId: number, row: number, col: number): boolean {
  if (!isPlainObject(v)) return false
  const keys = Object.keys(v).sort().join(",")
  return (
    keys === "endColumnIndex,endRowIndex,sheetId,startColumnIndex,startRowIndex" &&
    v.sheetId === sheetId && v.startRowIndex === row && v.endRowIndex === row + 1 && v.startColumnIndex === col && v.endColumnIndex === col + 1
  )
}

/**
 * 새 행 끼우기 요청만 통과 — 맨 앞 insertDimension(ROWS 한 줄, 3행부터) 한 번, 그 행에만:
 *   copyPaste PASTE_FORMULA(바로 위 기준 행 → 새 행, 수식 열 한 칸씩), 글자 칸(Account·Manager·Team·속성·Row ID — stringValue,
 *   Row ID 는 형식 맞는 ID), 주차 칸(assertRequestsAllowed 와 같은 규칙 — 값+색, 빨강 금지).
 */
export function assertNewRowRequestsAllowed(requests: unknown[], ctx: NewRowContext): void {
  if (!Array.isArray(requests) || requests.length < 2) notAllowed()
  const [first, ...rest] = requests
  if (!isPlainObject(first) || Object.keys(first).join() !== "insertDimension") notAllowed()
  const insert = first.insertDimension
  if (!isPlainObject(insert) || Object.keys(insert).sort().join() !== "inheritFromBefore,range" || typeof insert.inheritFromBefore !== "boolean") notAllowed()
  const range = insert.range
  if (
    !isPlainObject(range) || Object.keys(range).sort().join() !== "dimension,endIndex,sheetId,startIndex" ||
    range.sheetId !== ctx.sheetId || range.dimension !== "ROWS" || range.startIndex !== ctx.rowIndex || range.endIndex !== ctx.rowIndex + 1 ||
    ctx.rowIndex < FIRST_DATA_ROW_INDEX
  ) {
    notAllowed()
  }
  const touched = new Set<number>()
  let rowIdWritten = false
  for (const request of rest) {
    if (!isPlainObject(request) || Object.keys(request).length !== 1) notAllowed()
    if (request.copyPaste !== undefined) {
      const paste = request.copyPaste
      if (!isPlainObject(paste) || Object.keys(paste).sort().join() !== "destination,pasteOrientation,pasteType,source") notAllowed()
      if (paste.pasteType !== "PASTE_FORMULA" || paste.pasteOrientation !== "NORMAL" || ctx.anchorRowIndex == null) notAllowed()
      const col = (paste.destination as Record<string, unknown> | undefined)?.startColumnIndex
      if (typeof col !== "number" || !ctx.formulaCols.has(col) || touched.has(col)) notAllowed()
      if (!sameRange(paste.source, ctx.sheetId, ctx.anchorRowIndex, col) || !sameRange(paste.destination, ctx.sheetId, ctx.rowIndex, col)) notAllowed()
      touched.add(col)
      continue
    }
    const update = request.updateCells
    if (!isPlainObject(update)) notAllowed()
    const cellRange = update.range as Record<string, unknown> | undefined
    const col = cellRange?.startColumnIndex
    if (typeof col !== "number" || touched.has(col) || !sameRange(cellRange, ctx.sheetId, ctx.rowIndex, col)) notAllowed()
    touched.add(col)
    if (col === ctx.rowIdCol || ctx.textCols.has(col)) {
      if (Object.keys(update).sort().join() !== "fields,range,rows" || update.fields !== "userEnteredValue") notAllowed()
      checkTextCell(update.rows)
      const text = ((update.rows as Array<{ values: Array<{ userEnteredValue?: { stringValue?: string } }> }>)[0].values[0].userEnteredValue?.stringValue) ?? ""
      if (col === ctx.rowIdCol) {
        if (!isValidRowId(text)) notAllowed()
        rowIdWritten = true
      }
      continue
    }
    // 주차 칸 — 기존 주차 쓰기 허용 목록(열·fields·값·빨강 금지)을 그대로 거친다.
    assertRequestsAllowed([request], ctx.layout, ctx.sheetId)
  }
  if (!rowIdWritten) notAllowed()
}

/** 되읽은 그리드에서 Row ID 로 새 행을 찾아 확인. 문제가 없으면 그 행 index, 있으면 null. */
export function verifyNewRow(after: LiveGrid, plan: Extract<NewRowPlan, { action: "insert" }>, layout: RevLayout): number | null {
  if (layout.rowIdCol == null) return null
  const found: number[] = []
  for (let rowIndex = FIRST_DATA_ROW_INDEX; rowIndex < after.rows.length; rowIndex += 1) {
    if (liveRowId(after, rowIndex, layout.rowIdCol) === plan.rowId) found.push(rowIndex)
  }
  if (found.length !== 1) return null
  const rowIndex = found[0]
  for (const cell of plan.attributeCells) {
    if (liveText(liveCell(after, rowIndex, cell.col)) !== cell.text) return null
  }
  for (const cell of plan.cells) {
    const live = liveCell(after, rowIndex, cell.col)
    if (live.value !== cell.after.value || weekColorOf(live.fg) !== cell.after.color) return null
  }
  if (plan.formulaCols.includes(plan.block.totalCol)) {
    const total = liveCell(after, rowIndex, plan.block.totalCol).value
    const weekSum = plan.block.weekCols.reduce((sum, col) => sum + (liveCell(after, rowIndex, col).value ?? 0), 0)
    if (total == null || Math.abs(total - weekSum) > SUM_TOLERANCE) return null
  }
  return rowIndex
}
