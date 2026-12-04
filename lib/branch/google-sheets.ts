import "server-only"
import { sheets, drive } from "@/lib/google"
import { isRetryableGoogleError } from "./google-retry"
import { resolveBranchTab, toSheetTabMetas, type BranchSheetTabKey, type ResolvedBranchTab, type SheetTabMeta } from "./sheet-tabs"

const RETRY_DELAYS_MS = [200, 800, 2000]

// 403(공유 끊김)·404 같은 오류는 재시도해도 같으므로 즉시 던진다 — 백오프 3초가 매 요청에
// 붙어 summary·data-quality가 4~5초 걸리던 원인(2026-09-14 실측). 문구는 호출부 호환을 위해 유지.
async function withRetry<T>(fn: () => Promise<T>, label: string): Promise<T> {
  let lastErr: unknown
  for (const delay of [0, ...RETRY_DELAYS_MS]) {
    if (delay) await new Promise((r) => setTimeout(r, delay))
    try { return await fn() } catch (e) {
      lastErr = e
      if (!isRetryableGoogleError(e)) break
    }
  }
  throw new Error(`[branch/sheets] ${label} failed after retries: ${String(lastErr)}`)
}

export async function readRange(spreadsheetId: string, range: string): Promise<string[][]> {
  return withRetry(async () => {
    const res = await sheets.spreadsheets.values.get({
      spreadsheetId, range,
      valueRenderOption: "UNFORMATTED_VALUE",
      dateTimeRenderOption: "FORMATTED_STRING",
    })
    return (res.data.values ?? []) as string[][]
  }, range)
}

export interface CellFormat { red?: number; green?: number; blue?: number }
export interface FormattedCell {
  /** 표시 글자(formattedValue) — 머리·텍스트·날짜는 이 값을 읽는다. */
  value: string | number | null
  bg: CellFormat | null
  fg?: CellFormat | null
  /**
   * 칸의 실제 숫자(effectiveValue.numberValue). 숫자 칸일 때만 있다. 금액은 이 값을 먼저 읽는다(F-28) —
   * 표시 형식이 '(1,750)'·'¥(1,750)'·'−1,750' 이어도 시트 =Sum() 이 더하는 값과 같다(lib/branch/sheet-number.ts).
   * 날짜 칸도 일련번호가 들어오므로 날짜·텍스트 열은 value 를 읽어야 한다.
   */
  numberValue?: number
}

export const FORMATTED_CELL_FIELDS =
  "sheets.data.rowData.values(formattedValue,effectiveValue,effectiveFormat.backgroundColor,effectiveFormat.textFormat.foregroundColor,userEnteredValue)"

interface SheetsApiCell {
  formattedValue?: string | null
  effectiveValue?: { numberValue?: number | null } | null
  userEnteredValue?: { stringValue?: string | null; numberValue?: number | null } | null
  effectiveFormat?: {
    backgroundColor?: unknown
    textFormat?: { foregroundColor?: unknown } | null
  } | null
}

/** Sheets API 칸 → FormattedCell. 숫자 칸만 numberValue 키를 싣는다(그리드가 커도 빈 키를 늘리지 않는다). */
export function toFormattedCell(cell: SheetsApiCell): FormattedCell {
  const out: FormattedCell = {
    value:
      cell.formattedValue != null && cell.formattedValue !== ""
        ? cell.formattedValue
        : cell.userEnteredValue?.stringValue ??
          cell.userEnteredValue?.numberValue ??
          null,
    bg: (cell.effectiveFormat?.backgroundColor as CellFormat | null | undefined) ?? null,
    fg: (cell.effectiveFormat?.textFormat?.foregroundColor as CellFormat | null | undefined) ?? null,
  }
  const numeric = cell.effectiveValue?.numberValue
  if (typeof numeric === "number" && Number.isFinite(numeric)) out.numberValue = numeric
  return out
}

export async function readRangeWithFormat(spreadsheetId: string, range: string, expectedSheetId?: number): Promise<FormattedCell[][]> {
  return withRetry(async () => {
    let resolved = range
    if (expectedSheetId != null) {
      const metadata = await sheets.spreadsheets.get({ spreadsheetId, fields: "sheets(properties(sheetId,title))" })
      const tab = metadata.data.sheets?.find(s => s.properties?.sheetId === expectedSheetId)?.properties
      const separator = range.lastIndexOf("!")
      if (!tab?.title || separator < 0) throw new Error("매출 원본 탭을 확인할 수 없습니다")
      resolved = "'" + tab.title.replaceAll("'", "''") + "'" + range.slice(separator)
    }
    const res = await sheets.spreadsheets.get({
      spreadsheetId,
      ranges: [resolved],
      includeGridData: true,
      fields: expectedSheetId == null ? FORMATTED_CELL_FIELDS : "sheets.properties.sheetId," + FORMATTED_CELL_FIELDS,
    })
    if (expectedSheetId != null && res.data.sheets?.[0]?.properties?.sheetId !== expectedSheetId) {
      throw new Error("조회 중 매출 원본 탭이 변경됐습니다")
    }
    const data = res.data.sheets?.[0]?.data?.[0]?.rowData ?? []
    return data.map((row) => (row.values ?? []).map((cell) => toFormattedCell(cell as SheetsApiCell)))
  }, range)
}

// ── 탭 gid 찾기(2026-12-04 탭 이름 변경 대응 — 규칙·상수는 lib/branch/sheet-tabs.ts) ────────────────────
// 탭 목록(sheetId·title)은 스프레드시트마다 모듈 메모리에 약 5분 둔다 — 동기화 한 번에 탭 셋을 읽을 때 메타 호출을 한 번으로.
// 캐시한 이름이 그사이 바뀌었으면(범위 해석 실패·응답 gid 불일치) 캐시를 버리고 한 번만 새로 찾는다.
const SHEET_TAB_CACHE_TTL_MS = 5 * 60 * 1000
const sheetTabCache = new Map<string, { expiresAt: number; tabs: SheetTabMeta[] }>()

/** 테스트·운영 점검용 — 탭 목록 캐시를 비운다(spreadsheetId 없으면 전부). */
export function clearSheetTabCache(spreadsheetId?: string): void {
  if (spreadsheetId) sheetTabCache.delete(spreadsheetId)
  else sheetTabCache.clear()
}

async function listSheetTabs(spreadsheetId: string, fresh: boolean): Promise<{ tabs: SheetTabMeta[]; fromCache: boolean }> {
  const hit = sheetTabCache.get(spreadsheetId)
  if (!fresh && hit && hit.expiresAt > Date.now()) return { tabs: hit.tabs, fromCache: true }
  const tabs = await withRetry(async () => {
    const res = await sheets.spreadsheets.get({ spreadsheetId, fields: "sheets.properties(sheetId,title)" })
    return toSheetTabMetas(res.data.sheets)
  }, `spreadsheets.get(sheets.properties) ${spreadsheetId.slice(-6)}`)
  // 빈 목록은 캐시하지 않는다 — 일시 이상을 5분 동안 "탭 없음"으로 굳히지 않게.
  if (tabs.length > 0) sheetTabCache.set(spreadsheetId, { expiresAt: Date.now() + SHEET_TAB_CACHE_TTL_MS, tabs })
  else sheetTabCache.delete(spreadsheetId)
  return { tabs, fromCache: false }
}

/** 응답 탭 gid 가 찾은 탭과 다르다 — 읽는 사이 이름이 다른 탭으로 옮겨 갔다. */
class SheetTabMovedError extends Error {
  constructor(range: string) {
    super(`[branch/sheets] ${range} 조회 중 탭이 바뀌었습니다 — 같은 이름이 다른 탭을 가리킵니다`)
    this.name = "SheetTabMovedError"
  }
}

function isStaleTabError(e: unknown): boolean {
  return e instanceof SheetTabMovedError || /Unable to parse range/i.test(String((e as { message?: unknown })?.message ?? e))
}

export interface BranchTabGrid extends ResolvedBranchTab {
  grid: FormattedCell[][]
}

/**
 * 매출 스프레드시트의 탭 하나를 gid 로 찾아 서식 포함으로 읽는다(readRangeWithFormat 과 같은 칸 모양).
 * gid → 이름 후보 순으로 찾고, 둘 다 없으면 BranchSheetTabMissingError("시트 구조 변경")를 던진다.
 * 응답의 sheetId 가 찾은 탭과 다르면 던진다 — 이름만 같은 다른 탭을 읽지 않는다.
 */
export async function readBranchTab(spreadsheetId: string, key: BranchSheetTabKey): Promise<BranchTabGrid> {
  let fresh = false
  for (;;) {
    const listed = await listSheetTabs(spreadsheetId, fresh)
    let tab: ResolvedBranchTab
    try {
      tab = resolveBranchTab(listed.tabs, key)
    } catch (e) {
      // 캐시가 오래돼 못 찾았을 수 있다 — 새 목록으로 한 번 더.
      if (listed.fromCache && !fresh) { fresh = true; continue }
      throw e
    }
    try {
      const res = await withRetry(() => sheets.spreadsheets.get({
        spreadsheetId,
        ranges: [tab.range],
        includeGridData: true,
        fields: "sheets.properties.sheetId," + FORMATTED_CELL_FIELDS,
      }), tab.range)
      const sheet = res.data.sheets?.[0]
      if (sheet?.properties?.sheetId !== tab.sheetId) throw new SheetTabMovedError(tab.range)
      const rows = sheet.data?.[0]?.rowData ?? []
      return { ...tab, grid: rows.map((row) => (row.values ?? []).map((cell) => toFormattedCell(cell as SheetsApiCell))) }
    } catch (e) {
      if (!fresh && isStaleTabError(e)) { sheetTabCache.delete(spreadsheetId); fresh = true; continue }
      throw e
    }
  }
}

export function isRedBg(bg: CellFormat | null): boolean {
  if (!bg) return false
  return (bg.red ?? 0) >= 0.85 && (bg.green ?? 0) < 0.5 && (bg.blue ?? 0) < 0.5
}

// REV 시트 운영 규칙: 금액의 글자색 빨강 = 확정 매출(실측 #FF0000·#EB4336 계열, 고객명 칸 갈색 #B45F06 제외),
// 파랑 = 클로징 임박(90%+, #0000FF·#1155CC·#4A86E8 계열). 판정식의 정본은 클라이언트 겸용 순수 모듈
// lib/branch/sheet-writeback/colors.ts 다 — 시트 쓰기(장부 반영)가 같은 임계로 색을 읽고 쓰도록 사본 없이 재수출한다.
export { isBlueText, isRedText } from "@/lib/branch/sheet-writeback/colors"

// Drive API gives us the sheet's last-edited timestamp without re-reading any
// values. We surface this in the dashboard so the user can tell whether the
// DB they're looking at lags behind the spreadsheet.
//
// 품질 감사 2026-09-10 — #2(data_trust 핵심): 예전엔 permission/network 실패를 여기서
// 전부 null로 삼켰다 — "정상인데 값이 없음"과 "확인 자체가 실패함"이 구분되지 않아,
// lib/branch/sheet-freshness.ts의 isSheetAheadOfSync가 null 입력에 무조건 false를 반환해
// "시트가 더 새로움" 앰버 배지가 조용히 꺼졌다(REV 동기화가 30일 멈췄던 사고와 같은 실패 모드).
// 이제 재시도(withRetry, 이 파일의 다른 Sheets 호출과 동일 정책)까지 실패하면 예외를 던진다 —
// 호출부(lib/branch/summary-payload.ts의 readSheetFreshness)가 Promise.allSettled로 받아
// "값 없음"과 "조회 실패"를 명시적으로 구분해 sheetFreshnessError 플래그로 승격한다.
export async function getSheetModifiedTime(spreadsheetId: string): Promise<string | null> {
  return withRetry(async () => {
    // 공유 드라이브 파일은 이 옵션이 없으면 Sheets 읽기 권한이 있어도 Drive가 404를 반환한다.
    const res = await drive.files.get({ fileId: spreadsheetId, fields: "modifiedTime", supportsAllDrives: true })
    return res.data.modifiedTime ?? null
  }, `drive.files.get(${spreadsheetId})`)
}

export function envSheetId(kind: "dashboard" | "hardware"): string {
  const id = kind === "dashboard"
    ? process.env.GOOGLE_BRANCH_DASHBOARD_SHEET_ID
    : process.env.GOOGLE_BRANCH_HARDWARE_SHEET_ID
  if (!id) throw new Error(`Missing env: GOOGLE_BRANCH_${kind === "dashboard" ? "DASHBOARD" : "HARDWARE"}_SHEET_ID`)
  return id
}
