/* DSH·KPI 미러 0행 가드 — 시트 고정(12/1) 뒤 크론이 도는 유일한 시트 동기화(syncDshKpi)가 빈 파싱으로 미러를 지우지 않는다.
 * REV(c47ac627)·HW(14a064f9) 0행 가드와 같은 꼴: 교체 전에 던지고 기존 미러는 건드리지 않는다. 시트·DB 는 목이다. */
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { FormattedCell } from "@/lib/branch/google-sheets"

const readRangeWithFormat = vi.fn<(sheetId: string, range: string) => Promise<FormattedCell[][]>>()
const replaceBranchRevDeals = vi.fn(async (rows: unknown[]) => rows.length)
const replaceBranchDshMirror = vi.fn(async () => 3)
const replaceBranchKpiMirror = vi.fn(async () => 2)
const dshRows: { current: unknown[] } = { current: [] }
const kpiRows: { current: unknown[] } = { current: [] }

vi.mock("server-only", () => ({}))
vi.mock("@/lib/branch/google-sheets", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/branch/google-sheets")>()),
  readRangeWithFormat,
  envSheetId: () => "dashboard-sheet",
}))
vi.mock("@/lib/repositories/branch-deals", () => ({ replaceBranchRevDeals }))
vi.mock("@/lib/repositories/branch-dsh-kpi-mirror", () => ({ replaceBranchDshMirror, replaceBranchKpiMirror }))
vi.mock("@/lib/branch/parsers/dsh", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/branch/parsers/dsh")>()),
  parseDshWithStats: () => ({ output: { rows: dshRows.current, members: {} }, stats: { unparsedAmountCells: 0, unparsedSamples: [] } }),
}))
vi.mock("@/lib/branch/parsers/kpi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/branch/parsers/kpi")>()),
  parseKpiBlocks: () => ({ fy: kpiRows.current, months: {} }),
}))

const plain = (value: string | number | null): FormattedCell => ({ value, bg: null, fg: null })
const REV_HEADER = ["Account", "Branch", "Location", "Scale", "Importance", "Team", "Manager", "Status", "Type", "Product", "First Payment", "Remark", "Sum", "4", "w1", "Row ID"].map(plain)
const REV = [[plain("REV")], REV_HEADER, [plain("학원0"), ...Array.from({ length: 12 }, () => plain(null)), plain(100), plain(null), plain("r_0123456789ab")]]
// KPI 탭: 머리 2줄 + 데이터 줄(열이 밀려 A열이 비었다 — 파서가 0행을 낸다).
const KPI_WITH_DATA = [[plain("KPI")], [plain("Member")], [plain(null), plain("예시A"), plain(3)]]

function serve(kpi: FormattedCell[][] = []) {
  readRangeWithFormat.mockImplementation(async (_id, range) => (range.startsWith("'2. REV'") ? REV : range.startsWith("'3. KPI'") ? kpi : []))
}

describe("syncDshKpi·syncRev — DSH·KPI 0행 가드", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    dshRows.current = [{ level: "team", team: "BD" }]
    kpiRows.current = [{ member: "예시A" }]
  })

  it("DSH 가 0행이면 DSH·KPI 미러를 교체하지 않고 실패한다", async () => {
    dshRows.current = []
    serve()
    const { syncDshKpi } = await import("@/lib/branch/sync/sync-rev")
    await expect(syncDshKpi({ refFy: 2026 })).rejects.toThrow(/DSH 0행.*기존 미러는 건드리지 않았습니다/)
    expect(replaceBranchDshMirror).not.toHaveBeenCalled()
    expect(replaceBranchKpiMirror).not.toHaveBeenCalled()
  })

  it("KPI 탭에 데이터 줄이 있는데 0행이면 실패한다", async () => {
    kpiRows.current = []
    serve(KPI_WITH_DATA)
    const { syncDshKpi } = await import("@/lib/branch/sync/sync-rev")
    await expect(syncDshKpi({ refFy: 2026 })).rejects.toThrow(/KPI 0행/)
    expect(replaceBranchDshMirror).not.toHaveBeenCalled()
    expect(replaceBranchKpiMirror).not.toHaveBeenCalled()
  })

  it("KPI 탭이 비어 있으면(데이터 줄 없음) 지금처럼 교체한다", async () => {
    kpiRows.current = []
    serve([])
    const { syncDshKpi } = await import("@/lib/branch/sync/sync-rev")
    await expect(syncDshKpi({ refFy: 2026 })).resolves.toEqual({ rows: 5 })
  })

  it("syncRev 도 DSH 0행이면 REV 미러를 교체하기 전에 실패한다", async () => {
    dshRows.current = []
    serve()
    const { syncRev } = await import("@/lib/branch/sync/sync-rev")
    await expect(syncRev({ refFy: 2026 })).rejects.toThrow(/DSH 0행/)
    expect(replaceBranchRevDeals).not.toHaveBeenCalled()
  })
})
