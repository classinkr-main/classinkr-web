// 속성 칸 바로 저장(rail-attributes) — 본문 sourceSnapshot.sheetBaseline 에 Row ID 를 실어 서버가 고객 이름이 아니라
// Row ID 로 행을 찾게 한다(apply-service locateRowForAttributes). baseline 은 라우트 검증(parseSheetBaseline)을 통과해야 한다.
import { readFileSync } from "fs"
import { join } from "path"
import { describe, expect, it } from "vitest"

import { attributeEditBaseline } from "@/components/admin/branch/ledger/sheet-write-view"
import { parseSheetBaseline } from "@/lib/branch/sheet-writeback/baseline"
import { snapshotRowId } from "@/lib/branch/sheet-writeback/row-correction"

const CAPTURED = "2026-12-04T01:00:00.000Z"

describe("attributeEditBaseline", () => {
  it("미러 행의 Row ID · 시트 행 · 고객으로 만든다(라우트 검증 통과, 서버 snapshotRowId 가 읽는다)", () => {
    const mirror = { customer: "서울 학원", sheetRow: 42, rowId: "r_0123456789ab", weeklyPayments: { "2026-12": [0, 100, 0, 0, 0] }, weeklyColors: { "2026-12": "-b---" } }
    const screen = { customer: "서울 학원", sheetRow: 42, rowId: null }
    const baseline = attributeEditBaseline(mirror, screen, "2026-12", CAPTURED)
    expect(baseline).toMatchObject({ v: 1, rowId: "r_0123456789ab", sheetRow: 42, customer: "서울 학원", month: "2026-12" })
    expect(parseSheetBaseline(baseline)).toEqual(baseline)
    expect(snapshotRowId({ sheetBaseline: baseline })).toBe("r_0123456789ab")
  })

  it("미러 행이 없으면 화면 행으로, 둘 다 없으면 null(서버는 고객 + sourceSheetRow 로 찾는다)", () => {
    expect(attributeEditBaseline(undefined, { customer: "부산 학원", rowId: "r_abcdefabcdef" }, "2026-12", CAPTURED)?.rowId).toBe("r_abcdefabcdef")
    expect(attributeEditBaseline(undefined, null, "2026-12", CAPTURED)).toBeNull()
  })
})

describe("워크벤치 배선 — 속성 저장 본문에 sheetBaseline", () => {
  const source = readFileSync(join(process.cwd(), "components/admin/branch/SalesLedgerWorkbench.tsx"), "utf8").replace(/\r\n/g, "\n")
  const save = source.slice(source.indexOf("const saveSelectedRowAttributes = useCallback"), source.indexOf("const sheetProblem = sheetWritePageProblem"))

  it("오버레이 전 미러 행(sheetRowById)으로 baseline 을 만들어 sourceSnapshot 에 싣는다", () => {
    expect(save).toContain("attributeEditBaseline(sheetRowById.get(row.sourceDealId ?? row.id), row, month, capturedAt)")
    expect(save).toContain('origin: "rail-attributes"')
    expect(save).toContain("...(sheetBaseline ? { sheetBaseline } : {}),")
  })
})
