// 장부 "알림" 탭(렌즈 alerts, 2026-12-05) 순수 함수 — 주차 확정 필요 고르기(끝난 주차만 · 지난달 · 확정 제외) · CRM 차이 매칭 ·
// 담당 범위 · 건수 · 문구. 가명 픽스처만 쓴다.
import { describe, expect, it } from "vitest"

import {
  crmMemoState,
  alertManagerCounts,
  alertMonthLabel,
  alertsOpenCount,
  buildWeekConfirmAlerts,
  crmBaseAtLabel,
  groupAlertsByManager,
  kstClockLabel,
  ledgerWeekSlotsBetween,
  managerInitial,
  matchCrmDiffsToRows,
  overdueLabel,
  scopeCrmDiffAlerts,
} from "@/components/admin/branch/ledger/alerts-logic"
import type { LedgerRevenueRow } from "@/components/admin/branch/ledger/shared"
import type { CrmCheckDiff } from "@/lib/branch/parsers/crm-check"

// confidenceColorHint: true — 무색상 폴백(지난달 전액 확정)을 꺼서 결정적으로(cockpit-logic.test 관례).
function sheetRow(overrides: Partial<LedgerRevenueRow> & { id: string; customer: string }): LedgerRevenueRow {
  return {
    manager: "예시A",
    team: "BD",
    region: "서울",
    revenue: 0,
    ledgerOrigin: "sheet",
    confidenceColorHint: true,
    ...overrides,
  } as LedgerRevenueRow
}

const OCT = "2026-10"
const NOV = "2026-11"
const DEC = "2026-12"
// 2026-12-10(목) — 12월 주차 시작일 1 · 7 · 14 · 21 · 28 이라 W2. 끝난 주차 = 12월 W1, 11월 전부.
const TODAY = "2026-12-10"

const rows: LedgerRevenueRow[] = [
  // 이번 달 W1(끝남) 예정 100 → 들어감. W2(이번 주) 200 · W3 300 → 빠짐.
  sheetRow({ id: "a", customer: "예시 가람학원", sheetRow: 12, monthlyPayments: { [DEC]: 600 }, weeklyPayments: { [DEC]: [100, 200, 300, 0, 0] } }),
  // 지난달 W4 · W5 예정 → 둘 다 들어감.
  sheetRow({ id: "b", customer: "예시 나래학원", manager: "예시B", sheetRow: 20, monthlyPayments: { [NOV]: 150 }, weeklyPayments: { [NOV]: [0, 0, 0, 70, 80] } }),
  // 지난달 전액 확정 → 빠짐.
  sheetRow({ id: "c", customer: "예시 다솜학원", monthlyPayments: { [NOV]: 500 }, monthlyConfirmed: { [NOV]: 500 }, weeklyPayments: { [NOV]: [0, 500, 0, 0, 0] } }),
  // 두 달 전 → 빠짐.
  sheetRow({ id: "d", customer: "예시 라온학원", monthlyPayments: { [OCT]: 90 }, weeklyPayments: { [OCT]: [90, 0, 0, 0, 0] } }),
  // 월합계만(주차 미배정) → 주차가 없어 빠짐.
  sheetRow({ id: "e", customer: "예시 소망학원", monthlyPayments: { [NOV]: 900 } }),
  // 섞인 달 — W1 빨강(확정) 빠지고 W2 검정(예정)만.
  sheetRow({
    id: "f",
    customer: "예시 바다학원",
    manager: "예시B",
    monthlyPayments: { [NOV]: 300 },
    monthlyConfirmed: { [NOV]: 100 },
    weeklyPayments: { [NOV]: [100, 200, 0, 0, 0] },
    weeklyColors: { [NOV]: "rk---" },
  }),
]

describe("buildWeekConfirmAlerts — 끝난 주차의 확정 안 된 금액", () => {
  it("이번 달은 이번 주 앞 주차만, 지난달은 전부 — 확정 · 두 달 전 · 월합계만은 빠진다", () => {
    const items = buildWeekConfirmAlerts({ rows, today: TODAY })
    expect(items.map((item) => [item.rowId, item.month, item.week, item.amount])).toEqual([
      ["a", DEC, 0, 100],
      ["f", NOV, 1, 200],
      ["b", NOV, 3, 70],
      ["b", NOV, 4, 80],
    ])
  })

  it("몇 주째 미뤄졌나 — 오늘이 든 주차까지 지나간 주차 칸 수", () => {
    const items = buildWeekConfirmAlerts({ rows, today: TODAY })
    const by = Object.fromEntries(items.map((item) => [item.key, item]))
    expect(by["a::2026-12::w0"]).toMatchObject({ weekLabel: "12월 W1", overdueWeeks: 1, sheetRow: 12, manager: "예시A" })
    expect(by["b::2026-11::w4"]).toMatchObject({ weekLabel: "11월 W5", overdueWeeks: 2 })
    expect(by["b::2026-11::w3"]).toMatchObject({ overdueWeeks: 3 })
    expect(by["f::2026-11::w1"]).toMatchObject({ overdueWeeks: 5, confidence: "expected" })
  })

  it("이번 달 첫 주에는 이번 달 항목이 없다(아직 끝난 주차가 없다) — 지난달만", () => {
    const items = buildWeekConfirmAlerts({ rows, today: "2026-12-05" })
    expect(items.every((item) => item.month === NOV)).toBe(true)
    expect(items.find((item) => item.rowId === "b" && item.week === 4)?.overdueWeeks).toBe(1)
  })

  it("월~일 주 — 12/7(월)은 W2 라 W1 이 끝난 주차다(예전 1 · 8 · 15 구획이면 아직 W1)", () => {
    expect(buildWeekConfirmAlerts({ rows, today: "2026-12-06" }).some((item) => item.month === DEC)).toBe(false)
    expect(buildWeekConfirmAlerts({ rows, today: "2026-12-07" }).some((item) => item.month === DEC && item.week === 0)).toBe(true)
  })

  it("대기 초안이 이미 확정했거나 0 으로 옮긴 칸은 빠진다(체크 대기)", () => {
    const items = buildWeekConfirmAlerts({
      rows,
      today: TODAY,
      pendingCell: (rowId, _month, week) => {
        if (rowId === "a") return { amount: 100, confidence: "confirmed" }
        if (rowId === "b" && week === 3) return { amount: 0, confidence: "expected" }
        if (rowId === "b" && week === 4) return { amount: 80, confidence: "high-confidence" }
        return null
      },
    })
    expect(items.map((item) => item.key)).toEqual(["f::2026-11::w1", "b::2026-11::w4"])
  })

  it("범위는 넘긴 행 그대로 — 화면은 담당 범위로 거른 행(filteredRows)을 넘긴다", () => {
    const mine = rows.filter((row) => row.manager === "예시A")
    expect(buildWeekConfirmAlerts({ rows: mine, today: TODAY }).map((item) => item.rowId)).toEqual(["a"])
  })
})

describe("주차 칸 세기 · 문구", () => {
  it("ledgerWeekSlotsBetween — 2월은 W4 다음이 다음 달 W1", () => {
    expect(ledgerWeekSlotsBetween({ month: NOV, week: 4 }, { month: DEC, week: 0 })).toBe(1)
    expect(ledgerWeekSlotsBetween({ month: NOV, week: 3 }, { month: DEC, week: 1 })).toBe(3)
    expect(ledgerWeekSlotsBetween({ month: "2027-02", week: 3 }, { month: "2027-03", week: 0 })).toBe(1)
    expect(ledgerWeekSlotsBetween({ month: DEC, week: 2 }, { month: DEC, week: 1 })).toBe(0)
  })

  it("overdueLabel", () => {
    expect(overdueLabel(1)).toBe("지난 주에 확정 안 됨")
    expect(overdueLabel(2)).toBe("2주째 미뤄짐")
  })

  it("기준 시각 · 시계 · 달 · 머리글자", () => {
    expect(crmBaseAtLabel("2026-12-04 15:50")).toBe("12/4 15:50")
    expect(crmBaseAtLabel("2026.12.04")).toBe("12/4")
    expect(crmBaseAtLabel(null)).toBeNull()
    expect(kstClockLabel("2026-12-05T06:58:00.000Z")).toBe("15:58")
    expect(kstClockLabel("x")).toBeNull()
    expect(alertMonthLabel("2026-11")).toBe("11월")
    expect(alertMonthLabel(null, "합계")).toBe("합계")
    expect(managerInitial("예시A")).toBe("예")
    expect(managerInitial("junhyuk")).toBe("J")
    expect(managerInitial(null)).toBe("?")
  })
})

function diff(overrides: Partial<CrmCheckDiff> & { tabRow: number; customer: string }): CrmCheckDiff {
  return { month: NOV, monthLabel: NOV, manager: "예시A", crm: 300, sheet: 500, diff: 200, kind: "금액 다름", memo: null, ...overrides }
}

describe("CRM과 다름 — 장부 행 매칭 · 범위", () => {
  const ledgerRows = [
    sheetRow({ id: "g1", customer: "예시 가람학원(HW)", manager: "예시B", sheetRow: 40, monthlyPayments: { [NOV]: 100 } }),
    sheetRow({ id: "g2", customer: "예시 가람 학원 HW", manager: "예시A", sheetRow: 41, monthlyPayments: { [NOV]: 500 } }),
    sheetRow({ id: "n1", customer: "예시 나래학원", manager: "예시B", sheetRow: 50 }),
  ]

  it("고객 이름 정규화 키로 맞추고, 여럿이면 같은 담당 · 그 달 금액이 있는 행", () => {
    const matched = matchCrmDiffsToRows(
      [diff({ tabRow: 24, customer: "예시가람학원 HW" }), diff({ tabRow: 25, customer: "예시 나래학원", manager: "예시B" }), diff({ tabRow: 26, customer: "예시 없는학원" })],
      ledgerRows,
    )
    expect(matched.map((item) => [item.key, item.rowId, item.sheetRow])).toEqual([
      ["crm::24", "g2", 41],
      ["crm::25", "n1", 50],
      ["crm::26", null, null],
    ])
  })

  it("확인 메모가 있으면 handled — 배지 수에서 빠진다", () => {
    const items = matchCrmDiffsToRows(
      [diff({ tabRow: 24, customer: "예시 가람학원" }), diff({ tabRow: 25, customer: "예시 나래학원", memo: { receivedAt: null, reporter: "예시C", text: null, status: "확인 중" } })],
      ledgerRows,
    )
    expect(items.map((item) => item.handled)).toEqual([false, true])
    expect(alertsOpenCount([], items)).toBe(1)
  })

  it("메모 상태 — '미처리'는 여전히 셈하고, '문제 없음'은 끝난 것, 상태 없이 메모만 있으면 확인 중", () => {
    const memo = (status: string | null) => ({ receivedAt: null, reporter: "예시C", text: "메모", status })
    expect(crmMemoState(null)).toBe("none")
    expect(crmMemoState(memo("미처리"))).toBe("open")
    expect(crmMemoState(memo("문제 없음"))).toBe("resolved")
    expect(crmMemoState(memo(null))).toBe("reviewing")
    const items = matchCrmDiffsToRows(
      [
        diff({ tabRow: 30, customer: "예시 가람학원", memo: memo("미처리") }),
        diff({ tabRow: 31, customer: "예시 나래학원", memo: memo("문제 없음") }),
        diff({ tabRow: 32, customer: "예시 나래학원", memo: memo(null) }),
      ],
      ledgerRows,
    )
    expect(items.map((item) => [item.memoState, item.handled])).toEqual([["open", false], ["resolved", true], ["reviewing", true]])
    expect(alertsOpenCount([], items)).toBe(1)
  })
  it("담당 범위로 거른다 — 빈 범위면 전체, 별칭 · 대소문자 무관", () => {
    const items = matchCrmDiffsToRows(
      [diff({ tabRow: 24, customer: "예시 가람학원", manager: "예시A" }), diff({ tabRow: 25, customer: "예시 나래학원", manager: "예시B" })],
      ledgerRows,
    )
    expect(scopeCrmDiffAlerts(items, new Set()).map((item) => item.tabRow)).toEqual([24, 25])
    expect(scopeCrmDiffAlerts(items, new Set(["예시B"])).map((item) => item.tabRow)).toEqual([25])
    expect(scopeCrmDiffAlerts(items, new Set(), "나래").map((item) => item.tabRow)).toEqual([25])
  })

  it("담당별 건수 · 묶음", () => {
    const week = buildWeekConfirmAlerts({ rows, today: TODAY })
    const crm = matchCrmDiffsToRows([diff({ tabRow: 24, customer: "예시 가람학원", manager: "예시A" }), diff({ tabRow: 25, customer: "x", manager: null })], ledgerRows)
    expect(alertManagerCounts(week, crm)).toEqual([
      { manager: "예시B", raw: "예시B", week: 3, crm: 0, crmOpen: 0 },
      { manager: "예시A", raw: "예시A", week: 1, crm: 1, crmOpen: 1 },
      { manager: "담당 없음", raw: null, week: 0, crm: 1, crmOpen: 1 },
    ])
    expect(alertsOpenCount(week, crm)).toBe(6)
    expect(groupAlertsByManager(week).map((group) => [group.manager, group.items.length])).toEqual([["예시A", 1], ["예시B", 3]])
  })
})
