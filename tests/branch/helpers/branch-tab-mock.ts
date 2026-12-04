// readBranchTab(lib/branch/google-sheets.ts) 목 응답 — 탭을 gid 로 찾은 모양(지금 이름 · 기본 gid)으로 그리드를 감싼다.
// 시트 호출 없음. 테스트는 키("rev"|"dsh"|"kpi")로 그리드를 고른다.
import type { BranchTabGrid, FormattedCell } from "@/lib/branch/google-sheets"
import { BRANCH_SHEET_TABS, nominalBranchRange, type BranchSheetTabKey } from "@/lib/branch/sheet-tabs"

export function branchTab(key: BranchSheetTabKey, grid: FormattedCell[][]): BranchTabGrid {
  const spec = BRANCH_SHEET_TABS[key]
  return {
    key,
    sheetId: spec.gid,
    title: spec.titleCandidates[0],
    range: nominalBranchRange(key),
    resolvedBy: "gid",
    expectedGid: spec.gid,
    grid,
  }
}
