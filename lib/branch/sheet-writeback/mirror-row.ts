import "server-only"

// 시트에 쓴 뒤 되읽은 그리드 → 미러(branch_rev_deals) 한 행·화면 행 — 양방향 싱크 P1-7(2026-12-04).
//
// 동기화(lib/branch/sync/sync-rev.ts)와 같은 파서(parsers/rev.ts parseRevWithStats)로 읽는다 — 확도(빨강 확정·예정 빨강·파랑)·
// 주차 값·raw(rowId·weeklyColors·pendingCells)가 다음 동기화가 만들 행과 같다. 화면 행 모양은 파이프라인 GET 과 같은
// listRevRevenue + revReadTimeFields 다(lib/branch/pipeline-rows.ts readTimeFieldAttacher 와 같은 합치기).

import { listRevRevenue } from "@/lib/branch/computations/pipeline"
import { revReadTimeFields } from "@/lib/branch/computations/rev-confirmed"
import { fiscalYearOfYm } from "@/lib/branch/fiscal"
import { parseRevWithStats, type RevDealParsed } from "@/lib/branch/parsers/rev"
import type { BranchPipelineRevenueRow } from "@/lib/branch/pipeline-rows"
import type { BranchRevDeal } from "@/lib/repositories/branch-deals"

import type { LiveGrid } from "./plan"

/** 그리드에서 그 Row ID 행을 동기화 파서로 읽은 결과. formatted 가 없거나 행을 못 찾으면(중복·없음) null. */
export function parsedSheetRowById(grid: LiveGrid, rowId: string, today: string): RevDealParsed | null {
  if (!grid.formatted || grid.formatted.length < 2) return null
  const { deals } = parseRevWithStats(grid.formatted, { refFy: fiscalYearOfYm(today), today })
  const matches = deals.filter((deal) => deal.raw.rowId === rowId)
  return matches.length === 1 ? matches[0] : null
}

/** 미러 딜 → 파이프라인 행(GET pipeline rows 한 행). displayId 가 있으면 id 를 그것으로(화면이 들고 있는 행 id). */
export function pipelineRowForDeal(deal: BranchRevDeal, displayId: string | null): BranchPipelineRevenueRow {
  const [row] = listRevRevenue([deal])
  const fields = revReadTimeFields(deal.raw)
  const merged: BranchPipelineRevenueRow = fields.pendingCells || fields.monthWeekMismatch ? { ...row, ...fields } : row
  return displayId ? { ...merged, id: displayId } : merged
}
