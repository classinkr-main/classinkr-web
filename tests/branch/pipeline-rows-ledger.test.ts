// R-01 (ledger-prelock-debug-2026-11-25) — KR Team 화면(목표 차트·주 차트·히어로 '남은 고확도'·주간 보고 本月收款·
// 파이프라인 표·칸반·액션 보드)이 GET /api/admin/branch/pipeline 의 시트만 행을 읽어, 바로 옆 히어로 확정(D1 = 시트 + 장부)과
// 숫자가 갈렸다. 고정(12/1) 뒤에는 스냅샷만 보인다. ledger=1 이면 같은 D1 원천(readLedgerRevenueDeals)으로 행을 만든다.
// 장부 워크벤치는 화면에서 직접 오버레이를 얹으므로(planLedgerOverlay) 시트만 행을 그대로 받는다 — 두 번 얹지 않는다.
import { readFileSync } from "fs"
import { join } from "path"
import { NextRequest } from "next/server"
import { afterEach, describe, expect, it, vi } from "vitest"

const SHEET_DEAL = {
  id: "d1", sheet_row: 1, customer_name: "예시학원1", branch_contact: null,
  team: "BD", manager: "예시A", deal_type: "Direct", status: "New",
  first_payment: null, product_version: null, region: "서울", importance: "A", note: null,
  contract_target: 1000,
  monthly_payments: { "2026-12": 300 },
  monthly_red: {}, monthly_confirmed: {}, monthly_high_conf: {},
  raw: { weeklyPayments: { "2026-12": [100, 200, 0, 0, 0] } },
  synced_at: "2026-11-30T12:00:00.000Z",
}
const LEDGER_DEAL = {
  ...SHEET_DEAL,
  id: "ledger-e1", sheet_row: null, customer_name: "예시학원2", team: "MKT",
  monthly_payments: { "2026-12": 500 }, monthly_confirmed: { "2026-12": 500 },
  raw: { ledgerDeal: { entryId: "e1" } },
}

async function load() {
  vi.resetModules()
  const tags: Record<string, string[]> = {}
  const readRevDealsFromActiveImport = vi.fn(async () => null)
  const listBranchRevDeals = vi.fn(async () => [SHEET_DEAL])
  const readLedgerRevenueDeals = vi.fn(async () => ({ deals: [SHEET_DEAL, LEDGER_DEAL], sheetOnlyDeals: [SHEET_DEAL] }))
  vi.doMock("@/lib/repositories/sales-ledger-imports", () => ({
    readRevDealsFromActiveImport,
    SALES_LEDGER_IMPORTS_CACHE_TAG: "sales-ledger-imports",
  }))
  vi.doMock("@/lib/repositories/branch-deals", () => ({
    listBranchRevDeals,
    BRANCH_REV_DEALS_CACHE_TAG: "branch-rev-deals",
  }))
  vi.doMock("@/lib/branch/ledger-revenue", () => ({
    readLedgerRevenueDeals,
    LEDGER_REVENUE_CACHE_TAGS: ["branch-sales-ledger-entries", "branch-sync-runs"],
  }))
  vi.doMock("next/cache", () => ({
    unstable_cache: (fn: (...args: unknown[]) => Promise<unknown>, keyParts: string[], options?: { tags?: string[] }) => {
      tags[keyParts.join("|")] = options?.tags ?? []
      return fn
    },
  }))
  const mod = await import("@/lib/branch/pipeline-rows")
  return { ...mod, tags, readRevDealsFromActiveImport, listBranchRevDeals, readLedgerRevenueDeals }
}

afterEach(() => {
  vi.doUnmock("@/lib/repositories/sales-ledger-imports")
  vi.doUnmock("@/lib/repositories/branch-deals")
  vi.doUnmock("@/lib/branch/ledger-revenue")
  vi.doUnmock("next/cache")
  vi.doUnmock("@/lib/admin-auth")
  vi.doUnmock("@/lib/admin/personal-branch")
  vi.resetModules()
})

describe("readBranchPipelineRows — withLedger(D1)", () => {
  it("withLedger 면 readLedgerRevenueDeals(그 회계연도)로 시트 행 + 장부 행을 낸다", async () => {
    const { readBranchPipelineRows, readLedgerRevenueDeals, readRevDealsFromActiveImport } = await load()
    const rows = await readBranchPipelineRows({ team: "ALL", period: "M", periodDate: new Date("2026-12-01T00:00:00Z"), withLedger: true })
    expect(readLedgerRevenueDeals).toHaveBeenCalledWith({ fiscalYear: 2026 })
    expect(readRevDealsFromActiveImport).not.toHaveBeenCalled()
    expect(rows.map((row) => row.id).sort()).toEqual(["d1", "ledger-e1"])
    expect(rows.find((row) => row.id === "ledger-e1")?.revenue).toBe(500)
  })

  it("team·manager 범위는 D1 딜에도 그대로 건다", async () => {
    const { readBranchPipelineRows } = await load()
    const rows = await readBranchPipelineRows({ team: "MKT", withLedger: true })
    expect(rows.map((row) => row.id)).toEqual(["ledger-e1"])
  })

  it("기본(장부 워크벤치)은 지금처럼 시트만 — 장부를 읽지 않는다", async () => {
    const { readBranchPipelineRows, readLedgerRevenueDeals } = await load()
    const rows = await readBranchPipelineRows({ team: "ALL" })
    expect(readLedgerRevenueDeals).not.toHaveBeenCalled()
    expect(rows.map((row) => row.id)).toEqual(["d1"])
  })

  it("D1 캐시는 장부 태그를 더 건다(반영·되돌리기가 바로 만료한다)", async () => {
    const { readBranchPipelineRows, tags } = await load()
    await readBranchPipelineRows({ team: "ALL", withLedger: true })
    const ledgerKey = Object.keys(tags).find((key) => key.includes("ledger"))
    expect(ledgerKey).toBeDefined()
    expect(tags[ledgerKey!]).toEqual(["sales-ledger-imports", "branch-rev-deals", "branch-sales-ledger-entries", "branch-sync-runs"])
  })
})

describe("GET /api/admin/branch/pipeline?ledger=1", () => {
  async function get(query: string) {
    const mod = await load()
    vi.doMock("@/lib/admin-auth", () => ({ verifyAdmin: vi.fn(async () => null), BRANCH_READ_ADMIN_API_ROLES: ["ADMIN"] }))
    vi.doMock("@/lib/admin/personal-branch", () => ({ branchManagerFromRequest: vi.fn(async () => undefined) }))
    const { GET } = await import("@/app/api/admin/branch/pipeline/route")
    const res = await GET(new NextRequest(`https://classin.kr/api/admin/branch/pipeline${query}`))
    return { ...mod, body: await res.json() }
  }

  it("ledger=1 이면 장부 행이 들어온다", async () => {
    const { body, readLedgerRevenueDeals } = await get("?team=ALL&period=Q&ledger=1")
    expect(readLedgerRevenueDeals).toHaveBeenCalledTimes(1)
    expect(body.rows.map((row: { id: string }) => row.id).sort()).toEqual(["d1", "ledger-e1"])
  })

  it("ledger 가 없으면 시트만", async () => {
    const { body, readLedgerRevenueDeals } = await get("?team=ALL&period=Q")
    expect(readLedgerRevenueDeals).not.toHaveBeenCalled()
    expect(body.rows.map((row: { id: string }) => row.id)).toEqual(["d1"])
  })
})

describe("소비처 URL — KR Team 은 ledger=1, 장부 워크벤치는 시트만", () => {
  const source = (file: string) => readFileSync(join(process.cwd(), file), "utf8")
  const pipelineUrls = (file: string) => source(file).match(/\/api\/admin\/branch\/pipeline\?[^\n]*/g) ?? []

  it.each([
    "components/admin/branch/sections/RevenueFlowSection.tsx",
    "components/admin/branch/sections/HqWeeklyReport.tsx",
    "components/admin/branch/sections/PipelineTable.tsx",
    "components/admin/branch/sections/PipelineActionBoard.tsx",
    "components/admin/branch/sections/BranchPipelineKanban.tsx",
  ])("%s", (file) => {
    const urls = pipelineUrls(file)
    expect(urls.length).toBeGreaterThan(0)
    for (const url of urls) expect(url).toContain("ledger=1")
  })

  it.each([
    "components/admin/branch/ledger/workbench-shared.tsx",
    "components/admin/branch/ledger/ledger-business-day.ts",
  ])("%s 는 ledger=1 을 붙이지 않는다", (file) => {
    for (const url of pipelineUrls(file)) expect(url).not.toContain("ledger=1")
  })
})
