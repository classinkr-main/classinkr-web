// R-15(막는 것) — 반영된 장부 행의 자기 달은 빈 주차 칸까지 잠근다(정정 대체 · 환불 달과 같은 '달 전체 잠금').
// 예전에는 빈 주차 칸이 열려 있어, 장부 신규 행에서 고치면 그 항목의 주차를 새 신규 초안으로 다시 보내 두 번 셌고
// 정정 행에서 고치면 서버가 늘 거절하는 초안을 만들었다.
import { describe, expect, it } from "vitest"

import {
  buildSheetColumns,
  buildSheetRowView,
  sheetCellEditable,
  sheetEditableCells,
} from "@/components/admin/branch/ledger/ledger-sheet-logic"
import { isWholeMonthLock, matrixCellLockKind } from "@/components/admin/branch/ledger/rev-matrix-logic"
import type { LedgerRevenueRow } from "@/components/admin/branch/ledger/shared"

const DEC = "2026-12"
const MONTHS = ["2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12", "2027-01", "2027-02", "2027-03"]

function ledgerRow(partial: Partial<LedgerRevenueRow> = {}): LedgerRevenueRow {
  return {
    id: "draft-entry-1",
    customer: "장부신규학원",
    manager: "예시A",
    team: "BD",
    region: null,
    revenue: 500_000,
    ledgerOrigin: "draft",
    draftMonth: DEC,
    monthlyPayments: { [DEC]: 500_000 },
    weeklyPayments: { [DEC]: [500_000, 0, 0, 0, 0] },
    draftMetadata: { weekly: [500_000, 0, 0, 0, 0], weeklyConfidence: ["confirmed", null, null, null, null] },
    ...partial,
  } as LedgerRevenueRow
}

describe("장부 행의 자기 달 — 주차 칸 전체 잠금(R-15)", () => {
  it("lock kind 'ledger' 는 달 전체 잠금이다", () => {
    expect(matrixCellLockKind(ledgerRow(), DEC)).toBe("ledger")
    expect(isWholeMonthLock("ledger")).toBe(true)
  })

  it.each([
    ["장부 신규 행", ledgerRow()],
    ["정정 행", ledgerRow({ id: "draft-correction-1", sourceDealId: "deal-1" })],
  ])("%s: 건별 시트의 빈 주차 칸도 고칠 수 없다", (_label, row) => {
    const view = buildSheetRowView(row, buildSheetColumns(MONTHS, DEC), null, "2026-12-10")
    const block = view.blocks.find((item) => item.month === DEC)!
    expect(block.weeks.map((cell) => cell.editable)).toEqual([false, false, false, false, false])
    expect(block.weeks.map((cell) => cell.lock)).toEqual(["locked", "locked", "locked", "locked", "locked"])
    expect(sheetCellEditable(view, DEC, 2)).toBe(false)
    expect(sheetEditableCells([view]).filter((cell) => cell.month === DEC)).toEqual([])
    // 다음 달(자기 달이 아님)의 빈 칸은 그대로 열려 있다.
    expect(sheetCellEditable(view, "2027-01", 0)).toBe(true)
  })
})
