import "server-only"
import { readBranchTab, envSheetId, type BranchTabGrid } from "@/lib/branch/google-sheets"
import { branchTabFallbackWarning } from "@/lib/branch/sheet-tabs"
import { parseRevWithStats, resolveRevColumns, revParseWarning, revRowIdWarning, summarizeRevRowIds } from "@/lib/branch/parsers/rev"
import { dshParseWarning, parseDshWithStats } from "@/lib/branch/parsers/dsh"
import { parseKpiBlocks } from "@/lib/branch/parsers/kpi"
import { replaceBranchRevDeals } from "@/lib/repositories/branch-deals"
import { replaceBranchDshMirror, replaceBranchKpiMirror } from "@/lib/repositories/branch-dsh-kpi-mirror"
import type { FormattedCell } from "@/lib/branch/google-sheets"
import { businessFy } from "@/lib/branch/fiscal"
import { isRangeLikelyTruncated } from "./range-truncation"

// refFy(월 머리 "4"~"3" 을 어느 해로 읽을지)는 KST 업무일 회계연도다(F-26) — UTC 로 정하면 4월 1일 0~9시(KST)에 한 해 어긋난다.
// 시트 고정 중 "12/1 스냅샷 다시 읽기"는 runAll 이 고정 날짜의 회계연도를 넘긴다.
interface SheetSyncOptions {
  refFy?: number
}

// DSH·KPI 를 파싱하고 0행이면 던진다 — replace(truncate+insert)가 빈 파싱으로 미러를 지우고 성공으로 남지 않게(REV·HW 가드와
// 같은 꼴). 시트 고정 뒤에는 이 둘이 크론이 읽는 유일한 매출 시트라 더 중요하다. DSH 는 팀 행이 늘 있다(DQ-7). KPI 는 탭에
// 데이터 줄(값이 있는 칸)이 있는데 0행일 때만 막는다(빈 KPI 탭은 그대로 교체 — HW 월별 판매 가드와 같은 규칙).
function parseDshKpi(refFy: number, dshGrid: FormattedCell[][], kpiGrid: FormattedCell[][]) {
  const { output, stats } = parseDshWithStats(dshGrid, refFy)
  const kpi = parseKpiBlocks(kpiGrid)
  const kpiRows = kpi.fy.length + Object.values(kpi.months).reduce((sum, rows) => sum + rows.length, 0)
  const kpiHasData = kpiGrid.slice(2).some((row) => row.some((cell) => cell?.value != null && String(cell.value).trim() !== ""))
  const problems: string[] = []
  if (output.rows.length === 0) problems.push("DSH 0행")
  if (kpiRows === 0 && kpiHasData) problems.push("KPI 0행(데이터 줄은 있음)")
  if (problems.length > 0) {
    throw new Error(`DSH·KPI 시트 읽기 이상 — ${problems.join(", ")}. 기존 미러는 건드리지 않았습니다.`)
  }
  return { dsh: output, kpi, stats }
}

// DSH 금액으로 못 읽은 칸(F-28)은 경고로만 싣는다 — 동기화는 성공이고 그 칸은 0 으로 읽힌다.
async function replaceDshKpiMirrors(
  refFy: number,
  parsed: ReturnType<typeof parseDshKpi>,
): Promise<{ rows: number; warnings: string[] }> {
  const dsh = await replaceBranchDshMirror(refFy, parsed.dsh)
  const kpi = await replaceBranchKpiMirror(refFy, parsed.kpi)
  const warning = dshParseWarning(parsed.stats)
  return { rows: dsh + kpi, warnings: warning ? [warning] : [] }
}

// Error 가 아닌 throw(PostgrestError 등)도 문장으로 — run-all 의 describeError 와 같은 뜻의 작은 사본.
function errorText(e: unknown): string {
  if (e instanceof Error) return e.message
  if (e && typeof e === "object") {
    const rec = e as Record<string, unknown>
    const parts = [rec.message, rec.code, rec.details, rec.hint].filter((v): v is string => typeof v === "string" && v.length > 0)
    if (parts.length > 0) return parts.join(" · ")
  }
  return String(e)
}

// 탭 이름이 아니라 gid 로 찾은 경고(이름 후보 폴백)만 모은다.
function tabWarnings(...tabs: Array<BranchTabGrid | undefined>): string[] {
  return tabs.map((t) => (t ? branchTabFallbackWarning(t) : null)).filter((w): w is string => !!w)
}

/**
 * DSH·KPI 한 묶음 — 탭 두 개를 읽고(gid) 0행 가드를 거쳐 미러를 바꾼다. 실패는 던지지 않고 결과로 돌려준다
 * (REV 와 따로 실패하게 — 2026-12-04 '1. DSH' 이름 변경으로 DSH 가 실패하자 REV 미러까지 막힌 사고).
 */
async function runDshKpi(sheetId: string, refFy: number): Promise<{ ok: true; rows: number; warnings: string[] } | { ok: false; error: string }> {
  try {
    const [dshTab, kpiTab] = await Promise.all([readBranchTab(sheetId, "dsh"), readBranchTab(sheetId, "kpi")])
    const replaced = await replaceDshKpiMirrors(refFy, parseDshKpi(refFy, dshTab.grid, kpiTab.grid))
    return { ok: true, rows: replaced.rows, warnings: [...tabWarnings(dshTab, kpiTab), ...replaced.warnings] }
  } catch (e) {
    return { ok: false, error: errorText(e) }
  }
}

export interface DshKpiSyncResult {
  rows: number
  warning?: string
}

/**
 * syncRev 결과. rows·warning 은 예전 모양 그대로다(run-all 호환). dshKpi* 는 2026-12-04 에 더했다 —
 * DSH·KPI 는 REV 와 따로 성공·실패하고, 실패해도 REV 미러는 이미 바뀌었다. 실패 문장은 warning 에도 실려 있다
 * (run-all 이 dshKpiError 를 아직 읽지 않아도 실패가 조용히 사라지지 않게).
 */
export interface RevSyncResult {
  rows: number
  warning?: string
  dshKpiOk: boolean
  /** DSH·KPI 미러에 넣은 행 수(dshKpiOk 일 때만) */
  dshKpiRows?: number
  /** DSH·KPI 실패 원인(dshKpiOk=false 일 때만) — "[DSH·KPI]" 접두 없이 원문 */
  dshKpiError?: string
}

/** REV 가 실패했을 때 던지는 오류. DSH·KPI 는 따로 돌았고 그 결과를 함께 싣는다(메시지는 REV 원인 — DSH·KPI 도 실패면 그 문장을 뒤에 잇는다). */
export class RevSyncError extends Error {
  readonly dshKpiOk: boolean
  readonly dshKpiRows?: number
  readonly dshKpiError?: string
  readonly dshKpiWarnings: string[]
  constructor(message: string, dshKpi: { ok: true; rows: number; warnings: string[] } | { ok: false; error: string }) {
    super(message)
    this.name = "RevSyncError"
    this.dshKpiOk = dshKpi.ok
    if (dshKpi.ok) { this.dshKpiRows = dshKpi.rows; this.dshKpiWarnings = dshKpi.warnings }
    else { this.dshKpiError = dshKpi.error; this.dshKpiWarnings = [] }
  }
}

export function isRevSyncError(e: unknown): e is RevSyncError {
  return e instanceof RevSyncError
}

/** DSH·KPI 실패를 REV 동기화의 경고로 싣는 문장. */
export function dshKpiFailureWarning(error: string): string {
  return `[DSH·KPI] 동기화 실패 — DSH·KPI 미러는 이전 값 그대로입니다(REV 와 별개): ${error}`
}

// REV 한 탭 — 읽기·파싱·0행 가드·미러 교체. 실패는 던진다(run-all 이 revOk=false).
async function runRev(sheetId: string, refFy: number): Promise<{ rows: number; warnings: string[] }> {
  const revTab = await readBranchTab(sheetId, "rev")
  const revGrid = revTab.grid
  const range = revTab.range
  const { deals: parsed, stats } = parseRevWithStats(revGrid, { refFy })
  // 빈 시트·고객 헤더 이름 변경 등으로 0행이 파싱되면 replace(truncate+insert)가 REV 미러 전체를 지우고
  // 성공으로 기록된다. 시트 측 오류로 보고 쓰기 전에 던진다 — run-all 이 revOk=false 로 처리해
  // 재캡처·링크 유지보수를 건너뛴다.
  if (parsed.length === 0) {
    const customerCol = resolveRevColumns(revGrid[1] ?? []).customer
    const why = revGrid.length < 2 ? "시트 범위가 비어 있습니다" : customerCol < 0 ? "고객(Account) 열 머리를 인식하지 못했습니다" : "파싱된 행이 0개입니다"
    throw new Error(`REV 시트(${range}) 읽기 이상 — ${why}. 기존 미러(branch_rev_deals)는 건드리지 않았습니다.`)
  }
  const rows = parsed.map((p) => ({
    sheet_row: p.sheet_row, customer_name: p.customer_name, branch_contact: p.branch_contact,
    team: p.team, manager: p.manager, deal_type: p.deal_type, status: p.status,
    first_payment: p.first_payment, product_version: p.product_version, region: p.region,
    importance: p.importance, note: p.note,
    contract_target: p.contract_target == null ? "" : String(p.contract_target),
    monthly_payments: p.monthly_payments, monthly_red: p.monthly_red,
    monthly_confirmed: p.monthly_confirmed, monthly_high_conf: p.monthly_high_conf, raw: p.raw,
  }))
  const n = await replaceBranchRevDeals(rows)
  // 범위 상한 도달 = 시트가 범위보다 커져 뒷부분 행이 잘렸을 수 있다는 신호.
  // 동기화 자체는 여전히 성공이므로 에러로 취급하지 않고 경고만 실어 보낸다.
  const warnings: string[] = []
  if (isRangeLikelyTruncated(revGrid.length, range)) {
    warnings.push(`REV 범위(${range})가 상한에 도달했습니다 — 시트가 더 커졌다면 일부 행이 잘렸을 수 있습니다 (읽은 행 수: ${revGrid.length}).`)
  }
  // Row ID(시트 쓰기 행 식별 — ADR-011) 상태도 경고로만 싣는다. 장부 반영의 시트 쓰기가 그 행을 거절할 뿐
  // 동기화·집계는 Row ID 없이도 그대로다. 화면은 첫 경고만 보이므로 절단 경고를 앞에 둔다.
  const rowIdWarning = revRowIdWarning(summarizeRevRowIds(revGrid, parsed))
  if (rowIdWarning) warnings.push(rowIdWarning)
  // 금액으로 못 읽은 칸(F-28)·월 칸 ≠ 주차 합(F-15) 개수와 견본 — 동기화는 성공이고 집계 규칙은 파서·캐논이 정한다.
  const parseWarning = revParseWarning(stats)
  if (parseWarning) warnings.push(parseWarning)
  warnings.push(...tabWarnings(revTab))
  return { rows: n, warnings }
}

const joinWarnings = (warnings: string[]) => (warnings.length > 0 ? warnings.join(" / ") : undefined)

// "rev" 소스 = 매출 대시보드 스프레드시트 전체. REV(계약)뿐 아니라 DSH/KPI 탭도
// 같은 시트라 함께 스냅샷한다 — 요청 경로(read-dsh-kpi.ts)가 라이브 시트 대신
// 이 미러를 읽으므로, 여기서 채우지 않으면 DB-우선 사다리가 성립하지 않는다.
//
// 원천마다 따로 실패한다(2026-12-04): REV 가 잘 읽히면 DSH·KPI 가 실패해도 REV 미러를 바꾸고(dshKpiOk=false·dshKpiError),
// REV 가 실패해도 DSH·KPI 는 따로 바꾼다(RevSyncError 에 DSH·KPI 결과). 각 원천의 0행 가드(미러를 지우지 않음)는 그대로다.
export async function syncRev(opts: SheetSyncOptions = {}): Promise<RevSyncResult> {
  const sheetId = envSheetId("dashboard")
  const refFy = opts.refFy ?? businessFy()
  // 두 묶음을 함께 띄운다 — 서로의 실패를 기다리지 않는다(runDshKpi 는 던지지 않는다).
  const [rev, dshKpi] = await Promise.all([
    runRev(sheetId, refFy).then((value) => ({ ok: true as const, value }), (error: unknown) => ({ ok: false as const, error })),
    runDshKpi(sheetId, refFy),
  ])
  // DSH·KPI 도 실패했으면 그 원인도 메시지에 잇는다 — run-all 이 RevSyncError 필드를 읽기 전에도 숨지 않게.
  if (!rev.ok) throw new RevSyncError(errorText(rev.error) + (dshKpi.ok ? "" : ` / ${dshKpiFailureWarning(dshKpi.error)}`), dshKpi)
  const warnings = [...rev.value.warnings]
  if (dshKpi.ok) {
    warnings.push(...dshKpi.warnings)
    return { rows: rev.value.rows, warning: joinWarnings(warnings), dshKpiOk: true, dshKpiRows: dshKpi.rows }
  }
  // 실패를 맨 앞에 — 화면은 첫 경고만 보인다.
  warnings.unshift(dshKpiFailureWarning(dshKpi.error))
  return { rows: rev.value.rows, warning: joinWarnings(warnings), dshKpiOk: false, dshKpiError: dshKpi.error }
}

// 시트 고정(lib/branch/rev-sheet-lock.ts) 뒤 크론·수동 동기화는 REV 대신 이것만 돌린다 — 같은 스프레드시트의 DSH·KPI 탭만
// 읽어 미러를 바꾼다(DSH 목표·KPI 는 계속 시트가 원본). REV 미러(branch_rev_deals)·장부 임포트는 건드리지 않는다.
// 실패는 예전처럼 던진다(run-all 이 dshOk=false).
export async function syncDshKpi(opts: SheetSyncOptions = {}): Promise<DshKpiSyncResult> {
  const sheetId = envSheetId("dashboard")
  const refFy = opts.refFy ?? businessFy()
  const result = await runDshKpi(sheetId, refFy)
  if (!result.ok) throw new Error(result.error)
  return { rows: result.rows, ...(result.warnings.length > 0 ? { warning: result.warnings.join(" / ") } : {}) }
}
