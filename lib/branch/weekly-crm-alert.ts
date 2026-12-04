import "server-only"

import { getBusinessDateParts } from "@/lib/business-time"
import { fiscalYearOfYm } from "./fiscal"
import { envSheetId, readRangeWithFormat } from "./google-sheets"
import { KPI_METRICS, KPI_RANGE, parseKpiBlocks, type KpiRow } from "./parsers/kpi"
import { branchMemberDisplayName, normalizeBranchMemberName } from "./member-names"
import { readLiveReconcileLedger, readLiveReconcileSheet } from "./reconcile/read-sources"
import { reconcileRevLedger, RECONCILE_DEFAULT_TOLERANCE, type ReconcileReport } from "./reconcile/rev-ledger-reconcile"
import { currentRevSheetLock, isRevSheetLockActive } from "./rev-sheet-lock"
import { readBranchKpiMirror } from "@/lib/repositories/branch-dsh-kpi-mirror"
import { readKpiBlocksFromActiveImport } from "@/lib/repositories/sales-ledger-imports"
import { readCompassKrTeam } from "@/lib/compass/kr-team"

export type WeeklyCheck = { label: string; counts: Record<string, number>; details?: string[]; unavailable?: boolean }

const metrics = { LD: "리드", ACC: "계정", OPP: "영업 기회", SOL: "솔루션", VST: "방문" }
const measures = { total: "총매출", confirmed: "확정 매출", highConfidence: "고확도 매출", expected: "예정 매출" }

function count(check: WeeklyCheck, key: string) {
  check.counts[key] = (check.counts[key] ?? 0) + 1
}

export function compareSalesKpi(source?: KpiRow[], displayed?: KpiRow[]): WeeklyCheck {
  const details: string[] = []
  const check: WeeklyCheck = { label: "영업 지표", counts: {}, details }
  if (!source?.length || !displayed?.length) return { ...check, unavailable: true }
  const index = (rows: KpiRow[]) => new Map(rows.map(row => [normalizeBranchMemberName(row.member)?.toLowerCase(), row]))
  const a = index(source), b = index(displayed)
  if (a.size !== source.length || b.size !== displayed.length || a.has(undefined) || b.has(undefined)) {
    return { ...check, unavailable: true }
  }
  for (const member of new Set([...a.keys(), ...b.keys()])) {
    for (const metric of KPI_METRICS) {
      const x = a.get(member)?.pairs[metric], y = b.get(member)?.pairs[metric]
      if (!x || !y || x.actual !== y.actual || x.goal !== y.goal) {
        count(check, metrics[metric])
        const name = branchMemberDisplayName(a.get(member)?.member ?? b.get(member)?.member)
        const fields = !x || !y ? "항목 누락" : [x.goal !== y.goal && "목표", x.actual !== y.actual && "실적"].filter(Boolean).join("·")
        details.push(name + " · " + metrics[metric] + " (" + fields + ")")
      }
    }
  }
  return check
}

export function revenueCheck(month: string, report: ReconcileReport, frozen: boolean): WeeklyCheck {
  const check: WeeklyCheck = { label: month + " 매출", counts: {} }
  const details = new Set<string>()
  if (!frozen) {
    const identified = new Set<string>()
    for (const row of report.rowDiffs) {
      if (row.month !== month || !["sheet_changed", "sheet_only_row", "db_only_row"].includes(row.cause)) continue
      const manager = row.managerKeys.length > 1 ? "담당 확인 필요" : branchMemberDisplayName(row.manager)
      details.add(manager + " · " + (row.customer.trim() || "고객사 확인 필요"))
      if (row.managerKeys.length === 1) identified.add(row.managerKey)
    }
    for (const cell of report.totals) {
      if (Math.abs(cell.deltaSync) < RECONCILE_DEFAULT_TOLERANCE) continue
      count(check, measures[cell.measure])
      if (!identified.has(cell.managerKey)) details.add(branchMemberDisplayName(cell.manager) + " · 고객사 확인 필요")
    }
    for (const col of report.sheetChecks.columns) {
      if (col.residual != null && Math.abs(col.residual) >= RECONCILE_DEFAULT_TOLERANCE) count(check, "시트 합계")
    }
    if (report.sheetChecks.unparsedCells.length) check.unavailable = true
  }
  for (const cell of report.checks.serverParity.cells) {
    count(check, measures[cell.measure] + " 화면 반영")
    details.add(branchMemberDisplayName(cell.manager) + " · 고객사 확인 필요")
  }
  if (details.size) check.details = [...details]
  return check
}

// 주간 알림은 2026년 12월 장부부터 시작한다. 첫 주에 걸친 11월은 제외한다.
const FIRST_REPORT_MONTH = "2026-12"

export function weeklyMonths(now: Date) {
  const start = new Date(now.getTime() - 6 * 86_400_000)
  return [...new Set([getBusinessDateParts(start).month, getBusinessDateParts(now).month])].filter(month => month >= FIRST_REPORT_MONTH)
}

export async function readWeeklyChecks(now: Date): Promise<WeeklyCheck[]> {
  const today = getBusinessDateParts(now).date
  const fy = fiscalYearOfYm(today)
  const months = weeklyMonths(now)
  if (!months.length) return []
  const lock = currentRevSheetLock(now)
  const unavailable = (label: string): WeeklyCheck => ({ label, counts: {}, unavailable: true })
  const revenue = async (): Promise<WeeklyCheck[]> => {
    const [sheet, ledger] = await Promise.all([readLiveReconcileSheet(), readLiveReconcileLedger(fy, "screen")])
    return months.map(month => {
      const check: WeeklyCheck = { label: month + " 매출", counts: {} }
      if (fiscalYearOfYm(month) !== fy || !ledger.input.deals.length) return unavailable(check.label)
      const report = reconcileRevLedger(sheet.input, ledger.input, { fiscalYear: fy, asOf: today, now: now.toISOString(), months: [month] })
      if (report.status === "incomplete") return unavailable(check.label)
      return revenueCheck(month, report, isRevSheetLockActive(lock) && month >= lock.lockMonth)
    })
  }
  const sales = async () => {
    const [grid, stored] = await Promise.all([
      readRangeWithFormat(envSheetId("dashboard"), KPI_RANGE),
      readKpiBlocksFromActiveImport(fy).then(value => value ?? readBranchKpiMirror(fy)),
    ])
    if (grid.length >= 200 && grid[199]?.some(cell => cell?.value != null && cell.value !== "")) {
      return [unavailable("영업 지표")]
    }
    const sheet = parseKpiBlocks(grid)
    return months.map(month => {
      const m = Number(month.slice(5))
      const check = compareSalesKpi(sheet.months[m], fiscalYearOfYm(month) === fy ? stored?.months[m] : undefined)
      return { ...check, label: month + " 영업 지표" }
    })
  }
  const compass = async () => Promise.all(months.map(async month => {
    const result = await readCompassKrTeam(month)
    // The admin renders this contract directly, including the closed-month snapshot.
    const label = month + " 컴퍼스 평가표"
    if (result.state !== "ready" || result.snapshot.kpi.report.empty) return unavailable(label)
    return { label, counts: {} }
  }))
  const groups = await Promise.all([
    revenue().catch(() => [unavailable("매출")]),
    sales().catch(() => [unavailable("영업 지표")]),
    compass().catch(() => [unavailable("컴퍼스 평가표")]),
  ])
  return groups.flat()
}

export function weeklyCard(period: string, checks: WeeklyCheck[], sample = false) {
  const lines: string[] = []
  for (const check of checks) {
    const counts = Object.entries(check.counts).filter(([, n]) => n > 0)
    if (!counts.length && !check.details?.length && !check.unavailable) continue
    if (lines.length) lines.push("")
    lines.push(check.label + (counts.length || check.details?.length ? " 불일치" : ""))
    if (counts.length) lines.push(counts.map(([name, n]) => name + " " + n + "건").join(" · "))
    const details = check.details ?? []
    for (const detail of details.slice(0, 5)) {
      const chars = Array.from(detail.replace(/\s+/g, " ").trim())
      lines.push("• " + chars.slice(0, 42).join("") + (chars.length > 42 ? "…" : ""))
    }
    if (details.length > 5) lines.push("외 " + (details.length - 5) + "개 항목")
    if (check.unavailable) lines.push("원천 확인 불가")
  }
  if (!lines.length) return null
  const url = "https://classin.co.kr/admin/branch"
  return { msgtype: "template_card", template_card: {
    card_type: "text_notice", source: { desc: sample ? "테스트 · 예시 데이터" : "클래스인 홈페이지" },
    main_title: { title: "주간 매출·KPI 점검", desc: period + " · 한국 기준" },
    sub_title_text: lines.join("\n"),
    jump_list: [{ type: 1, title: "홈페이지 장부 열기", url }], card_action: { type: 1, url },
  } }
}
