// 초안 하나를 그 달 주차 칸 쓰기로 바꾸는 규칙 — 순수 모듈(클라이언트 겸용: 칸 아래 힌트도 이 함수).
//
// 결정(ADR-011 + 양방향 기획 2026-12-04 T-D3·T-D4):
//  - 쓰는 것은 기존 행의 주차 칸 금액·확도 글자색, 그리고 같은 달 안의 칸 옮기기·비우기뿐. 달 전체 삭제는 하지 않는다.
//  - 지난 달 이전 칸은 금액·색 모두 거절(past_week — 시트 가이드 "지난 달은 팀장에게 먼저"). 이번 달은 지난 주도 금액을
//    쓸 수 있다(T-D3).
//  - 색은 파랑(고확도)·검정(예정)만 쓴다. 빨강(확정)은 시트의 ✓ 스크립트만 칠한다(사용자 결정 1·T-D4):
//      · 값이 있고 글자가 빨간 칸(확정)은 금액·색·비우기 모두 거절(confirmed_cell). 시트에서 ✓ 를 풀고 고친다.
//      · 사용자가 확도로 '확정'을 직접 골랐으면 거절(confirm_in_sheet). 화면이 채운 시드 확도가 '확정'이면 새로 쓰는 칸은 검정.
//  - 칸 비우기(옮기기의 원래 칸 포함)는 값 없음 + 검정 글자로 쓴다. baseline 이 live 와 같을 때만 계획된다(plan.ts — 다르면 conflict).
//  - 월 칸 수정(주차 없음): 값 있는 주차 1칸 → 그 칸, 0칸 → 첫 결제일 주차 → 이번 달이면 오늘 주차 → w1,
//    2칸 이상 + 금액 변경 → 거절(week_ambiguous). 확도만 바꾸면 값 있는 칸 전부를 그 색으로.
//  - 주차 칸 하나를 가리킨 초안(metadata.week "w1".."w5", weekly 없음 — 매트릭스 주차 칸·레일의 주차 고르기):
//    장부는 그 달 값을 그 주차에 둔다 → 시트도 그 주차에 그 달 금액을 쓰고, 값 있던 다른 주차 칸은 비운다(같은 달 옮기기).
//  - 빈 칸에 새로 쓸 때는 색을 반드시 명시한다(빈 칸에도 빨강·파랑이 숨어 있다).
//  - 값 있는 칸의 색은 사용자가 그 칸(주차 단위면 그 주차)의 확도를 직접 바꿨을 때만 쓴다(confidenceTouched·
//    weeklyConfidenceTouched). 화면이 채운 시드 확도는 시트 글자색과 다를 수 있다.
//
// 주차 시작일(시트 가이드, 2026-12-04): 주는 월~일이다. w1 은 1일에 시작하고 w2..w5 는 그 뒤 월요일마다 시작한다.
// 1일이 월요일이면 w2 는 8일이다. 마지막 주차 칸(w5, 2월은 w4)이 그 뒤 날짜를 모두 맡는다.
// parsers/rev.ts ledgerCellStart(1·8·15·22·29일)는 A1 그룹 몫이라 이 규칙으로 아직 바뀌지 않았다 — 예정 빨강 판정만 쓰므로
// 앱이 빨강을 쓰지 않는 지금은 쓰기 판정과 어긋나도 이 파일의 결과는 바뀌지 않는다.

import { type DraftConfidenceLike, type WeekColor } from "./colors"
import { SHEET_WRITE_MESSAGES } from "./messages"

export type WriteRefusal =
  | "past_week"
  | "week_ambiguous"
  | "clear_not_supported"
  | "amount_invalid"
  | "no_row_id"
  | "no_baseline"
  | "month_not_in_sheet"
  | "confirmed_cell"
  | "confirm_in_sheet"

export interface WeekWrite {
  weekIndex: number
  /** null = 값 그대로(색만). clear 면 무시한다(칸을 비운다). */
  value: number | null
  /** null = 색 그대로. 앱은 "b"·"k" 만 쓴다(clear 는 늘 "k"). */
  color: WeekColor | null
  /** true = 칸 비우기(값 없음 + 검정). 같은 달 옮기기의 원래 칸·주차 단위 초안에서 0 이 된 칸. */
  clear?: boolean
}

export interface PlanWeekWritesInput {
  month: string
  /** 그 달 주차 칸 순서대로(4~5칸). 쓰기 직전 live 로 대체 가능. */
  baselineWeeks: Array<{ value: number; color: WeekColor }>
  /** 초안 month 금액(합) */
  draftAmount: number
  /** metadata.weekly(5칸) — 있으면 주차 단위 */
  draftWeekly: number[] | null
  draftConfidence: DraftConfidenceLike
  draftWeeklyConfidence: Array<DraftConfidenceLike | null> | null
  confidenceTouched: boolean
  /**
   * 주차 단위 초안에서 주차별로 확도를 직접 골랐는지(metadata.weeklyConfidenceTouched, 5칸). 주차 단위 초안의 칸 색은
   * confidenceTouched 이고 그 주차가 여기서 true 일 때만 쓴다. 없으면 초안이 가리킨 주차(draftWeek — 매트릭스 주차 칸)만
   * 고른 것으로 본다 — 손대지 않은 주차의 글자색을 시드 확도로 덮지 않는다(빈 칸에 새로 쓰는 칸은 예외: 색을 늘 싣는다).
   */
  draftWeeklyConfidenceTouched?: boolean[] | null
  /** YYYY-MM-DD */
  firstPayment: string | null
  /** KST YYYY-MM-DD */
  today: string
  /**
   * 초안이 가리킨 주차(metadata.week "w1".."w5" → 0-based). 월 칸 수정이면 null·생략.
   * weekly 가 있으면(주차 단위 초안) 금액 칸 고르기에는 쓰지 않고, 주차별 확도 표시가 없을 때 "확도를 고른 주차"로만 본다.
   * 칸이 4개인 달은 마지막 칸으로 자른다.
   */
  draftWeek?: number | null
  /**
   * 바로 저장의 칸 비우기(metadata.clear, 금액 0 — 화면 Delete): "month" 면 그 달 값 있는 칸 전부, 주차 번호(0-based)면 그 칸만
   * 비운다(값 없음 + 검정). 금액이 0 일 때만 본다. 비울 칸이 없으면 쓸 것 없음.
   */
  clear?: "month" | number | null
}

export type PlanWeekWritesResult =
  | { ok: true; writes: WeekWrite[]; note: string }
  | { ok: false; refusal: WriteRefusal }

const YM_RE = /^(\d{4})-(0[1-9]|1[0-2])$/
const YMD_RE = /^(\d{4})-(0[1-9]|1[0-2])-(\d{2})$/
const MAX_WEEKS = 5

function dayOf(ymd: string): number | null {
  const match = YMD_RE.exec(ymd)
  if (!match) return null
  const day = Number(match[3])
  return day >= 1 && day <= 31 ? day : null
}

/**
 * 그 달 주차 칸 시작일(일, 5개) — w1 = 1일, w2 = 1일 뒤 첫 월요일, w3..w5 = 그 뒤 7일씩.
 * 1일이 월요일이면 w2 는 8일. 달 길이를 넘는 시작일(2월 w5 등)도 그대로 둔다(칸 수로 자른다).
 */
export function weekStartDays(ym: string): number[] {
  const match = YM_RE.exec(ym)
  if (!match) throw new Error(`weekStartDays: 달 형식 오류 ${ym}`)
  const dow = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 1)).getUTCDay() // 0 일 · 1 월 … 6 토
  const offset = (8 - dow) % 7 || 7
  const second = 1 + offset
  return [1, second, second + 7, second + 14, second + 21]
}

/** 그 날이 든 주차 칸(0-based) — 칸 수(weekCount, 기본 5)로 자른다(마지막 칸이 그 뒤 날짜를 모두 맡는다). */
export function weekIndexOfDate(ymd: string, weekCount: number = MAX_WEEKS): number {
  const day = dayOf(ymd)
  if (day == null) throw new Error(`weekIndexOfDate: 날짜 형식 오류 ${ymd}`)
  const starts = weekStartDays(ymd.slice(0, 7))
  let index = 0
  for (let i = 0; i < starts.length; i += 1) if (starts[i] <= day) index = i
  return Math.min(index, Math.max(1, weekCount) - 1)
}

/** 오늘이 든 주차 칸 시작일(YYYY-MM-DD). 5칸 기준 — 2월처럼 칸이 4개인 달의 마지막 칸 판정은 weekIndexOfDate(…, 4). */
export function currentWeekStart(today: string): string {
  const day = dayOf(today)
  if (day == null) throw new Error(`currentWeekStart: 날짜 형식 오류 ${today}`)
  const start = weekStartDays(today.slice(0, 7))[weekIndexOfDate(today)]
  return `${today.slice(0, 7)}-${String(start).padStart(2, "0")}`
}

/** weekIndex 0-based 주차 칸의 시작일(YYYY-MM-DD) — 월~일 주 규칙(weekStartDays). */
export function weekStartOf(ym: string, weekIndex: number): string {
  const starts = weekStartDays(ym)
  const day = starts[Math.min(Math.max(0, Math.floor(weekIndex)), starts.length - 1)]
  return `${ym}-${String(day).padStart(2, "0")}`
}

function isWeekAmount(v: unknown): v is number {
  return typeof v === "number" && Number.isSafeInteger(v) && v >= 0
}

function isWriteAmount(v: unknown): v is number {
  return isWeekAmount(v) && v > 0
}

/** 앱이 쓰는 글자색 — 고확도 파랑, 그 밖(예정·시드 '확정')은 검정. 빨강은 쓰지 않는다. */
export function writableColorForConfidence(c: DraftConfidenceLike): WeekColor {
  return c === "high-confidence" ? "b" : "k"
}

/** 값 없는 달에 금액을 넣을 주차 — 첫 결제일 주차 → (이번 달이면) 오늘 주차 → w1. 칸 수로 자른다. */
function pickEmptyMonthWeek(month: string, weekCount: number, firstPayment: string | null, today: string): number {
  if (firstPayment && firstPayment.slice(0, 7) === month && dayOf(firstPayment) != null) {
    return weekIndexOfDate(firstPayment, weekCount)
  }
  if (today.slice(0, 7) === month) return weekIndexOfDate(today, weekCount)
  return 0
}

/** 초안이 가리킨 주차(0-based) — 0~4 정수만. 칸 수를 넘으면(4칸 달의 w5) 마지막 칸. */
function pickedWeekIndex(draftWeek: number | null | undefined, weekCount: number): number | null {
  if (draftWeek == null || !Number.isInteger(draftWeek) || draftWeek < 0 || draftWeek > 4) return null
  return Math.min(draftWeek, weekCount - 1)
}

function weekLabel(index: number): string {
  return `W${index + 1}`
}

function noteFor(writes: WeekWrite[]): string {
  if (writes.length === 0) return "시트에서 바뀌는 칸이 없습니다 — 장부에만 기록됩니다"
  const filled = writes.filter((write) => !write.clear && write.value != null)
  const cleared = writes.filter((write) => write.clear)
  if (filled.length === 0 && cleared.length === 0) return `값 있는 주차 ${writes.length}칸의 색을 바꿉니다`
  const parts: string[] = []
  if (filled.length > 0) parts.push(`시트 ${filled.map((write) => weekLabel(write.weekIndex)).join("·")}에 씁니다`)
  if (cleared.length > 0) parts.push(`${cleared.map((write) => weekLabel(write.weekIndex)).join("·")} 칸을 비웁니다`)
  return parts.join(" · ")
}

/** 값이 있고 글자가 빨간 칸 — 시트에서 ✓ 로 확정된 칸. 앱은 손대지 않는다(T-D4). */
export function isConfirmedWeek(week: { value: number; color: WeekColor } | undefined): boolean {
  return Boolean(week && week.value > 0 && week.color === "r")
}

export function planWeekWrites(input: PlanWeekWritesInput): PlanWeekWritesResult {
  const { month, baselineWeeks, today } = input
  if (!YM_RE.test(month) || dayOf(today) == null) return { ok: false, refusal: "month_not_in_sheet" }
  const weekCount = baselineWeeks.length
  if (weekCount === 0) return { ok: false, refusal: "month_not_in_sheet" }
  if (baselineWeeks.some((week) => !isWeekAmount(week.value))) return { ok: false, refusal: "amount_invalid" }

  // 지난 달 이전은 금액·색 모두 거절(T-D3 — 이번 달의 지난 주는 쓸 수 있다).
  if (month < today.slice(0, 7)) return { ok: false, refusal: "past_week" }

  const writes: WeekWrite[] = []
  const seedColor = writableColorForConfidence(input.draftConfidence)
  // 사용자가 '확정'을 직접 골랐다 — 앱은 빨강을 쓰지 않는다(시트 ✓ 로만).
  if (input.confidenceTouched && input.draftConfidence === "confirmed" && !input.draftWeekly) {
    return { ok: false, refusal: "confirm_in_sheet" }
  }

  if (input.clear != null && input.draftAmount === 0 && !input.draftWeekly) {
    const targets = input.clear === "month"
      ? baselineWeeks.flatMap((week, index) => (week.value > 0 ? [index] : []))
      : baselineWeeks[Math.min(input.clear, weekCount - 1)]?.value > 0 ? [Math.min(input.clear, weekCount - 1)] : []
    for (const index of targets) writes.push({ weekIndex: index, value: null, color: "k", clear: true })
  } else if (input.draftWeekly) {
    // 주차 단위 초안. 칸이 4개인 달에 w5 값이 오면 마지막 칸으로 합친다.
    const weekly = input.draftWeekly
    if (weekly.some((value) => !isWeekAmount(value))) return { ok: false, refusal: "amount_invalid" }
    const next = baselineWeeks.map((_, index) => weekly[index] ?? 0)
    for (let index = weekCount; index < weekly.length; index += 1) next[weekCount - 1] += weekly[index] ?? 0
    if (!next.every(isWeekAmount)) return { ok: false, refusal: "amount_invalid" }

    const touchedWeeks = input.draftWeeklyConfidenceTouched ?? null
    const pickedWeek = pickedWeekIndex(input.draftWeek, weekCount)
    const touchedAt = (index: number): boolean => {
      if (!input.confidenceTouched) return false
      if (!touchedWeeks) return pickedWeek === index
      if (touchedWeeks[index] === true) return true
      // 칸이 4개인 달은 w5 가 마지막 칸으로 합쳐진다 — 그 표시도 마지막 칸의 것으로 본다.
      return index === weekCount - 1 && touchedWeeks.slice(weekCount).some((value) => value === true)
    }

    for (let index = 0; index < weekCount; index += 1) {
      const before = baselineWeeks[index]
      const after = next[index]
      const chosen = touchedAt(index) ? input.draftWeeklyConfidence?.[index] ?? null : null
      if (chosen === "confirmed" && after > 0) return { ok: false, refusal: "confirm_in_sheet" }
      if (after === 0 && before.value > 0) {
        writes.push({ weekIndex: index, value: null, color: "k", clear: true })
        continue
      }
      const valueChanged = after !== before.value
      let color: WeekColor | null = null
      if (chosen && after > 0) color = writableColorForConfidence(chosen)
      else if (before.value === 0 && after > 0) color = seedColor
      // 색이 이미 그 색이고 값도 그대로면 쓸 것이 없다. 빈 칸에 새로 쓰는 경우는 색을 늘 싣는다.
      if (!valueChanged && (color == null || color === before.color)) continue
      writes.push({ weekIndex: index, value: valueChanged ? after : null, color })
    }
  } else {
    // 월 칸 수정 — 금액은 양의 정수만(달 삭제 불가).
    if (!isWriteAmount(input.draftAmount)) return { ok: false, refusal: "amount_invalid" }
    const total = baselineWeeks.reduce((sum, week) => sum + week.value, 0)
    const valued = baselineWeeks.flatMap((week, index) => (week.value > 0 ? [index] : []))
    const pickedWeek = pickedWeekIndex(input.draftWeek, weekCount)
    const touchedColor = input.confidenceTouched ? seedColor : null

    if (pickedWeek != null && !(valued.length === 1 && valued[0] === pickedWeek) && valued.length > 0) {
      // 같은 달 옮기기 — 장부는 그 달 금액을 고른 주차에 둔다. 시트도 고른 주차에 그 금액을 쓰고 값 있던 다른 칸은 비운다.
      // 색: 직접 골랐으면 그 색, 아니면 원래 칸들의 색이 하나로 같을 때 그 색(빨강 제외), 그 밖은 시드 색.
      const sourceColors = new Set(valued.map((index) => baselineWeeks[index].color))
      const carried = sourceColors.size === 1 ? [...sourceColors][0] : null
      const color = touchedColor ?? (carried && carried !== "r" ? carried : seedColor)
      for (const index of valued) {
        if (index === pickedWeek) continue
        writes.push({ weekIndex: index, value: null, color: "k", clear: true })
      }
      const target = baselineWeeks[pickedWeek]
      if (target.value !== input.draftAmount || target.color !== color) {
        writes.push({ weekIndex: pickedWeek, value: target.value !== input.draftAmount ? input.draftAmount : null, color })
      }
    } else if (input.draftAmount === total) {
      if (input.confidenceTouched) {
        for (const index of valued) {
          if (baselineWeeks[index].color === seedColor) continue
          writes.push({ weekIndex: index, value: null, color: seedColor })
        }
      }
    } else if (valued.length === 1) {
      writes.push({ weekIndex: valued[0], value: input.draftAmount, color: touchedColor })
    } else if (valued.length === 0) {
      const index = pickedWeek ?? pickEmptyMonthWeek(month, weekCount, input.firstPayment, today)
      writes.push({ weekIndex: index, value: input.draftAmount, color: seedColor })
    } else {
      return { ok: false, refusal: "week_ambiguous" }
    }
  }

  // 확정(빨간 글자 + 값) 칸에 닿는 쓰기는 하나라도 있으면 전부 거절 — 시트에서 ✓ 를 풀고 고친다(T-D4).
  if (writes.some((write) => isConfirmedWeek(baselineWeeks[write.weekIndex]))) return { ok: false, refusal: "confirmed_cell" }
  writes.sort((a, b) => a.weekIndex - b.weekIndex)
  return { ok: true, writes, note: noteFor(writes) }
}

/** 칸 아래 한 줄 힌트. 거절이면 block(저장을 막는다), 아니면 info. */
export function sheetWriteHint(input: PlanWeekWritesInput): { tone: "info" | "block"; text: string } {
  const result = planWeekWrites(input)
  if (!result.ok) return { tone: "block", text: SHEET_WRITE_MESSAGES[result.refusal] }
  return { tone: "info", text: result.note }
}

/** 그 달 확정(빨간 글자 + 값) 주차 칸 번호(0-based) — 화면이 칸을 잠글 때 쓴다(서버 판정과 같은 isConfirmedWeek). */
export function confirmedWeekIndexes(weeks: ReadonlyArray<{ value: number; color: WeekColor }>): number[] {
  return weeks.flatMap((week, index) => (isConfirmedWeek(week) ? [index] : []))
}
