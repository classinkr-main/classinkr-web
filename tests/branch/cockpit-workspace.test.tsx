// 콕핏(렌즈 "cockpit", 2026-12-04 Cockpit1 시안) — 화면 구조 · 저장 경로 배선.
// 정적 마크업(첫 탭) + 소스 스캔(렌더 하네스가 없는 저장소 관례).
import { readFileSync } from "fs"
import { join } from "path"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"

import { CockpitWorkspace } from "@/components/admin/branch/ledger/CockpitWorkspace"
import type { CockpitWeekItem } from "@/components/admin/branch/ledger/cockpit-logic"

const read = (relPath: string) => readFileSync(join(process.cwd(), relPath), "utf8").replace(/\r\n/g, "\n")

function item(overrides: Partial<CockpitWeekItem>): CockpitWeekItem {
  return {
    key: "a::2026-12::w0",
    rowId: "a",
    customer: "예시 다솜학원",
    productCategory: "hardware",
    manager: "예시B",
    team: "BD",
    sheetRow: 47,
    month: "2026-12",
    week: 0,
    amount: 2_330_000,
    confidence: "expected",
    carried: false,
    when: "12월 W1",
    memo: null,
    pending: null,
    queued: false,
    lockReason: null,
    ...overrides,
  }
}

const noop = async () => null

function render(items: CockpitWeekItem[], revSheetBaseUrl: string | null = "https://docs.google.com/spreadsheets/d/EXAMPLE_SHEET_ID_0001/edit#gid=957802439", directSave = false) {
  return renderToStaticMarkup(
    <CockpitWorkspace
      today="2026-12-03"
      rows={[]}
      monthOptions={[{ value: "2026-12", label: "12월", current: true }]}
      weekTodo={{ month: "2026-12", week: 0, items }}
      logItems={[]}
      openDraftCount={2}
      revSheetBaseUrl={revSheetBaseUrl}
      aside={{ monthLabel: "2026.12", goal: 20_000_000, goalNote: null, confirmed: 2_060_000, high: 7_900_000, expected: 6_370_000, total: 16_330_000, loading: false }}
      editor={<div>편집기</div>}
      lastSave={null}
      focus={null}
      onOpenEditor={() => {}}
      onNewDeal={() => {}}
      onConfirm={noop}
      onDefer={noop}
      onUndo={async () => false}
      onOpenQueue={() => {}}
      onShowInLedger={() => {}}
      onOpenBoard={() => {}}
      directSave={directSave}
    />,
  ).replace(/<!-- -->/g, "")
}

describe("CockpitWorkspace — 탭 · 이번 주 확인 · 요약", () => {
  const markup = render([
    item({}),
    item({ key: "e::2026-11::w4", rowId: "e", customer: "예시 소망학원 분원", productCategory: "software", month: "2026-11", week: 4, amount: 880_000, carried: true, when: "11월 W5 → 12월 W1" }),
    // 이미 체크 큐에 올라 있는 것(대기 초안이 확정) — 할 일이 아니라 '처리한 것'에 링크만.
    item({ key: "q::2026-12::w0", rowId: "q", customer: "예시 하늘학원", queued: true, pending: { amount: 640_000, confidence: "confirmed" }, amount: 640_000 }),
  ])

  it("탭 세 개 — 이번 주 확인(할 일 수) · 다른 달 고치기 · 내 기록", () => {
    expect(markup).toMatch(/role="tab"[^>]*aria-selected="true"[^>]*>이번 주 확인<span[^>]*>2<\/span>/)
    expect(markup).toContain(">다른 달 고치기<")
    expect(markup).toContain(">내 기록<")
    expect(markup).toContain("새 딜")
  })

  it("줄마다 고객 · 상품 · 주차 · 지금 확도 · 금액과 세 동작", () => {
    expect(markup).toContain("예시 다솜학원")
    expect(markup).toContain("12월 W1 · 지금 ")
    expect(markup).toContain("¥233만")
    expect(markup.match(/들어옴 · 확정/g)).toHaveLength(2)
    expect(markup.match(/다음 주로/g)?.length).toBeGreaterThanOrEqual(2)
    expect(markup).toContain("금액 고치기")
  })

  it("넘어온 것은 표시와 '11월 W5 → 12월 W1'", () => {
    expect(markup).toContain("지난 주에서 넘어옴")
    expect(markup).toContain("11월 W5 → 12월 W1")
  })

  it("이미 체크 큐에 오른 것은 '이번 주 처리한 것'에 확인 링크(체크 큐 · 시트 그 행)와 함께", () => {
    expect(markup).toContain("이번 주 처리한 것")
    expect(markup).toContain("체크 큐에서 보기")
    expect(markup).toContain("시트에서 확인 ↗")
    expect(markup).toContain("edit#gid=957802439&amp;range=A47")
  })

  it("시트 URL 이 없으면 시트 링크를 숨긴다", () => {
    const noSheet = render([item({ queued: true, pending: { amount: 0, confidence: "expected" } })], null)
    expect(noSheet).toContain("체크 큐에서 보기")
    expect(noSheet).not.toContain("시트에서 확인 ↗")
  })

  it("아래 안내 줄 · 오른쪽 요약(목표 진행 · 처리 상태 · 보드로)", () => {
    expect(markup).toContain("매출시트가 우선 — 여기서 옮기거나 고친 것은 체크 큐를 거쳐 장부에 들어간다. 시트에서 확인할 수 있다.")
    expect(markup).toContain("2026.12 목표 ¥2,000만")
    expect(markup).toContain("확정 10%")
    expect(markup).toContain("이번 주 적용됨")
    expect(markup).toContain("진행 상황은 보드에서 →")
  })

  it("다 끝내면 빈 상태 문구", () => {
    expect(render([])).toContain("이번 주 확인할 딜을 모두 끝냈습니다")
  })
})

describe("콕핏 저장 경로 배선(소스 스캔) — 새 매출 계산 · 새 저장 경로 없음", () => {
  const workbench = read("components/admin/branch/SalesLedgerWorkbench.tsx")

  it("확정 · 다음 주로 · 되돌리기의 칸 저장은 기존 onCommitCell(확도 고름 표시 포함) 한 길이다", () => {
    expect(workbench).toContain(
      "onCommitCell(rowId, commit.month, commit.amount, commit.confidence, commit.week, { confidenceTouched: commit.confidenceTouched })",
    )
    expect(workbench).toContain("const ok = await commitCockpitCells(item.rowId, [planConfirmCommit(item, amount)])")
    expect(workbench).toContain("const ok = await commitCockpitCells(item.rowId, plan.commits)")
  })

  it("되돌리기의 초안 취소는 기존 실행 취소와 같은 cancelDraft(최신 참조)다", () => {
    expect(workbench).toContain("return pending ? cancelDraftRef.current(pending.id) : Promise.resolve(false)")
  })

  it("금액 고치기 · 새 딜은 기존 콕핏 편집기와 saveDraft 를 감싸 결과만 콕핏에 알린다", () => {
    expect(workbench).toContain("const result = await saveDraft(kind)")
    expect(workbench).toContain("saveDraft={cockpitSaveDraft}")
    expect(workbench).toContain("<CockpitEditor")
  })

  it("콕핏 · 보드 · 알림은 범위 행 전체로 칸을 찾는다(접힌 그룹 때문에 저장이 무음으로 실패하지 않게)", () => {
    expect(workbench).toContain('const cellLookupRows = lens === "ledger" || lens === "cockpit" || lens === "board" || lens === "alerts" ? filteredRows : visibleDealRows')
  })
})

describe("콕핏 — 바로 저장(T-D1) 켜짐", () => {
  it("안내 줄은 '시트에 바로 저장', 체크 큐 링크 대신 시트 링크", () => {
    const html = render([item({ key: "b::2026-12::w0", rowId: "b", queued: true })], undefined, true)
    expect(html.replace(/&#x27;/g, "'")).toContain("시트 '2. 매출'에 바로 저장된다")
    expect(html).not.toContain("체크 큐를 거쳐 장부에 들어간다")
    expect(html).toContain("시트에서 확인 ↗")
  })
  it("[들어옴 · 확정] 대신 시트에서 ✓ 확정 링크 — 앱은 빨강을 쓰지 않는다(시트 주소가 없으면 꺼진 버튼)", () => {
    const html = render([item({})], undefined, true)
    expect(html).not.toContain("들어옴 · 확정")
    expect(html).toMatch(/<a href="[^"]*range=A47"[^>]*data-cockpit-confirm-in-sheet=""[^>]*>시트에서 ✓ 확정 ↗<\/a>/)
    expect(html).toContain("들어왔으면 시트에서 ✓ 확정")
    const noSheet = render([item({})], null, true)
    expect(noSheet).toMatch(/<button type="button" disabled=""[^>]*>시트에서 ✓ 확정<\/button>/)
    // 꺼짐이면 예전 버튼 그대로.
    expect(render([item({})])).toContain("들어옴 · 확정")
  })

  it("바로 저장의 콕핏 칸 저장은 달마다 한 요청 — 같은 달 앞 칸은 병합 기준에만 올린다(소스 스캔)", () => {
    const source = read("components/admin/branch/SalesLedgerWorkbench.tsx")
    const commit = source.slice(source.indexOf("const commitCockpitCells = useCallback"), source.indexOf("const cockpitConfirm = useCallback"))
    expect(commit).toContain("directSave ? groupCockpitCommitsByMonth(commits).map(sendMonthGroup) : commits.map(send)")
    expect(commit).toContain("cellInFlightRef.current.set(built.monthKey, staged)")
    expect(commit).toContain("return await send(group[group.length - 1])")
    const confirm = source.slice(source.indexOf("const cockpitConfirm = useCallback"), source.indexOf("const cockpitDefer = useCallback"))
    expect(confirm).toContain("if (directSave) {")
    expect(confirm).toContain("SHEET_WRITE_MESSAGES.confirm_in_sheet")
  })

  it("되돌리기는 바로 저장이면 취소할 초안 없이 처리 전 값을 다시 쓴다(소스 스캔)", () => {
    const source = read("components/admin/branch/SalesLedgerWorkbench.tsx")
    expect(source).toContain("hadPending: directSave || lookupMatrixPending(displayPendingByCell, { rowId, month }, kind) != null")
    expect(source).toContain("directSave={directSave}")
  })
})
