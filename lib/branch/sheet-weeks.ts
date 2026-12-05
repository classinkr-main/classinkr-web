// REV('2. 매출') 주차 칸 시작일 규칙 — 순수 모듈(클라이언트 겸용). 읽기(parsers/rev.ts ledgerCellStart — 빨간 예정 칸 판정)와
// 쓰기(sheet-writeback/target.ts — 지난 주 · 이번 주 · 오늘 주차)가 이 한 곳을 쓴다. 한쪽만 바꾸지 않는다.
//
// 시트 가이드(2026-12-04): 주는 월~일이다. w1 은 1일에 시작하고 w2..w5 는 그 뒤 월요일마다 시작한다.
// 1일이 월요일이면 w2 는 8일이다. 마지막 주차 칸(w5, 2월은 w4)이 그 뒤 날짜를 모두 맡는다.
// 이 파일은 server-only 모듈을 import 하지 않는다(장부 화면 번들에 들어간다).

const YM_RE = /^(\d{4})-(0[1-9]|1[0-2])$/
const YMD_RE = /^(\d{4})-(0[1-9]|1[0-2])-(\d{2})$/
export const MAX_SHEET_WEEKS = 5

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
export function weekIndexOfDate(ymd: string, weekCount: number = MAX_SHEET_WEEKS): number {
  const day = dayOf(ymd)
  if (day == null) throw new Error(`weekIndexOfDate: 날짜 형식 오류 ${ymd}`)
  const starts = weekStartDays(ymd.slice(0, 7))
  let index = 0
  for (let i = 0; i < starts.length; i += 1) if (starts[i] <= day) index = i
  return Math.min(index, Math.max(1, weekCount) - 1)
}

/** weekIndex 0-based 주차 칸의 시작일(YYYY-MM-DD) — 월~일 주 규칙(weekStartDays). */
export function weekStartOf(ym: string, weekIndex: number): string {
  const starts = weekStartDays(ym)
  const day = starts[Math.min(Math.max(0, Math.floor(weekIndex)), starts.length - 1)]
  return `${ym}-${String(day).padStart(2, "0")}`
}
