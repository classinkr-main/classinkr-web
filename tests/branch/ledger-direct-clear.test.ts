import { readFileSync } from "node:fs"
import { join } from "node:path"

import { describe, expect, it, vi } from "vitest"

// 바로 저장(T-D1) — 칸 비우기 · 옮기기(기획 P1-5)와, 바로 저장 칸 커밋이 예전과 같은 입력 빌더를 쓴다는 것(R-14 · R-15).

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>()
  const { hookImplsWithFallback } = await import("@/tests/branch/helpers/hook-runner")
  return { ...actual, ...hookImplsWithFallback(actual as unknown as Record<string, unknown>) }
})

import { renderHook } from "@/tests/branch/helpers/hook-runner"
import { useMatrixEditor } from "@/components/admin/branch/ledger/rev-matrix-logic"

const DEC = "2026-12"

async function editor(allowClear: boolean, value: number) {
  const commits: Array<[string, string, number, number | undefined]> = []
  const view = renderHook(() =>
    useMatrixEditor({
      editableCells: [{ rowId: "deal-1", month: DEC, week: 1 }],
      cellValue: () => value,
      cellConfidence: () => "expected",
      onCommitCell: (rowId, month, amount, _confidence, week) => void commits.push([rowId, month, amount, week]),
      allowClear,
    }),
  )
  await view.settle(2)
  const key = (name: string) =>
    ({ key: name, code: name, ctrlKey: false, metaKey: false, altKey: false, nativeEvent: { isComposing: false }, preventDefault: () => undefined }) as unknown as Parameters<
      typeof view.current.actions.onSelectedKeyDown
    >[0]
  return { view, commits, key }
}

describe("칸 비우기 — 바로 저장이면 Delete · Backspace 가 그 칸을 0 으로 저장한다", () => {
  it("켜짐: 값 있는 칸의 Delete 는 금액 0 커밋(같은 달 안 옮기기 = 비우기 + 다른 주차 입력)", async () => {
    const { view, commits, key } = await editor(true, 500)
    view.current.actions.onSelectedKeyDown(key("Delete"), { rowId: "deal-1", month: DEC, week: 1 })
    expect(commits).toEqual([["deal-1", DEC, 0, 1]])
  })

  it("켜짐이어도 빈 칸은 보내지 않고, 꺼짐(예전 큐)이면 아무 일도 없다", async () => {
    const empty = await editor(true, 0)
    empty.view.current.actions.onSelectedKeyDown(empty.key("Backspace"), { rowId: "deal-1", month: DEC, week: 1 })
    expect(empty.commits).toEqual([])
    const off = await editor(false, 500)
    off.view.current.actions.onSelectedKeyDown(off.key("Delete"), { rowId: "deal-1", month: DEC, week: 1 })
    expect(off.commits).toEqual([])
  })
})

describe("바로 저장 칸 커밋은 같은 입력 빌더를 쓴다 — R-14 · R-15 보호가 그대로 걸린다(소스 확인)", () => {
  const source = readFileSync(join(process.cwd(), "components/admin/branch/SalesLedgerWorkbench.tsx"), "utf8").replace(/\r\n/g, "\n")

  it("onCommitCell 은 buildCellDraftInput(주차 병합 mergeWeekCellCommit — R-14) 뒤에 바로 저장으로 갈라진다", () => {
    const commit = source.slice(source.indexOf("const onCommitCell = useCallback"), source.indexOf("const ledgerCellEdit = useMemo"))
    const built = commit.indexOf("const built = buildCellDraftInput(")
    const direct = commit.indexOf("if (directSave) return commitCellDirect(")
    expect(built).toBeGreaterThan(-1)
    expect(direct).toBeGreaterThan(built)
  })

  it("바로 저장이면 큐의 대기 초안을 병합 기준 · 저장 대상으로 쓰지 않고, 예전 시트 쓰기 판정(지난 주차 · 비우기 막기)을 돌리지 않는다", () => {
    const builder = source.slice(source.indexOf("const buildCellDraftInput = useCallback"), source.indexOf("const cancelDraftRef = useRef"))
    expect(builder).toContain("const serverPending = directSave ? null : lookupMatrixPending(")
    expect(builder).toContain("const sheetHint = sheetWriteOn && !directSave && week != null")
    expect(builder).toContain("mergeWeekCellCommit(")
  })

  it("R-15: 장부 행의 자기 달은 여전히 달 전체 잠금 — 바로 저장 잠금은 더해질 뿐 빼지 않는다", () => {
    const logic = readFileSync(join(process.cwd(), "components/admin/branch/ledger/rev-matrix-logic.ts"), "utf8")
    expect(logic).toContain('return kind === "corrected" || kind === "refund" || kind === "ledger" || kind === "other-manager" || kind === "past-month"')
  })
})
