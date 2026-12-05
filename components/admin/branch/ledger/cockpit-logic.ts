// 콕핏(렌즈 "cockpit") 순수 함수 — 이번 주 확인 고르기 · 다음 주로 옮기기 계획 · 되돌리기 계획 · 내 기록 · 딜 달 흐름.
// 화면은 ledger/CockpitWorkspace.tsx(콕핏), ledger/ForecastBoard.tsx(보드 카드 흐름 팝오버)다.
//
// "무조건 매출시트가 우선" — 여기서는 금액을 새로 계산하지 않는다. 카드 금액 · 확도는 보드 모델(buildForecastBoardModel —
// rowWeeklySplit · 적용 초안 주차 확도 · 시트 칸 글자색)을 그대로 읽고, 옮기기 · 확정은 기존 칸 저장(onCommitCell → 체크 큐 초안)
// 으로만 간다. 시트 값과 장부 항목을 합치는 규칙(lib/branch/ledger-overlay.ts)은 건드리지 않는다.

import { CONFIDENCE_TOKENS, type ConfidenceKey } from "@/lib/branch/confidence-tokens"
import { formatMoney } from "@/lib/branch/ledger-format"
import { getBusinessDateParts } from "@/lib/business-time"
import { weekIndexOfDate } from "@/lib/branch/sheet-weeks"
import { buildForecastBoardModel, type ForecastBoardCard } from "./forecast-board-model"
import type { MatrixPendingDraft } from "./rev-matrix-logic"
import {
  draftConfidenceFromMetadata,
  ledgerMonthWeekCount,
  mergedWeeklyFromMetadata,
  metadataString,
  type LedgerDraft,
  type LedgerRevenueRow,
  type RevProductCategory,
} from "./shared"
import type { LedgerEntry } from "./useLedgerDraftQueue"
import { shiftMonth } from "./workbench-shared"

// ── 주차 ──────────────────────────────────────────────────────────────────────────────────────

/**
 * 날짜('YYYY-MM-DD', KST 영업일)가 그 달 몇째 주차인가(0~). 시트와 같은 월~일 주 규칙이다(lib/branch/sheet-weeks.ts — 시트 읽기 ·
 * 쓰기 · 건별 시트의 이번 주 열과 같은 함수): W1 = 1일, W2.. = 그 뒤 월요일마다, 마지막 칸이 남은 날을 맡는다.
 * 시트에 W5 가 없는 달(2월)은 W4. (2026-12-05 — 예전 1 · 8 · 15 · 22 · 29일 구획을 버렸다.)
 */
export function ledgerWeekIndexOfDate(date: string): number {
  try {
    return weekIndexOfDate(date, ledgerMonthWeekCount(date.slice(0, 7)))
  } catch {
    return 0
  }
}

/** "12월 W1" */
export function cockpitWeekLabel(month: string, week: number): string {
  return `${Number(month.slice(5, 7))}월 W${week + 1}`
}

/** 한 주차의 다음 주차 — 그 달 마지막 주차(2월은 W4)면 다음 달 W1. */
export function nextLedgerWeek(month: string, week: number): { month: string; week: number } {
  if (week + 1 < ledgerMonthWeekCount(month)) return { month, week: week + 1 }
  return { month: shiftMonth(month, 1), week: 0 }
}

/** '다음 주로'가 옮겨 놓는 곳 — 오늘(KST)이 든 주차의 다음 주차. 지난 주에서 넘어온 금액도 오늘 기준 다음 주로 간다. */
export function cockpitDeferTarget(today: string): { month: string; week: number } {
  return nextLedgerWeek(today.slice(0, 7), ledgerWeekIndexOfDate(today))
}

// 행 단위 확도 톤(다른 달 고치기 목록) — 보드 카드 톤과 동일 규약(전액 확정=확정, 고확도 보유=고확도, 나머지=예정).
// 부분 확정은 톤을 올리지 않는다(셀 합산 인플레 착시 방지). 합계가 0 이하(환불·빈 달)면 예정(확도 색은 양수만, D2).
// 예전 콕핏 딜 목록(CockpitDealList)에서 옮겼다.
export function rowConfidenceTone(amount: number, confirmed: number, high: number): ConfidenceKey {
  if (amount <= 0) return "expected"
  if (confirmed >= amount - 1) return "confirmed"
  if (high > 0) return "high-confidence"
  return "expected"
}

// ── 대기 초안의 한 주차 ─────────────────────────────────────────────────────────────────────────

export interface CockpitPendingCell {
  amount: number
  confidence: ConfidenceKey
}

/**
 * 그 칸(행 · 달 · 주차)에 걸린 대기 초안(체크 큐 draft|checked)이 그 주차에 둔 값. 주차 병합 초안(metadata.weekly)이면 그 주차 값,
 * 한 주차 초안이면 그 주차일 때만, 주차 없는 월 금액 초안이면 모른다(null).
 */
export function pendingWeekCell(pending: MatrixPendingDraft | null | undefined, week: number): CockpitPendingCell | null {
  if (!pending) return null
  if (pending.weekly) {
    const amount = Math.max(Number(pending.weekly[week] ?? 0) || 0, 0)
    return { amount, confidence: pending.weeklyConfidence?.[week] ?? pending.confidence }
  }
  if (pending.week === week) return { amount: Math.max(pending.amount, 0), confidence: pending.weeklyConfidence?.[week] ?? pending.confidence }
  return null
}

// ── 이번 주 확인 ────────────────────────────────────────────────────────────────────────────────

export interface CockpitWeekItem {
  /** `${rowId}::${month}::w${week}` — 처리 기록 · 목록 키. */
  key: string
  rowId: string
  customer: string
  productCategory: Exclude<RevProductCategory, "all">
  manager: string | null
  team: string | null
  sheetRow: number | null
  month: string
  /** 0~4 */
  week: number
  /** 지금 장부(시트 + 적용 항목)의 그 주차 금액. */
  amount: number
  /** 지금 장부의 그 주차 확도(보드 카드와 같은 판정). */
  confidence: ConfidenceKey
  /** 이번 주보다 앞선 주차(이번 달 앞 주, 이번 달 첫 주면 지난달 마지막 주)에서 아직 확정 안 된 금액. */
  carried: boolean
  /** "12월 W1" · 넘어온 것은 "11월 W5 → 12월 W1". */
  when: string
  /** 장부에서 넣은 행의 메모(시트 행은 데이터 계약에 비고가 없다). */
  memo: string | null
  /** 그 칸의 대기 초안 값(있으면) — 체크 큐에 이미 올라 있다. */
  pending: CockpitPendingCell | null
  /** 대기 초안이 이미 확정했거나(확정) 0 으로 옮겼다 — 이번 주 할 일에서 빠지고 '처리한 것'에 체크 대기로 보인다. */
  queued: boolean
  /** 칸을 고칠 수 없는 까닭(장부 입력 행 · 정정 · 환불) — 있으면 확정 · 다음 주로 버튼이 잠긴다. */
  lockReason: string | null
}

/** 주차 칸 키 `${rowId}::${month}::w${week}` — 콕핏 처리 기록 · 보드 "넘어옴" · 알림 탭이 같은 키를 쓴다. */
export function weekCellKey(rowId: string, month: string, week: number): string {
  return `${rowId}::${month}::w${week}`
}

/** 대기 초안이 그 칸을 이미 확정했거나 0 으로 옮겼다 — 할 일에서 빠진다(체크 대기). */
export function isPendingHandled(pending: CockpitPendingCell | null | undefined): boolean {
  return Boolean(pending && (pending.amount <= 0 || pending.confidence === "confirmed"))
}

/**
 * 그 달 주차 범위(fromWeek~toWeek, 0-based)에서 확정 안 된 카드 — 보드 모델(buildForecastBoardModel) 그대로라 보드 · 콕핏 ·
 * 알림 탭이 같은 금액 · 확도를 말한다. 월합계만(주차 미배정) 금액은 주차가 없어 넣지 않는다. 새 산식 없음.
 */
export function unconfirmedWeekCards(
  rows: LedgerRevenueRow[],
  month: string,
  fromWeek: number,
  toWeek: number,
  today: string,
): Array<{ month: string; week: number; card: ForecastBoardCard }> {
  if (toWeek < fromWeek) return []
  const model = buildForecastBoardModel(rows, month, today)
  const out: Array<{ month: string; week: number; card: ForecastBoardCard }> = []
  for (let index = Math.max(0, fromWeek); index <= Math.min(4, toWeek); index += 1) {
    for (const card of model.columns[index]?.cards ?? []) {
      if (card.confidence === "confirmed") continue
      out.push({ month, week: index, card })
    }
  }
  return out
}

export interface CockpitWeekTodo {
  month: string
  week: number
  items: CockpitWeekItem[]
}

/**
 * 이번 주 확인 목록 — 오늘(KST)이 든 주차의 확정 안 된 금액 + 넘어온 것(이번 달 앞 주차의 확정 안 된 금액, 이번 달 첫 주면 지난달
 * 마지막 주차까지). 카드는 보드 모델 그대로(buildForecastBoardModel — 같은 rows, 같은 today)라 보드와 콕핏이 같은 금액 · 확도를 말한다.
 * 월합계만(주차 미배정) 금액은 주차가 없어 넣지 않는다. 넘어온 것이 먼저, 그 안에서 금액 큰 순.
 */
export function buildCockpitWeekTodo(input: {
  rows: LedgerRevenueRow[]
  today: string
  pendingCell?: (rowId: string, month: string, week: number) => CockpitPendingCell | null
  lockReason?: (row: LedgerRevenueRow, month: string) => string | null
}): CockpitWeekTodo {
  const month = input.today.slice(0, 7)
  const week = ledgerWeekIndexOfDate(input.today)
  const rowById = new Map(input.rows.map((row) => [row.id, row]))
  const current = cockpitWeekLabel(month, week)
  const items: CockpitWeekItem[] = []

  const collect = (scanMonth: string, fromWeek: number, toWeek: number) => {
    for (const { card, week: index } of unconfirmedWeekCards(input.rows, scanMonth, fromWeek, toWeek, input.today)) {
      const row = rowById.get(card.rowId)
      if (!row) continue
      const carried = !(scanMonth === month && index === week)
      const pending = input.pendingCell?.(card.rowId, scanMonth, index) ?? null
      items.push({
        key: weekCellKey(card.rowId, scanMonth, index),
        rowId: card.rowId,
        customer: card.customer,
        productCategory: card.productCategory,
        manager: card.manager,
        team: card.team,
        sheetRow: card.sheetRow,
        month: scanMonth,
        week: index,
        amount: card.amount,
        confidence: card.confidence,
        carried,
        when: carried ? `${cockpitWeekLabel(scanMonth, index)} → ${current}` : current,
        memo: row.draftNote?.trim() ? row.draftNote.trim() : null,
        pending,
        queued: isPendingHandled(pending),
        lockReason: input.lockReason?.(row, scanMonth) ?? null,
      })
    }
  }

  // 이번 달 첫 주면 지난달 마지막 주차(2월이면 W4 — 시트에 없는 W5 칸 값까지)도 넘어온 것이다.
  if (week === 0) {
    const previous = shiftMonth(month, -1)
    collect(previous, ledgerMonthWeekCount(previous) - 1, 4)
  }
  collect(month, 0, week)

  items.sort((a, b) => Number(b.carried) - Number(a.carried) || b.amount - a.amount || a.customer.localeCompare(b.customer, "ko"))
  return { month, week, items }
}

// ── 칸 저장 계획(확정 · 다음 주로 · 되돌리기) ──────────────────────────────────────────────────────

/** 기존 칸 저장(onCommitCell) 한 번. confidenceTouched = 사용자가 확도를 골랐다(시트 글자색까지 바꾼다). */
export interface CockpitCellCommit {
  month: string
  week: number
  amount: number
  confidence: ConfidenceKey
  confidenceTouched: boolean
}

const CONFIDENCE_RANK: Record<ConfidenceKey, number> = { expected: 0, "high-confidence": 1, confirmed: 2 }

/** 둘 중 낮은 확도 — 합쳐진 칸이 미확정 금액을 올려 보이지 않게(dominantWeeklyConfidence 의 동률 규약과 같은 방향). */
export function lowerConfidence(a: ConfidenceKey, b: ConfidenceKey): ConfidenceKey {
  return CONFIDENCE_RANK[a] <= CONFIDENCE_RANK[b] ? a : b
}

/** [들어옴 · 확정] — 같은 금액, 확도만 확정. */
export function planConfirmCommit(item: Pick<CockpitWeekItem, "month" | "week">, amount: number): CockpitCellCommit {
  return { month: item.month, week: item.week, amount, confidence: "confirmed", confidenceTouched: true }
}

/**
 * [다음 주로] — 그 주차 금액을 오늘 기준 다음 주차로 옮긴다. 받는 칸을 먼저(기존 금액 + 옮긴 금액), 그다음 보낸 칸을 0 으로.
 *  - 같은 달이면 두 저장이 같은 (행, 달)이라 기존 칸 저장이 응답 전 저장에 이어 붙여 초안 한 건(주차 병합)이 된다.
 *  - 다른 달(그 달 마지막 주차 → 다음 달 W1)이면 달마다 초안 한 건씩, 두 건.
 * 받는 칸을 먼저 쓰는 까닭: 금액 0 인 초안이 잠깐이라도 생기지 않게(주차 합 0 초안은 저장 검증에 걸린다).
 * 확도는 옮긴 금액의 것을 지킨다. 받는 칸에 이미 금액이 있으면 둘 중 낮은 확도(한 칸은 확도 하나뿐이다).
 */
export function planDeferCommits(input: {
  month: string
  week: number
  amount: number
  confidence: ConfidenceKey
  target: { month: string; week: number }
  targetExisting: number
  targetConfidence: ConfidenceKey | null
}): { commits: CockpitCellCommit[]; crossMonth: boolean } {
  const { target } = input
  if (input.amount <= 0 || (target.month === input.month && target.week === input.week)) return { commits: [], crossMonth: false }
  const existing = Math.max(Number(input.targetExisting) || 0, 0)
  const confidence = existing > 0 && input.targetConfidence ? lowerConfidence(input.confidence, input.targetConfidence) : input.confidence
  return {
    commits: [
      { month: target.month, week: target.week, amount: existing + input.amount, confidence, confidenceTouched: true },
      { month: input.month, week: input.week, amount: 0, confidence: input.confidence, confidenceTouched: false },
    ],
    crossMonth: target.month !== input.month,
  }
}

/**
 * 바로 저장(T-D1)용 — 칸 저장들을 달마다 묶는다(처음 나온 달 순서, 달 안은 넘긴 순서 그대로).
 * 서버는 그 달 주차 칸 전체를 baseline 과 비교하므로(plan.ts), 같은 (행, 달)을 요청 두 건으로 보내면 뒤의 것이 conflict 다.
 * 같은 달 묶음은 앞 칸들을 병합 기준에만 올리고 마지막 칸 저장 한 건으로 그 달을 쓴다(SalesLedgerWorkbench commitCockpitCells).
 */
export function groupCockpitCommitsByMonth(commits: readonly CockpitCellCommit[]): CockpitCellCommit[][] {
  const groups = new Map<string, CockpitCellCommit[]>()
  for (const commit of commits) {
    const group = groups.get(commit.month)
    if (group) group.push(commit)
    else groups.set(commit.month, [commit])
  }
  return [...groups.values()]
}

/** 처리 전 그 칸의 모습 — 되돌리기가 쓴다. hadPending: 그 (행, 달)에 이미 대기 초안이 있었다(새로 만든 초안이 아니다). */
export interface CockpitTouchedCell {
  month: string
  week: number
  prevAmount: number
  prevConfidence: ConfidenceKey
  hadPending: boolean
}

/**
 * 되돌리기 계획 — 달마다:
 *  - 처리 전에 대기 초안이 없었다(이번 처리가 새 초안을 만들었다) → 그 초안을 취소(cancelled 전이 — 기존 '실행 취소'와 같은 길).
 *  - 대기 초안이 있었다(이번 처리가 그 초안에 합쳐졌다) → 취소하면 그 전 대기값까지 사라지므로, 처리 전 값을 같은 칸 저장으로 다시 쓴다.
 */
export function planCockpitUndo(cells: CockpitTouchedCell[]): { cancelMonths: string[]; recommits: CockpitCellCommit[] } {
  const cancelMonths: string[] = []
  const recommits: CockpitCellCommit[] = []
  const months = Array.from(new Set(cells.map((cell) => cell.month)))
  for (const month of months) {
    const inMonth = cells.filter((cell) => cell.month === month)
    if (inMonth.every((cell) => !cell.hadPending)) {
      cancelMonths.push(month)
      continue
    }
    for (const cell of inMonth) {
      recommits.push({ month, week: cell.week, amount: cell.prevAmount, confidence: cell.prevConfidence, confidenceTouched: false })
    }
  }
  return { cancelMonths, recommits }
}

// ── 내 기록 ─────────────────────────────────────────────────────────────────────────────────────

/** queued = 체크 대기(draft|checked) · applied = 적용됨 · reversed = 되돌림(적용 뒤 상쇄) · cancelled = 취소. */
export type CockpitLogStatus = "queued" | "applied" | "reversed" | "cancelled"
export type CockpitLogFilter = "week" | "month" | "all" | "queued"

export const COCKPIT_LOG_STATUS_LABELS: Record<CockpitLogStatus, string> = {
  queued: "체크 대기",
  applied: "적용됨",
  reversed: "되돌림",
  cancelled: "취소",
}

export interface CockpitLogItem {
  id: string
  /** 초안 id(체크 큐에서 찾는 열쇠). 초안 목록 밖의 적용 항목이면 그 항목의 draftId(없으면 null). */
  draftId: string | null
  /** 정렬 · 필터 기준 시각(ISO) — 마지막으로 바뀐 때. */
  at: string
  customer: string
  manager: string
  month: string
  amount: number
  status: CockpitLogStatus
  /** "12월 W1 · 확정" · "새 딜 · 1월" … */
  what: string
  sheetRow: number | null
}

export function draftLogStatus(draft: Pick<LedgerDraft, "status">, reversed: boolean): CockpitLogStatus {
  if (draft.status === "draft" || draft.status === "checked") return "queued"
  if (draft.status === "applied") return reversed ? "reversed" : "applied"
  return "cancelled"
}

function weekPartOf(metadata: Record<string, unknown> | undefined): string {
  const weekly = mergedWeeklyFromMetadata(metadata)
  if (weekly) {
    const weeks = weekly.map((value, index) => (value > 0 ? `W${index + 1}` : null)).filter(Boolean)
    return weeks.length > 0 ? weeks.join("·") : "주차 0"
  }
  const token = metadataString(metadata, "week")
  if (token && /^w[1-5]$/.test(token)) return token.toUpperCase()
  return "월 합계"
}

/** 기록 한 줄의 설명 — 무슨 달 · 어느 주차 · 어떤 확도로 넣었나(새 딜이면 새 딜). */
export function draftLogWhat(draft: Pick<LedgerDraft, "kind" | "month" | "metadata">): string {
  const monthLabel = `${Number(draft.month.slice(5, 7))}월`
  const confidence = CONFIDENCE_TOKENS[draftConfidenceFromMetadata(draft.metadata)].label
  const head = draft.kind === "new-row" ? `새 딜 · ${monthLabel}` : monthLabel
  return `${head} ${weekPartOf(draft.metadata)} · ${confidence}`
}

/**
 * 내 기록 — 범위 안(inScope) 초안 전부(상태 무관) + 초안 목록(최근 50건) 밖으로 밀린 적용 항목. 최신순.
 * '내 것'은 초안 작성자가 아니라 담당 범위(inScope — 장부 결재 바 · 체크 큐 일괄과 같은 판정)로 고른다: 화면은 로그인 계정의
 * 담당자 이름만 알고 작성자 표기(created_by)는 서버 계정 이름이라 둘을 맞출 수 없다.
 */
export function buildCockpitLog(input: {
  drafts: LedgerDraft[]
  entries: LedgerEntry[]
  reversedDraftIds: ReadonlySet<string>
  inScope: (item: { manager: string; team: string }) => boolean
}): CockpitLogItem[] {
  const items: CockpitLogItem[] = []
  const draftIds = new Set<string>()
  for (const draft of input.drafts) {
    draftIds.add(draft.id)
    if (!input.inScope(draft)) continue
    items.push({
      id: draft.id,
      draftId: draft.id,
      at: draft.updatedAt || draft.createdAt,
      customer: draft.customer,
      manager: draft.manager,
      month: draft.month,
      amount: draft.amount,
      status: draftLogStatus(draft, input.reversedDraftIds.has(draft.id)),
      what: draftLogWhat(draft),
      sheetRow: draft.sourceSheetRow ?? null,
    })
  }
  for (const entry of input.entries) {
    if (entry.draftId && draftIds.has(entry.draftId)) continue
    if (!input.inScope(entry)) continue
    const reversed = entry.entryStatus === "reversed" || (entry.draftId != null && input.reversedDraftIds.has(entry.draftId))
    items.push({
      id: `entry:${entry.id}`,
      draftId: entry.draftId ?? null,
      at: (reversed ? entry.reversedAt : null) ?? entry.appliedAt ?? entry.updatedAt,
      customer: entry.customer,
      manager: entry.manager,
      month: entry.month,
      amount: entry.amount,
      status: reversed ? "reversed" : "applied",
      what: draftLogWhat({ kind: entry.entryType === "manual-new" ? "new-row" : "edit-row", month: entry.month, metadata: entry.metadata }),
      sheetRow: entry.sourceSheetRow ?? null,
    })
  }
  items.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
  return items
}

/** ISO 시각 → KST 영업일('YYYY-MM-DD'). 읽을 수 없으면 null. */
export function kstDateOf(at: string | null | undefined): string | null {
  if (!at) return null
  const time = Date.parse(at)
  if (!Number.isFinite(time)) return null
  return getBusinessDateParts(new Date(time)).date
}

/** 같은 장부 주차(같은 달 · 같은 주차 구획)인가. */
export function sameLedgerWeek(a: string, b: string): boolean {
  return a.slice(0, 7) === b.slice(0, 7) && ledgerWeekIndexOfDate(a) === ledgerWeekIndexOfDate(b)
}

export function filterCockpitLog(items: CockpitLogItem[], filter: CockpitLogFilter, today: string): CockpitLogItem[] {
  if (filter === "all") return items
  if (filter === "queued") return items.filter((item) => item.status === "queued")
  return items.filter((item) => {
    const date = kstDateOf(item.at)
    if (!date) return false
    return filter === "week" ? sameLedgerWeek(date, today) : date.slice(0, 7) === today.slice(0, 7)
  })
}

/** 오른쪽 '내가 넣은 것' 세 칸 — 체크 대기(지금 전부) · 이번 주 적용됨 · 되돌려짐(지금 전부). */
export function cockpitLogCounts(items: CockpitLogItem[], today: string): { queued: number; appliedThisWeek: number; reversed: number } {
  let queued = 0
  let appliedThisWeek = 0
  let reversed = 0
  for (const item of items) {
    if (item.status === "queued") queued += 1
    else if (item.status === "reversed") reversed += 1
    else if (item.status === "applied") {
      const date = kstDateOf(item.at)
      if (date && sameLedgerWeek(date, today)) appliedThisWeek += 1
    }
  }
  return { queued, appliedThisWeek, reversed }
}

/** 이번 달 내가 넣은 금액 — 이번 달(KST)에 마지막으로 바뀐 체크 대기 · 적용됨 기록의 초안 금액 합(취소 · 되돌림은 빼고). */
export function cockpitLogMonthSum(items: CockpitLogItem[], today: string): number {
  let sum = 0
  for (const item of items) {
    if (item.status !== "queued" && item.status !== "applied") continue
    const date = kstDateOf(item.at)
    if (date && date.slice(0, 7) === today.slice(0, 7)) sum += item.amount
  }
  return sum
}

// ── 딜 · 달 흐름(보드 카드 팝오버) ─────────────────────────────────────────────────────────────────

export interface DealHistoryEvent {
  at: string
  /** "12/2" (KST) */
  day: string
  text: string
}

function dayLabel(at: string): string {
  const date = kstDateOf(at)
  return date ? `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}` : "—"
}

/**
 * 그 딜 · 그 달의 장부 흐름 — 이 화면이 가진 초안 · 장부 항목에서만 고른다(새 조회 없음): 입력 · 체크 · 적용 · 되돌림 · 취소를 날짜순.
 * 기존 딜 칸 수정(edit-row)은 원천 딜 id 로, 새 딜(new-row)은 그 초안에서 나온 행이거나 같은 고객 이름으로 잇는다.
 * 비어 있으면 시트 값 그대로(장부에서 손댄 적 없음)다.
 */
export function buildDealMonthHistory(input: {
  row: Pick<LedgerRevenueRow, "id" | "customer" | "sourceDealId" | "ledgerOrigin" | "draftId">
  month: string
  drafts: LedgerDraft[]
  entries: LedgerEntry[]
  reversedDraftIds: ReadonlySet<string>
}): DealHistoryEvent[] {
  const { row, month } = input
  const dealKey = row.sourceDealId ?? (row.ledgerOrigin === "sheet" ? row.id : null)
  const customer = row.customer.trim()
  const matches = input.drafts.filter((draft) => {
    if (draft.month !== month) return false
    if (row.draftId && draft.id === row.draftId) return true
    if (draft.kind === "edit-row") {
      const draftDeal = draft.sourceDealId ?? metadataString(draft.metadata, "sourceDealId")
      return dealKey != null && draftDeal === dealKey
    }
    return draft.customer.trim() === customer
  })
  const entryByDraft = new Map<string, LedgerEntry>()
  for (const entry of input.entries) if (entry.draftId) entryByDraft.set(entry.draftId, entry)
  const events: DealHistoryEvent[] = []
  const push = (at: string | null | undefined, text: string) => {
    if (!at) return
    events.push({ at, day: dayLabel(at), text })
  }
  for (const draft of matches) {
    push(draft.createdAt, `${draftLogWhat(draft)} 입력 ${formatMoney(draft.amount)}`)
    if (draft.checkedAt) push(draft.checkedAt, "체크")
    const entry = entryByDraft.get(draft.id)
    if (draft.status === "applied") push(entry?.appliedAt ?? draft.updatedAt, "장부에 적용")
    if (draft.status === "applied" && (input.reversedDraftIds.has(draft.id) || entry?.entryStatus === "reversed")) {
      push(entry?.reversedAt ?? draft.updatedAt, entry?.reversalReason ? `되돌림 — ${entry.reversalReason}` : "되돌림")
    }
    if (draft.status === "cancelled") push(draft.updatedAt, "초안 취소")
  }
  events.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
  return events
}
