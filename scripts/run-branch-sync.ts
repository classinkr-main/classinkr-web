import { readFileSync } from "node:fs"
import { join } from "node:path"
import { createClient } from "@supabase/supabase-js"
import type { CellFormat, FormattedCell } from "../lib/branch/google-sheets"

const envText = readFileSync(join(process.cwd(), ".env.local"), "utf-8")
for (const line of envText.split(/\r?\n/)) {
  const m = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/)
  if (!m) continue
  let v = m[2]
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1)
  if (!process.env[m[1]]) process.env[m[1]] = v
}

async function main() {
  // 이 스크립트는 .env.local(= 서울 운영 프로젝트 키)로 미러를 직접 교체한다 — 앱의 runAll 과 같은 쓰기 가드를 탄다.
  // 로컬에서는 BRANCH_SYNC_ALLOW_NONPROD_WRITE=1 을 그 세션에서만 주고 돌린다(AGENTS.md 인프라 현황).
  const { checkSyncWriteAllowed } = await import("../lib/branch/sync/write-guard.ts" as string)
  const guard = checkSyncWriteAllowed()
  if (!guard.allowed) {
    console.error(`[run-branch-sync] ${guard.outcomeReason}`)
    process.exit(2)
  }
  const { google } = await import("googleapis")
  const auth = new google.auth.GoogleAuth({
    credentials: {
      client_email: process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL,
      private_key: process.env.GOOGLE_PRIVATE_KEY?.replace(/\\n/g, "\n"),
    },
    scopes: ["https://www.googleapis.com/auth/spreadsheets"],
  })
  const sheets = google.sheets({ version: "v4", auth })
  const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!, { auth: { persistSession: false } })

  // Lazy-import parsers (they don't depend on server-only)
  const { parseRev } = await import("../lib/branch/parsers/rev.ts" as string)
  const { resolveBranchTab, toSheetTabMetas } = await import("../lib/branch/sheet-tabs.ts" as string)
  const { parseInbound, parseOutbound, parseStock, parseSalesMonthly, HW_RANGES } = await import("../lib/branch/parsers/hw.ts" as string)
  const { fyOf, fiscalYearOfYm } = await import("../lib/branch/fiscal.ts" as string)
  const { planSyncParts, syncRunSourceFor } = await import("../lib/branch/sync/sync-parts.ts" as string)
  const { currentRevSheetLock } = await import("../lib/branch/rev-sheet-lock.ts" as string)

  const dashId = process.env.GOOGLE_BRANCH_DASHBOARD_SHEET_ID!
  const hwId = process.env.GOOGLE_BRANCH_HARDWARE_SHEET_ID!
  const refFy = fyOf(new Date())

  // 시트 고정(lib/branch/rev-sheet-lock.ts) 중에는 REV 를 읽지 않는다 — 12/1 스냅샷 미러를 덮어쓰지 않게 앱 runAll 과 같은 계획을
  // 쓴다. 예외는 관리자의 "12/1 스냅샷 다시 읽기"에 해당하는 --rev-snapshot-reread 뿐이다(그때 회계연도는 고정 날짜의 것).
  // 이 스크립트의 REV 읽기는 글자 색을 버린다 — 스냅샷은 앱 동기화로 만든다(rev-sheet-writeback-runbook §8 5단계).
  const plan = planSyncParts(["rev", "hw"], currentRevSheetLock(), { allowLockedRevRead: process.argv.includes("--rev-snapshot-reread") })
  const readRev: boolean = plan.parts.includes("rev")
  // 로컬 .env.local 에 고정 스위치가 없으면 고정이 unset 으로 읽혀 REV 를 읽고 12/1 스냅샷 미러를 덮는다(운영 Vercel 에만 넣은 경우).
  // 스위치가 없는 환경에서 REV 를 읽으려면 --ignore-missing-lock 을 명시한다.
  const lockState = plan.revSheetLock ? "active" : currentRevSheetLock().state
  if (readRev && (lockState === "unset" || lockState === "invalid") && !process.argv.includes("--ignore-missing-lock")) {
    console.error(
      `중단 — 이 환경에 BRANCH_REV_SHEET_LOCKED_AT 가 없어(${lockState}) REV 를 읽으면 12/1 스냅샷 미러를 덮을 수 있습니다. ` +
        `.env.local 에 BRANCH_REV_SHEET_LOCKED_AT=2026-12-01 을 넣거나, 고정 전 시트를 정말 읽을 때만 --ignore-missing-lock 을 붙이세요.`,
    )
    process.exit(1)
  }
  const revRefFy = plan.revSheetLock?.reread ? fiscalYearOfYm(plan.revSheetLock.lockedAt) : refFy
  if (!readRev) {
    console.log(`REV 건너뜀 — 시트는 ${plan.revSheetLock?.lockedAt} 기준으로 고정. 다시 읽기는 앱 '스냅샷 다시 읽기'(또는 --rev-snapshot-reread)`)
  }

  async function readWithFormat(spreadsheetId: string, range: string) {
    const res = await sheets.spreadsheets.get({
      spreadsheetId, ranges: [range], includeGridData: true,
      fields: "sheets.data.rowData.values(formattedValue,effectiveFormat.backgroundColor,userEnteredValue)",
    })
    const data = res.data.sheets?.[0]?.data?.[0]?.rowData ?? []
    return data.map((row) =>
      (row.values ?? []).map((cell): FormattedCell => ({
        value:
          cell.formattedValue != null && cell.formattedValue !== ""
            ? cell.formattedValue
            : cell.userEnteredValue?.stringValue ??
              cell.userEnteredValue?.numberValue ??
              null,
        bg: (cell.effectiveFormat?.backgroundColor as CellFormat | null | undefined) ?? null,
      }))
    )
  }

  // Start sync_run
  const { data: runRow, error: runErr } = await sb.from("branch_sync_runs")
    .insert({ source: syncRunSourceFor(readRev ? ["rev", "hw"] : ["hw"]), trigger: "manual", status: "running" }).select("id").single()
  if (runErr) throw runErr
  const runId = runRow!.id
  console.log(`▶ sync_run id=${runId}`)

  try {
    // REV — 계획에 rev 가 있을 때만(시트 고정 중에는 --rev-snapshot-reread 없이는 건너뛴다).
    let revCount = 0
    if (readRev) {
      // 탭은 이름이 아니라 gid 로 찾는다('2. 매출', 옛 '2. REV' — lib/branch/sheet-tabs.ts). 없으면 "시트 구조 변경"으로 던진다.
      const meta = await sheets.spreadsheets.get({ spreadsheetId: dashId, fields: "sheets.properties(sheetId,title)" })
      const revTab = resolveBranchTab(toSheetTabMetas(meta.data.sheets), "rev")
      console.log(`\n→ Reading REV ${revTab.range} (gid ${revTab.sheetId}, ${revTab.resolvedBy})…`)
      const revGrid = await readWithFormat(dashId, revTab.range)
      console.log(`  rows=${revGrid.length}`)
      const revRows = parseRev(revGrid, { refFy: revRefFy }).map((p: Record<string, unknown>) => ({
        sheet_row: p.sheet_row, customer_name: p.customer_name, branch_contact: p.branch_contact,
        team: p.team, manager: p.manager, deal_type: p.deal_type, status: p.status,
        first_payment: p.first_payment, product_version: p.product_version, region: p.region,
        importance: p.importance, note: p.note,
        contract_target: p.contract_target == null ? "" : String(p.contract_target),
        monthly_payments: p.monthly_payments, monthly_red: p.monthly_red, raw: p.raw,
      }))
      console.log(`  parsed deals=${revRows.length}`)
      const { error: revErr } = await sb.rpc("replace_branch_rev_deals", { rows: revRows })
      if (revErr) throw revErr
      revCount = revRows.length
      console.log(`  ✓ REV inserted ${revCount}`)
    }

    // HW
    console.log(`\n→ Reading HW…`)
    const [inboundGrid, outboundGrid, stockGrid, salesGrid] = await Promise.all([
      readWithFormat(hwId, HW_RANGES.inbound),
      readWithFormat(hwId, HW_RANGES.outbound),
      readWithFormat(hwId, HW_RANGES.stock),
      readWithFormat(hwId, HW_RANGES.sales),
    ])
    const inbound = parseInbound(inboundGrid).map((p: Record<string, unknown>) => ({
      ...p, quantity: String(p.quantity), unit_price: p.unit_price == null ? "" : String(p.unit_price), amount: p.amount == null ? "" : String(p.amount),
    }))
    const outbound = parseOutbound(outboundGrid).map((p: Record<string, unknown>) => ({
      ...p, quantity: String(p.quantity), revenue: p.revenue == null ? "" : String(p.revenue),
    }))
    const stock = parseStock(stockGrid).map((p: Record<string, unknown>) => ({ ...p, quantity: String(p.quantity) }))
    const sales = parseSalesMonthly(salesGrid, refFy).map((p: Record<string, unknown>) => ({ ...p, quantity: String(p.quantity), fiscal_year: String(p.fiscal_year), fiscal_month: String(p.fiscal_month) }))
    console.log(`  parsed in=${inbound.length} out=${outbound.length} stock=${stock.length} sales=${sales.length}`)

    for (const [fn, rows, label] of [
      ["replace_branch_hw_inbound", inbound, "inbound"],
      ["replace_branch_hw_outbound", outbound, "outbound"],
      ["replace_branch_hw_stock", stock, "stock"],
      ["replace_branch_hw_sales_monthly", sales, "sales_monthly"],
    ] as const) {
      const { error } = await sb.rpc(fn, { rows })
      if (error) throw new Error(`${label} RPC: ${error.message}`)
      console.log(`  ✓ ${label} inserted ${rows.length}`)
    }

    const total = revCount + inbound.length + outbound.length + stock.length + sales.length
    await sb.from("branch_sync_runs").update({ status: "success", rows_affected: total, finished_at: new Date().toISOString() }).eq("id", runId)
    console.log(`\n✅ DONE total_rows=${total}`)
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    await sb.from("branch_sync_runs").update({ status: "failed", error: msg, finished_at: new Date().toISOString() }).eq("id", runId)
    console.error(`\n❌ FAILED: ${msg}`)
    if (e instanceof Error) console.error(e.stack)
    process.exit(1)
  }
}

main().catch((e) => { console.error("UNCAUGHT:", e); process.exit(1) })
