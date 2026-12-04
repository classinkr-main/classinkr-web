// 매출 탭 속성 칸(A~L) — 머리 해석·속성 쓰기 계획·허용 목록. 순수 모듈(양방향 싱크 P2-2, 2026-12-04).
//
// v2 2행 머리: Account, Branch, Manager, Team, Location, Scale, Importance, Status, Type, Product, First Payment, Remark, Sum.
// 앱이 기존 행에서 고칠 수 있는 속성은 Remark · Importance · Location · Scale · Branch · Type · Product · First Payment 뿐이다.
// Account·Manager·Team 은 행의 정체(누구 행·어느 팀)라 기존 행에서는 바꾸지 않는다(새 행을 끼울 때만 쓴다 — new-row.ts).
// Status(H)·Sum(M)·월 합계는 수식 칸이라 절대 쓰지 않는다. 그 칸에 수식이 들어 있으면(사람이 바꿔 둔 경우) 그 속성도 쓰지 않는다.
//
// 초안 모양(스키마 변경 없음 — DB kind 는 new-row·edit-row 둘뿐): kind "edit-row" + metadata.operation "attribute-edit" +
//   metadata.attributes { remark: "…", importance: "…", … }(바꿀 값 — 빈 글자 = 칸 비우기)
//   sourceSnapshot.attributesBefore { importance: "…", … }(만들 때 본 값 — 쓰기 직전 시트와 같아야 쓴다, 다르면 conflict. 없는 키는 비교 없이 씀)
//   행 찾기: sourceSnapshot.sheetBaseline.rowId(있으면) → 없으면 고객(A) + sourceSheetRow 로 라이브에서 찾는다(apply-service).
// 금액은 장부에 적지 않는다(감사 전용 초안 — 감사 행 + 초안 cancelled, metadata.directResult "written").
// 드롭다운(데이터 확인) 값 목록을 읽을 수 있으면 그 목록 안의 값만 쓴다(attribute_invalid). 못 읽으면 자유 글자로 쓰고 결과에 표시한다.

import { liveCell, liveText, type LiveGrid } from "./plan"

export const ATTRIBUTE_EDIT_OPERATION = "attribute-edit"

export function isAttributeEditDraft(metadata: Record<string, unknown> | null | undefined): boolean {
  return metadata?.operation === ATTRIBUTE_EDIT_OPERATION
}

export const WRITABLE_ATTRIBUTE_KEYS = ["branch", "location", "scale", "importance", "type", "product", "firstPayment", "remark"] as const
export type WritableAttributeKey = (typeof WRITABLE_ATTRIBUTE_KEYS)[number]
export type RowIdentityKey = "account" | "manager" | "team"
export type AttributeKey = WritableAttributeKey | RowIdentityKey

/** 머리 글자(소문자·공백 하나) → 속성. 앞이 v2 이름, 뒤가 옛 이름. */
const HEADER_ALIASES: Record<AttributeKey, readonly string[]> = {
  account: ["account", "customer", "고객", "고객명"],
  branch: ["branch", "지점", "브랜치"],
  manager: ["manager", "owner", "담당", "담당자"],
  team: ["team", "팀"],
  location: ["location", "city", "region", "지역"],
  scale: ["scale", "규모"],
  importance: ["importance", "중요도"],
  type: ["type", "channel", "유형", "구분"],
  product: ["product", "product version", "상품", "제품"],
  firstPayment: ["first payment", "firstpay", "first pay", "첫 결제", "첫결제"],
  remark: ["remark", "note", "비고", "메모"],
}

/** 수식 칸(쓰지 않는다) 머리. */
const FORMULA_HEADERS = new Set(["status", "상태", "sum", "합계"])
const META_REGION_END = 13 // A~M

function norm(v: unknown): string {
  return v == null ? "" : String(v).trim().toLowerCase().replace(/\s+/g, " ")
}

/** 2행 머리에서 속성 → 열(0-based). 속성 영역(A~M)에서 정확 일치로만 찾는다. 못 찾은 속성은 빠진다. */
export function attributeColumns(header: ReadonlyArray<string | number | null>): Partial<Record<AttributeKey, number>> {
  const out: Partial<Record<AttributeKey, number>> = {}
  const used = new Set<number>()
  for (const key of Object.keys(HEADER_ALIASES) as AttributeKey[]) {
    for (const alias of HEADER_ALIASES[key]) {
      const col = header.findIndex((value, index) => index < META_REGION_END && !used.has(index) && norm(value) === alias)
      if (col >= 0) {
        out[key] = col
        used.add(col)
        break
      }
    }
  }
  return out
}

/** 속성 영역의 수식 칸(Status·Sum) 열 — 새 행에서 수식을 복사할 대상. */
export function formulaMetaColumns(header: ReadonlyArray<string | number | null>): number[] {
  const cols: number[] = []
  for (let col = 0; col < Math.min(header.length, META_REGION_END); col += 1) {
    if (FORMULA_HEADERS.has(norm(header[col]))) cols.push(col)
  }
  return cols
}

export function isWritableAttributeKey(v: unknown): v is WritableAttributeKey {
  return typeof v === "string" && (WRITABLE_ATTRIBUTE_KEYS as readonly string[]).includes(v)
}

const MAX_ATTRIBUTE_LENGTH = 500

/** metadata.attributes 판독 — 고칠 수 있는 키·글자 값만. 모르는 키·글자가 아닌 값이 있으면 null(거절). */
export function parseAttributeMap(v: unknown): Partial<Record<WritableAttributeKey, string>> | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null
  const out: Partial<Record<WritableAttributeKey, string>> = {}
  for (const [key, value] of Object.entries(v as Record<string, unknown>)) {
    if (!isWritableAttributeKey(key)) return null
    if (value == null) {
      out[key] = ""
      continue
    }
    if (typeof value !== "string" || value.length > MAX_ATTRIBUTE_LENGTH) return null
    out[key] = value.trim()
  }
  return out
}

/** 데이터 확인(드롭다운) 목록 — 열(0-based) → 허용 값. 목록을 못 읽은 열은 없다(자유 글자로 본다). */
export type DropdownLists = ReadonlyMap<number, readonly string[]>

export interface AttributeCellWrite {
  key: WritableAttributeKey
  col: number
  a1Col: string
  before: string
  after: string
  /** 드롭다운 목록으로 확인했는가(false = 목록을 못 읽어 자유 글자로 씀) */
  validated: boolean
}

export type AttributePlan =
  | { ok: true; writes: AttributeCellWrite[] }
  | { ok: false; code: "conflict" | "formula_cell" | "attribute_invalid" | "attribute_not_writable" }

/**
 * 기존 행 속성 쓰기 계획 — 행은 호출부(plan.ts 행 찾기)가 찾아 rowIndex 로 넘긴다.
 * baseline(만들 때 본 값)과 라이브가 다르면 conflict(라이브가 이미 새 값이면 그 칸은 건너뛴다 — 결과 모름 뒤 재시도).
 */
export function planAttributeWrites(
  live: LiveGrid,
  rowIndex: number,
  attributes: Partial<Record<WritableAttributeKey, string>>,
  baseline: Partial<Record<WritableAttributeKey, string>> | null,
  dropdowns: DropdownLists | null,
  colName: (col: number) => string,
): AttributePlan {
  const cols = attributeColumns(live.header)
  const writes: AttributeCellWrite[] = []
  for (const key of WRITABLE_ATTRIBUTE_KEYS) {
    const after = attributes[key]
    if (after === undefined) continue
    const col = cols[key]
    if (col == null) return { ok: false, code: "attribute_not_writable" }
    const cell = liveCell(live, rowIndex, col)
    if (cell.formula) return { ok: false, code: "formula_cell" }
    const current = liveText(cell)
    if (current === after) continue
    const before = baseline?.[key]
    // 만들 때 본 값이 없으면(화면 미러가 싣지 않는 칸 — Remark·Scale·Branch) 비교하지 않고 쓴다.
    if (before !== undefined && before.trim() !== current) return { ok: false, code: "conflict" }
    const list = dropdowns?.get(col)
    if (list && after !== "" && !list.includes(after)) return { ok: false, code: "attribute_invalid" }
    writes.push({ key, col, a1Col: colName(col), before: current, after, validated: Boolean(list) })
  }
  return { ok: true, writes }
}

/** 칸 하나에 글자(빈 글자면 칸 비우기)를 쓰는 updateCells. */
export function attributeCellRequest(sheetId: number, rowIndex: number, col: number, text: string): unknown {
  return {
    updateCells: {
      range: { sheetId, startRowIndex: rowIndex, endRowIndex: rowIndex + 1, startColumnIndex: col, endColumnIndex: col + 1 },
      rows: [{ values: [text === "" ? {} : { userEnteredValue: { stringValue: text } }] }],
      fields: "userEnteredValue",
    },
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
 * 속성 쓰기 요청만 통과 — 칸 하나짜리 updateCells, 정해진 행 하나, 고칠 수 있는 속성 열(writableCols), 값은 글자(stringValue)
 * 또는 비우기, fields "userEnteredValue". 같은 칸 두 번은 막는다.
 */
export function assertAttributeRequestsAllowed(
  requests: unknown[],
  ctx: { sheetId: number; rowIndex: number; writableCols: ReadonlySet<number> },
): void {
  if (!Array.isArray(requests) || requests.length === 0) notAllowed()
  const seen = new Set<number>()
  for (const request of requests) {
    if (!isPlainObject(request) || !onlyKeys(request, ["updateCells"])) notAllowed()
    const update = request.updateCells
    if (!isPlainObject(update) || !onlyKeys(update, ["range", "rows", "fields"]) || update.fields !== "userEnteredValue") notAllowed()
    const range = update.range
    if (!isPlainObject(range) || !onlyKeys(range, ["sheetId", "startRowIndex", "endRowIndex", "startColumnIndex", "endColumnIndex"])) notAllowed()
    if (range.sheetId !== ctx.sheetId || range.startRowIndex !== ctx.rowIndex || range.endRowIndex !== ctx.rowIndex + 1) notAllowed()
    const col = range.startColumnIndex
    if (typeof col !== "number" || !ctx.writableCols.has(col) || range.endColumnIndex !== col + 1 || seen.has(col)) notAllowed()
    seen.add(col)
    checkTextCell(update.rows)
  }
}

/** rows = [{ values: [ {} | { userEnteredValue: { stringValue } } ] }] 꼴만. */
export function checkTextCell(rows: unknown): void {
  if (!Array.isArray(rows) || rows.length !== 1) notAllowed()
  const row = rows[0]
  if (!isPlainObject(row) || !onlyKeys(row, ["values"]) || !Array.isArray(row.values) || row.values.length !== 1) notAllowed()
  const cell = row.values[0]
  if (!isPlainObject(cell) || !onlyKeys(cell, ["userEnteredValue"])) notAllowed()
  if (cell.userEnteredValue === undefined) return
  const value = cell.userEnteredValue
  if (!isPlainObject(value) || !onlyKeys(value, ["stringValue"]) || typeof value.stringValue !== "string") notAllowed()
  if (value.stringValue.length > MAX_ATTRIBUTE_LENGTH || value.stringValue.startsWith("=")) notAllowed()
}

/** 고칠 수 있는 속성 열 집합(허용 목록 문맥). */
export function writableAttributeCols(header: ReadonlyArray<string | number | null>): Set<number> {
  const cols = attributeColumns(header)
  return new Set(WRITABLE_ATTRIBUTE_KEYS.map((key) => cols[key]).filter((col): col is number => col != null))
}

/** 그 행의 속성 칸 글자(A~L) — 바로 저장 응답 deal.sheetAttributes(미러 칼럼에 없는 Remark·Scale·Branch 포함). */
export function sheetAttributesOf(live: LiveGrid, rowIndex: number): Partial<Record<AttributeKey, string>> {
  const cols = attributeColumns(live.header)
  const out: Partial<Record<AttributeKey, string>> = {}
  for (const [key, col] of Object.entries(cols) as Array<[AttributeKey, number]>) out[key] = liveText(liveCell(live, rowIndex, col))
  return out
}
