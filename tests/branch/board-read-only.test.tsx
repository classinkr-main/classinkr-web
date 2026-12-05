// 보드(렌즈 "board", 2026-12-04 Cockpit2 시안) — "보드는 수정 안 됨". 편집기 · 입력 레일 · 초안 만들기 경로가 없다.
// 렌더(정적 마크업) + 소스 스캔(렌더 하네스가 없는 저장소 관례 — forecast-board.test.ts 와 같다).
import { readFileSync } from "fs"
import { join } from "path"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"

import { ForecastBoard } from "@/components/admin/branch/ledger/ForecastBoard"
import type { LedgerRevenueRow } from "@/components/admin/branch/ledger/shared"

const read = (relPath: string) => readFileSync(join(process.cwd(), relPath), "utf8").replace(/\r\n/g, "\n")

const DEC = "2026-12"
const rows = [
  {
    id: "a", customer: "예시 가람학원", manager: "예시B", team: "BD", region: "서울", revenue: 0, ledgerOrigin: "sheet", confidenceColorHint: true,
    sheetRow: 342, monthlyPayments: { [DEC]: 300 }, weeklyPayments: { [DEC]: [100, 200, 0, 0, 0] },
  },
  {
    id: "b", customer: "예시 보람학원", manager: "예시A", team: "BD", region: "서울", revenue: 0, ledgerOrigin: "sheet", confidenceColorHint: true,
    monthlyPayments: { [DEC]: 500 }, monthlyConfirmed: { [DEC]: 500 }, weeklyPayments: { [DEC]: [0, 500, 0, 0, 0] },
  },
] as unknown as LedgerRevenueRow[]

// 정적 마크업의 텍스트 경계 주석(<!-- -->)은 지우고 읽는다.
function render(overrides: Partial<Parameters<typeof ForecastBoard>[0]> = {}) {
  return renderMarkup(overrides).replace(/<!-- -->/g, "")
}

function renderMarkup(overrides: Partial<Parameters<typeof ForecastBoard>[0]>) {
  return renderToStaticMarkup(
    <ForecastBoard
      rows={rows}
      selectedMonth={DEC}
      today="2026-12-10"
      goal={2000}
      scopeLabel="KR 전체"
      showOwners
      queueCount={3}
      carriedKeys={new Set(["a::2026-12::w0"])}
      history={() => []}
      revSheetBaseUrl="https://docs.google.com/spreadsheets/d/EXAMPLE_SHEET_ID_0001/edit#gid=957802439"
      onOpenCockpit={() => {}}
      {...overrides}
    />,
  )
}

describe("ForecastBoard — 보기 전용 진행 상황", () => {
  const markup = render()

  it("위 띠 — 범위 목표 · 확정과 % · 넘어옴 · 체크 대기", () => {
    expect(markup).toContain("KR 전체 2026.12 목표")
    expect(markup).toContain("지난 주에서 넘어옴")
    expect(markup).toContain("1건")
    expect(markup).toContain("체크 대기")
    expect(markup).toContain("3건")
    // 확정 500 / 목표 2000 = 25%
    expect(markup).toContain(" · 25%")
  })

  it("이번 주(W2) 칸 강조 · 칸마다 '확정 n% · m건' · 넘어온 카드 메모 · 담당자 표시", () => {
    expect(markup).toContain('aria-label="W2 8–14일 · 이번 주"')
    expect(markup).toContain("확정 71% · 2건")
    expect(markup).toContain("12월 W1에서 넘어옴 — 아직 확정 아님")
    expect(markup).toContain("예시A")
  })

  it("입력 칸 · 저장 버튼이 없다(편집기 · 입력 레일을 열지 않는다)", () => {
    expect(markup).not.toMatch(/<input|<select|<textarea/)
    expect(markup).not.toContain("저장")
    expect(markup).not.toContain("빠른 입력")
    expect(markup).toContain("보드는 보기 전용이다")
  })

  it("담당자가 한 명인 범위면 카드에 담당자를 적지 않는다", () => {
    expect(render({ showOwners: false })).not.toContain("예시A")
  })
})

describe("보드 배선 — 편집 핸들러가 걸려 있지 않다(소스 스캔)", () => {
  const board = read("components/admin/branch/ledger/ForecastBoard.tsx")
  const workbench = read("components/admin/branch/SalesLedgerWorkbench.tsx")
  const boardBlock = workbench.slice(workbench.indexOf('{lens === "board" && ('), workbench.indexOf("{/* 콕핏(2026-12-04, Cockpit1 시안)"))

  it("보드 컴포넌트는 편집 · 초안 함수를 받지 않는다 — 카드는 흐름 팝오버만 연다", () => {
    for (const forbidden of ["onOpenRow", "onCommitCell", "saveDraft", "createDraft", "updateDraft", "selectRailView", "loadDealDetail", "setDraftForm"]) {
      expect(board, forbidden).not.toContain(forbidden)
    }
    expect(board).toContain("onClick={() => setOpenKey(open ? null : key)}")
  })

  it("워크벤치의 보드 블록은 읽기 전용 값과 콕핏 이동만 넘긴다", () => {
    expect(boardBlock).toContain("<ForecastBoard")
    expect(boardBlock).toContain("onOpenCockpit={openCockpitForDeal}")
    for (const forbidden of ["loadDealDetail", "selectRailView", "onCommitCell", "saveDraft", "openQuickInputForRow"]) {
      expect(boardBlock, forbidden).not.toContain(forbidden)
    }
  })

  it("보드 · 알림에서는 새 입력 버튼 · 빠른 작업(FAB) · 레일(상세 · 입력 · 체크 큐)을 두지 않는다", () => {
    expect(workbench).toContain('onNewEntry={lens !== "cockpit" && lens !== "board" && lens !== "alerts" ? () => selectRailView("input") : null}')
    expect(workbench).toContain('{sidePanelCollapsed && lens !== "cockpit" && lens !== "board" && lens !== "alerts" && (')
    expect(workbench).toContain('{!sidePanelCollapsed && lens !== "board" && lens !== "alerts" && (lens !== "cockpit" || railView === "queue") && (')
  })
})
