// v2('2. 매출', 2026-12-04) 머리 — ✓ 칸·CZ Row ID·gid 대상·빈 Row ID 채우기. 실제 시트 호출 없음.
import { describe, expect, it } from "vitest"

import { allowedWeekCols, colToA1, isRevLayoutError, resolveRevLayout } from "@/lib/branch/sheet-writeback/layout"
import { checkMonthFormulas } from "@/lib/branch/sheet-writeback/month-formula"
import { planDraftWrites } from "@/lib/branch/sheet-writeback/plan"
import { assertRequestsAllowed, buildCellUpdateRequest } from "@/lib/branch/sheet-writeback/requests"
import {
  assertRowIdFillRequestsAllowed,
  assignMissingRevRowIds,
  rowIdFillContext,
  verifyRowIdFill,
} from "@/lib/branch/sheet-writeback/row-id-fill"
import { isValidRowId } from "@/lib/branch/sheet-writeback/row-id"

import { baselineFor, blockV2, buildGridV2, buildHeaderV2, cloneGrid, editDraft, REF_FY, ROW_A, ROW_B, V2_ROW_ID_COL } from "./fixtures"

function layoutV2() {
  const resolved = resolveRevLayout(buildHeaderV2(), REF_FY)
  if (isRevLayoutError(resolved)) throw new Error(resolved.detail)
  return resolved
}

function seededRand(seed = 11) {
  let state = seed
  return (n: number) => {
    const bytes = new Uint8Array(n)
    for (let i = 0; i < n; i += 1) {
      state = (state * 1103515245 + 12345) & 0x7fffffff
      bytes[i] = state & 0xff
    }
    return bytes
  }
}

describe("v2 머리 — ✓ 칸을 건너뛰고 위치만 남긴다", () => {
  it("마지막 머리는 CY, Row ID 는 CZ", () => {
    const header = buildHeaderV2()
    expect(colToA1(header.length - 2)).toBe("CY")
    expect(header[header.length - 2]).toBe("✓")
    expect(colToA1(V2_ROW_ID_COL)).toBe("CZ")
  })

  it("월 블록 12개 · 12월부터 주차 칸은 ✓ 를 건너 한 칸씩 · ✓ 칸은 checkboxCols", () => {
    const layout = layoutV2()
    expect(layout.monthBlocks).toHaveLength(12)
    expect(layout.rowIdCol).toBe(V2_ROW_ID_COL)
    const dec = blockV2("2026-12")
    const decLayout = layout.monthBlocks.find((block) => block.ym === "2026-12")!
    expect(decLayout.weekCols).toEqual(dec.weekCols)
    expect(decLayout.weekCols).toHaveLength(5)
    expect(layout.monthBlocks.find((block) => block.ym === "2027-02")!.weekCols).toHaveLength(4)
    expect(layout.checkboxCols).toEqual(expect.arrayContaining(dec.checkboxCols))
    expect(layout.checkboxCols).toHaveLength(5 + 5 + 4 + 5)
    // ✓ 칸은 쓰기 허용 열이 아니다
    const allowed = allowedWeekCols(layout)
    for (const col of layout.checkboxCols) expect(allowed.has(col)).toBe(false)
    for (const col of dec.weekCols) expect(allowed.has(col)).toBe(true)
  })

  it("Row ID 머리가 아직 없어도 오류가 아니다(rowIdCol null)", () => {
    const layout = resolveRevLayout(buildHeaderV2({ rowId: false }), REF_FY)
    expect(isRevLayoutError(layout)).toBe(false)
    if (!isRevLayoutError(layout)) expect(layout.rowIdCol).toBeNull()
  })

  it.each([
    ["✓ 가 월 합계 바로 뒤", (h: Array<string | number | null>) => { const at = h.indexOf("12"); h.splice(at + 1, 0, "✓") }],
    ["✓ 두 개 연속", (h: Array<string | number | null>) => { const at = h.indexOf("✓"); h.splice(at + 1, 0, "✓") }],
    ["Row ID 뒤에 ✓", (h: Array<string | number | null>) => { h.push("✓") }],
  ])("%s → layout_changed", (_label, mutate) => {
    const header = buildHeaderV2()
    mutate(header)
    expect(isRevLayoutError(resolveRevLayout(header, REF_FY))).toBe(true)
  })

  it("✓ 칸에 쓰는 요청은 허용 목록이 막는다", () => {
    const layout = layoutV2()
    const dec = blockV2("2026-12")
    const ok = buildCellUpdateRequest({ row: 2, col: dec.weekCols[0], value: 100, color: "b", writeValue: true, writeColor: true }, 957802439)
    expect(() => assertRequestsAllowed([ok], layout, 957802439)).not.toThrow()
    const checkbox = buildCellUpdateRequest({ row: 2, col: dec.checkboxCols[0], value: 1, color: "k", writeValue: true, writeColor: false }, 957802439)
    expect(() => assertRequestsAllowed([checkbox], layout, 957802439)).toThrow("not_allowed")
  })

  it("월 합계 수식이 ✓ 칸까지 덮는 범위(SUM)여도 규칙적이다 — 다른 칸을 더 덮으면 불규칙", () => {
    const layout = layoutV2()
    const dec = blockV2("2026-12")
    const first = colToA1(dec.weekCols[0])
    const last = colToA1(dec.weekCols[dec.weekCols.length - 1])
    const lastCheckbox = colToA1(dec.checkboxCols[dec.checkboxCols.length - 1])
    const formulas = new Map<number, string | null>([[dec.totalCol, `=SUM(${first}3:${lastCheckbox}3)`]])
    expect(checkMonthFormulas(3, formulas, layout, [dec.weekCols[1]])).toEqual({ ok: true })
    formulas.set(dec.totalCol, `=SUM(${first}3:${last}3)`)
    expect(checkMonthFormulas(3, formulas, layout, [dec.weekCols[1]])).toEqual({ ok: true })
    const nextTotal = colToA1(dec.totalCol + 11) // 1월 월 합계 칸
    formulas.set(dec.totalCol, `=SUM(${first}3:${nextTotal}3)`)
    expect(checkMonthFormulas(3, formulas, layout, [dec.weekCols[1]])).toMatchObject({ ok: false })
  })
})

describe("v2 그리드 — gid 대상 · CZ Row ID 로 쓰기 계획", () => {
  it("탭 이름 '2. 매출' 이어도 gid 가 맞으면 쓴다(12월 w2 · 지난 주가 아닌 칸)", () => {
    const grid = buildGridV2([{ rowId: ROW_A, customer: "가나학원", manager: "Han" }])
    const baseline = baselineFor(ROW_A, "가나학원", "2026-12", [0, 0, 0, 0, 0].map(() => ({ value: 0, color: "k" as const })))
    const result = planDraftWrites(
      grid,
      [editDraft({ month: "2026-12", amount: 700, baseline, metadata: { confidence: "high-confidence", week: "w3" } })],
      { today: "2026-12-04", refFy: REF_FY },
    )
    expect(result.layoutError).toBeUndefined()
    const plan = result.plans[0]
    expect(plan).toMatchObject({ action: "write", rowId: ROW_A })
    if (plan.action !== "write") throw new Error("write expected")
    expect(plan.cells).toHaveLength(1)
    expect(plan.cells[0].col).toBe(blockV2("2026-12").weekCols[2])
    expect(plan.cells[0].after).toEqual({ value: 700, color: "b" })
  })
})

describe("assignMissingRevRowIds — 빈 Row ID 칸 채우기 계획", () => {
  it("고객이 있고 Row ID 가 빈 행에만 새 ID 를 주는 칸 하나짜리 updateCells", () => {
    const grid = buildGridV2([
      { rowId: ROW_A, customer: "가나학원" },
      { rowId: null, customer: "다라학원" },
      { rowId: null, customer: "" },
      { rowId: null, customer: "마바학원" },
    ])
    const plan = assignMissingRevRowIds(grid, { refFy: REF_FY, rand: seededRand() })
    expect(plan.ok).toBe(true)
    expect(plan.rowIdCol).toBe(V2_ROW_ID_COL)
    expect(plan.assignments.map((item) => [item.sheetRow, item.customer])).toEqual([[4, "다라학원"], [6, "마바학원"]])
    for (const item of plan.assignments) expect(isValidRowId(item.rowId)).toBe(true)
    expect(new Set(plan.assignments.map((item) => item.rowId)).size).toBe(2)
    expect(plan.requests[0]).toEqual({
      updateCells: {
        range: { sheetId: 957802439, startRowIndex: 3, endRowIndex: 4, startColumnIndex: V2_ROW_ID_COL, endColumnIndex: V2_ROW_ID_COL + 1 },
        rows: [{ values: [{ userEnteredValue: { stringValue: plan.assignments[0].rowId } }] }],
        fields: "userEnteredValue",
      },
    })
    const ctx = rowIdFillContext(grid, V2_ROW_ID_COL)
    expect(() => assertRowIdFillRequestsAllowed(plan.requests, ctx)).not.toThrow()

    // 되읽기 확인 — 채운 칸이 같은 고객 행에 있으면 문제 0
    const after = cloneGrid(grid)
    for (const item of plan.assignments) after.rows[item.rowIndex][V2_ROW_ID_COL] = { value: null, formula: null, fg: null, text: item.rowId }
    expect(verifyRowIdFill(after, plan)).toEqual([])
    after.rows[3][0] = { value: null, formula: null, fg: null, text: "다른학원" }
    expect(verifyRowIdFill(after, plan)).toEqual([4])
  })

  it("Row ID 열이 없거나 머리 구조가 이상하면 아무것도 하지 않는다", () => {
    const noColumn = assignMissingRevRowIds(buildGridV2([{ rowId: null, customer: "가나학원" }], { rowIdHeader: false }), { refFy: REF_FY })
    expect(noColumn).toMatchObject({ ok: false, reason: "no_row_id_column", requests: [] })
    const broken = buildGridV2([{ rowId: null, customer: "가나학원" }])
    broken.header = [...broken.header]
    broken.header[0] = "Customer"
    expect(assignMissingRevRowIds(broken, { refFy: REF_FY })).toMatchObject({ ok: false, reason: "layout_changed" })
  })

  it("채울 행이 없으면 ok · 요청 0 · 상한을 넘으면 다음으로 미룬다", () => {
    expect(assignMissingRevRowIds(buildGridV2([{ rowId: ROW_A, customer: "가나학원" }]), { refFy: REF_FY })).toMatchObject({ ok: true, requests: [] })
    const many = buildGridV2([{ rowId: null, customer: "a" }, { rowId: null, customer: "b" }, { rowId: null, customer: "c" }])
    const plan = assignMissingRevRowIds(many, { refFy: REF_FY, max: 2 })
    expect(plan.assignments).toHaveLength(2)
    expect(plan.deferred).toBe(1)
  })

  it("허용 목록: 이미 ID 가 있는 칸 · 다른 열 · 형식 틀린 ID · 같은 칸 두 번은 막는다", () => {
    const grid = buildGridV2([{ rowId: ROW_A, customer: "가나학원" }, { rowId: null, customer: "다라학원" }])
    const ctx = rowIdFillContext(grid, V2_ROW_ID_COL)
    const req = (rowIndex: number, col: number, id: string) => ({
      updateCells: {
        range: { sheetId: 957802439, startRowIndex: rowIndex, endRowIndex: rowIndex + 1, startColumnIndex: col, endColumnIndex: col + 1 },
        rows: [{ values: [{ userEnteredValue: { stringValue: id } }] }],
        fields: "userEnteredValue",
      },
    })
    expect(() => assertRowIdFillRequestsAllowed([req(3, V2_ROW_ID_COL, ROW_B)], ctx)).not.toThrow()
    expect(() => assertRowIdFillRequestsAllowed([req(2, V2_ROW_ID_COL, ROW_B)], ctx)).toThrow("not_allowed")
    expect(() => assertRowIdFillRequestsAllowed([req(3, V2_ROW_ID_COL - 1, ROW_B)], ctx)).toThrow("not_allowed")
    expect(() => assertRowIdFillRequestsAllowed([req(3, V2_ROW_ID_COL, "R_BAD")], ctx)).toThrow("not_allowed")
    expect(() => assertRowIdFillRequestsAllowed([req(3, V2_ROW_ID_COL, ROW_B), req(3, V2_ROW_ID_COL, ROW_A)], ctx)).toThrow("not_allowed")
    expect(() => assertRowIdFillRequestsAllowed([], ctx)).toThrow("not_allowed")
  })
})
