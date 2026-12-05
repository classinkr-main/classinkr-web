// 콕핏(렌즈 "cockpit", 2026-12-04 Cockpit1 시안) 순수 함수 — 이번 주 확인 고르기(넘어온 것 · 달 경계) · 다음 주로 계획(같은 달 ·
// 다른 달) · 되돌리기 계획 · 내 기록(필터 · 상태) · 딜 달 흐름.
import { describe, expect, it } from "vitest"

import {
  buildCockpitLog,
  buildCockpitWeekTodo,
  buildDealMonthHistory,
  cockpitDeferTarget,
  cockpitLogCounts,
  cockpitLogMonthSum,
  draftLogStatus,
  filterCockpitLog,
  ledgerWeekIndexOfDate,
  lowerConfidence,
  nextLedgerWeek,
  pendingWeekCell,
  groupCockpitCommitsByMonth,
  planCockpitUndo,
  planConfirmCommit,
  planDeferCommits,
  rowConfidenceTone,
} from "@/components/admin/branch/ledger/cockpit-logic"
import type { MatrixPendingDraft } from "@/components/admin/branch/ledger/rev-matrix-logic"
import type { LedgerDraft, LedgerRevenueRow } from "@/components/admin/branch/ledger/shared"
import type { LedgerEntry } from "@/components/admin/branch/ledger/useLedgerDraftQueue"

// confidenceColorHint: true — 무색상 폴백(지난달 전액 확정, 오늘 날짜 의존)을 꺼서 결정적으로(forecast-board.test 관례).
function sheetRow(overrides: Partial<LedgerRevenueRow> & { id: string; customer: string }): LedgerRevenueRow {
  return {
    manager: "예시B",
    team: "BD",
    region: "서울",
    revenue: 0,
    ledgerOrigin: "sheet",
    confidenceColorHint: true,
    ...overrides,
  } as LedgerRevenueRow
}

describe("주차 — 시트와 같은 월~일 주(W1 = 1일, W2.. = 그 뒤 월요일마다 · lib/branch/sheet-weeks)", () => {
  it("날짜 → 그 달 주차", () => {
    // 2026-12: 시작일 1 · 7 · 14 · 21 · 28(12/7 이 월요일). 예전 1 · 8 · 15 · 22 · 29 구획이 아니다.
    expect(ledgerWeekIndexOfDate("2026-12-01")).toBe(0)
    expect(ledgerWeekIndexOfDate("2026-12-06")).toBe(0)
    expect(ledgerWeekIndexOfDate("2026-12-07")).toBe(1)
    expect(ledgerWeekIndexOfDate("2026-12-08")).toBe(1)
    expect(ledgerWeekIndexOfDate("2026-12-21")).toBe(3)
    expect(ledgerWeekIndexOfDate("2026-12-22")).toBe(3)
    expect(ledgerWeekIndexOfDate("2026-12-31")).toBe(4)
  })

  it("2월은 시트에 W5 가 없다 — 29일은 W4", () => {
    expect(ledgerWeekIndexOfDate("2028-02-29")).toBe(3)
  })

  it("다음 주차 — 달 마지막 주차면 다음 달 W1(2월은 W4 다음)", () => {
    expect(nextLedgerWeek("2026-12", 1)).toEqual({ month: "2026-12", week: 2 })
    expect(nextLedgerWeek("2026-12", 4)).toEqual({ month: "2027-01", week: 0 })
    expect(nextLedgerWeek("2027-02", 3)).toEqual({ month: "2027-03", week: 0 })
    expect(cockpitDeferTarget("2026-12-03")).toEqual({ month: "2026-12", week: 1 })
    expect(cockpitDeferTarget("2026-12-30")).toEqual({ month: "2027-01", week: 0 })
  })
})

describe("buildCockpitWeekTodo — 이번 주 확인 고르기", () => {
  const DEC = "2026-12"
  const NOV = "2026-11"
  const rows: LedgerRevenueRow[] = [
    // 이번 달 W1 · W2 예정, W3 예정(아직 안 온 주라 빠진다).
    sheetRow({ id: "a", customer: "예시 가람학원", monthlyPayments: { [DEC]: 600 }, weeklyPayments: { [DEC]: [100, 200, 300, 0, 0] } }),
    // 이번 달 전액 확정 — 빠진다.
    sheetRow({ id: "b", customer: "예시 나래학원", monthlyPayments: { [DEC]: 500 }, monthlyConfirmed: { [DEC]: 500 }, weeklyPayments: { [DEC]: [0, 500, 0, 0, 0] } }),
    // 월합계만(주차 미배정) — 주차가 없어 넣지 않는다.
    sheetRow({ id: "c", customer: "예시 다솜학원", monthlyPayments: { [DEC]: 900 } }),
    // 섞인 달 — W1 빨강(확정 100)은 빠지고 W2 검정(예정 200)만. 시트 칸 글자색(weeklyColors)을 읽는다.
    sheetRow({
      id: "d",
      customer: "예시 라온학원",
      monthlyPayments: { [DEC]: 300 },
      monthlyConfirmed: { [DEC]: 100 },
      weeklyPayments: { [DEC]: [100, 200, 0, 0, 0] },
      weeklyColors: { [DEC]: "rk---" },
    }),
    // 지난달 W5 예정 · W4 예정 — 이번 달 첫 주에만 W5 가 넘어온다.
    sheetRow({ id: "e", customer: "예시 소망학원 분원", sheetRow: 88, monthlyPayments: { [NOV]: 150 }, weeklyPayments: { [NOV]: [0, 0, 0, 70, 80] } }),
  ]

  it("이번 주(W2) 확정 안 된 금액 + 이번 달 앞 주(W1) 넘어온 것 — 확정 · 월합계만 · 아직 안 온 주는 빠진다", () => {
    const todo = buildCockpitWeekTodo({ rows, today: "2026-12-10" })
    expect(todo).toMatchObject({ month: DEC, week: 1 })
    expect(todo.items.map((item) => [item.rowId, item.week, item.amount, item.carried])).toEqual([
      ["a", 0, 100, true],
      ["a", 1, 200, false],
      ["d", 1, 200, false],
    ])
    const carried = todo.items.find((item) => item.carried)
    expect(carried?.when).toBe("12월 W1 → 12월 W2")
    expect(todo.items.find((item) => item.rowId === "d")?.confidence).toBe("expected")
  })

  it("이번 달 첫 주면 지난달 마지막 주차(W5)도 넘어온 것이다 — W4 는 아니다", () => {
    const todo = buildCockpitWeekTodo({ rows, today: "2026-12-03" })
    const fromNov = todo.items.filter((item) => item.month === NOV)
    expect(fromNov.map((item) => [item.rowId, item.week, item.amount])).toEqual([["e", 4, 80]])
    expect(fromNov[0]).toMatchObject({ carried: true, when: "11월 W5 → 12월 W1", sheetRow: 88 })
    // 이번 달 W1 은 넘어온 것이 아니다.
    expect(todo.items.find((item) => item.rowId === "a")).toMatchObject({ week: 0, carried: false, when: "12월 W1" })
  })

  it("2월 다음 달 첫 주 — 시트에 없는 W5 칸 값까지 W4 와 함께 넘어온다", () => {
    const FEB = "2027-02"
    const feb = sheetRow({ id: "f", customer: "예시 바다학원", monthlyPayments: { [FEB]: 90 }, weeklyPayments: { [FEB]: [0, 0, 0, 90, 0] } })
    const todo = buildCockpitWeekTodo({ rows: [feb], today: "2027-03-02" })
    expect(todo.items.map((item) => [item.month, item.week, item.carried])).toEqual([[FEB, 3, true]])
  })

  it("대기 초안이 이미 확정했거나 0 으로 옮겼으면 queued — 할 일에서 빠지고 '처리한 것'에 체크 대기로", () => {
    const todo = buildCockpitWeekTodo({
      rows,
      today: "2026-12-10",
      pendingCell: (rowId, _month, week) => {
        if (rowId === "a" && week === 0) return { amount: 0, confidence: "expected" }
        if (rowId === "a" && week === 1) return { amount: 200, confidence: "confirmed" }
        if (rowId === "d") return { amount: 250, confidence: "high-confidence" }
        return null
      },
    })
    const byKey = Object.fromEntries(todo.items.map((item) => [item.key, item]))
    expect(byKey["a::2026-12::w0"].queued).toBe(true)
    expect(byKey["a::2026-12::w1"].queued).toBe(true)
    // 금액만 고친 대기 초안(미확정)은 아직 할 일이다 — 대기 값을 함께 싣는다.
    expect(byKey["d::2026-12::w1"]).toMatchObject({ queued: false, pending: { amount: 250, confidence: "high-confidence" } })
  })

  it("잠긴 칸의 까닭을 싣는다(확정 · 다음 주로 버튼이 잠긴다)", () => {
    const todo = buildCockpitWeekTodo({ rows, today: "2026-12-10", lockReason: (row) => (row.id === "a" ? "장부에서 넣은 행" : null) })
    expect(todo.items.filter((item) => item.rowId === "a").every((item) => item.lockReason === "장부에서 넣은 행")).toBe(true)
    expect(todo.items.find((item) => item.rowId === "d")?.lockReason).toBeNull()
  })
})

describe("pendingWeekCell — 대기 초안의 한 주차", () => {
  const base: MatrixPendingDraft = { id: "p1", amount: 300, confidence: "expected", weekly: null, weeklyConfidence: null }
  it("주차 병합 초안이면 그 주차 값 · 그 주차 확도", () => {
    expect(pendingWeekCell({ ...base, weekly: [0, 300, 0, 0, 0], weeklyConfidence: [null, "confirmed", null, null, null] }, 1)).toEqual({ amount: 300, confidence: "confirmed" })
    expect(pendingWeekCell({ ...base, weekly: [0, 300, 0, 0, 0] }, 0)).toEqual({ amount: 0, confidence: "expected" })
  })
  it("한 주차 초안은 그 주차일 때만 — 월 금액 초안 · 다른 주차는 모른다", () => {
    expect(pendingWeekCell({ ...base, week: 2 }, 2)).toEqual({ amount: 300, confidence: "expected" })
    expect(pendingWeekCell({ ...base, week: 2 }, 1)).toBeNull()
    expect(pendingWeekCell(base, 0)).toBeNull()
    expect(pendingWeekCell(null, 0)).toBeNull()
  })
})

describe("칸 저장 계획 — 확정 · 다음 주로", () => {
  it("[들어옴 · 확정] = 같은 금액, 확도만 확정(확도 고름)", () => {
    expect(planConfirmCommit({ month: "2026-12", week: 0 }, 2_330_000)).toEqual({
      month: "2026-12", week: 0, amount: 2_330_000, confidence: "confirmed", confidenceTouched: true,
    })
  })

  it("같은 달 — 받는 칸(기존 + 옮긴 금액)을 먼저, 보낸 칸을 0 으로. 같은 (행, 달)이라 초안 한 건으로 이어진다", () => {
    const plan = planDeferCommits({ month: "2026-12", week: 0, amount: 200, confidence: "high-confidence", target: { month: "2026-12", week: 1 }, targetExisting: 0, targetConfidence: null })
    expect(plan.crossMonth).toBe(false)
    expect(plan.commits).toEqual([
      { month: "2026-12", week: 1, amount: 200, confidence: "high-confidence", confidenceTouched: true },
      { month: "2026-12", week: 0, amount: 0, confidence: "high-confidence", confidenceTouched: false },
    ])
  })

  it("받는 칸에 금액이 있으면 더하고, 확도는 둘 중 낮은 것", () => {
    const plan = planDeferCommits({ month: "2026-12", week: 1, amount: 200, confidence: "high-confidence", target: { month: "2026-12", week: 2 }, targetExisting: 300, targetConfidence: "expected" })
    expect(plan.commits[0]).toMatchObject({ week: 2, amount: 500, confidence: "expected" })
    expect(lowerConfidence("confirmed", "high-confidence")).toBe("high-confidence")
  })

  it("다른 달 — 그 달 마지막 주차 → 다음 달 W1, 달마다 초안 한 건씩(두 건)", () => {
    const plan = planDeferCommits({ month: "2026-12", week: 4, amount: 90, confidence: "expected", target: cockpitDeferTarget("2026-12-30"), targetExisting: 0, targetConfidence: null })
    expect(plan.crossMonth).toBe(true)
    expect(plan.commits.map((commit) => [commit.month, commit.week, commit.amount])).toEqual([
      ["2027-01", 0, 90],
      ["2026-12", 4, 0],
    ])
  })

  it("지난달에서 넘어온 금액도 오늘 기준 다음 주로 — 11월 W5 → 12월 W2(다른 달, 두 건)", () => {
    const plan = planDeferCommits({ month: "2026-11", week: 4, amount: 80, confidence: "expected", target: cockpitDeferTarget("2026-12-03"), targetExisting: 0, targetConfidence: null })
    expect(plan.crossMonth).toBe(true)
    expect(plan.commits.map((commit) => [commit.month, commit.week, commit.amount])).toEqual([
      ["2026-12", 1, 80],
      ["2026-11", 4, 0],
    ])
  })

  it("옮길 금액이 없거나 같은 칸이면 아무것도 하지 않는다", () => {
    expect(planDeferCommits({ month: "2026-12", week: 0, amount: 0, confidence: "expected", target: { month: "2026-12", week: 1 }, targetExisting: 0, targetConfidence: null }).commits).toEqual([])
    expect(planDeferCommits({ month: "2026-12", week: 1, amount: 10, confidence: "expected", target: { month: "2026-12", week: 1 }, targetExisting: 0, targetConfidence: null }).commits).toEqual([])
  })
})

describe("groupCockpitCommitsByMonth — 바로 저장은 (행, 달)마다 한 요청", () => {
  it("같은 달 칸은 넘긴 순서대로 한 묶음, 달 순서는 처음 나온 순서", () => {
    const target = { month: "2026-12", week: 2, amount: 300, confidence: "expected" as const, confidenceTouched: true }
    const source = { month: "2026-12", week: 1, amount: 0, confidence: "expected" as const, confidenceTouched: false }
    const next = { month: "2027-01", week: 0, amount: 300, confidence: "expected" as const, confidenceTouched: true }
    expect(groupCockpitCommitsByMonth([target, source])).toEqual([[target, source]])
    expect(groupCockpitCommitsByMonth([next, source])).toEqual([[next], [source]])
    expect(groupCockpitCommitsByMonth([])).toEqual([])
  })
})

describe("planCockpitUndo — 되돌리기", () => {
  it("새로 만든 초안(처리 전 대기 초안 없음)은 달마다 취소", () => {
    expect(planCockpitUndo([
      { month: "2027-01", week: 0, prevAmount: 0, prevConfidence: "expected", hadPending: false },
      { month: "2026-12", week: 4, prevAmount: 90, prevConfidence: "expected", hadPending: false },
    ])).toEqual({ cancelMonths: ["2027-01", "2026-12"], recommits: [] })
  })

  it("있던 대기 초안에 합쳐졌으면 취소하지 않고 처리 전 값을 다시 쓴다", () => {
    expect(planCockpitUndo([
      { month: "2026-12", week: 1, prevAmount: 300, prevConfidence: "high-confidence", hadPending: true },
      { month: "2026-12", week: 0, prevAmount: 200, prevConfidence: "expected", hadPending: true },
    ])).toEqual({
      cancelMonths: [],
      recommits: [
        { month: "2026-12", week: 1, amount: 300, confidence: "high-confidence", confidenceTouched: false },
        { month: "2026-12", week: 0, amount: 200, confidence: "expected", confidenceTouched: false },
      ],
    })
  })
})

describe("내 기록 — 상태 · 필터 · 합계", () => {
  const draft = (id: string, overrides: Partial<LedgerDraft>): LedgerDraft => ({
    id,
    kind: "edit-row",
    status: "draft",
    customer: "예시 가람학원",
    manager: "예시B",
    team: "BD",
    month: "2026-12",
    amount: 100,
    note: "",
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    metadata: { confidence: "expected", week: "w1" },
    ...overrides,
  })
  const drafts: LedgerDraft[] = [
    draft("d1", { status: "checked", amount: 640_000, updatedAt: "2026-12-03T01:12:00.000Z", metadata: { confidence: "confirmed", week: "month", weekly: [640_000, 0, 0, 0, 0], weeklyConfidence: ["confirmed", null, null, null, null] } }),
    draft("d2", { status: "applied", amount: 1_500_000, updatedAt: "2026-12-02T02:30:00.000Z", sourceSheetRow: 120 }),
    draft("d3", { status: "applied", amount: 2_330_000, updatedAt: "2026-11-28T07:44:00.000Z" }),
    draft("d4", { status: "cancelled", amount: 99, updatedAt: "2026-12-03T00:00:00.000Z" }),
    draft("d5", { kind: "new-row", status: "draft", customer: "예시 마루학원", month: "2027-01", amount: 1_500_000, updatedAt: "2026-12-01T00:05:00.000Z", metadata: { confidence: "expected" } }),
    draft("x1", { manager: "예시A", status: "draft", updatedAt: "2026-12-03T05:00:00.000Z" }),
  ]
  const entries: LedgerEntry[] = [
    {
      id: "e9", draftId: "old-draft", entryType: "manual-edit", entryStatus: "active", sourceSheetRow: 342, customer: "예시 새봄학원",
      manager: "예시B", team: "BD", month: "2026-11", amount: 700_000, note: "", appliedBy: "u1", appliedAt: "2026-11-20T00:00:00.000Z",
      createdAt: "2026-11-19T00:00:00.000Z", updatedAt: "2026-11-20T00:00:00.000Z",
    },
    // 초안 목록 안의 적용 항목은 초안 줄로 한 번만 센다.
    {
      id: "e2", draftId: "d2", entryType: "manual-edit", entryStatus: "active", sourceSheetRow: 120, customer: "예시 가람학원",
      manager: "예시B", team: "BD", month: "2026-12", amount: 1_500_000, note: "", appliedBy: "u1", appliedAt: "2026-12-02T02:30:00.000Z",
      createdAt: "2026-12-02T00:00:00.000Z", updatedAt: "2026-12-02T02:30:00.000Z",
    },
  ]
  const inScope = (item: { manager: string }) => item.manager === "예시B"
  const items = buildCockpitLog({ drafts, entries, reversedDraftIds: new Set(["d3"]), inScope })

  it("상태 칩 — draft|checked = 체크 대기, applied = 적용됨(상쇄면 되돌림), cancelled = 취소", () => {
    expect(draftLogStatus({ status: "draft" }, false)).toBe("queued")
    expect(draftLogStatus({ status: "checked" }, false)).toBe("queued")
    expect(draftLogStatus({ status: "applied" }, false)).toBe("applied")
    expect(draftLogStatus({ status: "applied" }, true)).toBe("reversed")
    expect(draftLogStatus({ status: "cancelled" }, false)).toBe("cancelled")
  })

  it("범위 밖(다른 담당)은 빠지고, 초안 목록 밖 적용 항목은 더해지며, 최신순이다", () => {
    expect(items.map((item) => [item.id, item.status])).toEqual([
      ["d1", "queued"],
      ["d4", "cancelled"],
      ["d2", "applied"],
      ["d5", "queued"],
      ["d3", "reversed"],
      ["entry:e9", "applied"],
    ])
    expect(items.find((item) => item.id === "d1")?.what).toBe("12월 W1 · 확정")
    expect(items.find((item) => item.id === "d5")?.what).toBe("새 딜 · 1월 월 합계 · 예정")
    expect(items.find((item) => item.id === "entry:e9")).toMatchObject({ sheetRow: 342, draftId: "old-draft" })
  })

  it("필터 — 이번 주(같은 장부 주차) · 이번 달 · 전체 · 체크 대기만", () => {
    const today = "2026-12-03"
    expect(filterCockpitLog(items, "week", today).map((item) => item.id)).toEqual(["d1", "d4", "d2", "d5"])
    expect(filterCockpitLog(items, "month", today).map((item) => item.id)).toEqual(["d1", "d4", "d2", "d5"])
    expect(filterCockpitLog(items, "all", today)).toHaveLength(6)
    expect(filterCockpitLog(items, "queued", today).map((item) => item.id)).toEqual(["d1", "d5"])
    // 다음 주에 보면 이번 주 기록은 없다.
    expect(filterCockpitLog(items, "week", "2026-12-09")).toEqual([])
  })

  it("요약 칸 · 이번 달 넣은 금액(체크 대기 + 적용됨, 취소 · 되돌림 제외)", () => {
    expect(cockpitLogCounts(items, "2026-12-03")).toEqual({ queued: 2, appliedThisWeek: 1, reversed: 1 })
    expect(cockpitLogMonthSum(items, "2026-12-03")).toBe(640_000 + 1_500_000 + 1_500_000)
  })
})

describe("buildDealMonthHistory — 보드 카드 흐름(읽기 전용)", () => {
  const row = { id: "row-1", customer: "예시 다솜학원", sourceDealId: undefined, ledgerOrigin: "sheet" as const, draftId: undefined }
  const base = { kind: "edit-row" as const, customer: "예시 다솜학원", manager: "예시B", team: "BD", note: "", metadata: { confidence: "expected", week: "w1" } }
  const drafts: LedgerDraft[] = [
    { ...base, id: "h1", status: "applied", sourceDealId: "row-1", month: "2026-12", amount: 2_330_000, createdAt: "2026-11-18T01:00:00.000Z", updatedAt: "2026-11-20T01:00:00.000Z", checkedAt: "2026-11-19T01:00:00.000Z" },
    { ...base, id: "h2", status: "cancelled", sourceDealId: "row-1", month: "2026-12", amount: 1, createdAt: "2026-12-01T01:00:00.000Z", updatedAt: "2026-12-01T02:00:00.000Z" },
    { ...base, id: "h3", status: "draft", sourceDealId: "row-1", month: "2027-01", amount: 5, createdAt: "2026-12-01T01:00:00.000Z", updatedAt: "2026-12-01T01:00:00.000Z" },
    { ...base, id: "h4", status: "draft", sourceDealId: "row-other", month: "2026-12", amount: 5, createdAt: "2026-12-01T01:00:00.000Z", updatedAt: "2026-12-01T01:00:00.000Z" },
  ]
  const entries: LedgerEntry[] = [
    {
      id: "en1", draftId: "h1", entryType: "manual-edit", entryStatus: "reversed", sourceSheetRow: 12, customer: "예시 다솜학원", manager: "예시B",
      team: "BD", month: "2026-12", amount: 2_330_000, note: "", appliedBy: "u1", appliedAt: "2026-11-20T01:00:00.000Z",
      reversedAt: "2026-11-28T07:00:00.000Z", reversalReason: "입금 취소", createdAt: "2026-11-20T01:00:00.000Z", updatedAt: "2026-11-28T07:00:00.000Z",
    },
  ]

  it("그 딜 · 그 달 초안만, 입력 · 체크 · 적용 · 되돌림 · 취소를 날짜순으로", () => {
    const events = buildDealMonthHistory({ row, month: "2026-12", drafts, entries, reversedDraftIds: new Set() })
    expect(events.map((event) => event.day)).toEqual(["11/18", "11/19", "11/20", "11/28", "12/1", "12/1"])
    expect(events[0].text).toMatch(/^12월 W1 · 예정 입력 ¥/)
    expect(events.slice(1, 4).map((event) => event.text)).toEqual(["체크", "장부에 적용", "되돌림 — 입금 취소"])
    expect(events[5].text).toBe("초안 취소")
    // 다른 달(h3) · 다른 딜(h4)은 빠진다.
    expect(events).toHaveLength(6)
  })

  it("장부에서 손댄 적 없으면 비어 있다(시트 값 그대로)", () => {
    expect(buildDealMonthHistory({ row, month: "2026-10", drafts, entries, reversedDraftIds: new Set() })).toEqual([])
  })
})

describe("rowConfidenceTone — 다른 달 고치기 목록 톤(예전 CockpitDealList 에서 옮김)", () => {
  it("전액 확정 = 확정, 고확도 보유 = 고확도, 그 밖 · 0 이하 = 예정", () => {
    expect(rowConfidenceTone(100, 100, 0)).toBe("confirmed")
    expect(rowConfidenceTone(100, 50, 10)).toBe("high-confidence")
    expect(rowConfidenceTone(100, 50, 0)).toBe("expected")
    expect(rowConfidenceTone(-10, 0, 0)).toBe("expected")
  })
})
