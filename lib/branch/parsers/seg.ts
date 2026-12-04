import type { FormattedCell } from "@/lib/branch/google-sheets"
// '4. 지역 매출' 탭은 v2 시트(2026-12-04 재구성)에 없다. 읽기는 실패하고 data-quality 라우트가 "원천 없음"으로 알린다.
export const SEG_RANGE = "'4. 지역 매출'!A1:AM100"
export const SEG_MISSING_MESSAGE = "매출 시트에 '4. 지역 매출' 탭이 없어 지역(SEG) 점검(DQ-11)을 건너뜁니다 — 지역 수치는 비어 있는 것이 아니라 원천이 없습니다."
export interface SegRow { region: string; goal: number; status: number }

export function parseSeg(grid: FormattedCell[][]): SegRow[] {
  const goalMap = new Map<string, number>()
  const statusMap = new Map<string, number>()
  for (let r = 1; r < grid.length; r++) {
    const row = grid[r] ?? []
    const gReg = String(row[11]?.value ?? "").trim()
    const gAmt = Number(row[12]?.value); if (gReg) goalMap.set(gReg, Number.isFinite(gAmt) ? gAmt : 0)
    const sReg = String(row[16]?.value ?? "").trim()
    const sAmt = Number(row[17]?.value); if (sReg) statusMap.set(sReg, Number.isFinite(sAmt) ? sAmt : 0)
  }
  const regions = new Set([...goalMap.keys(), ...statusMap.keys()])
  return [...regions].map((region) => ({ region, goal: goalMap.get(region) ?? 0, status: statusMap.get(region) ?? 0 }))
}
