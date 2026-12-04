/* DSH·KPI 미러 0행 가드 — 시트 고정(12/1) 뒤 크론이 도는 유일한 시트 동기화(syncDshKpi)가 빈 파싱으로 미러를 지우지 않는다.
 * REV(c47ac627)·HW(14a064f9) 0행 가드와 같은 꼴: 교체 전에 던지고 기존 미러는 건드리지 않는다. 시트·DB 는 목이다. */
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { BranchTabGrid, FormattedCell } from "@/lib/branch/google-sheets"
import { BranchSheetTabMissingError, type BranchSheetTabKey } from "@/lib/branch/sheet-tabs"
import { branchTab } from "../helpers/branch-tab-mock"

const readBranchTab = vi.fn<(sheetId: string, key: BranchSheetTabKey) => Promise<BranchTabGrid>>()
const replaceBranchRevDeals = vi.fn(async (rows: unknown[]) => rows.length)
const replaceBranchDshMirror = vi.fn(async () => 3)
const replaceBranchKpiMirror = vi.fn(async () => 2)
const dshRows: { current: unknown[] } = { current: [] }
const kpiRows: { current: unknown[] } = { current: [] }

vi.mock("server-only", () => ({}))
vi.mock("@/lib/branch/google-sheets", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/branch/google-sheets")>()),
  readBranchTab,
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
  readBranchTab.mockImplementation(async (_id, key) => branchTab(key, key === "rev" ? REV : key === "kpi" ? kpi : []))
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

  // 2026-12-04: 원천마다 따로 실패한다 — DSH 가 막혀도 REV 미러는 바뀌고, DSH·KPI 실패는 결과(dshKpiError)·경고로 나온다.
  it("syncRev 는 DSH 0행이어도 REV 미러를 바꾸고, DSH·KPI 미러는 그대로 둔 채 실패를 결과에 싣는다", async () => {
    dshRows.current = []
    serve()
    const { syncRev } = await import("@/lib/branch/sync/sync-rev")
    const result = await syncRev({ refFy: 2026 })
    expect(result).toMatchObject({ rows: 1, dshKpiOk: false })
    expect(result.dshKpiError).toMatch(/DSH 0행.*기존 미러는 건드리지 않았습니다/)
    expect(result.warning?.split(" / ")[0]).toMatch(/^\[DSH·KPI\] 동기화 실패 — .*DSH 0행/)
    expect(replaceBranchRevDeals).toHaveBeenCalledTimes(1)
    expect(replaceBranchDshMirror).not.toHaveBeenCalled()
    expect(replaceBranchKpiMirror).not.toHaveBeenCalled()
  })

  it("DSH 탭이 없어도(시트 구조 변경) REV 미러는 바뀐다 — 실패 문장에 gid·후보 이름이 있다", async () => {
    readBranchTab.mockImplementation(async (_id, key) => {
      if (key === "dsh") throw new BranchSheetTabMissingError("dsh", 628270056, ["1. 대시보드", "1. DSH"])
      return branchTab(key, key === "rev" ? REV : [])
    })
    const { syncRev } = await import("@/lib/branch/sync/sync-rev")
    const result = await syncRev({ refFy: 2026 })
    expect(result.rows).toBe(1)
    expect(result.dshKpiOk).toBe(false)
    expect(result.dshKpiError).toContain("시트 구조 변경")
    expect(result.dshKpiError).toContain("gid 628270056")
    expect(result.dshKpiError).toContain("'1. 대시보드'·'1. DSH'")
    expect(replaceBranchRevDeals).toHaveBeenCalledTimes(1)
    expect(replaceBranchDshMirror).not.toHaveBeenCalled()
  })

  it("syncDshKpi 는 DSH 탭이 없으면 예전처럼 던진다(run-all 이 dshOk=false)", async () => {
    readBranchTab.mockImplementation(async (_id, key) => {
      if (key === "dsh") throw new BranchSheetTabMissingError("dsh", 628270056, ["1. 대시보드", "1. DSH"])
      return branchTab(key, [])
    })
    const { syncDshKpi } = await import("@/lib/branch/sync/sync-rev")
    await expect(syncDshKpi({ refFy: 2026 })).rejects.toThrow(/시트 구조 변경 — 대시보드\(DSH\) 탭을 찾지 못했습니다/)
  })

  it("REV 와 DSH 가 둘 다 실패하면 RevSyncError 메시지에 둘 다 남는다", async () => {
    dshRows.current = []
    readBranchTab.mockImplementation(async (_id, key) => branchTab(key, []))
    const { syncRev, RevSyncError } = await import("@/lib/branch/sync/sync-rev")
    const error = await syncRev({ refFy: 2026 }).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(RevSyncError)
    expect((error as Error).message).toMatch(/^REV 시트\('2\. 매출'!A1:DF1000\) 읽기 이상 — 시트 범위가 비어 있습니다.* \/ \[DSH·KPI\] 동기화 실패 — .*DSH 0행/)
    expect(error).toMatchObject({ dshKpiOk: false })
    expect(replaceBranchRevDeals).not.toHaveBeenCalled()
    expect(replaceBranchDshMirror).not.toHaveBeenCalled()
  })
})
