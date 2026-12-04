// 새 고객 행 끼우기 계획·허용 목록(P2-1) — 실제 시트 호출 없음.
import { describe, expect, it } from "vitest"

import { isRevLayoutError, resolveRevLayout } from "@/lib/branch/sheet-writeback/layout"
import { assertNewRowRequestsAllowed, newRowContext, planNewRowInsert, rowIdForDraft } from "@/lib/branch/sheet-writeback/new-row"
import { isValidRowId } from "@/lib/branch/sheet-writeback/row-id"

import { blockV2, buildGridV2, editDraft, REF_FY, ROW_A, ROW_B, ROW_C } from "./fixtures"

const SHEET_ID = 957802439
const TODAY = "2026-12-04"

function newRowDraft(partial: Record<string, unknown> = {}) {
  return editDraft({
    id: "3f2a9c1e-7b4d-4e8a-9c0f-1a2b3c4d5e6f",
    kind: "new-row",
    month: "2026-12",
    amount: 900,
    customer: "새학원",
    manager: "Han",
    team: "BD",
    sourceSnapshot: {},
    metadata: { confidence: "high-confidence", week: "w2", attributes: { remark: "신규", importance: "KA" } },
    ...partial,
  })
}

const grid = () =>
  buildGridV2([
    { rowId: ROW_A, customer: "가나학원", manager: "Han" },
    { rowId: ROW_B, customer: "다라학원", manager: "Junhyuk" },
    { rowId: ROW_C, customer: "마바학원", manager: "Han" },
  ])

describe("rowIdForDraft", () => {
  it("형식 맞는 ID, 같은 초안은 같은 ID, 다른 초안은 다른 ID", () => {
    const a = rowIdForDraft("3f2a9c1e-7b4d-4e8a-9c0f-1a2b3c4d5e6f")
    expect(isValidRowId(a)).toBe(true)
    expect(rowIdForDraft("3f2a9c1e-7b4d-4e8a-9c0f-1a2b3c4d5e6f")).toBe(a)
    expect(rowIdForDraft("4f2a9c1e-7b4d-4e8a-9c0f-1a2b3c4d5e6f")).not.toBe(a)
    expect(isValidRowId(rowIdForDraft("n1"))).toBe(true)
    expect(rowIdForDraft("n1")).not.toBe(rowIdForDraft("n2"))
  })
})

describe("planNewRowInsert", () => {
  it("담당(Han)의 마지막 행 바로 아래에 끼우고, 속성·Row ID·주차 금액(파랑)·기준 행 수식 복사를 싣는다", () => {
    const live = grid()
    const plan = planNewRowInsert(live, newRowDraft(), { today: TODAY, refFy: REF_FY, sheetId: SHEET_ID })
    expect(plan.action).toBe("insert")
    if (plan.action !== "insert") return
    expect(plan.rowIndex).toBe(5) // 마바학원(grid 4) 아래
    expect(plan.anchorRowIndex).toBe(4)
    expect(plan.attributeCells.map((cell) => [cell.key, cell.text])).toEqual([
      ["account", "새학원"], ["manager", "Han"], ["team", "BD"], ["importance", "KA"], ["remark", "신규"],
    ])
    expect(plan.cells).toEqual([expect.objectContaining({ col: blockV2("2026-12").weekCols[1], after: { value: 900, color: "b" } })])
    // Status(H)·Sum(M)·월 합계 수식은 쓰지 않고 위 행에서 복사한다
    expect(plan.formulaCols).toEqual(expect.arrayContaining([7, 12, blockV2("2026-12").totalCol]))
    const layout = resolveRevLayout(live.header, REF_FY)
    if (isRevLayoutError(layout)) throw new Error(layout.detail)
    expect(() => assertNewRowRequestsAllowed(plan.requests, newRowContext(live, layout, plan, SHEET_ID))).not.toThrow()
  })

  it("담당 행이 없으면 마지막 고객 행 다음, 남의 담당이면 not_own_row, 지난 달은 past_week, 확정을 고르면 confirm_in_sheet", () => {
    const plan = planNewRowInsert(grid(), newRowDraft({ manager: "Somang" }), { today: TODAY, refFy: REF_FY, sheetId: SHEET_ID })
    expect(plan).toMatchObject({ action: "insert", rowIndex: 5 })
    expect(planNewRowInsert(grid(), newRowDraft(), { today: TODAY, refFy: REF_FY, sheetId: SHEET_ID, ownerManager: "Junhyuk" })).toMatchObject({ code: "not_own_row" })
    expect(planNewRowInsert(grid(), newRowDraft({ month: "2026-11" }), { today: TODAY, refFy: REF_FY, sheetId: SHEET_ID })).toMatchObject({ code: "past_week" })
    expect(planNewRowInsert(grid(), newRowDraft({ metadata: { confidence: "confirmed", confidenceTouched: true } }), { today: TODAY, refFy: REF_FY, sheetId: SHEET_ID }))
      .toMatchObject({ code: "confirm_in_sheet" })
  })

  it("같은 초안의 Row ID 행이 이미 있으면 다시 끼우지 않는다(already)", () => {
    const live = buildGridV2([{ rowId: rowIdForDraft("3f2a9c1e-7b4d-4e8a-9c0f-1a2b3c4d5e6f"), customer: "새학원", manager: "Han" }])
    expect(planNewRowInsert(live, newRowDraft(), { today: TODAY, refFy: REF_FY, sheetId: SHEET_ID })).toMatchObject({ action: "already", rowIndex: 2 })
  })

  it("허용 목록: 다른 행 칸·✓ 칸·수식 칸 글자·insertDimension 없는 묶음은 막는다", () => {
    const live = grid()
    const plan = planNewRowInsert(live, newRowDraft(), { today: TODAY, refFy: REF_FY, sheetId: SHEET_ID })
    if (plan.action !== "insert") throw new Error("insert expected")
    const layout = resolveRevLayout(live.header, REF_FY)
    if (isRevLayoutError(layout)) throw new Error(layout.detail)
    const ctx = newRowContext(live, layout, plan, SHEET_ID)
    const text = (row: number, col: number, value: string) => ({
      updateCells: {
        range: { sheetId: SHEET_ID, startRowIndex: row, endRowIndex: row + 1, startColumnIndex: col, endColumnIndex: col + 1 },
        rows: [{ values: [{ userEnteredValue: { stringValue: value } }] }],
        fields: "userEnteredValue",
      },
    })
    expect(() => assertNewRowRequestsAllowed([...plan.requests, text(plan.rowIndex + 1, 11, "x")], ctx)).toThrow("not_allowed")
    expect(() => assertNewRowRequestsAllowed([...plan.requests, text(plan.rowIndex, 7, "진행")], ctx)).toThrow("not_allowed")
    expect(() => assertNewRowRequestsAllowed([...plan.requests, text(plan.rowIndex, blockV2("2026-12").checkboxCols[0], "TRUE")], ctx)).toThrow("not_allowed")
    expect(() => assertNewRowRequestsAllowed(plan.requests.slice(1), ctx)).toThrow("not_allowed")
  })
})
