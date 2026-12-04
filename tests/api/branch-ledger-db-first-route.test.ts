import { readFileSync } from "fs"
import { join } from "path"
import { describe, expect, it } from "vitest"

function source(path: string) {
  return readFileSync(join(process.cwd(), path), "utf8")
}

describe("branch ledger DB-first route wiring", () => {
  it("loads DSH, KPI, and REV from active imports before using fallback in summary", () => {
    // summary 라우트는 파싱·검증·캐시헤더만 담당하고 페이로드 조립은 lib/branch/summary-payload로
    // 위임한다 — 페이지 서버 프리페치(app/admin/branch/page.tsx)가 같은 함수를 쓰기 위함이다.
    const route = source("app/api/admin/branch/summary/route.ts")
    expect(route).toContain("buildBranchSummaryPayload")
    expect(route).toContain('from "@/lib/branch/summary-payload"')

    const payload = source("lib/branch/summary-payload.ts")

    // DSH/KPI 읽기는 lib/branch/read-dsh-kpi의 단일 규약 헬퍼를 경유한다(91fb6e57 미러 도입) —
    // 조립 함수가 아니라 헬퍼가 액티브임포트→미러→라이브시트 사다리를 보장한다(아래 helper 단언).
    expect(payload).toContain("readDshPreferDb")
    expect(payload).toContain("readKpiBlocksPreferDb")
    expect(payload).toContain('from "@/lib/branch/read-dsh-kpi"')
    // REV 읽기는 시트 행 + 장부 항목(D1) 헬퍼(lib/branch/ledger-revenue)를 경유하고, 그 헬퍼가 같은 REV 사다리
    // (lib/branch/read-rev-deals — 액티브 임포트 우선, 미러 폴백)를 탄다.
    expect(payload).toContain("readLedgerRevenueDeals")
    expect(payload).toContain('from "@/lib/branch/ledger-revenue"')
    const ledgerRevenue = source("lib/branch/ledger-revenue.ts")
    expect(ledgerRevenue).toContain("readRevDealsPreferActiveWithSource")
    expect(ledgerRevenue).toContain('from "@/lib/branch/read-rev-deals"')

    const revHelper = source("lib/branch/read-rev-deals.ts")
    expect(revHelper).toContain("readRevDealsFromActiveImport")
    expect(revHelper).toContain("return imported ?? listBranchRevDeals")

    const dshKpiHelper = source("lib/branch/read-dsh-kpi.ts")
    expect(dshKpiHelper).toContain("readDshFromActiveImport")
    expect(dshKpiHelper).toContain("readKpiBlocksFromActiveImport")
    expect(dshKpiHelper).toContain("readBranchDshMirror")
    expect(dshKpiHelper).toContain("readBranchKpiMirror")
    expect(dshKpiHelper).toContain("if (imported) return imported")
    expect(dshKpiHelper).toContain("if (mirror) return mirror")
    expect(dshKpiHelper).toContain("parseDsh((await readBranchTab(envSheetId(\"dashboard\"), \"dsh\")).grid")
    expect(dshKpiHelper).toContain("parseKpiBlocks((await readBranchTab(envSheetId(\"dashboard\"), \"kpi\")).grid")
  })

  it("loads DSH, KPI, and REV from active imports before using fallback in KPI route", () => {
    const route = source("app/api/admin/branch/kpi/route.ts")

    expect(route).toContain("readDshPreferDb")
    expect(route).toContain("readKpiBlocksPreferDb")
    expect(route).toContain('from "@/lib/branch/read-dsh-kpi"')
    // REV 는 시트 행 + 장부 항목(D1) — 같은 REV 사다리 위에 장부 항목을 얹는 헬퍼.
    expect(route).toContain("readLedgerRevenueDeals")
    expect(route).toContain('from "@/lib/branch/ledger-revenue"')
  })

  it("loads REV from active imports before using branch_rev_deals fallback in pipeline route", () => {
    // 라우트는 조립 사본을 갖지 않는다 — 페이지 서버 프리페치(app/admin/branch/ledger/page.tsx)와
    // 같은 lib/branch/pipeline-rows를 쓰는 것이 rows 이중 원천을 막는 유일한 장치다.
    const route = source("app/api/admin/branch/pipeline/route.ts")
    expect(route).toContain("readBranchPipelineRows")
    expect(route).toContain('from "@/lib/branch/pipeline-rows"')

    const rowsHelper = source("lib/branch/pipeline-rows.ts")
    expect(rowsHelper).toContain("(await readRevDealsFromActiveImport(fy, { team })) ??")
    expect(rowsHelper).toContain("(await listBranchRevDeals({ team }, { withRaw: true }))")
    expect(rowsHelper).toContain("return listRevRevenue(")
  })

  it("maps active import rows back into existing DSH, KPI, and REV domain contracts", () => {
    const repository = source("lib/repositories/sales-ledger-imports.ts")

    expect(repository).toContain("readDshFromActiveImport")
    expect(repository).toContain("readKpiBlocksFromActiveImport")
    expect(repository).toContain("readRevDealsFromActiveImport")
    expect(repository).toContain("branch_dsh_rows")
    expect(repository).toContain("branch_kpi_rows")
    expect(repository).toContain("branch_rev_lines")
    expect(repository).toContain("branch_rev_period_entries")
    // 액티브 포인터 조회: run 상태+캡처 시각을 inner join으로 함께 확인(왕복 1회)하고,
    // 요청 핫패스라 unstable_cache(60s)로 감싼다. started_at도 같이 실어 data_sources
    // 노출(WithSource 변형)이 별도 왕복을 만들지 않게 한다.
    expect(repository).toContain("sales_ledger_import_runs!inner(status, started_at)")
    expect(repository).toContain('.eq("sales_ledger_import_runs.status", "succeeded")')
    expect(repository).toContain("getCachedActiveImportRunInfo")
    expect(repository).toContain("KPI_DB_METRIC_BY_APP_METRIC")
    expect(repository).toContain("return { rows, members, breakdown }")
    expect(repository).toContain("monthly_high_conf")
    expect(repository).toContain("weeklyPayments")
    expect(repository).toContain("return {")
    expect(repository).toContain("fy: rowsToKpiRows(fyRows)")
  })
})
