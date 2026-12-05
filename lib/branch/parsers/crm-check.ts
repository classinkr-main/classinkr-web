// 매출 스프레드시트 CRM 대조 탭(gid 1900010, 2026-12-05 이름 '4 CRM점검', 옛 '4. CRM') 파서 — 순수 모듈(클라이언트 겸용 타입).
//
// 시트가 NEO CRM 수금과 '2. 매출'을 월별 · 고객별로 이미 비교해 둔다(revenue-single-input-dev-plan V-10). 앱은 그 결과를
// 읽기만 한다 — 다시 계산하지 않고, 시트에 쓰지 않는다. 장부 "알림" 탭의 "CRM과 달라요" 묶음이 이 결과를 보인다.
//
// 탭 배치(2026-12-05 읽기 전용 확인, 값은 가림):
//   R4  A "CRM 기준 시각" · C "2026-12-04 15:50"(CRM 스냅샷 시각)
//   R7  머리 `월 | CRM | 매출시트 | 차이 | 상태` + 그 아래 월별 합계(약 13줄)
//   R22 A "월별 상세 (차이 있는 고객만)" · I "확인 메모"
//   R23 머리 `월 | 담당 | 고객 (매출시트 이름) | CRM | 매출시트 | 차이 | 구분 | (빈칸) | 접수 | 보고자 | 내용 | 상태`
//       그 아래 고객별 차이(약 55줄). I~L 은 그 줄에 붙은 확인 메모(있으면 "확인 중"). N~S 는 메모 입력 칸 — 읽지 않는다.
// 행 번호는 시트 관리자가 줄을 넣고 빼면 움직인다 — 머리줄을 글자로 찾는다(고정 행 번호 금지).
// 금액 칸은 숫자 서식 — lib/branch/sheet-number.ts 의 공용 규칙(실제 숫자 우선, 없으면 표시 글자)으로 읽는다.

import { sheetCellAmount, type SheetAmountCell } from "@/lib/branch/sheet-number"

/** 읽는 칸의 최소 모양 — FormattedCell(lib/branch/google-sheets.ts)이 그대로 맞는다. */
export interface CrmCheckCell extends SheetAmountCell {
  value?: string | number | null
}

export interface CrmCheckMonthTotal {
  /** 'YYYY-MM' — 못 읽으면 null(원문은 monthLabel). */
  month: string | null
  monthLabel: string
  crm: number | null
  sheet: number | null
  diff: number | null
  status: string | null
}

export interface CrmCheckMemo {
  /** 접수(날짜 등 원문) */
  receivedAt: string | null
  reporter: string | null
  text: string | null
  status: string | null
}

export interface CrmCheckDiff {
  /** 시트 행 번호(1부터) — CRM 점검 탭 안의 그 줄. */
  tabRow: number
  month: string | null
  monthLabel: string
  manager: string | null
  /** 매출시트 이름 그대로 */
  customer: string
  crm: number | null
  sheet: number | null
  /** 시트가 적은 차이(부호 그대로). 앱이 다시 계산하지 않는다. */
  diff: number | null
  /** 구분(시트 원문 — 예: "CRM만" · "금액 다름") */
  kind: string | null
  memo: CrmCheckMemo | null
}

export interface CrmCheckParsed {
  /** "CRM 기준 시각" 칸의 원문(예: "2026-12-04 15:50"). 없으면 null. */
  baseAt: string | null
  monthTotals: CrmCheckMonthTotal[]
  diffs: CrmCheckDiff[]
  /** 머리줄은 찾았지만 일부를 못 읽었다(월별 합계 머리 없음 등) — 화면에 한 줄로. */
  warnings: string[]
}

/** 상세 머리줄을 못 찾았다 — 탭 구조가 바뀌었다. 빈 목록으로 숨기지 않고 이 오류로 알린다. */
export class CrmCheckLayoutError extends Error {
  readonly code = "crm_check_layout" as const
  constructor(message: string) {
    super(message)
    this.name = "CrmCheckLayoutError"
  }
}

function text(cell: CrmCheckCell | undefined | null): string {
  const value = cell?.value
  if (value == null) return ""
  return String(value).trim()
}

/** 머리 글자 비교용 — 공백 · 괄호 안 설명을 지운 소문자. "고객 (매출시트 이름)" → "고객". */
function headerKey(value: string): string {
  return value.replace(/\(.*?\)/g, "").replace(/\s+/g, "").toLowerCase()
}

function findColumn(keys: string[], wanted: string, from = 0): number {
  for (let i = from; i < keys.length; i += 1) if (keys[i] === wanted) return i
  return -1
}

interface TotalsHeader {
  row: number
  month: number
  crm: number
  sheet: number
  diff: number
  status: number
}

interface DetailHeader extends TotalsHeader {
  manager: number
  customer: number
  kind: number
  memoReceived: number
  memoReporter: number
  memoText: number
  memoStatus: number
}

/** 월 · CRM · 매출시트 · 차이가 모두 있는 줄이 머리줄이다. 담당 · 고객까지 있으면 상세 머리줄. */
function readHeader(row: CrmCheckCell[], rowIndex: number): { totals?: TotalsHeader; detail?: DetailHeader } | null {
  const keys = row.map((cell) => headerKey(text(cell)))
  const month = findColumn(keys, "월")
  const crm = findColumn(keys, "crm")
  const sheet = findColumn(keys, "매출시트")
  const diff = findColumn(keys, "차이")
  if (month < 0 || crm < 0 || sheet < 0 || diff < 0) return null
  const manager = findColumn(keys, "담당")
  const customer = findColumn(keys, "고객")
  if (manager < 0 || customer < 0) {
    return { totals: { row: rowIndex, month, crm, sheet, diff, status: findColumn(keys, "상태") } }
  }
  const kind = findColumn(keys, "구분")
  // 메모 칸은 구분 뒤에서 찾는다(첫째 것) — N~S 입력 칸은 읽기 범위 밖이지만 넓혀 읽어도 첫째만 쓴다.
  const memoFrom = Math.max(kind, diff) + 1
  const memoReceived = findColumn(keys, "접수", memoFrom)
  const memoReporter = findColumn(keys, "보고자", memoFrom)
  const memoText = findColumn(keys, "내용", memoFrom)
  const memoStatus = findColumn(keys, "상태", memoFrom)
  return {
    detail: { row: rowIndex, month, crm, sheet, diff, status: -1, manager, customer, kind, memoReceived, memoReporter, memoText, memoStatus },
  }
}

const YM_RE = /(\d{4})\s*[-./년]\s*(\d{1,2})/
const SHORT_YM_RE = /^(\d{2})\s*[-./]\s*(\d{1,2})$/
const MONTH_ONLY_RE = /^(\d{1,2})\s*월$/

function pad2(n: number): string {
  return String(n).padStart(2, "0")
}

/**
 * 월 칸 → 'YYYY-MM'. "2026-11" · "2026.11" · "2026/11/01" · "2026년 11월" · "26-11" · "11월"(연도는 기준 시각에서 — 기준 달보다
 * 뒤 달이면 지난해). 못 읽으면 null.
 */
export function normalizeCrmMonth(label: string, baseAt: string | null = null): string | null {
  const value = label.trim()
  if (!value) return null
  const full = YM_RE.exec(value)
  if (full) {
    const m = Number(full[2])
    return m >= 1 && m <= 12 ? `${full[1]}-${pad2(m)}` : null
  }
  const short = SHORT_YM_RE.exec(value)
  if (short) {
    const m = Number(short[2])
    return m >= 1 && m <= 12 ? `20${short[1]}-${pad2(m)}` : null
  }
  const only = MONTH_ONLY_RE.exec(value)
  if (only) {
    const m = Number(only[1])
    const base = baseAt ? YM_RE.exec(baseAt) : null
    if (m < 1 || m > 12 || !base) return null
    const baseYear = Number(base[1])
    const baseMonth = Number(base[2])
    return `${m > baseMonth ? baseYear - 1 : baseYear}-${pad2(m)}`
  }
  return null
}

function amountAt(row: CrmCheckCell[], index: number): number | null {
  if (index < 0) return null
  return sheetCellAmount(row[index] ?? null)
}

function textAt(row: CrmCheckCell[], index: number): string | null {
  if (index < 0) return null
  const value = text(row[index])
  return value ? value : null
}

/** "CRM 기준 시각" 칸 — 같은 줄 오른쪽 첫 값. 위쪽 20줄 안에서 찾는다. */
function readBaseAt(grid: CrmCheckCell[][]): string | null {
  for (let r = 0; r < Math.min(grid.length, 20); r += 1) {
    const row = grid[r] ?? []
    for (let c = 0; c < row.length; c += 1) {
      if (!headerKey(text(row[c])).startsWith("crm기준")) continue
      for (let k = c + 1; k < row.length; k += 1) {
        const value = text(row[k])
        if (value) return value
      }
      return null
    }
  }
  return null
}

function isBlankRow(row: CrmCheckCell[] | undefined): boolean {
  return !row || row.every((cell) => text(cell) === "")
}

/**
 * CRM 대조 탭 그리드(A1 부터) → 기준 시각 · 월별 합계 · 고객별 차이. 상세 머리줄이 없으면 CrmCheckLayoutError.
 * 월별 합계 머리줄이 없으면 합계는 빈 목록 + 경고(상세는 그대로 읽는다).
 */
export function parseCrmCheckTab(grid: CrmCheckCell[][]): CrmCheckParsed {
  const baseAt = readBaseAt(grid)
  let totalsHeader: TotalsHeader | null = null
  let detailHeader: DetailHeader | null = null
  for (let r = 0; r < grid.length; r += 1) {
    const found = readHeader(grid[r] ?? [], r)
    if (!found) continue
    if (found.detail) {
      detailHeader = found.detail
      break
    }
    if (found.totals && !totalsHeader) totalsHeader = found.totals
  }
  if (!detailHeader) {
    throw new CrmCheckLayoutError("CRM 점검 탭의 '월 · 담당 · 고객 · CRM · 매출시트 · 차이' 머리줄을 찾지 못했습니다 — 탭 구조가 바뀌었는지 확인하세요.")
  }

  const warnings: string[] = []
  const monthTotals: CrmCheckMonthTotal[] = []
  if (totalsHeader) {
    // 합계 줄은 머리 아래에서 빈 줄 · 상세 제목 줄 · 상세 머리줄 전까지.
    for (let r = totalsHeader.row + 1; r < detailHeader.row; r += 1) {
      const row = grid[r] ?? []
      if (isBlankRow(row)) break
      const monthLabel = text(row[totalsHeader.month])
      const crm = amountAt(row, totalsHeader.crm)
      const sheet = amountAt(row, totalsHeader.sheet)
      if (!monthLabel || (crm == null && sheet == null)) break
      monthTotals.push({
        month: normalizeCrmMonth(monthLabel, baseAt),
        monthLabel,
        crm,
        sheet,
        diff: amountAt(row, totalsHeader.diff),
        status: textAt(row, totalsHeader.status),
      })
    }
  } else {
    warnings.push("월별 합계 머리줄(월 · CRM · 매출시트 · 차이)을 찾지 못해 합계는 비웠습니다.")
  }

  const diffs: CrmCheckDiff[] = []
  const h = detailHeader
  // 같은 달 고객이 이어지는 줄은 월 칸을 비워 둘 수 있다 — 앞 줄의 달을 잇는다(담당은 잇지 않는다).
  let carriedMonth = ""
  for (let r = h.row + 1; r < grid.length; r += 1) {
    const row = grid[r] ?? []
    if (isBlankRow(row)) continue
    const customer = text(row[h.customer])
    const crm = amountAt(row, h.crm)
    const sheet = amountAt(row, h.sheet)
    const diff = amountAt(row, h.diff)
    const ownMonth = text(row[h.month])
    if (ownMonth) carriedMonth = ownMonth
    // 고객이 없거나 금액이 하나도 없는 줄(소계 · 설명 · 메모만 있는 줄)은 차이 줄이 아니다.
    if (!customer || (crm == null && sheet == null && diff == null)) continue
    const memo: CrmCheckMemo = {
      receivedAt: textAt(row, h.memoReceived),
      reporter: textAt(row, h.memoReporter),
      text: textAt(row, h.memoText),
      status: textAt(row, h.memoStatus),
    }
    const hasMemo = memo.receivedAt != null || memo.reporter != null || memo.text != null || memo.status != null
    diffs.push({
      tabRow: r + 1,
      month: normalizeCrmMonth(carriedMonth, baseAt),
      monthLabel: carriedMonth,
      manager: textAt(row, h.manager),
      customer,
      crm,
      sheet,
      diff,
      kind: textAt(row, h.kind),
      memo: hasMemo ? memo : null,
    })
  }

  return { baseAt, monthTotals, diffs, warnings }
}

// ── API 응답(GET /api/admin/branch/alerts) — 화면과 라우트가 같은 모양을 쓴다 ────────────────────────────

export interface BranchAlertsCrmPayload {
  baseAt: string | null
  monthTotals: CrmCheckMonthTotal[]
  diffs: CrmCheckDiff[]
  warnings?: string[]
  /** 탭을 못 읽었다 — 목록은 빈 채로 이 문구만. */
  error?: string
}

export interface BranchAlertsResponse {
  crm: BranchAlertsCrmPayload
  /** 시트를 실제로 읽은 시각(ISO, 서버 캐시 시각). 못 읽었으면 null. */
  readAt: string | null
  /** 보는 사람이 볼 수 있는 범위(lib/branch/alert-visibility) — 서버가 이 범위로 diffs 를 걸러 보낸다. */
  visibility?: import("@/lib/branch/alert-visibility").AlertVisibility
}
