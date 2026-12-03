import "server-only"

import { getBusinessDateParts } from "@/lib/business-time"
import { fiscalYearOfYm } from "./fiscal"
import { envSheetId, readRangeWithFormat } from "./google-sheets"
import { KPI_METRICS, KPI_RANGE, parseKpiBlocks, type KpiRow } from "./parsers/kpi"
import { normalizeBranchMemberName } from "./member-names"
import { readLiveReconcileLedger, readLiveReconcileSheet } from "./reconcile/read-sources"
import { reconcileRevLedger, RECONCILE_DEFAULT_TOLERANCE } from "./reconcile/rev-ledger-reconcile"
import { currentRevSheetLock, isRevSheetLockActive } from "./rev-sheet-lock"
import { readBranchKpiMirror } from "@/lib/repositories/branch-dsh-kpi-mirror"
import { readKpiBlocksFromActiveImport } from "@/lib/repositories/sales-ledger-imports"
import { readCompassKrTeam } from "@/lib/compass/kr-team"

export type WeeklyCheck = { label: string; counts: Record<string, number>; unavailable?: boolean }

const metrics = { LD: "리드", ACC: "계정", OPP: "영업 기회", SOL: "솔루션", VST: "방문" }
const measures = { total: "총매출", confirmed: "확정 매출", highConfidence: "고확도 매출", expected: "예정 매출" }

function count(check: WeeklyCheck, key: string) {
  check.counts[key] = (check.counts[key] ?? 0) + 1
}

export function compareSalesKpi(source?: KpiRow[], displayed?: KpiRow[]): WeeklyCheck {
  const check: WeeklyCheck = { label: "영업 지표", counts: {} }
  if (!source?.length || !displayed?.length) return { ...check, unavailable: true }
  const index = (rows: KpiRow[]) => new Map(rows.map(row => [normalizeBranchMemberName(row.member)?.toLowerCase(), row]))
  const a = index(source), b = index(displayed)
  if (a.size !== source.length || b.size !== displayed.length || a.has(undefined) || b.has(undefined)) {
    return { ...check, unavailable: true }
  }
  for (const member of new Set([...a.keys(), ...b.keys()])) {
    for (const metric of KPI_METRICS) {
      const x = a.get(member)?.pairs[metric], y = b.get(member)?.pairs[metric]
      if (!x || !y || x.actual !== y.actual || x.goal !== y.goal) count(check, metrics[metric])
    }
  }
  return check
}

export function weeklyMonths(now: Date) {
  const start = new Date(now.getTime() - 6 * 86_400_000)
  return [...new Set([getBusinessDateParts(start).month, getBusinessDateParts(now).month])]
}

export async function readWeeklyChecks(now: Date): Promise<WeeklyCheck[]> {
  const today = getBusinessDateParts(now).date
  const fy = fiscalYearOfYm(today)
  const months = weeklyMonths(now)
  const lock = currentRevSheetLock(now)
  const unavailable = (label: string): WeeklyCheck => ({ label, counts: {}, unavailable: true })
  const revenue = async (): Promise<WeeklyCheck[]> => {
    const [sheet, ledger] = await Promise.all([readLiveReconcileSheet(), readLiveReconcileLedger(fy, "screen")])
    return months.map(month => {
      const check: WeeklyCheck = { label: month + " 매출", counts: {} }
      if (fiscalYearOfYm(month) !== fy || !ledger.input.deals.length) return unavailable(check.label)
      const report = reconcileRevLedger(sheet.input, ledger.input, { fiscalYear: fy, asOf: today, now: now.toISOString(), months: [month] })
      if (report.status === "incomplete") return unavailable(check.label)
      // After the cutover the sheet is frozen. New ledger entries are legitimate.
      if (!(isRevSheetLockActive(lock) && month >= lock.lockMonth)) {
        for (const cell of report.totals) {
          if (Math.abs(cell.deltaSync) >= RECONCILE_DEFAULT_TOLERANCE) count(check, measures[cell.measure])
        }
        for (const col of report.sheetChecks.columns) {
          if (col.residual != null && Math.abs(col.residual) >= RECONCILE_DEFAULT_TOLERANCE) count(check, "시트 합계")
        }
        if (report.sheetChecks.unparsedCells.length) check.unavailable = true
      }
      for (const cell of report.checks.serverParity.cells) count(check, measures[cell.measure] + " 화면 반영")
      return check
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
    for (const [name, value] of Object.entries(check.counts)) {
      if (value > 0) lines.push(check.label + " · " + name + " " + value + "건")
    }
    if (check.unavailable) lines.push(check.label + " · 확인 불가")
  }
  if (!lines.length) return null
  const url = "https://classin.co.kr/admin/branch"
  return { msgtype: "template_card", template_card: {
    card_type: "text_notice", source: { desc: sample ? "테스트 · 예시 데이터" : "클래스인 홈페이지" },
    main_title: { title: (sample ? "[테스트] " : "") + "주간 매출·영업 지표 점검", desc: period + " · 한국 기준" },
    sub_title_text: lines.join("\n"),
    jump_list: [{ type: 1, title: "홈페이지 장부 열기", url }], card_action: { type: 1, url },
  } }
}
