// 매출 스프레드시트 탭을 gid 로 찾기(2026-12-04 '2. REV' → '2. 매출', '1. DSH' → '1. 대시보드' 이름 변경 대응).
// googleapis 는 목이다 — 실제 시트에 붙지 않는다.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const get = vi.hoisted(() => vi.fn())
vi.mock("server-only", () => ({}))
vi.mock("@/lib/google", () => ({ sheets: { spreadsheets: { get } }, drive: {} }))

import { clearSheetTabCache, readBranchTab } from "@/lib/branch/google-sheets"
import {
  BRANCH_SHEET_GIDS,
  BranchSheetTabMissingError,
  a1Range,
  branchTabFallbackWarning,
  branchTabGid,
  isBranchSheetTabMissingError,
  nominalBranchRange,
  quoteSheetTitle,
  resolveBranchTab,
} from "@/lib/branch/sheet-tabs"

// v2 실측 탭 목록(2026-12-04) — '4. 지역 매출' 없음, '3. KPI' 는 숨김(이름·gid 그대로).
const V2_TABS = [
  { sheetId: 628270056, title: "1. 대시보드" },
  { sheetId: 957802439, title: "2. 매출" },
  { sheetId: 1900002, title: "3. 수정필요" },
  { sheetId: 871290965, title: "3. KPI" },
  { sheetId: 1900010, title: "4. CRM" },
  { sheetId: 1900007, title: "5. 수정이력" },
]
const metadata = (tabs: Array<{ sheetId: number; title: string }>) => ({ data: { sheets: tabs.map((properties) => ({ properties })) } })
const grid = (sheetId: number, values: string[][] = [["Total"], ["Account"]]) => ({
  data: { sheets: [{ properties: { sheetId }, data: [{ rowData: values.map((row) => ({ values: row.map((formattedValue) => ({ formattedValue })) })) }] }] },
})

describe("sheet-tabs — 순수 규칙", () => {
  it("gid 상수와 지금 이름 범위", () => {
    expect(BRANCH_SHEET_GIDS).toMatchObject({ rev: 957802439, dsh: 628270056, kpi: 871290965, fixNeeded: 1900002, crm: 1900010, editLog: 1900007 })
    expect(nominalBranchRange("rev")).toBe("'2. 매출'!A1:DF1000")
    expect(nominalBranchRange("dsh")).toBe("'1. 대시보드'!A1:W300")
    expect(nominalBranchRange("kpi")).toBe("'3. KPI'!A1:AL200")
    // CRM 대조 탭(장부 "알림" 탭) — A~L 만(N~S 메모 입력 칸은 읽지 않는다).
    expect(nominalBranchRange("crm")).toBe("'4 CRM점검'!A1:L1000")
  })

  it("CRM 점검 탭 — gid 1900010 으로 찾고, 없으면 옛 이름 '4. CRM'", () => {
    const renamed = V2_TABS.map((t) => (t.sheetId === 1900010 ? { ...t, title: "4 CRM점검" } : t))
    expect(resolveBranchTab(renamed, "crm", {})).toMatchObject({ sheetId: 1900010, title: "4 CRM점검", range: "'4 CRM점검'!A1:L1000", resolvedBy: "gid" })
    const moved = V2_TABS.map((t) => (t.sheetId === 1900010 ? { ...t, sheetId: 42 } : t))
    expect(resolveBranchTab(moved, "crm", {})).toMatchObject({ sheetId: 42, title: "4. CRM", resolvedBy: "title" })
    expect(() => resolveBranchTab(V2_TABS.filter((t) => t.sheetId !== 1900010), "crm", {})).toThrow(BranchSheetTabMissingError)
  })

  it("탭 이름의 작은따옴표는 두 번 쓴다", () => {
    expect(quoteSheetTitle("12월 '매출'")).toBe("'12월 ''매출'''")
    expect(a1Range("2. 매출", "A1:DF1000")).toBe("'2. 매출'!A1:DF1000")
  })

  it("env 로 gid 를 바꾼다 — 숫자만 받는다", () => {
    expect(branchTabGid("rev", {})).toBe(957802439)
    expect(branchTabGid("rev", { BRANCH_REV_SHEET_GID: "123" })).toBe(123)
    expect(branchTabGid("dsh", { BRANCH_DSH_SHEET_GID: "456" })).toBe(456)
    expect(branchTabGid("kpi", { BRANCH_KPI_SHEET_GID: "789" })).toBe(789)
    for (const bad of ["", " 12", "12a", "-1", "1.5"]) expect(branchTabGid("rev", { BRANCH_REV_SHEET_GID: bad })).toBe(957802439)
  })

  it("gid 로 찾는다 — 이름이 바뀌어도", () => {
    const renamed = V2_TABS.map((t) => (t.sheetId === 957802439 ? { ...t, title: "2. 매출(FY27)" } : t))
    expect(resolveBranchTab(renamed, "rev", {})).toMatchObject({ sheetId: 957802439, title: "2. 매출(FY27)", range: "'2. 매출(FY27)'!A1:DF1000", resolvedBy: "gid" })
    expect(resolveBranchTab(V2_TABS, "dsh", {})).toMatchObject({ title: "1. 대시보드", range: "'1. 대시보드'!A1:W300", resolvedBy: "gid" })
    expect(resolveBranchTab(V2_TABS, "kpi", {})).toMatchObject({ title: "3. KPI", range: "'3. KPI'!A1:AL200", resolvedBy: "gid" })
  })

  it("gid 가 없으면 이름 후보(지금 → 옛) 순으로 찾고 경고 문구를 만든다", () => {
    const copied = [{ sheetId: 11, title: "2. REV" }, { sheetId: 12, title: "1. DSH" }]
    const rev = resolveBranchTab(copied, "rev", {})
    expect(rev).toMatchObject({ sheetId: 11, title: "2. REV", range: "'2. REV'!A1:DF1000", resolvedBy: "title", expectedGid: 957802439 })
    expect(branchTabFallbackWarning(rev)).toContain("BRANCH_REV_SHEET_GID")
    expect(branchTabFallbackWarning(resolveBranchTab(V2_TABS, "rev", {}))).toBeNull()
    const both = [{ sheetId: 1, title: "2. REV" }, { sheetId: 2, title: "2. 매출" }]
    expect(resolveBranchTab(both, "rev", {}).title).toBe("2. 매출")
  })

  it("gid·이름 둘 다 없으면 시트 구조 변경 오류 — gid·후보를 밝힌다", () => {
    let error: unknown
    try { resolveBranchTab([{ sheetId: 1, title: "기타" }], "dsh", {}) } catch (e) { error = e }
    expect(error).toBeInstanceOf(BranchSheetTabMissingError)
    expect(isBranchSheetTabMissingError(error)).toBe(true)
    expect((error as Error).message).toBe(
      "시트 구조 변경 — 대시보드(DSH) 탭을 찾지 못했습니다: gid 628270056(BRANCH_DSH_SHEET_GID) 없음, 이름 후보 '1. 대시보드'·'1. DSH' 없음. 탭이 지워졌거나 다른 파일로 옮겨졌는지 확인하세요.",
    )
  })
})

describe("readBranchTab — gid 로 찾아 읽기", () => {
  beforeEach(() => {
    get.mockReset()
    clearSheetTabCache()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
  })

  it("메타(sheets.properties(sheetId,title)) → 찾은 이름 범위로 읽고 응답 gid 를 검증한다", async () => {
    get.mockResolvedValueOnce(metadata(V2_TABS)).mockResolvedValueOnce(grid(628270056))
    const tab = await readBranchTab("book", "dsh")
    expect(get.mock.calls[0][0]).toEqual({ spreadsheetId: "book", fields: "sheets.properties(sheetId,title)" })
    expect(get.mock.calls[1][0]).toMatchObject({ spreadsheetId: "book", ranges: ["'1. 대시보드'!A1:W300"], includeGridData: true })
    expect(get.mock.calls[1][0].fields).toMatch(/^sheets\.properties\.sheetId,/)
    expect(tab).toMatchObject({ key: "dsh", sheetId: 628270056, title: "1. 대시보드", resolvedBy: "gid" })
    expect(tab.grid.map((row) => row.map((c) => c.value))).toEqual([["Total"], ["Account"]])
  })

  it("탭 목록은 약 5분 캐시한다 — 같은 파일의 탭 셋을 읽어도 메타 호출은 한 번", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-04T00:00:00Z"), toFake: ["Date"] })
    get.mockImplementation(async (req: { ranges?: string[] }) => {
      if (!req.ranges) return metadata(V2_TABS)
      const title = req.ranges[0].slice(1, req.ranges[0].indexOf("'!"))
      return grid(V2_TABS.find((t) => t.title === title)!.sheetId)
    })
    await readBranchTab("book", "rev")
    await readBranchTab("book", "dsh")
    await readBranchTab("book", "kpi")
    expect(get.mock.calls.filter(([req]) => !req.ranges)).toHaveLength(1)
    vi.setSystemTime(new Date("2026-12-04T00:05:01Z"))
    await readBranchTab("book", "rev")
    expect(get.mock.calls.filter(([req]) => !req.ranges)).toHaveLength(2)
  })

  it("캐시한 이름이 그사이 바뀌었으면(범위 해석 실패) 캐시를 버리고 한 번 새로 찾는다", async () => {
    get.mockResolvedValueOnce(metadata(V2_TABS)).mockResolvedValueOnce(grid(957802439))
    await readBranchTab("book", "rev")
    const renamed = V2_TABS.map((t) => (t.sheetId === 957802439 ? { ...t, title: "2. Sales" } : t))
    get
      .mockRejectedValueOnce(Object.assign(new Error("Unable to parse range: '2. 매출'!A1:DF1000"), { status: 400 }))
      .mockResolvedValueOnce(metadata(renamed))
      .mockResolvedValueOnce(grid(957802439))
    const tab = await readBranchTab("book", "rev")
    expect(tab.title).toBe("2. Sales")
    expect(get.mock.calls.at(-1)?.[0].ranges).toEqual(["'2. Sales'!A1:DF1000"])
  })

  it("응답 gid 가 다르면(이름이 다른 탭으로 옮겨 감) 새 목록으로 다시 찾고, 그래도 다르면 던진다", async () => {
    get.mockResolvedValueOnce(metadata(V2_TABS)).mockResolvedValueOnce(grid(999))
      .mockResolvedValueOnce(metadata(V2_TABS)).mockResolvedValueOnce(grid(999))
    await expect(readBranchTab("book", "rev")).rejects.toThrow(/조회 중 탭이 바뀌었습니다/)
    expect(get).toHaveBeenCalledTimes(4)
  })

  it("탭이 없으면 시트 구조 변경 오류(빈 그리드로 숨기지 않는다)", async () => {
    get.mockResolvedValue(metadata(V2_TABS.filter((t) => t.sheetId !== 628270056)))
    await expect(readBranchTab("book", "dsh")).rejects.toBeInstanceOf(BranchSheetTabMissingError)
    expect(get.mock.calls.every(([req]) => !req.ranges)).toBe(true)
  })

  it("env gid 로 다른 탭을 가리킨다", async () => {
    vi.stubEnv("BRANCH_KPI_SHEET_GID", "1900010")
    get.mockResolvedValueOnce(metadata(V2_TABS)).mockResolvedValueOnce(grid(1900010))
    expect((await readBranchTab("book", "kpi")).range).toBe("'4. CRM'!A1:AL200")
  })
})
