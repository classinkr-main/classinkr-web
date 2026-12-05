import "server-only"

import { getBusinessDateParts } from "@/lib/business-time"
import { fiscalYearOfYm } from "./fiscal"
import { envSheetId, readBranchTab } from "./google-sheets"
import { KPI_METRICS, parseKpiBlocks, type KpiRow } from "./parsers/kpi"
import { branchMemberDisplayName, normalizeBranchMemberName } from "./member-names"
import { readLiveReconcileLedger, readLiveReconcileSheet } from "./reconcile/read-sources"
import { reconcileRevLedger, RECONCILE_DEFAULT_TOLERANCE, type ReconcileReport } from "./reconcile/rev-ledger-reconcile"
import { currentRevSheetLock, isRevSheetLockActive } from "./rev-sheet-lock"
import { readBranchKpiMirror } from "@/lib/repositories/branch-dsh-kpi-mirror"
import { readKpiBlocksFromActiveImport } from "@/lib/repositories/sales-ledger-imports"
import { readCompassKrTeam } from "@/lib/compass/kr-team"

export type WeeklyCheck = { label: string; counts: Record<string, number>; details?: string[]; managers?: string[]; unavailable?: boolean }

const metrics = { LD: "리드", ACC: "계정", OPP: "영업 기회", SOL: "솔루션", VST: "방문" }
const measures = { total: "총매출", confirmed: "확정 매출", highConfidence: "고확도 매출", expected: "예정 매출" }

function count(check: WeeklyCheck, key: string) {
  check.counts[key] = (check.counts[key] ?? 0) + 1
}

export function compareSalesKpi(source?: KpiRow[], displayed?: KpiRow[]): WeeklyCheck {
  const details: string[] = []
  const check: WeeklyCheck = { label: "영업 지표", counts: {}, details }
  if (!source?.length || !displayed?.length) return { ...check, unavailable: true }
  const managers = new Set<string>()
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
        managers.add(name)
        const fields = !x || !y ? "항목 누락" : [x.goal !== y.goal && "목표", x.actual !== y.actual && "실적"].filter(Boolean).join("·")
        details.push(name + " · " + metrics[metric] + " (" + fields + ")")
      }
    }
  }
  if (managers.size) check.managers = [...managers]
  return check
}

export function revenueCheck(month: string, report: ReconcileReport, frozen: boolean): WeeklyCheck {
  const check: WeeklyCheck = { label: month + " 매출", counts: {} }
  const details = new Set<string>()
  const managers = new Set<string>()
  if (!frozen) {
    const identified = new Set<string>()
    for (const row of report.rowDiffs) {
      if (row.month !== month || !["sheet_changed", "sheet_only_row", "db_only_row"].includes(row.cause)) continue
      const manager = row.managerKeys.length > 1 ? "담당 확인 필요" : branchMemberDisplayName(row.manager)
      details.add(manager + " · " + (row.customer.trim() || "고객사 확인 필요"))
      if (row.managerKeys.length === 1) {
        identified.add(row.managerKey)
        managers.add(manager)
      }
    }
    for (const cell of report.totals) {
      if (Math.abs(cell.deltaSync) < RECONCILE_DEFAULT_TOLERANCE) continue
      count(check, measures[cell.measure])
      managers.add(branchMemberDisplayName(cell.manager))
      if (!identified.has(cell.managerKey)) details.add(branchMemberDisplayName(cell.manager) + " · 고객사 확인 필요")
    }
    for (const col of report.sheetChecks.columns) {
      if (col.residual != null && Math.abs(col.residual) >= RECONCILE_DEFAULT_TOLERANCE) count(check, "시트 합계")
    }
    if (report.sheetChecks.unparsedCells.length) check.unavailable = true
  }
  for (const cell of report.checks.serverParity.cells) {
    managers.add(branchMemberDisplayName(cell.manager))
    count(check, measures[cell.measure] + " 화면 반영")
    details.add(branchMemberDisplayName(cell.manager) + " · 고객사 확인 필요")
  }
  if (details.size) check.details = [...details]
  if (managers.size) check.managers = [...managers]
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
      // KPI 탭은 gid 로 찾는다(숨김 탭 '3. KPI' — lib/branch/sheet-tabs.ts). 범위 상한 200행은 아래 잘림 판정과 같다.
      readBranchTab(envSheetId("dashboard"), "kpi").then(tab => tab.grid),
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
  const sections = checks.map(check => {
    const totals = Object.entries(check.counts).filter(([, n]) => n > 0)
      .map(([name, n]) => name + " " + n + "건")
    const details = check.details ?? []
    const visible = details.slice(0, 5).map(detail => {
      const chars = Array.from(detail.replace(/\s+/g, " ").trim())
      return chars.length > 42 ? chars.slice(0, 42).join("") + "…" : chars.join("")
    })
    return {
      label: check.label.replace(/^(\d{4})-(\d{2}) /, (_, _year, month) => Number(month) + "월 ").replace("영업 지표", "영업 KPI"),
      mismatch: totals.length > 0 || details.length > 0,
      unavailable: Boolean(check.unavailable),
      summary: totals.join(" · "),
      visible,
      omitted: details.length - visible.length,
    }
  }).filter(section => section.mismatch || section.unavailable)
  if (!sections.length) return null

  const differences = sections.filter(section => section.mismatch).length
  const status = differences ? "불일치" : "원천 확인 필요"
  const rows = sections.flatMap(s => s.visible.map(value => ({ keyname: s.label, value })))
  // WeCom shows up to six native key/value rows. Longer lists keep their
  // monthly grouping and the existing five-detail limit in the text block.
  const useRows = rows.length <= 6 && sections.every(s => !s.omitted && s.visible.every(v => Array.from(v).length <= 26))
  const blocks = sections.map(s => {
    const lines = []
    if (s.summary) lines.push(s.label + "  ·  " + s.summary)
    if (!useRows && s.visible.length) {
      if (!s.summary) lines.push(s.label)
      lines.push(...s.visible.map(v => "• " + v))
      if (s.omitted) lines.push("외 " + s.omitted + "개 항목")
    }
    if (s.unavailable) lines.push(s.label + "  ·  원천 확인 불가")
    return lines.join("\n")
  }).filter(Boolean)
  const url = "https://classin.co.kr/admin/branch"
  return { msgtype: "template_card", template_card: {
    card_type: "text_notice",
    source: { desc: (sample ? "테스트 · 예시 데이터" : "클래스인 홈페이지") + "  ·  " + status, desc_color: differences ? 2 : 1 },
    main_title: { title: "주간 매출·KPI 점검", desc: period + " · 한국 기준" },
    emphasis_content: { title: String(differences || sections.length), desc: differences ? "불일치 영역" : "확인 필요한 영역" },
    sub_title_text: blocks.join(useRows ? "\n" : "\n\n"),
    ...(useRows && rows.length ? { horizontal_content_list: rows } : {}),
    jump_list: [{ type: 1, title: "홈페이지 장부 열기", url }], card_action: { type: 1, url },
  } }
}
