import "server-only"

// '2. 매출'(옛 '2. REV') 쓰기 전용 Sheets 호출 — 저장소에서 이 시트에 쓰는 유일한 런타임 경로.
//
// 인증은 lib/google.ts 의 공용 서비스계정 클라이언트(sheets 지연 프록시)를 그대로 쓴다(새 인증 없음).
// 호출마다 REV_WRITE_TIMEOUT_MS 마감이 걸리고 재시도하지 않는다 — googleapis 는 기본으로 재시도를 켜므로
// retry:false 를 명시한다. 쓰기는 보내기 직전에 대상(spreadsheetId·env·sheetId)과 요청 허용 목록을
// 다시 검사하고, 통과하지 못하면 Error("not_allowed") 로 던진다(아무것도 보내지 않음).
//
// 탭은 gid(REV_WRITE_TARGET.sheetId)로 찾는다 — 이름은 resolveRevTabTitle 이 라이브 시트에서 읽는다(v2 개명 대응).
// gid → 탭 판정은 A1 의 lib/branch/sheet-tabs.ts resolveBranchTab 을 쓴다. 메타 호출만 쓰기 경로 규칙(8초 마감·재시도 없음)으로 따로 한다.

import type { sheets_v4 } from "googleapis"

import { envSheetId, toFormattedCell, type FormattedCell } from "@/lib/branch/google-sheets"
import { a1Range, isBranchSheetTabMissingError, resolveBranchTab, toSheetTabMetas, type ResolvedBranchTab } from "@/lib/branch/sheet-tabs"
import { sheets } from "@/lib/google"

import { REV_WRITE_TARGET, REV_WRITE_TIMEOUT_MS, revWriteReadRange } from "./config"
import type { RevLayout } from "./layout"
import type { LiveCell, LiveGrid } from "./plan"
import { assertRequestsAllowed, type RequestAllowOptions } from "./requests"
import { assertRowIdFillRequestsAllowed, type RowIdFillContext } from "./row-id-fill"
import { assertAttributeRequestsAllowed } from "./attributes"
import { assertNewRowRequestsAllowed, type NewRowContext } from "./new-row"

// 배경색(effectiveFormat.backgroundColor)도 읽는다 — 쓴 행을 미러에 넣을 때 동기화 파서(parsers/rev.ts)가 빨강 배경(옛 표기)도
// 확정으로 보므로 같은 재료가 있어야 확도가 같다.
const GRID_FIELDS =
  "properties(sheetId,title),data(rowData(values(effectiveValue,userEnteredValue,formattedValue,effectiveFormat(backgroundColor,textFormat(foregroundColor)))))"
const READ_FIELDS = `sheets(${GRID_FIELDS})`
const WRITE_RESPONSE_FIELDS = `updatedSpreadsheet(sheets(${GRID_FIELDS}))`
const TITLE_FIELDS = "sheets(properties(sheetId,title))"

function callOptions(signal?: AbortSignal) {
  const deadline = AbortSignal.timeout(REV_WRITE_TIMEOUT_MS)
  return {
    signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
    timeout: REV_WRITE_TIMEOUT_MS,
    retry: false,
  }
}

function notAllowed(): never {
  throw new Error("not_allowed")
}

/** 쓰는 대상이 상수와 env(GOOGLE_BRANCH_DASHBOARD_SHEET_ID) 둘 다와 같아야 한다. */
export function assertWriteTarget(spreadsheetId: string): void {
  if (spreadsheetId !== REV_WRITE_TARGET.spreadsheetId) notAllowed()
  let envId: string
  try {
    envId = envSheetId("dashboard")
  } catch {
    notAllowed()
  }
  if (envId !== REV_WRITE_TARGET.spreadsheetId) notAllowed()
}

/**
 * gid(REV_WRITE_TARGET.sheetId) 탭의 지금 이름. 메타만 읽는다(그리드 없음). 탭이 없으면 status 404 오류
 * (classifyGoogleError → sheet_error — 바뀐 것 없음). A1 의 gid 도우미가 생기면 이 함수 몸통만 바꾼다.
 */
export async function resolveRevTabTitle(spreadsheetId: string, signal?: AbortSignal): Promise<string> {
  // 메타 호출은 쓰기 경로 규칙대로(8초 마감·재시도 없음·캐시 없음) 여기서 하고, gid → 탭 판정은 A1 의 공용 규칙
  // (lib/branch/sheet-tabs.ts resolveBranchTab)을 쓴다. 쓰기 대상은 허용 목록 gid 하나뿐이라 env gid 덮어쓰기·이름 후보
  // 폴백은 받지 않는다(이름으로만 찾은 탭 = gid 가 다른 탭 → 쓰지 않는다).
  const response = await sheets.spreadsheets.get({ spreadsheetId, fields: TITLE_FIELDS }, callOptions(signal))
  let tab: ResolvedBranchTab
  try {
    tab = resolveBranchTab(toSheetTabMetas(response.data.sheets), "rev", {})
  } catch (e) {
    if (isBranchSheetTabMissingError(e)) throw Object.assign(new Error("rev_tab_not_found"), { status: 404, cause: e })
    throw e
  }
  if (tab.resolvedBy !== "gid" || tab.sheetId !== REV_WRITE_TARGET.sheetId) {
    throw Object.assign(new Error("rev_tab_not_found"), { status: 404 })
  }
  return tab.title
}

function toLiveCell(cell: sheets_v4.Schema$CellData | undefined): LiveCell {
  const numberValue = cell?.effectiveValue?.numberValue
  const formula = cell?.userEnteredValue?.formulaValue
  const fg = cell?.effectiveFormat?.textFormat?.foregroundColor
  const text = cell?.formattedValue ?? cell?.userEnteredValue?.stringValue ?? null
  return {
    value: typeof numberValue === "number" && Number.isFinite(numberValue) ? numberValue : null,
    formula: typeof formula === "string" && formula ? formula : null,
    fg: fg ? { red: fg.red ?? undefined, green: fg.green ?? undefined, blue: fg.blue ?? undefined } : null,
    text: typeof text === "string" ? text : null,
  }
}

export function toLiveGrid(spreadsheet: sheets_v4.Schema$Spreadsheet | null | undefined): LiveGrid {
  const candidates = spreadsheet?.sheets ?? []
  const withData = candidates.filter((sheet) => (sheet.data?.[0]?.rowData?.length ?? 0) > 0)
  const sheet =
    withData.find((candidate) => candidate.properties?.sheetId === REV_WRITE_TARGET.sheetId) ??
    withData[0] ??
    candidates[0]
  if (!sheet) throw new Error("readback_missing")
  const rowData = sheet.data?.[0]?.rowData ?? []
  const rows = rowData.map((row) => (row.values ?? []).map((cell) => toLiveCell(cell)))
  const formatted: FormattedCell[][] = rowData.map((row) =>
    (row.values ?? []).map((cell) => toFormattedCell(cell as Parameters<typeof toFormattedCell>[0])),
  )
  const header = (rows[1] ?? []).map((cell) => cell.text ?? cell.value ?? null)
  return {
    title: sheet.properties?.title ?? "",
    sheetId: typeof sheet.properties?.sheetId === "number" ? sheet.properties.sheetId : -1,
    header,
    rows,
    formatted,
  }
}

/** gid 로 탭 이름을 찾고(resolveRevTabTitle) 그 탭의 A1:DF1000 을 읽는다. */
export async function readLiveGrid(spreadsheetId: string, signal?: AbortSignal): Promise<LiveGrid> {
  const title = await resolveRevTabTitle(spreadsheetId, signal)
  const response = await sheets.spreadsheets.get(
    { spreadsheetId, ranges: [revWriteReadRange(title)], includeGridData: true, fields: READ_FIELDS },
    callOptions(signal),
  )
  return toLiveGrid(response.data)
}

export interface BatchUpdateOptions extends RequestAllowOptions {
  /**
   * 되읽기 범위에 붙일 탭 이름 — 바로 앞 readLiveGrid 결과의 title 을 넘긴다. 없으면 gid 로 한 번 더 찾는다.
   * 이름이 그사이 바뀌었으면 구글이 400(범위 오류)으로 거절해 쓰지 않는다(batchUpdate 는 전부 아니면 전무).
   */
  tabTitle?: string
}

export async function batchUpdateAndReadBack(
  spreadsheetId: string,
  requests: unknown[],
  layout: RevLayout,
  signal?: AbortSignal,
  opts: BatchUpdateOptions = {},
): Promise<LiveGrid> {
  assertWriteTarget(spreadsheetId)
  if (!Array.isArray(requests) || requests.length === 0) notAllowed()
  const { tabTitle, ...allow } = opts
  assertRequestsAllowed(requests, layout, REV_WRITE_TARGET.sheetId, allow)
  return sendCheckedBatch(spreadsheetId, requests, tabTitle, signal)
}

/**
 * 검사를 마친 요청을 한 번(재시도 없음) 보내고 되읽은 그리드를 돌려준다 — 이 파일 안의 쓰기 함수만 부른다.
 * 200 인데 되읽은 그리드가 없으면 쓴 결과를 확인할 수 없다 — "결과 모름"(readback_missing)으로 던진다.
 */
async function sendCheckedBatch(
  spreadsheetId: string,
  requests: unknown[],
  tabTitle: string | undefined,
  signal?: AbortSignal,
): Promise<LiveGrid> {
  const title = tabTitle ?? (await resolveRevTabTitle(spreadsheetId, signal))
  const response = await sheets.spreadsheets.batchUpdate(
    {
      spreadsheetId,
      fields: WRITE_RESPONSE_FIELDS,
      requestBody: {
        requests: requests as sheets_v4.Schema$Request[],
        includeSpreadsheetInResponse: true,
        responseRanges: [revWriteReadRange(title)],
        responseIncludeGridData: true,
      },
    },
    callOptions(signal),
  )
  if (!response.data.updatedSpreadsheet) throw new Error("readback_missing")
  return toLiveGrid(response.data.updatedSpreadsheet)
}

/**
 * 새 고객 행 끼우기(new-row.ts, P2-1) 전용 쓰기 — 대상·허용 목록(insertDimension 한 줄 · 그 행의 글자·주차 칸 · 기준 행 수식
 * PASTE_FORMULA)을 다시 검사한 뒤 한 번 보낸다(원자적 — 전부 아니면 전무).
 */
export async function insertRowAndReadBack(
  spreadsheetId: string,
  requests: unknown[],
  ctx: NewRowContext,
  signal?: AbortSignal,
  opts: { tabTitle?: string } = {},
): Promise<LiveGrid> {
  assertWriteTarget(spreadsheetId)
  if (ctx.sheetId !== REV_WRITE_TARGET.sheetId) notAllowed()
  assertNewRowRequestsAllowed(requests, ctx)
  return sendCheckedBatch(spreadsheetId, requests, opts.tabTitle, signal)
}

/** 기존 행 속성 칸 쓰기(attributes.ts, P2-2) 전용 — 그 행 하나의 고칠 수 있는 속성 열만, 글자 값만. */
export async function writeAttributesAndReadBack(
  spreadsheetId: string,
  requests: unknown[],
  ctx: { sheetId: number; rowIndex: number; writableCols: ReadonlySet<number> },
  signal?: AbortSignal,
  opts: { tabTitle?: string } = {},
): Promise<LiveGrid> {
  assertWriteTarget(spreadsheetId)
  if (ctx.sheetId !== REV_WRITE_TARGET.sheetId) notAllowed()
  assertAttributeRequestsAllowed(requests, ctx)
  return sendCheckedBatch(spreadsheetId, requests, opts.tabTitle, signal)
}

/**
 * 한 행의 데이터 확인(드롭다운) 목록 — 열 → 허용 값. ONE_OF_LIST 만 푼다(ONE_OF_RANGE 등은 모른다 → 그 열은 빠진다 = 자유 글자).
 * 읽기 전용(쓰기 아님). 실패하면 null(목록을 못 읽음 — 호출부가 자유 글자로 쓰고 표시한다).
 */
export async function readRowDropdowns(
  spreadsheetId: string,
  tabTitle: string,
  rowIndex: number,
  signal?: AbortSignal,
): Promise<Map<number, string[]> | null> {
  try {
    const row1 = rowIndex + 1
    const response = await sheets.spreadsheets.get(
      {
        spreadsheetId,
        ranges: [a1Range(tabTitle, `A${row1}:M${row1}`)],
        includeGridData: true,
        fields: "sheets(data(rowData(values(dataValidation(condition(type,values(userEnteredValue))))))",
      },
      callOptions(signal),
    )
    const values = response.data.sheets?.[0]?.data?.[0]?.rowData?.[0]?.values ?? []
    const lists = new Map<number, string[]>()
    values.forEach((cell, col) => {
      const condition = cell?.dataValidation?.condition
      if (condition?.type !== "ONE_OF_LIST") return
      const items = (condition.values ?? []).map((value) => String(value.userEnteredValue ?? "").trim()).filter(Boolean)
      if (items.length > 0) lists.set(col, items)
    })
    return lists
  } catch (e) {
    console.warn("[branch/sheet-writeback/sheets-client] 드롭다운 목록 읽기 실패 — 자유 글자로 본다", e)
    return null
  }
}

/**
 * 빈 Row ID 칸 채우기(row-id-fill.ts) 전용 쓰기 — 대상·허용 목록(빈 칸·Row ID 열·형식 맞는 ID)을 다시 검사한 뒤 한 번 보낸다.
 * ctx 는 바로 앞에 읽은 그리드로 rowIdFillContext 가 센 것을 넘긴다(계획이 틀려도 빈 칸 밖은 못 쓴다).
 */
export async function fillRowIdsAndReadBack(
  spreadsheetId: string,
  requests: unknown[],
  ctx: RowIdFillContext,
  signal?: AbortSignal,
  opts: { tabTitle?: string } = {},
): Promise<LiveGrid> {
  assertWriteTarget(spreadsheetId)
  if (ctx.sheetId !== REV_WRITE_TARGET.sheetId) notAllowed()
  assertRowIdFillRequestsAllowed(requests, ctx)
  return sendCheckedBatch(spreadsheetId, requests, opts.tabTitle, signal)
}

function errorStatus(e: unknown): number | null {
  if (!e || typeof e !== "object") return null
  const candidate = e as { status?: unknown; code?: unknown; response?: { status?: unknown } }
  for (const value of [candidate.status, candidate.response?.status, candidate.code]) {
    if (typeof value === "number" && Number.isInteger(value)) return value
    if (typeof value === "string" && /^\d{3}$/.test(value)) return Number(value)
  }
  return null
}

/**
 * 401·403 → 권한, 그 밖 4xx(408 제외) → 구글이 거절해 쓰지 않은 것이 확실, 5xx·네트워크·마감·모름 → 결과 모름.
 * 결과 모름은 다시 보내지 않는다(같은 요청을 두 번 보내 덮지 않는다).
 */
export function classifyGoogleError(e: unknown): "sheet_permission" | "outcome_unknown" | "sheet_error" {
  const status = errorStatus(e)
  if (status === 401 || status === 403) return "sheet_permission"
  if (status != null && status >= 400 && status < 500 && status !== 408) return "sheet_error"
  return "outcome_unknown"
}

/** 구글 오류의 사람이 읽는 글 — e.message, e.response.data.error.message, e.errors[].message 를 잇는다. */
export function googleErrorText(e: unknown): string {
  if (!e || typeof e !== "object") return typeof e === "string" ? e : ""
  const candidate = e as {
    message?: unknown
    response?: { data?: { error?: { message?: unknown } } }
    errors?: unknown
  }
  const parts: string[] = []
  if (typeof candidate.message === "string") parts.push(candidate.message)
  const responseMessage = candidate.response?.data?.error?.message
  if (typeof responseMessage === "string") parts.push(responseMessage)
  if (Array.isArray(candidate.errors)) {
    for (const item of candidate.errors) {
      const message = item && typeof item === "object" ? (item as { message?: unknown }).message : null
      if (typeof message === "string") parts.push(message)
    }
  }
  return parts.join(" | ")
}

// 보호된 칸·범위에 쓰려 할 때의 구글 문구. 실측하지 못했다(이 저장소는 구글을 부르지 않고 검증한다) — 알려진 문구
// "You are trying to edit a protected cell or object…" 와 "protected range" 둘 다 받는다. 다르면 지금처럼 sheet_error 다.
const PROTECTED_RANGE_RE = /protected cell or object|protected range/i

export function isProtectedRangeError(e: unknown): boolean {
  return PROTECTED_RANGE_RE.test(googleErrorText(e))
}

/**
 * 쓰기 단계(batchUpdate) 전용 분류 — 바로 앞의 다시 읽기는 같은 자격으로 성공했으므로, 쓰기의 403 과 보호 범위 거절은
 * 공유 끊김이 아니라 "시트가 잠김"(sheet_locked)이다. 다시 눌러도 같으므로 다시 시도하라고 하지 않는다(409).
 * 401(인증)·그 밖은 classifyGoogleError 와 같다. 읽기 단계는 계속 classifyGoogleError 를 쓴다.
 */
export function classifyGoogleWriteError(
  e: unknown,
): "sheet_locked" | "sheet_permission" | "outcome_unknown" | "sheet_error" {
  if (errorStatus(e) === 403 || isProtectedRangeError(e)) return "sheet_locked"
  return classifyGoogleError(e)
}
