// 장부 알림 탭 한 줄 문구 — "고객사 · 달 · 문제 [CRM ¥ / 매출시트 ¥]"(2026-12-05 "더 간결하게").
import { describe, expect, it } from "vitest"
import {
  ALERT_CHECK_STATUS_LABEL,
  ALERT_CHECK_STATUSES,
  ALERT_GRID_UNKNOWN_MONTH,
  alertCheckFingerprint,
  alertCheckKey,
  alertCheckOf,
  buildAlertGrid,
  buildManagerColumns,
  alertsBrief,
  crmAlertLine,
  isAlertCheckStatus,
  weekAlertLine,
  type AlertEntry,
  type CrmDiffAlert,
  type WeekConfirmAlert,
} from "@/components/admin/branch/ledger/alerts-logic"

describe("crmAlertLine", () => {
  it("고객사 · 달 · 금액 불일치와 [CRM / 매출시트] 두 금액 — 줄은 만 단위, 정확한 금액은 따로", () => {
    expect(crmAlertLine({ customer: "새솔영어", month: "2026-11", monthLabel: "11월", crm: 9600, sheet: 12000 })).toEqual({
      title: "새솔영어 11월 금액 불일치",
      compare: "CRM ¥9,600 / 매출시트 ¥1.2만",
      compareExact: "CRM ¥9,600 / 매출시트 ¥12,000",
    })
  })

  it("한쪽 금액이 없으면 '없음'", () => {
    expect(crmAlertLine({ customer: "한빛수학", month: "2026-10", monthLabel: "", crm: null, sheet: 5000 }).compare).toBe(
      "CRM 없음 / 매출시트 ¥5,000",
    )
    expect(crmAlertLine({ customer: "한빛수학", month: null, monthLabel: "10월(?)", crm: 3000, sheet: 0 })).toMatchObject({
      title: "한빛수학 10월(?) 금액 불일치",
      compare: "CRM ¥3,000 / 매출시트 없음",
    })
  })
})

describe("weekAlertLine", () => {
  it("고객사 · 주차 · 확정 안 됨과 [매출시트 금액 · 미뤄진 정도]", () => {
    expect(weekAlertLine({ customer: "다온과학", weekLabel: "11월 W4", amount: 150000, overdueWeeks: 2 })).toEqual({
      title: "다온과학 11월 W4 확정 안 됨",
      compare: "매출시트 ¥15만 · 2주째 미뤄짐",
      compareExact: "매출시트 ¥150,000",
    })
    expect(weekAlertLine({ customer: "다온과학", weekLabel: "12월 W1", amount: 800, overdueWeeks: 1 }).compare).toBe(
      "매출시트 ¥800 · 지난 주에 확정 안 됨",
    )
  })
})


function crmItem(over: Partial<CrmDiffAlert>): CrmDiffAlert {
  return {
    key: "crm::1", rowId: null, sheetRow: null, memoState: "none", handled: false,
    tabRow: 1, month: "2026-11", monthLabel: "11월", manager: "Garam", customer: "새솔영어",
    crm: 9600, sheet: 12000, diff: -2400, kind: null, memo: null, ...over,
  }
}

function weekItem(over: Partial<WeekConfirmAlert>): WeekConfirmAlert {
  return {
    key: "r1::2026-11::w3", rowId: "r1", customer: "한빛수학", productCategory: "software", manager: "Garam", team: null,
    sheetRow: 12, month: "2026-11", week: 3, weekLabel: "11월 W4", amount: 1500, confidence: "high", overdueWeeks: 2, ...over,
  } as WeekConfirmAlert
}

describe("buildManagerColumns (시안 E2)", () => {
  it("담당 한 명 = 칸 하나, 열린 것 많은 칸이 먼저, 칸 안은 CRM 미확인 → 오래된 주차 → 확인 중", () => {
    const columns = buildManagerColumns(
      [weekItem({ key: "w-late" }), weekItem({ key: "w-new", overdueWeeks: 1 }), weekItem({ key: "w-other", manager: "Doyun" })],
      [crmItem({ key: "c-handled", handled: true }), crmItem({ key: "c-open" })],
    )
    expect(columns.map((column) => [column.raw, column.open])).toEqual([["Garam", 3], ["Doyun", 1]])
    expect(columns[0].entries.map((entry) => entry.key)).toEqual(["c-open", "w-late", "w-new", "c-handled"])
  })
})

describe("buildAlertGrid (시안 E3)", () => {
  it("알림 있는 고객사 × 달 — 같은 장부 행은 한 줄, 달은 오래된 순 · 달 모름은 끝", () => {
    const grid = buildAlertGrid(
      [weekItem({ rowId: "r1", customer: "한빛수학", month: "2026-12", week: 0, key: "w1" })],
      [
        crmItem({ rowId: "r1", customer: "한빛수학", month: "2026-11", key: "c1", sheetRow: 12 }),
        crmItem({ rowId: null, customer: "해담국어", month: null, monthLabel: "?", key: "c2", sheet: null, crm: 4800 }),
      ],
    )
    expect(grid.months).toEqual(["2026-11", "2026-12", ALERT_GRID_UNKNOWN_MONTH])
    const hanbit = grid.rows.find((row) => row.customer === "한빛수학")!
    expect(hanbit.cells["2026-11"][0]).toMatchObject({ kind: "crm", text: "¥12,000", hint: "CRM ¥9,600 / 매출시트 ¥12,000" })
    expect(hanbit.cells["2026-12"][0]).toMatchObject({ kind: "week", text: "W1 ¥1,500", late: true })
    const haedam = grid.rows.find((row) => row.customer === "해담국어")!
    expect(haedam.cells[ALERT_GRID_UNKNOWN_MONTH][0]).toMatchObject({ text: "시트 없음", hint: "CRM ¥4,800 / 매출시트 없음" })
    expect(grid.rows).toHaveLength(2)
  })
})


describe("매니저 확인(체크) 열쇠", () => {
  const crmEntry = (over: Partial<CrmDiffAlert> = {}): AlertEntry => {
    const item = crmItem(over)
    return { kind: "crm", key: item.key, item }
  }

  it("CRM 줄은 탭 행 번호가 아니라 고객 · 달로 — 줄이 밀려도 확인이 남는다", () => {
    expect(alertCheckKey(crmEntry({ tabRow: 5 }))).toBe(alertCheckKey(crmEntry({ tabRow: 9, key: "crm::9" })))
    expect(alertCheckKey(crmEntry({ month: "2026-10" }))).not.toBe(alertCheckKey(crmEntry()))
  })

  it("숫자가 바뀌면 확인이 풀린다", () => {
    const entry = crmEntry()
    const checks = new Map([[alertCheckKey(entry), { status: "not_issue" as const, fingerprint: alertCheckFingerprint(entry), checkedBy: "예시A", checkedAt: "2026-12-05T05:00:00Z" }]])
    expect(alertCheckOf(entry, checks)).toMatchObject({ checkedBy: "예시A", status: "not_issue" })
    expect(alertCheckOf(crmEntry({ sheet: 9600 }), checks)).toBeNull()
  })

  it("주차 줄은 장부 행 · 달 · 주차, 금액이 지문", () => {
    const item = weekItem({})
    const entry: AlertEntry = { kind: "week", key: item.key, item }
    expect(alertCheckKey(entry)).toBe("week|r1::2026-11::w3")
    expect(alertCheckFingerprint(entry)).toBe("amount:1500")
  })
})

describe("확인 결과 셋", () => {
  it("수정함 · 본사에 수정 요청 · 문제 없음만 받는다", () => {
    expect(ALERT_CHECK_STATUSES).toEqual(["fixed", "hq_requested", "not_issue"])
    expect(ALERT_CHECK_STATUSES.map((status) => ALERT_CHECK_STATUS_LABEL[status])).toEqual(["수정함", "본사에 수정 요청", "문제 없음"])
    expect(isAlertCheckStatus("hq_requested")).toBe(true)
    expect(isAlertCheckStatus("done")).toBe(false)
  })
})

describe("alertsBrief (12/5 간략한 요약)", () => {
  it("건수 한 줄 + 가장 오래 밀린 주차 + 아무도 안 본 것 중 가장 큰 차이", () => {
    const brief = alertsBrief(
      [weekItem({ key: "a", customer: "다온과학", weekLabel: "11월 W2", overdueWeeks: 4 }), weekItem({ key: "b", overdueWeeks: 1 })],
      [
        crmItem({ key: "c1", customer: "보람학원", diff: -600000 }),
        crmItem({ key: "c2", customer: "큰차이", diff: 900000, handled: true }),
        crmItem({ key: "c3", diff: 2400 }),
      ],
    )
    expect(brief).toEqual({
      counts: "확정 안 된 주차 2 · CRM과 금액 불일치 3(1건 확인 중)",
      oldest: "다온과학 11월 W2 · 4주째 미뤄짐",
      biggest: "보람학원 11월 · 차이 ¥60만",
    })
  })

  it("없으면 null", () => {
    expect(alertsBrief([], [])).toEqual({ counts: "확정 안 된 주차 0 · CRM과 금액 불일치 0", oldest: null, biggest: null })
  })
})
