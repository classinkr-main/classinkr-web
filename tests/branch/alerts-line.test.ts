// 장부 알림 탭 한 줄 문구 — "고객사 · 달 · 문제 [CRM ¥ / 매출시트 ¥]"(2026-12-05 "더 간결하게").
import { describe, expect, it } from "vitest"
import { crmAlertLine, weekAlertLine } from "@/components/admin/branch/ledger/alerts-logic"

describe("crmAlertLine", () => {
  it("고객사 · 달 · 금액 불일치와 [CRM / 매출시트] 두 금액", () => {
    expect(crmAlertLine({ customer: "새솔영어", month: "2026-11", monthLabel: "11월", crm: 9600, sheet: 12000 })).toEqual({
      title: "새솔영어 11월 금액 불일치",
      compare: "CRM ¥9,600 / 매출시트 ¥12,000",
    })
  })

  it("한쪽 금액이 없으면 '없음'", () => {
    expect(crmAlertLine({ customer: "한빛수학", month: "2026-10", monthLabel: "", crm: null, sheet: 5000 }).compare).toBe(
      "CRM 없음 / 매출시트 ¥5,000",
    )
    expect(crmAlertLine({ customer: "한빛수학", month: null, monthLabel: "10월(?)", crm: 3000, sheet: 0 })).toEqual({
      title: "한빛수학 10월(?) 금액 불일치",
      compare: "CRM ¥3,000 / 매출시트 없음",
    })
  })
})

describe("weekAlertLine", () => {
  it("고객사 · 주차 · 확정 안 됨과 [매출시트 금액 · 미뤄진 정도]", () => {
    expect(weekAlertLine({ customer: "다온과학", weekLabel: "11월 W4", amount: 1500, overdueWeeks: 2 })).toEqual({
      title: "다온과학 11월 W4 확정 안 됨",
      compare: "매출시트 ¥1,500 · 2주째 미뤄짐",
    })
    expect(weekAlertLine({ customer: "다온과학", weekLabel: "12월 W1", amount: 800, overdueWeeks: 1 }).compare).toBe(
      "매출시트 ¥800 · 지난 주에 확정 안 됨",
    )
  })
})
