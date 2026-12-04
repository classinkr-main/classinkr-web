import { describe, expect, it } from "vitest"

import type { WeekColor } from "@/lib/branch/sheet-writeback/colors"
import { SHEET_WRITE_MESSAGES } from "@/lib/branch/sheet-writeback/messages"
import {
  confirmedWeekIndexes,
  currentWeekStart,
  planWeekWrites,
  sheetWriteHint,
  weekIndexOfDate,
  weekStartDays,
  weekStartOf,
  type PlanWeekWritesInput,
} from "@/lib/branch/sheet-writeback/target"

type W = { value: number; color: WeekColor }
const k = (value = 0): W => ({ value, color: "k" })
const r = (value: number): W => ({ value, color: "r" })
const b = (value: number): W => ({ value, color: "b" })

function input(partial: Partial<PlanWeekWritesInput>): PlanWeekWritesInput {
  return {
    month: "2026-11",
    baselineWeeks: [k(), k(), k(), k(), k()],
    draftAmount: 100,
    draftWeekly: null,
    draftConfidence: "expected",
    draftWeeklyConfidence: null,
    confidenceTouched: false,
    firstPayment: null,
    today: "2026-10-23",
    ...partial,
  }
}

// 달력(KST): 2026-10-01 목 · 2026-11-01 일 · 2026-12-01 화 · 2027-02-01 월 · 2028-02-01 화.
describe("주차 시작일 — 월~일 주, w1 은 1일, w2..w5 는 그 뒤 월요일마다(시트 가이드)", () => {
  it("weekStartDays", () => {
    expect(weekStartDays("2026-10")).toEqual([1, 5, 12, 19, 26])
    expect(weekStartDays("2026-11")).toEqual([1, 2, 9, 16, 23]) // 1일 일요일 → w1 은 하루
    expect(weekStartDays("2026-12")).toEqual([1, 7, 14, 21, 28])
    expect(weekStartDays("2027-02")).toEqual([1, 8, 15, 22, 29]) // 1일 월요일 → w2 는 8일
  })

  it("currentWeekStart: 오늘이 든 칸의 시작일", () => {
    expect(currentWeekStart("2026-10-01")).toBe("2026-10-01")
    expect(currentWeekStart("2026-10-04")).toBe("2026-10-01")
    expect(currentWeekStart("2026-10-05")).toBe("2026-10-05")
    expect(currentWeekStart("2026-10-23")).toBe("2026-10-19")
    expect(currentWeekStart("2026-10-31")).toBe("2026-10-26")
    expect(currentWeekStart("2026-12-04")).toBe("2026-12-01")
    expect(currentWeekStart("2026-11-30")).toBe("2026-11-23") // 마지막 칸(w5)이 남은 날을 맡는다
  })

  it("weekIndexOfDate: 칸 수로 자른다(2월 4칸)", () => {
    expect(weekIndexOfDate("2026-10-23")).toBe(3)
    expect(weekIndexOfDate("2027-02-28", 4)).toBe(3)
    expect(weekIndexOfDate("2028-02-29", 4)).toBe(3)
    expect(weekIndexOfDate("2028-02-29")).toBe(4)
  })

  it("weekStartOf 는 weekStartDays 와 같다(0-based)", () => {
    expect([0, 1, 2, 3, 4].map((index) => weekStartOf("2026-10", index))).toEqual([
      "2026-10-01", "2026-10-05", "2026-10-12", "2026-10-19", "2026-10-26",
    ])
  })
})

describe("planWeekWrites — 월 칸(weekly 없음)", () => {
  it("값 있는 주차 1칸 → 그 칸에 금액, 확도 안 고르면 색 그대로", () => {
    const result = planWeekWrites(input({ baselineWeeks: [k(), b(300), k(), k(), k()], draftAmount: 500 }))
    expect(result).toEqual({ ok: true, writes: [{ weekIndex: 1, value: 500, color: null }], note: "시트 W2에 씁니다" })
  })

  it("값 있는 주차 1칸 + 확도 고름 → 금액과 그 색(파랑·검정만)", () => {
    const result = planWeekWrites(input({ baselineWeeks: [k(), k(300), k(), k(), k()], draftAmount: 500, draftConfidence: "high-confidence", confidenceTouched: true }))
    expect(result).toMatchObject({ ok: true, writes: [{ weekIndex: 1, value: 500, color: "b" }] })
  })

  it("빈 달 → 첫 결제일이 그 달이면 그 주차(월~일 주), 색은 늘 명시", () => {
    const result = planWeekWrites(input({ firstPayment: "2026-11-17", draftConfidence: "high-confidence" }))
    expect(result).toMatchObject({ ok: true, writes: [{ weekIndex: 3, value: 100, color: "b" }] })
  })

  it("시드 확도가 '확정'이어도(직접 고르지 않음) 새 칸은 검정 — 빨강은 쓰지 않는다", () => {
    const result = planWeekWrites(input({ firstPayment: "2026-11-17", draftConfidence: "confirmed" }))
    expect(result).toMatchObject({ ok: true, writes: [{ weekIndex: 3, value: 100, color: "k" }] })
  })

  it("빈 달 → 첫 결제일이 다른 달이고 그 달이 이번 달이면 오늘 주차", () => {
    const result = planWeekWrites(input({ month: "2026-10", firstPayment: "2026-03-02" }))
    expect(result).toMatchObject({ ok: true, writes: [{ weekIndex: 3, value: 100, color: "k" }] })
  })

  it("빈 달 → 그 밖에는 w1", () => {
    expect(planWeekWrites(input({ month: "2026-12" }))).toMatchObject({ ok: true, writes: [{ weekIndex: 0 }] })
  })

  it("빈 달 4칸(2월) → 마지막 칸(w4)이 남은 날을 맡는다", () => {
    const feb = { month: "2027-02", baselineWeeks: [k(), k(), k(), k()] }
    expect(planWeekWrites(input({ ...feb, firstPayment: "2027-02-28" }))).toMatchObject({ ok: true, writes: [{ weekIndex: 3 }] })
    const leap = planWeekWrites(input({ month: "2028-02", baselineWeeks: [k(), k(), k(), k()], today: "2028-02-29" }))
    expect(leap).toMatchObject({ ok: true, writes: [{ weekIndex: 3 }] })
  })

  it("값 있는 주차 2칸 이상 + 금액 변경 → week_ambiguous", () => {
    expect(planWeekWrites(input({ baselineWeeks: [k(), k(100), b(200), k(), k()], draftAmount: 500 }))).toEqual({ ok: false, refusal: "week_ambiguous" })
  })

  it("금액 그대로 + 확도 고름 → 값 있는 칸 전부 색만(이미 그 색인 칸은 건너뜀)", () => {
    const result = planWeekWrites(input({ baselineWeeks: [k(), k(100), b(200), k(), k(50)], draftAmount: 350, draftConfidence: "high-confidence", confidenceTouched: true }))
    expect(result).toEqual({
      ok: true,
      writes: [{ weekIndex: 1, value: null, color: "b" }, { weekIndex: 4, value: null, color: "b" }],
      note: "값 있는 주차 2칸의 색을 바꿉니다",
    })
  })

  it("금액 그대로 + 확도 안 고름 → 할 일 없음(ok, writes [])", () => {
    expect(planWeekWrites(input({ baselineWeeks: [k(), b(100), k(), k(), k()], draftAmount: 100 }))).toMatchObject({ ok: true, writes: [] })
  })

  it.each([0, -5, 10.5, Number.NaN, Number.MAX_SAFE_INTEGER + 2])("금액 %s → amount_invalid(달 삭제·소수 불가)", (amount) => {
    expect(planWeekWrites(input({ baselineWeeks: [k(), b(100), k(), k(), k()], draftAmount: amount }))).toEqual({ ok: false, refusal: "amount_invalid" })
  })

  it("baseline 칸이 없으면 month_not_in_sheet", () => {
    expect(planWeekWrites(input({ baselineWeeks: [] }))).toEqual({ ok: false, refusal: "month_not_in_sheet" })
  })
})

describe("확정(빨간 글자) 칸 — 앱은 손대지 않고 빨강을 쓰지 않는다(T-D4)", () => {
  it("값 있는 빨간 칸의 금액·색·비우기는 confirmed_cell", () => {
    expect(planWeekWrites(input({ baselineWeeks: [k(), r(300), k(), k(), k()], draftAmount: 500 }))).toEqual({ ok: false, refusal: "confirmed_cell" })
    expect(planWeekWrites(input({ baselineWeeks: [k(), r(300), b(100), k(), k()], draftAmount: 400, draftConfidence: "high-confidence", confidenceTouched: true })))
      .toEqual({ ok: false, refusal: "confirmed_cell" })
    expect(planWeekWrites(input({ baselineWeeks: [r(100), b(50), k(), k(), k()], draftWeekly: [0, 50, 0, 0, 0] }))).toEqual({ ok: false, refusal: "confirmed_cell" })
    expect(planWeekWrites(input({ baselineWeeks: [r(300), k(), k(), k(), k()], draftAmount: 300, draftWeek: 2 }))).toEqual({ ok: false, refusal: "confirmed_cell" })
  })

  it("빨간 칸을 건드리지 않는 쓰기는 통과한다(같은 달 다른 칸)", () => {
    const result = planWeekWrites(input({ baselineWeeks: [r(100), k(), k(), k(), k()], draftWeekly: [100, 0, 0, 0, 40], draftConfidence: "high-confidence" }))
    expect(result).toEqual({ ok: true, writes: [{ weekIndex: 4, value: 40, color: "b" }], note: "시트 W5에 씁니다" })
  })

  it("값 없는 칸의 숨은 빨강은 확정이 아니다 — 새 값과 색으로 덮는다", () => {
    expect(planWeekWrites(input({ baselineWeeks: [{ value: 0, color: "r" }, k(), k(), k(), k()], draftWeek: 0 })))
      .toMatchObject({ ok: true, writes: [{ weekIndex: 0, value: 100, color: "k" }] })
  })

  it("확도로 '확정'을 직접 고르면 confirm_in_sheet(월 칸·주차 칸 모두)", () => {
    expect(planWeekWrites(input({ draftConfidence: "confirmed", confidenceTouched: true }))).toEqual({ ok: false, refusal: "confirm_in_sheet" })
    expect(planWeekWrites(input({
      baselineWeeks: [k(), b(50), k(), k(), k()],
      draftWeekly: [0, 80, 0, 0, 0],
      draftWeeklyConfidence: [null, "confirmed", null, null, null],
      confidenceTouched: true,
      draftWeeklyConfidenceTouched: [false, true, false, false, false],
    }))).toEqual({ ok: false, refusal: "confirm_in_sheet" })
  })

  it("confirmedWeekIndexes — 화면이 잠글 칸", () => {
    expect(confirmedWeekIndexes([r(100), { value: 0, color: "r" }, b(5), r(7)])).toEqual([0, 3])
  })
})

describe("planWeekWrites — 같은 달 옮기기·비우기", () => {
  it("주차를 고른 월 칸: 값 있던 다른 칸은 비우고(값 없음 + 검정) 고른 칸에 금액 — 색은 원래 칸 색을 옮긴다", () => {
    const result = planWeekWrites(input({ baselineWeeks: [b(500), k(), k(), k(), k()], draftAmount: 500, draftWeek: 2 }))
    expect(result).toEqual({
      ok: true,
      writes: [{ weekIndex: 0, value: null, color: "k", clear: true }, { weekIndex: 2, value: 500, color: "b" }],
      note: "시트 W3에 씁니다 · W1 칸을 비웁니다",
    })
  })

  it("확도를 고르면 그 색, 여러 칸이 한 주차로 모이면 나머지는 전부 비운다", () => {
    expect(planWeekWrites(input({ baselineWeeks: [b(200), k(300), k(), k(), k()], draftAmount: 600, draftWeek: 0, draftConfidence: "expected", confidenceTouched: true })))
      .toMatchObject({ ok: true, writes: [{ weekIndex: 0, value: 600, color: "k" }, { weekIndex: 1, value: null, color: "k", clear: true }] })
  })

  it("고른 주차가 값 있는 그 칸이면 옮기지 않는다(확도 안 고르면 쓸 것 없음)", () => {
    expect(planWeekWrites(input({ baselineWeeks: [b(500), k(), k(), k(), k()], draftAmount: 500, draftWeek: 0 }))).toMatchObject({ ok: true, writes: [] })
    expect(planWeekWrites(input({ baselineWeeks: [b(500), k(), k(), k(), k()], draftAmount: 500, draftWeek: 0, confidenceTouched: true })))
      .toMatchObject({ ok: true, writes: [{ weekIndex: 0, value: null, color: "k" }] })
  })

  it("주차 단위 초안에서 값 있던 칸을 0으로 → 그 칸 비우기", () => {
    expect(planWeekWrites(input({ baselineWeeks: [b(100), b(50), k(), k(), k()], draftWeekly: [100, 0, 0, 60, 0] }))).toEqual({
      ok: true,
      writes: [{ weekIndex: 1, value: null, color: "k", clear: true }, { weekIndex: 3, value: 60, color: "k" }],
      note: "시트 W4에 씁니다 · W2 칸을 비웁니다",
    })
  })

  it.each([5, -1, 1.5, Number.NaN])("주차 %s 는 무시한다(월 칸 규칙)", (draftWeek) => {
    expect(planWeekWrites(input({ month: "2026-12", draftWeek }))).toMatchObject({ ok: true, writes: [{ weekIndex: 0 }] })
  })

  it("weekly 가 있으면 고른 주차는 보지 않는다", () => {
    const result = planWeekWrites(input({ draftWeekly: [0, 0, 100, 0, 0], draftAmount: 100, draftWeek: 4 }))
    expect(result).toMatchObject({ ok: true, writes: [{ weekIndex: 2, value: 100 }] })
  })

  it("4칸 달(2월)에 w5 를 고르면 마지막 칸(w4)", () => {
    const feb = planWeekWrites(input({ month: "2027-02", baselineWeeks: [k(), k(), k(), k()], draftWeek: 4 }))
    expect(feb).toMatchObject({ ok: true, writes: [{ weekIndex: 3 }] })
  })
})

describe("planWeekWrites — 주차 단위(weekly 있음)", () => {
  it("바뀐 칸만 값을 쓰고, 빈 칸에 새로 쓰면 초안 확도 색", () => {
    const result = planWeekWrites(input({ baselineWeeks: [b(100), k(), k(), k(), k()], draftWeekly: [100, 0, 0, 0, 200], draftConfidence: "high-confidence" }))
    expect(result).toMatchObject({ ok: true, writes: [{ weekIndex: 4, value: 200, color: "b" }] })
  })

  it("확도를 고르면 weeklyConfidence 의 그 칸 색", () => {
    const result = planWeekWrites(input({
      baselineWeeks: [b(100), k(50), k(), k(), k()],
      draftWeekly: [100, 80, 0, 0, 0],
      draftWeeklyConfidence: [null, "high-confidence", null, null, null],
      confidenceTouched: true,
      draftWeeklyConfidenceTouched: [false, true, false, false, false],
    }))
    expect(result).toMatchObject({ ok: true, writes: [{ weekIndex: 1, value: 80, color: "b" }] })
  })

  it("주차별 표시가 없으면 초안이 가리킨 주차(매트릭스 주차 칸)만 고른 것으로 본다", () => {
    const result = planWeekWrites(input({
      baselineWeeks: [b(100), k(50), k(), k(), k()],
      draftWeekly: [100, 80, 0, 0, 0],
      draftWeeklyConfidence: ["expected", "high-confidence", null, null, null],
      confidenceTouched: true,
      draftWeek: 1,
    }))
    expect(result).toEqual({ ok: true, writes: [{ weekIndex: 1, value: 80, color: "b" }], note: "시트 W2에 씁니다" })
  })

  it("손대지 않은 주차의 색은 시드 확도로 덮지 않는다 — W5 만 고쳐도 W4 파랑 그대로", () => {
    const seeded = {
      month: "2026-10",
      baselineWeeks: [k(), k(), k(), b(3000), b(2000)],
      draftWeekly: [0, 0, 0, 3000, 2500],
      draftConfidence: "expected" as const,
      draftWeeklyConfidence: [null, null, null, "expected", "expected"] as Array<"expected" | null>,
    }
    expect(planWeekWrites(input({ ...seeded, confidenceTouched: false, draftWeeklyConfidenceTouched: [false, false, false, false, false] })))
      .toEqual({ ok: true, writes: [{ weekIndex: 4, value: 2500, color: null }], note: "시트 W5에 씁니다" })
    expect(planWeekWrites(input({ ...seeded, confidenceTouched: true })))
      .toEqual({ ok: true, writes: [{ weekIndex: 4, value: 2500, color: null }], note: "시트 W5에 씁니다" })
    expect(planWeekWrites(input({ ...seeded, confidenceTouched: true, draftWeeklyConfidenceTouched: [false, false, false, false, true] })))
      .toEqual({ ok: true, writes: [{ weekIndex: 4, value: 2500, color: "k" }], note: "시트 W5에 씁니다" })
  })

  it("확도만 바꾼 주차 칸(값 그대로)은 그 주차를 고른 표시가 있을 때만 색을 쓴다", () => {
    const base = {
      baselineWeeks: [b(100), k(50), k(), k(), k()],
      draftWeekly: [100, 50, 0, 0, 0],
      draftWeeklyConfidence: ["high-confidence", "high-confidence", null, null, null] as Array<"high-confidence" | null>,
      confidenceTouched: true,
    }
    expect(planWeekWrites(input({ ...base, draftWeeklyConfidenceTouched: [false, true, false, false, false] })))
      .toEqual({ ok: true, writes: [{ weekIndex: 1, value: null, color: "b" }], note: "값 있는 주차 1칸의 색을 바꿉니다" })
    expect(planWeekWrites(input({ ...base, draftWeeklyConfidenceTouched: [false, false, false, false, false] })))
      .toMatchObject({ ok: true, writes: [] })
  })

  it("4칸 달은 w5 의 값·선택 표시도 마지막 칸의 것으로 본다", () => {
    expect(planWeekWrites(input({
      month: "2027-02",
      baselineWeeks: [k(), k(), k(), k(30)],
      draftWeekly: [0, 0, 0, 30, 0],
      draftWeeklyConfidence: [null, null, null, "high-confidence", null],
      confidenceTouched: true,
      draftWeeklyConfidenceTouched: [false, false, false, false, true],
    }))).toMatchObject({ ok: true, writes: [{ weekIndex: 3, value: null, color: "b" }] })
    expect(planWeekWrites(input({ month: "2027-02", baselineWeeks: [k(), k(), k(), b(30)], draftWeekly: [0, 0, 0, 30, 20] })))
      .toMatchObject({ ok: true, writes: [{ weekIndex: 3, value: 50, color: null }] })
  })

  it("주차 값이 음수·소수면 amount_invalid", () => {
    expect(planWeekWrites(input({ draftWeekly: [10.5, 0, 0, 0, 0] }))).toEqual({ ok: false, refusal: "amount_invalid" })
    expect(planWeekWrites(input({ draftWeekly: [-1, 2, 0, 0, 0] }))).toEqual({ ok: false, refusal: "amount_invalid" })
  })
})

describe("past_week — 지난 달 이전만 막는다(T-D3: 이번 달은 지난 주도 쓴다)", () => {
  it("이번 달 지난 주에 금액을 쓴다", () => {
    expect(planWeekWrites(input({ month: "2026-10", draftWeekly: [100, 0, 0, 0, 0] }))).toMatchObject({ ok: true, writes: [{ weekIndex: 0, value: 100 }] })
    expect(planWeekWrites(input({ month: "2026-10", baselineWeeks: [b(100), k(), k(), k(), k()], draftAmount: 120 })))
      .toMatchObject({ ok: true, writes: [{ weekIndex: 0, value: 120 }] })
  })

  it("빈 달의 첫 결제 주차가 지났어도 그 주차에 쓴다", () => {
    expect(planWeekWrites(input({ month: "2026-10", firstPayment: "2026-10-06", draftAmount: 70 }))).toMatchObject({ ok: true, writes: [{ weekIndex: 1, value: 70 }] })
  })

  it("지난 달 이전은 금액·색 모두 거절, 다음 달은 허용", () => {
    expect(planWeekWrites(input({ month: "2026-09", draftAmount: 10 }))).toEqual({ ok: false, refusal: "past_week" })
    expect(planWeekWrites(input({ month: "2026-09", baselineWeeks: [b(100), k(), k(), k(), k()], draftAmount: 100, confidenceTouched: true })))
      .toEqual({ ok: false, refusal: "past_week" })
    expect(planWeekWrites(input({ month: "2026-10", draftWeekly: [0, 0, 0, 0, 100], today: "2026-11-01" }))).toEqual({ ok: false, refusal: "past_week" })
    expect(planWeekWrites(input({ month: "2026-11", today: "2026-10-31" }))).toMatchObject({ ok: true })
  })
})

describe("sheetWriteHint", () => {
  it("거절이면 block + 고정 문구, 아니면 info + 쓸 칸", () => {
    expect(sheetWriteHint(input({ month: "2026-09", draftAmount: 10 }))).toEqual({ tone: "block", text: SHEET_WRITE_MESSAGES.past_week })
    expect(sheetWriteHint(input({ firstPayment: "2026-11-09" }))).toEqual({ tone: "info", text: "시트 W3에 씁니다" })
    expect(sheetWriteHint(input({ baselineWeeks: [r(100), k(), k(), k(), k()], draftAmount: 200 }))).toEqual({ tone: "block", text: SHEET_WRITE_MESSAGES.confirmed_cell })
  })
})
