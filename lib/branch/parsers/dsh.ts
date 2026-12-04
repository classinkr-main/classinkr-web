import type { FormattedCell } from "@/lib/branch/google-sheets"
import { normalizeBranchMemberName } from "@/lib/branch/member-names"
import { isUnparsedSheetAmount, sheetCellAmount } from "@/lib/branch/sheet-number"
import { nominalBranchRange } from "@/lib/branch/sheet-tabs"

// 문구용 범위('1. 대시보드'!A1:W300 — 옛 '1. DSH'). 실제 읽기는 탭을 gid 로 찾는다(lib/branch/sheet-tabs.ts).
export const DSH_RANGE = nominalBranchRange("dsh")
// Real DSH layout: A=team-label (mostly empty), B=section, C=cat, D=new/renew, E=direct/channel,
// F=Year, G-J=Q1-Q4, K-V=months 4..3, W=Ratio
export const DSH_COLS = { section: 1, annual: 5, q1: 6, q4: 9, monthStart: 10 } as const

export type DshLevel = "team" | "member"
export type DshKind = "goal" | "status"

export interface DshRow {
  level: DshLevel
  team: string
  member?: string
  kind: DshKind
  annual: number
  quarters: [number, number, number, number]
  months: Record<string, number>
}

export interface DshBreakdownRow {
  kind: "goal" | "status"
  category: string   // "Software" | "Hardware"
  status_type: string  // "New" | "Renew"
  channel: string    // "Direct" | "Channel"
  annual: number
  quarters: [number, number, number, number]
  months: Record<string, number>
}

export interface DshOutput { rows: DshRow[]; members: Record<string, string>; breakdown?: DshBreakdownRow[] }

// 금액 칸 → 숫자. 칸의 실제 숫자(effectiveValue)를 먼저 읽는다 — '(1,750)'·'−1,750' 환불이 0 으로 사라지지 않는다(F-28).
// 못 읽으면 예전처럼 0 이고, 파싱 진단(onUnparsed)에 칸을 알린다.
type UnparsedSink = (row: number, col: number, cell: FormattedCell | undefined) => void

function asNum(cell: FormattedCell | undefined, row: number, col: number, onUnparsed?: UnparsedSink): number {
  const amount = sheetCellAmount(cell)
  if (amount != null) return amount
  if (onUnparsed && isUnparsedSheetAmount(cell)) onUnparsed(row, col, cell)
  return 0
}

const ymRe = /^(\d{4})-(\d{1,2})$/
const monthOnlyRe = /^([1-9]|1[0-2])월?$/

function normalizeMonthHeader(value: unknown, refFy: number): string | null {
  if (value == null) return null
  const s = String(value).trim()
  const ym = s.match(ymRe)
  if (ym) return `${ym[1]}-${ym[2].padStart(2, "0")}`
  const mo = s.match(monthOnlyRe)
  if (!mo) return null
  const month = parseInt(mo[1], 10)
  const year = month >= 4 ? refFy : refFy + 1
  return `${year}-${String(month).padStart(2, "0")}`
}

function asText(v: unknown): string {
  return String(v ?? "").trim()
}

function normalizeTeam(v: unknown): string | null {
  const text = asText(v).toUpperCase()
  if (text === "TEAM KR" || text === "ALL") return "ALL"
  if (text === "BD") return "BD"
  if (text === "MK" || text === "MKT") return "MKT"
  if (text === "CSM") return "CSM"
  return null
}

function readNumericRow(
  grid: FormattedCell[][],
  rowIdx: number,
  monthMap: Array<{ idx: number; ym: string }>,
  onUnparsed?: UnparsedSink,
) {
  const row = grid[rowIdx] ?? []
  const num = (col: number) => asNum(row[col], rowIdx, col, onUnparsed)
  const months: Record<string, number> = {}
  for (const { idx, ym } of monthMap) months[ym] = num(idx)
  return {
    annual: num(DSH_COLS.annual),
    quarters: [
      num(DSH_COLS.q1),
      num(DSH_COLS.q1 + 1),
      num(DSH_COLS.q1 + 2),
      num(DSH_COLS.q4),
    ] as [number, number, number, number],
    months,
  }
}

// 시트 소계 행 판별 — 열 D(New/Renew 자리)에 "Sum" 같은 소계 라벨이 들어온 행.
// 실측('1. DSH' FY26-27, 2026-10-28 감사): Team KR 블록의 Status 구간에만 "Software Sum"(시트 row 11)·
// "Hardware Sum"(row 16) 소계 행이 있다. 1차 루프는 kind 아래의 숫자 행을 전부 누적하므로 구성 행
// (Software New/Renew × Direct/Channel …)과 소계가 둘 다 더해져 Team KR(ALL) Status가 정확히 2배였다
// (시트 ¥2,502,976 vs 미러 ¥5,005,951, 월값도 2배). BD/MKT/CSM 팀 행·멤버 행·ALL Goal은 소계가 없어 정확했다.
//
// 대안인 "ALL Status = BD+MKT+CSM 합"은 쓰지 않는다 — 장부 DSH 렌즈는 시트 숫자를 정본으로 삼고 합성을
// 금지하며(components/admin/branch/ledger/dsh-derive.ts buildDshTeamGrid), 팀 블록이 없는 시트
// (tests/branch/fixtures/dsh-sample.json처럼 전사만 있는 레이아웃)나 팀에 귀속되지 않는 금액이 있으면
// ALL이 0 또는 과소가 된다. 소계 행을 라벨로 제외하는 쪽은 Goal 구간이나 다른 팀 블록에 소계 행이
// 생겨도 그대로 맞게 동작하므로 시트 구조 변화에 더 견고하다.
//
// 2차 루프(breakdown)는 열 D New/Renew 화이트리스트로 소계 행을 이미 버리므로 여기서 손대지 않는다
// (소계 행이 prevStatus 캐리포워드를 "Sum"으로 덮는 것도 그대로 둔다 — 소계 다음에 열 D 공란 행이
// 오면 직전 New/Renew를 물려받아 집계에 섞이는 것보다 버리는 쪽이 안전하다).
const DSH_SUBTOTAL_LABELS = new Set(["sum", "subtotal", "total", "소계", "합계"])

function isDshSubtotalRow(row: FormattedCell[]): boolean {
  return DSH_SUBTOTAL_LABELS.has(asText(row[3]?.value).toLowerCase())
}

function addNumericRow(target: DshRow, source: ReturnType<typeof readNumericRow>) {
  target.annual += source.annual
  for (let i = 0; i < 4; i++) target.quarters[i] += source.quarters[i]
  for (const [ym, value] of Object.entries(source.months)) {
    target.months[ym] = (target.months[ym] ?? 0) + value
  }
}

/** DSH 파싱 진단 — 값이 적혀 있는데 금액으로 못 읽은 칸(같은 칸은 한 번만 센다). */
export interface DshParseStats {
  unparsedAmountCells: number
  unparsedSamples: Array<{ row: number; col: number; text: string }>
}

export function parseDsh(grid: FormattedCell[][], refFy: number): DshOutput {
  return parseDshWithStats(grid, refFy).output
}

/** 못 읽은 금액 칸 경고 한 줄(동기화가 싣는다). 없으면 undefined. */
export function dshParseWarning(stats: DshParseStats): string | undefined {
  if (stats.unparsedAmountCells === 0) return undefined
  const where = stats.unparsedSamples.map((sample) => `${sample.row}행 '${sample.text}'`).join(", ")
  return `DSH 금액으로 못 읽은 칸 ${stats.unparsedAmountCells}개${where ? `(${where})` : ""}`
}

export function parseDshWithStats(grid: FormattedCell[][], refFy: number): { output: DshOutput; stats: DshParseStats } {
  const stats: DshParseStats = { unparsedAmountCells: 0, unparsedSamples: [] }
  const seenUnparsed = new Set<string>()
  const onUnparsed: UnparsedSink = (row, col, cell) => {
    const key = `${row}:${col}`
    if (seenUnparsed.has(key)) return
    seenUnparsed.add(key)
    stats.unparsedAmountCells += 1
    if (stats.unparsedSamples.length < 5) stats.unparsedSamples.push({ row: row + 1, col, text: String(cell?.value ?? "").slice(0, 40) })
  }
  return { output: parseDshGrid(grid, refFy, onUnparsed), stats }
}

function parseDshGrid(grid: FormattedCell[][], refFy: number, onUnparsed: UnparsedSink): DshOutput {
  if (grid.length < 2) return { rows: [], members: {}, breakdown: [] }
  const headers = grid[0] ?? []
  const monthMap: Array<{ idx: number; ym: string }> = []
  for (let i = DSH_COLS.monthStart; i < headers.length; i++) {
    const ym = normalizeMonthHeader(headers[i]?.value, refFy)
    if (ym) monthMap.push({ idx: i, ym })
  }

  const rows: DshRow[] = []
  const members: Record<string, string> = {}
  const teamOrder: string[] = []

  const getTeamRow = (team: string, kind: DshKind): DshRow => {
    let row = rows.find((r) => r.level === "team" && r.team === team && r.kind === kind)
    if (!row) {
      const months: Record<string, number> = {}
      for (const { ym } of monthMap) months[ym] = 0
      row = { level: "team", team, kind, annual: 0, quarters: [0, 0, 0, 0], months }
      rows.push(row)
      if (kind === "goal" && team !== "ALL" && !teamOrder.includes(team)) teamOrder.push(team)
    }
    return row
  }

  let currentTeam: string | null = null
  let currentKind: DshKind | null = null
  for (let r = 1; r < grid.length; r++) {
    const row = grid[r] ?? []
    const labelTeam = normalizeTeam(row[0]?.value)
    const label = asText(row[0]?.value)
    if (label) {
      currentTeam = labelTeam
      currentKind = null
    }
    if (!currentTeam) continue

    const section = asText(row[DSH_COLS.section]?.value).toLowerCase()
    if (section === "goal" || section === "status") currentKind = section
    else if (section && !["software", "hardware"].includes(section)) currentKind = null

    if (!currentKind) continue
    // 소계 행(Software Sum/Hardware Sum)은 구성 행의 합이므로 누적하면 2중 계상이다.
    if (isDshSubtotalRow(row)) continue
    const source = readNumericRow(grid, r, monthMap, onUnparsed)
    if (source.annual === 0 && source.quarters.every((q) => q === 0) && Object.values(source.months).every((m) => m === 0)) continue
    addNumericRow(getTeamRow(currentTeam, currentKind), source)
  }

  const memberRows: DshRow[] = []
  let currentMember: string | null = null
  for (let r = 1; r < grid.length; r++) {
    const member = normalizeBranchMemberName(asText(grid[r]?.[3]?.value))
    const kindText = asText(grid[r]?.[4]?.value).toLowerCase()
    if (member && (kindText === "goal" || kindText === "status" || kindText === "rate")) currentMember = member
    if (!currentMember || (kindText !== "goal" && kindText !== "status")) continue
    const numeric = readNumericRow(grid, r, monthMap, onUnparsed)
    memberRows.push({ level: "member", team: "", member: currentMember, kind: kindText, ...numeric })
  }

  let teamIdx = 0
  let assignedAnnual = 0
  for (const row of memberRows.filter((r) => r.kind === "goal")) {
    const team = teamOrder[teamIdx]
    if (!team || !row.member) continue
    members[row.member] = team
    assignedAnnual += row.annual
    const teamGoal = rows.find((r) => r.level === "team" && r.team === team && r.kind === "goal")?.annual ?? 0
    if (teamGoal > 0 && Math.abs(assignedAnnual - teamGoal) < 1) {
      teamIdx += 1
      assignedAnnual = 0
    }
  }

  for (const row of memberRows) {
    if (!row.member) continue
    const team = members[row.member]
    if (!team) continue
    rows.push({ ...row, team })
  }

  // Second pass: extract breakdown rows (Goal/Status × Software/Hardware × New/Renew × Direct/Channel)
  const breakdown: DshBreakdownRow[] = []
  let bKind: "goal" | "status" | null = null
  let prevCategory: string | null = null
  let prevStatus: string | null = null
  for (let r = 1; r < grid.length; r++) {
    const row = grid[r] ?? []
    const section = String(row[DSH_COLS.section]?.value ?? "").trim().toLowerCase()
    if (section === "goal" || section === "status") {
      bKind = section as "goal" | "status"
    } else if (section && !["software", "hardware", "new", "renew", "direct", "channel"].includes(section)) {
      bKind = null
    }
    if (!bKind) continue
    const cat: string = String(row[2]?.value ?? "").trim() || prevCategory || ""
    const stat: string = String(row[3]?.value ?? "").trim() || prevStatus || ""
    const chanRaw = String(row[4]?.value ?? "").trim()
    if (cat) prevCategory = cat
    if (stat) prevStatus = stat
    if (!cat || !stat) continue
    if (!["Software", "Hardware"].includes(cat)) continue
    if (!["New", "Renew"].includes(stat)) continue
    // 채널 열이 공란인 행(예: Hardware Renew — 시트에서 채널 구분을 안 매긴 행)은 버리지 않고
    // "(미구분)"으로 채택한다. 값이 있는데 Direct/Channel이 아니면 여전히 무효 행으로 skip —
    // 공란만 구제 대상이다. 이 문자열은 components/admin/branch/ledger/DshNumericGrid.tsx의
    // CHANNEL_ORDER와 짝을 맞춰야 한다.
    if (chanRaw && chanRaw !== "Direct" && chanRaw !== "Channel") continue
    const chan = chanRaw || "(미구분)"
    const numeric = readNumericRow(grid, r, monthMap, onUnparsed)
    breakdown.push({
      kind: bKind,
      category: cat,
      status_type: stat,
      channel: chan,
      annual: numeric.annual,
      quarters: numeric.quarters,
      months: numeric.months,
    })
  }

  return { rows, members, breakdown }
}
