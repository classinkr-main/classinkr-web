// R-14(막는 것) — 시트 행의 주차 칸 커밋이 같은 달 다른 시트 주차의 확도를 지우면 안 된다.
// 예전에는 시트 행의 나머지 주차 확도가 null 로 실려, 반영하면 확정 주차가 예정으로 떨어졌다
// (12월 W1 500 빨강 확정 + W2 300 확정 입력 → 확정 800 이 아니라 300).
import { describe, expect, it } from "vitest"

import { mergeWeekCellCommit } from "@/components/admin/branch/ledger/rev-matrix-logic"
import type { LedgerRevenueRow } from "@/components/admin/branch/ledger/shared"
import { appliedDraftConfidenceMaps } from "@/lib/branch/ledger-draft-metadata"

const MONTH = "2026-12"
const TODAY = "2026-12-10"

function sheetRow(partial: Partial<LedgerRevenueRow> = {}): LedgerRevenueRow {
  return {
    id: "deal-1",
    customer: "예시학원",
    manager: "예시A",
    team: "BD",
    region: null,
    revenue: 0,
    ledgerOrigin: "sheet",
    ...partial,
  } as LedgerRevenueRow
}

function appliedMaps(merged: ReturnType<typeof mergeWeekCellCommit>) {
  return appliedDraftConfidenceMaps(MONTH, merged.amount, { weekly: merged.weekly, weeklyConfidence: merged.weeklyConfidence })
}

describe("mergeWeekCellCommit — 시트 주차의 확도를 잇는다(R-14)", () => {
  const confirmedRow = sheetRow({
    monthlyPayments: { [MONTH]: 500 },
    weeklyPayments: { [MONTH]: [500, 0, 0, 0, 0] },
    monthlyConfirmed: { [MONTH]: 500 },
    monthlyRed: { [MONTH]: true },
  })

  it("W1 500 확정 위에 W2 300 확정 → 반영 확정 800 · 빨강", () => {
    const merged = mergeWeekCellCommit({ pendingDraft: null, sheetRow: confirmedRow, month: MONTH, week: 1, amount: 300, confidence: "confirmed", today: TODAY })
    expect(merged.weekly).toEqual([500, 300, 0, 0, 0])
    expect(merged.weeklyConfidence).toEqual(["confirmed", "confirmed", null, null, null])
    const maps = appliedMaps(merged)
    expect(maps.monthlyConfirmed[MONTH]).toBe(800)
    expect(maps.monthlyRed[MONTH]).toBe(true)
  })

  it("W1 500 확정 위에 W2 300 예정 → 확정 500 은 그대로", () => {
    const merged = mergeWeekCellCommit({ pendingDraft: null, sheetRow: confirmedRow, month: MONTH, week: 1, amount: 300, confidence: "expected", today: TODAY })
    expect(merged.weeklyConfidence).toEqual(["confirmed", "expected", null, null, null])
    expect(appliedMaps(merged).monthlyConfirmed[MONTH]).toBe(500)
  })

  it("섞인 달은 칸 글자색으로 — W1 빨강 확정 · W2 검정 예정을 지키고 W3 고확도를 얹는다", () => {
    const mixed = sheetRow({
      monthlyPayments: { [MONTH]: 700 },
      weeklyPayments: { [MONTH]: [500, 200, 0, 0, 0] },
      weeklyColors: { [MONTH]: "rk" },
      monthlyConfirmed: { [MONTH]: 500 },
      monthlyRed: { [MONTH]: true },
    })
    const merged = mergeWeekCellCommit({ pendingDraft: null, sheetRow: mixed, month: MONTH, week: 2, amount: 100, confidence: "high-confidence", today: TODAY })
    expect(merged.weeklyConfidence).toEqual(["confirmed", "expected", "high-confidence", null, null])
    const maps = appliedMaps(merged)
    expect(maps.monthlyConfirmed[MONTH]).toBe(500)
    expect(maps.monthlyHighConfidence[MONTH]).toBe(100)
  })
})
