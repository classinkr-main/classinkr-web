// 장부 "알림" 탭(렌즈 "alerts", 2026-12-05) 순수 함수 — 주차 확정이 필요한 것 · CRM과 다른 것.
// 화면은 ledger/AlertsPanel.tsx. 기획: docs/active/rev-sheet-sync-alerts-plan-2026-12-04.md §3.5(시안 D · 알림 문구 규칙).
//
// "무조건 매출시트가 우선" — 이 탭은 읽기만 한다. 시트 · DB 에 쓰지 않고, 고치는 일은 링크(시트 그 행 · 콕핏)로 넘긴다.
//  1. 주차 확정 필요: 화면이 가진 행에서, 끝난 주차(오늘 KST 가 든 주차보다 앞, 이번 달 · 지난달)의 확정 안 된 금액.
//     카드 금액 · 확도는 보드 모델 그대로(cockpit-logic.unconfirmedWeekCards) — 새 산식 없음. 주차는 시트와 같은 월~일 규칙.
//  2. CRM과 다름: 시트 CRM 대조 탭(gid 1900010)이 이미 계산한 고객별 차이(GET /api/admin/branch/alerts). 앱은 다시 계산하지 않는다.

import type { ConfidenceKey } from "@/lib/branch/confidence-tokens"
import { formatMoney, formatMoneyExact } from "@/lib/branch/ledger-format"
import { normalizedAccountKey } from "@/lib/branch/account-key"
import { normalizeBranchMemberName } from "@/lib/branch/member-names"
import type { CrmCheckDiff } from "@/lib/branch/parsers/crm-check"
import { branchManagerMatches } from "@/lib/branch/personal-scope"
import {
  cockpitWeekLabel,
  isPendingHandled,
  ledgerWeekIndexOfDate,
  nextLedgerWeek,
  unconfirmedWeekCards,
  weekCellKey,
  type CockpitPendingCell,
} from "./cockpit-logic"
import type { LedgerRevenueRow, RevProductCategory } from "./shared"
import { shiftMonth } from "./workbench-shared"

// ── 주차 확정 필요 ────────────────────────────────────────────────────────────────────────────────

export interface WeekConfirmAlert {
  /** weekCellKey — `${rowId}::${month}::w${week}` */
  key: string
  rowId: string
  customer: string
  productCategory: Exclude<RevProductCategory, "all">
  manager: string | null
  team: string | null
  /** '2. 매출' 탭 행 번호 — 없으면(장부에만 있는 새 행) null. */
  sheetRow: number | null
  month: string
  /** 0~4 */
  week: number
  /** "11월 W4" */
  weekLabel: string
  amount: number
  confidence: ConfidenceKey
  /** 그 주차 뒤로 지나간 주차 칸 수(오늘이 든 주차까지). 1 = 바로 지난 주. */
  overdueWeeks: number
}

/** 한 주차에서 다른 주차까지 몇 칸인가(장부 주차 칸 기준 — 2월은 W4 다음이 다음 달 W1). to 가 앞이면 0. 최대 12칸. */
export function ledgerWeekSlotsBetween(from: { month: string; week: number }, to: { month: string; week: number }): number {
  if (from.month > to.month || (from.month === to.month && from.week >= to.week)) return 0
  let cursor = from
  for (let step = 1; step <= 12; step += 1) {
    cursor = nextLedgerWeek(cursor.month, cursor.week)
    if (cursor.month > to.month || (cursor.month === to.month && cursor.week >= to.week)) return step
  }
  return 12
}

/** "지난 주에 확정 안 됨" · "2주째 미뤄짐" */
export function overdueLabel(overdueWeeks: number): string {
  return overdueWeeks <= 1 ? "지난 주에 확정 안 됨" : `${overdueWeeks}주째 미뤄짐`
}

/**
 * 주차 확정이 필요한 것 — 끝난 주차(오늘이 든 주차보다 앞)의 확정 안 된 금액, 이번 달과 지난달만.
 *  - 이번 달: W1 ~ (이번 주 - 1). 이번 주는 아직 안 끝났다(콕핏 "이번 주 확인"이 맡는다).
 *  - 지난달: 모든 주차(2월이면 시트에 없는 W5 칸 값까지 — 콕핏과 같은 범위).
 *  - 대기 초안이 이미 확정했거나 옮긴 칸(pendingCell)은 뺀다 — 체크 큐에 올라 있다.
 * 정렬: 담당 → 오래 미뤄진 것 → 큰 금액.
 */
export function buildWeekConfirmAlerts(input: {
  rows: LedgerRevenueRow[]
  today: string
  pendingCell?: (rowId: string, month: string, week: number) => CockpitPendingCell | null
}): WeekConfirmAlert[] {
  const month = input.today.slice(0, 7)
  const current = { month, week: ledgerWeekIndexOfDate(input.today) }
  const previous = shiftMonth(month, -1)
  const found = [
    ...unconfirmedWeekCards(input.rows, previous, 0, 4, input.today),
    ...unconfirmedWeekCards(input.rows, month, 0, current.week - 1, input.today),
  ]
  const items: WeekConfirmAlert[] = []
  for (const { card, month: cardMonth, week } of found) {
    if (isPendingHandled(input.pendingCell?.(card.rowId, cardMonth, week))) continue
    items.push({
      key: weekCellKey(card.rowId, cardMonth, week),
      rowId: card.rowId,
      customer: card.customer,
      productCategory: card.productCategory,
      manager: card.manager,
      team: card.team,
      sheetRow: card.sheetRow,
      month: cardMonth,
      week,
      weekLabel: cockpitWeekLabel(cardMonth, week),
      amount: card.amount,
      confidence: card.confidence,
      overdueWeeks: Math.max(1, ledgerWeekSlotsBetween({ month: cardMonth, week }, current)),
    })
  }
  items.sort(
    (a, b) =>
      managerSortKey(a.manager).localeCompare(managerSortKey(b.manager), "ko") ||
      b.overdueWeeks - a.overdueWeeks ||
      b.amount - a.amount ||
      a.customer.localeCompare(b.customer, "ko"),
  )
  return items
}

// ── CRM과 다름 ──────────────────────────────────────────────────────────────────────────────────

export interface CrmDiffAlert extends CrmCheckDiff {
  /** `crm::<탭 행>` */
  key: string
  /** 매칭한 장부 행(고객 이름 정규화 키) — 없으면 null(시트 행 링크를 숨긴다). */
  rowId: string | null
  sheetRow: number | null
  /** 확인 메모 상태 — none(메모 없음) · open(메모 상태 '미처리') · reviewing(상태 없이 메모만) · resolved('문제 없음' 등 끝남). */
  memoState: CrmMemoState
  /** 누군가 보고 있거나 끝났다(reviewing · resolved) — 배지 수에서 뺀다. '미처리' 메모는 여전히 셈한다. */
  handled: boolean
}

export type CrmMemoState = "none" | "open" | "reviewing" | "resolved"

// 시트 '4 CRM점검' 확인 메모의 상태 칸(L) — 12/5 실제 값: 비어 있음 · "미처리" · "문제 없음".
const CRM_MEMO_RESOLVED_RE = /문제\s*없음|완료|해결|처리\s*됨|확인\s*됨|정상/
const CRM_MEMO_OPEN_RE = /미처리|미확인|대기/

/** 확인 메모 → 상태. '미처리'가 '처리'를 품으므로 열린 쪽을 먼저 본다. */
export function crmMemoState(memo: CrmCheckDiff["memo"]): CrmMemoState {
  if (!memo) return "none"
  const status = (memo.status ?? "").trim()
  if (CRM_MEMO_OPEN_RE.test(status)) return "open"
  if (CRM_MEMO_RESOLVED_RE.test(status)) return "resolved"
  return "reviewing"
}

type MatchRow = Pick<LedgerRevenueRow, "id" | "customer" | "manager" | "sheetRow" | "monthlyPayments">

/**
 * CRM 대조 줄 → 장부 행. 고객 이름은 장부가 고객을 묶는 키(normalizedAccountKey)로 맞춘다. 한 고객에 행이 여럿(제품별)이면
 * 같은 담당 → 그 달 금액이 있는 행 → 시트 위쪽 행 순. 시트 행 번호가 있는 행만 링크가 된다.
 */
export function matchCrmDiffsToRows(diffs: readonly CrmCheckDiff[], rows: readonly MatchRow[]): CrmDiffAlert[] {
  const byKey = new Map<string, MatchRow[]>()
  for (const row of rows) {
    const key = normalizedAccountKey(row.customer)
    if (!key) continue
    const list = byKey.get(key)
    if (list) list.push(row)
    else byKey.set(key, [row])
  }
  return diffs.map((diff) => {
    const candidates = byKey.get(normalizedAccountKey(diff.customer)) ?? []
    const score = (row: MatchRow) =>
      (diff.manager && branchManagerMatches(row.manager, diff.manager) ? 4 : 0) +
      (diff.month && Number(row.monthlyPayments?.[diff.month] ?? 0) !== 0 ? 2 : 0) +
      (row.sheetRow != null ? 1 : 0)
    const best = candidates
      .slice()
      .sort((a, b) => score(b) - score(a) || (a.sheetRow ?? Number.MAX_SAFE_INTEGER) - (b.sheetRow ?? Number.MAX_SAFE_INTEGER))[0]
    return {
      ...diff,
      key: `crm::${diff.tabRow}`,
      rowId: best?.id ?? null,
      sheetRow: best?.sheetRow ?? null,
      memoState: crmMemoState(diff.memo),
      handled: crmMemoState(diff.memo) === "reviewing" || crmMemoState(diff.memo) === "resolved",
    }
  })
}

/**
 * 담당 범위 · 검색으로 거른다. managers 가 비면 전체. query 는 공백으로 나눈 낱말이 모두 고객 · 담당 · 구분 어딘가에 있어야 한다.
 * 정렬: 담당 → 아직 아무도 안 본 것 먼저 → 차이 큰 순.
 */
export function scopeCrmDiffAlerts(items: readonly CrmDiffAlert[], managers: ReadonlySet<string>, query = ""): CrmDiffAlert[] {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  return items
    .filter((item) => managers.size === 0 || Array.from(managers).some((manager) => branchManagerMatches(item.manager, manager)))
    .filter((item) => {
      if (tokens.length === 0) return true
      const hay = [item.customer, item.manager ?? "", item.kind ?? ""].join(" ").toLowerCase()
      return tokens.every((token) => hay.includes(token))
    })
    .sort(
      (a, b) =>
        managerSortKey(a.manager).localeCompare(managerSortKey(b.manager), "ko") ||
        Number(a.handled) - Number(b.handled) ||
        Math.abs(b.diff ?? 0) - Math.abs(a.diff ?? 0) ||
        a.customer.localeCompare(b.customer, "ko"),
    )
}

// ── 요약 · 묶음 ─────────────────────────────────────────────────────────────────────────────────

const NO_MANAGER = "담당 없음"

function managerSortKey(manager: string | null | undefined): string {
  return normalizeBranchMemberName(manager) ?? "￿"
}

/** 화면에 보일 담당 이름 — 별칭은 정규 이름으로, 비면 "담당 없음". */
export function alertManagerName(manager: string | null | undefined): string {
  return normalizeBranchMemberName(manager) ?? NO_MANAGER
}

/** 머리글자 원 — 한글 이름은 첫 글자, 영문은 첫 글자 대문자. */
export function managerInitial(manager: string | null | undefined): string {
  const name = normalizeBranchMemberName(manager)
  if (!name) return "?"
  return Array.from(name)[0]!.toUpperCase()
}

export interface AlertManagerCount {
  /** alertManagerName 결과 */
  manager: string
  /** 원래 값(담당 범위로 거를 때 쓴다) — 담당 없음이면 null */
  raw: string | null
  week: number
  crm: number
  /** 확인 메모가 없는 CRM 줄 수 */
  crmOpen: number
}

/** 담당별 건수 — 많은 순(같으면 이름 순). */
export function alertManagerCounts(week: readonly WeekConfirmAlert[], crm: readonly CrmDiffAlert[]): AlertManagerCount[] {
  const map = new Map<string, AlertManagerCount>()
  const at = (manager: string | null) => {
    const name = alertManagerName(manager)
    let entry = map.get(name)
    if (!entry) {
      entry = { manager: name, raw: normalizeBranchMemberName(manager), week: 0, crm: 0, crmOpen: 0 }
      map.set(name, entry)
    }
    return entry
  }
  for (const item of week) at(item.manager).week += 1
  for (const item of crm) {
    const entry = at(item.manager)
    entry.crm += 1
    if (!item.handled) entry.crmOpen += 1
  }
  return Array.from(map.values()).sort(
    (a, b) => b.week + b.crm - (a.week + a.crm) || a.manager.localeCompare(b.manager, "ko"),
  )
}

/** 탭 배지 — 지금 범위에서 열린 것(주차 확정 필요 + 아무도 안 본 CRM 차이). */
export function alertsOpenCount(week: readonly WeekConfirmAlert[], crm: readonly CrmDiffAlert[]): number {
  return week.length + crm.filter((item) => !item.handled).length
}

/** 담당별로 묶는다(입력 순서 유지 — 위 정렬이 담당 순이다). */
export function groupAlertsByManager<T extends { manager: string | null }>(items: readonly T[]): Array<{ manager: string; items: T[] }> {
  const groups: Array<{ manager: string; items: T[] }> = []
  const index = new Map<string, number>()
  for (const item of items) {
    const name = alertManagerName(item.manager)
    const at = index.get(name)
    if (at == null) {
      index.set(name, groups.length)
      groups.push({ manager: name, items: [item] })
    } else {
      groups[at].items.push(item)
    }
  }
  return groups
}

// ── 문구 ────────────────────────────────────────────────────────────────────────────────────────

/** 'YYYY-MM' → "11월". 못 읽은 달은 원문(없으면 "달 모름"). */
export function alertMonthLabel(month: string | null, raw = ""): string {
  if (month && /^\d{4}-\d{2}$/.test(month)) return `${Number(month.slice(5, 7))}월`
  return raw.trim() || "달 모름"
}

/** CRM 기준 시각 원문 "2026-12-04 15:50" → "12/4 15:50". 모양이 다르면 원문. */
export function crmBaseAtLabel(baseAt: string | null): string | null {
  if (!baseAt) return null
  const match = /(\d{4})[-./](\d{1,2})[-./](\d{1,2})(?:[ T]+(\d{1,2}):(\d{2}))?/.exec(baseAt)
  if (!match) return baseAt.trim() || null
  const day = `${Number(match[2])}/${Number(match[3])}`
  return match[4] != null ? `${day} ${match[4].padStart(2, "0")}:${match[5]}` : day
}

/** ISO 시각 → KST "HH:mm". 읽을 수 없으면 null. */
export function kstClockLabel(iso: string | null | undefined): string | null {
  if (!iso) return null
  const time = Date.parse(iso)
  if (!Number.isFinite(time)) return null
  const kst = new Date(time + 9 * 60 * 60 * 1000)
  return `${String(kst.getUTCHours()).padStart(2, "0")}:${String(kst.getUTCMinutes()).padStart(2, "0")}`
}

// ── 한 줄 알림(12/5 "더 간결하게 — 고객사 금액 불일치 [CRM은 몇 / 매출시트는 몇]") ─────────────────────────────

export interface AlertLine {
  /** "새솔영어 11월 금액 불일치" */
  title: string
  /** 대괄호 안 비교 — 만 단위로 짧게 "CRM ¥250만 / 매출시트 ¥310만" (괄호는 화면이 붙인다, 12/5 "읽기 쉽게") */
  compare: string
  /** 정확한 금액(마우스를 올리면) — "CRM ¥2,500,000 / 매출시트 ¥3,100,000" */
  compareExact: string
}

/** CRM 차이 한 줄 — 금액이 없는 쪽은 "없음". */
export function crmAlertLine(item: Pick<CrmDiffAlert, "customer" | "month" | "monthLabel" | "crm" | "sheet">): AlertLine {
  const short = (value: number | null | undefined) => (value == null || value === 0 ? "없음" : formatMoney(value))
  const exact = (value: number | null | undefined) => (value == null || value === 0 ? "없음" : formatMoneyExact(value))
  return {
    title: `${item.customer} ${alertMonthLabel(item.month, item.monthLabel)} 금액 불일치`,
    compare: `CRM ${short(item.crm)} / 매출시트 ${short(item.sheet)}`,
    compareExact: `CRM ${exact(item.crm)} / 매출시트 ${exact(item.sheet)}`,
  }
}

/** 주차 확정 필요 한 줄 — "한빛수학 11월 W4 확정 안 됨 [매출시트 ¥1,500 · 2주째 미뤄짐]". */
export function weekAlertLine(item: Pick<WeekConfirmAlert, "customer" | "weekLabel" | "amount" | "overdueWeeks">): AlertLine {
  return {
    title: `${item.customer} ${item.weekLabel} 확정 안 됨`,
    compare: `매출시트 ${formatMoney(item.amount)} · ${overdueLabel(item.overdueWeeks)}`,
    compareExact: `매출시트 ${formatMoneyExact(item.amount)}`,
  }
}

// ── 보기 두 가지(12/5 시안 E2 · E3 채택) ─────────────────────────────────────────────────────────────

/** 두 종류를 한 목록에 — 매니저별 칸 · 표 오른쪽 목록이 같이 쓴다. */
export type AlertEntry = { kind: "crm"; key: string; item: CrmDiffAlert } | { kind: "week"; key: string; item: WeekConfirmAlert }

/** 한 담당 안에서의 순서 — 아무도 안 본 CRM 차이 → 오래 미뤄진 주차 → 2주 안 된 주차 → 확인 중/끝난 CRM. */
function entryRank(entry: AlertEntry): number {
  if (entry.kind === "crm") return entry.item.handled ? 3 : 0
  return entry.item.overdueWeeks >= 2 ? 1 : 2
}

export interface AlertManagerColumn {
  /** 화면 이름("미배정" 포함) */
  manager: string
  /** 칩 · 필터에 넘길 원래 이름 — 미배정이면 null */
  raw: string | null
  entries: AlertEntry[]
  /** 열린 것(배지와 같은 규칙 — 확인 중/끝난 CRM 제외) */
  open: number
}

/** 시안 E2 — 담당 한 명 = 칸 하나. 칸 순서는 열린 것 많은 순(같으면 이름 순). */
export function buildManagerColumns(week: readonly WeekConfirmAlert[], crm: readonly CrmDiffAlert[]): AlertManagerColumn[] {
  const map = new Map<string, AlertManagerColumn>()
  const add = (manager: string | null, entry: AlertEntry, open: boolean) => {
    const name = alertManagerName(manager)
    let column = map.get(name)
    if (!column) {
      column = { manager: name, raw: normalizeBranchMemberName(manager), entries: [], open: 0 }
      map.set(name, column)
    }
    column.entries.push(entry)
    if (open) column.open += 1
  }
  for (const item of crm) add(item.manager, { kind: "crm", key: item.key, item }, !item.handled)
  for (const item of week) add(item.manager, { kind: "week", key: item.key, item }, true)
  const columns = Array.from(map.values())
  for (const column of columns) {
    column.entries = column.entries
      .map((entry, index) => ({ entry, index }))
      .sort((a, b) => entryRank(a.entry) - entryRank(b.entry) || a.index - b.index)
      .map(({ entry }) => entry)
  }
  return columns.sort(
    (a, b) =>
      b.open - a.open ||
      Number(a.raw == null) - Number(b.raw == null) ||
      a.manager.localeCompare(b.manager, "ko"),
  )
}

/** 표 칸 하나의 표시 — 금액 불일치(●) · 확정 안 됨(◐). */
export interface AlertGridMark {
  key: string
  kind: "crm" | "week"
  /** 칸 글자 — "¥12,000" · "W4 ¥1,500" */
  text: string
  /** 마우스를 올리면 — "CRM ¥9,600 / 매출시트 ¥12,000" */
  hint: string
  /** 확인 중/끝난 CRM 차이 — 흐리게 */
  handled: boolean
  /** 2주 넘게 미뤄진 주차 — 빨강 */
  late: boolean
  sheetRow: number | null
}

export interface AlertGridRow {
  key: string
  customer: string
  manager: string
  sheetRow: number | null
  /** 달 키 → 표시들 */
  cells: Record<string, AlertGridMark[]>
}

/** 달을 모르는 CRM 줄의 열 키 */
export const ALERT_GRID_UNKNOWN_MONTH = "?"

/**
 * 시안 E3 — 알림이 있는 고객사만, 고객사 × 달 표. 열은 알림이 있는 달만(오래된 순, 달 모름은 맨 끝).
 * 행 순서는 담당 → 고객사. 같은 장부 행(rowId)이면 한 줄, 장부 행이 없는 CRM 줄은 고객 이름으로 묶는다.
 */
export function buildAlertGrid(
  week: readonly WeekConfirmAlert[],
  crm: readonly CrmDiffAlert[],
): { months: string[]; rows: AlertGridRow[] } {
  const rows = new Map<string, AlertGridRow>()
  const months = new Set<string>()
  const rowFor = (rowId: string | null, customer: string, manager: string | null, sheetRow: number | null) => {
    const key = rowId ?? `customer::${normalizedAccountKey(customer) || customer}`
    let row = rows.get(key)
    if (!row) {
      row = { key, customer, manager: alertManagerName(manager), sheetRow, cells: {} }
      rows.set(key, row)
    }
    if (row.sheetRow == null && sheetRow != null) row.sheetRow = sheetRow
    return row
  }
  const put = (row: AlertGridRow, month: string, mark: AlertGridMark) => {
    months.add(month)
    ;(row.cells[month] ??= []).push(mark)
  }
  for (const item of crm) {
    const line = crmAlertLine(item)
    const month = item.month && /^\d{4}-\d{2}$/.test(item.month) ? item.month : ALERT_GRID_UNKNOWN_MONTH
    put(rowFor(item.rowId, item.customer, item.manager, item.sheetRow), month, {
      key: item.key,
      kind: "crm",
      text: item.sheet == null || item.sheet === 0 ? "시트 없음" : formatMoneyExact(item.sheet),
      hint: line.compareExact,
      handled: item.handled,
      late: false,
      sheetRow: item.sheetRow,
    })
  }
  for (const item of week) {
    put(rowFor(item.rowId, item.customer, item.manager, item.sheetRow), item.month, {
      key: item.key,
      kind: "week",
      text: `W${item.week + 1} ${formatMoneyExact(item.amount)}`,
      hint: weekAlertLine(item).compare,
      handled: false,
      late: item.overdueWeeks >= 2,
      sheetRow: item.sheetRow,
    })
  }
  const sortedMonths = Array.from(months).sort((a, b) =>
    a === ALERT_GRID_UNKNOWN_MONTH ? 1 : b === ALERT_GRID_UNKNOWN_MONTH ? -1 : a.localeCompare(b),
  )
  const sortedRows = Array.from(rows.values()).sort(
    (a, b) => managerSortKey(a.manager).localeCompare(managerSortKey(b.manager), "ko") || a.customer.localeCompare(b.customer, "ko"),
  )
  return { months: sortedMonths, rows: sortedRows }
}

// ── 매니저 확인(체크) — 12/5 "매니저별 체크 및 확인 버튼(미니멀하게)" ──────────────────────────────────────────

/**
 * 확인 결과 셋(12/5) — 확인했고 시트를 고침 · 확인했고 본사(HQ)에 수정을 요청함 · 문제가 아닌데 알림이 뜸(오탐).
 * 셋 다 "고칠 것" 수에서 빠진다. 본사 요청은 칸 머리에 "본사 대기 N"으로 따로 센다.
 */
export const ALERT_CHECK_STATUSES = ["fixed", "hq_requested", "not_issue"] as const
export type AlertCheckStatus = (typeof ALERT_CHECK_STATUSES)[number]
export const ALERT_CHECK_STATUS_LABEL: Record<AlertCheckStatus, string> = {
  fixed: "수정함",
  hq_requested: "본사에 수정 요청",
  not_issue: "문제 없음",
}

export function isAlertCheckStatus(value: unknown): value is AlertCheckStatus {
  return typeof value === "string" && (ALERT_CHECK_STATUSES as readonly string[]).includes(value)
}

export interface AlertCheckState {
  status: AlertCheckStatus
  fingerprint: string
  checkedBy: string
  checkedAt: string
}

/**
 * 확인 기록의 열쇠 — 시트 탭 행 번호(줄이 밀리면 바뀐다) 대신 고객 · 달(주차)로 만든다.
 *  CRM 차이: `crm|<고객 정규화 키>|<달>` · 주차 확정: `week|<장부 행 id>::<달>::w<주차>`
 */
export function alertCheckKey(entry: AlertEntry): string {
  if (entry.kind === "week") return `week|${entry.item.key}`
  const item = entry.item
  return `crm|${normalizedAccountKey(item.customer) || item.customer.trim()}|${item.month ?? item.monthLabel.trim()}`
}

/** 확인할 때의 숫자 — 숫자가 바뀌면(시트를 고쳤는데 여전히 다르면) 확인이 풀린다. */
export function alertCheckFingerprint(entry: AlertEntry): string {
  if (entry.kind === "week") return `amount:${entry.item.amount}`
  return `crm:${entry.item.crm ?? ""}/sheet:${entry.item.sheet ?? ""}`
}

/** 지금 숫자 그대로 확인된 것인가 — 확인 기록이 있고 숫자가 같을 때만. */
export function alertCheckOf(entry: AlertEntry, checks: ReadonlyMap<string, AlertCheckState>): AlertCheckState | null {
  const record = checks.get(alertCheckKey(entry))
  return record && record.fingerprint === alertCheckFingerprint(entry) ? record : null
}

/** "확인 김가람 · 12/5 14:20" 의 시각 부분(KST). */
export function alertCheckedAtLabel(iso: string): string {
  const time = Date.parse(iso)
  if (!Number.isFinite(time)) return ""
  const kst = new Date(time + 9 * 60 * 60 * 1000)
  return `${kst.getUTCMonth() + 1}/${kst.getUTCDate()} ${String(kst.getUTCHours()).padStart(2, "0")}:${String(kst.getUTCMinutes()).padStart(2, "0")}`
}

// ── 간략 요약(12/5 "간략한 요약으로") ───────────────────────────────────────────────────────────────

export interface AlertsBrief {
  /** "확정 안 된 주차 6 · CRM과 금액 불일치 5(1건 확인 중)" */
  counts: string
  /** 가장 오래 밀린 주차 — "다솜학원 11월 W4 · 4주째 미뤄짐" (없으면 null) */
  oldest: string | null
  /** 아무도 안 본 CRM 차이 중 가장 큰 것 — "보람학원 11월 · 차이 ¥60만" (없으면 null) */
  biggest: string | null
}

/** 위 요약 한 덩어리 — 건수 한 줄과 "가장 급한 것" 둘. 넘긴 목록(이미 범위로 거른 것) 그대로 센다. */
export function alertsBrief(weekItems: readonly WeekConfirmAlert[], crmItems: readonly CrmDiffAlert[]): AlertsBrief {
  const handled = crmItems.filter((item) => item.handled).length
  const counts = `확정 안 된 주차 ${weekItems.length.toLocaleString("ko-KR")} · CRM과 금액 불일치 ${crmItems.length.toLocaleString("ko-KR")}${handled > 0 ? `(${handled}건 확인 중)` : ""}`
  const oldestItem = weekItems.reduce<WeekConfirmAlert | null>((best, item) => (best == null || item.overdueWeeks > best.overdueWeeks ? item : best), null)
  const open = crmItems.filter((item) => !item.handled && item.diff != null)
  const biggestItem = open.reduce<CrmDiffAlert | null>((best, item) => (best == null || Math.abs(item.diff ?? 0) > Math.abs(best.diff ?? 0) ? item : best), null)
  return {
    counts,
    oldest: oldestItem ? `${oldestItem.customer} ${oldestItem.weekLabel} · ${overdueLabel(oldestItem.overdueWeeks)}` : null,
    biggest: biggestItem ? `${biggestItem.customer} ${alertMonthLabel(biggestItem.month, biggestItem.monthLabel)} · 차이 ${formatMoney(Math.abs(biggestItem.diff ?? 0))}` : null,
  }
}
