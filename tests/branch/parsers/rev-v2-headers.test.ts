// v2 '2. 매출'(FY26-27 Sales Ledger - Korea v2, 2026-12-04 재구성) 2행 머리로 parseRev 를 고정한다.
//  - 메타 13열 순서가 바뀌었다(Account, Branch, Manager, Team, Location, Scale, Importance, …, Sum).
//  - "12" 부터 주차 칸마다 바로 뒤에 '✓'(확정 체크) 열이 붙는다 — 앱은 읽지 않는다(사용자 결정 1, 확정은 시트에서만).
//  - 마지막 머리는 CY. 숨김 "Row ID" 열은 그 뒤(CZ)에 온다 — 읽기 범위가 DF 까지라 들어간다.
//  - 1행은 열 합계 줄이다 — 고객 행으로 읽지 않는다.
// 시트 호출 없음(고정 그리드).
import { describe, expect, it } from "vitest"
import type { FormattedCell } from "@/lib/branch/google-sheets"
import { parseRevWithStats, resolveRevColumns, resolveRevMonthBlocks, resolveRevRowIdColumn, REV_RANGE } from "@/lib/branch/parsers/rev"
import { a1LettersToCol } from "@/lib/branch/sheet-writeback/layout"

const RED = { red: 1, green: 0, blue: 0 }
const BLUE = { red: 0, green: 0, blue: 1 }
const BLACK = { red: 0, green: 0, blue: 0 }
const plain = (value: string | number | null): FormattedCell => ({ value, bg: null, fg: null })
const amount = (n: number, fg: typeof RED) => ({ value: n.toLocaleString("en-US"), bg: null, fg, numberValue: n }) satisfies FormattedCell
const check = (on: boolean): FormattedCell => ({ value: on ? "TRUE" : "FALSE", bg: null, fg: null })

const META = ["Account", "Branch", "Manager", "Team", "Location", "Scale", "Importance", "Status", "Type", "Product", "First Payment", "Remark", "Sum"]
const MONTHS = [4, 5, 6, 7, 8, 9, 10, 11, 12, 1, 2, 3]
const CHECKED_MONTHS = new Set([12, 1, 2, 3])
function monthHeaders(month: number): string[] {
  const weeks = Array.from({ length: month === 2 ? 4 : 5 }, (_, i) => `w${i + 1}`)
  return [String(month), ...(CHECKED_MONTHS.has(month) ? weeks.flatMap((w) => [w, "✓"]) : weeks)]
}
const HEADER_TEXT = [...META, ...MONTHS.flatMap(monthHeaders)]

/** 그 달 머리(합계 칸) 열 */
const monthCol = (month: number) => HEADER_TEXT.indexOf(String(month), META.length)
/** 그 달 n 주차 칸 열 — '✓' 열은 건너뛴다 */
const weekCol = (month: number, n: number) => monthCol(month) + (CHECKED_MONTHS.has(month) ? 2 * n - 1 : n)
const checkCol = (month: number, n: number) => weekCol(month, n) + 1

function row(cells: Record<number, FormattedCell>, meta: Partial<Record<(typeof META)[number], string>>, width = HEADER_TEXT.length): FormattedCell[] {
  const out = Array.from({ length: width }, () => plain(null))
  META.forEach((label, i) => { if (meta[label] != null) out[i] = plain(meta[label]!) })
  for (const [index, cell] of Object.entries(cells)) out[Number(index)] = cell
  return out
}

// 1행 = 열 합계 줄(A열에 글자, 월·주차 칸에 합계 숫자) — 고객 행이 아니다.
const TOTAL_ROW = row(
  { [monthCol(11)]: amount(600, BLACK), [weekCol(11, 1)]: amount(100, BLACK), [monthCol(12)]: amount(240, BLACK), [weekCol(12, 1)]: amount(50, BLACK) },
  { Account: "Total", Sum: "840" },
)

// 고객 A — 11월(✓ 없음): w1 빨강 100 · w3 파랑 200 · w5 검정 300. 12월(✓ 있음): w1 빨강 50(✓ 켬) · w2 파랑 70 · w4 검정 80.
// '✓' 열에 숫자가 잘못 들어가 있어도(999) 금액으로 읽지 않는다.
const CUSTOMER_A = row(
  {
    [monthCol(11)]: amount(600, BLACK),
    [weekCol(11, 1)]: amount(100, RED),
    [weekCol(11, 3)]: amount(200, BLUE),
    [weekCol(11, 5)]: amount(300, BLACK),
    [monthCol(12)]: amount(200, BLACK),
    [weekCol(12, 1)]: amount(50, RED),
    [checkCol(12, 1)]: check(true),
    [weekCol(12, 2)]: amount(70, BLUE),
    [checkCol(12, 2)]: { value: "999", bg: null, fg: RED, numberValue: 999 },
    [checkCol(12, 3)]: check(false),
    [weekCol(12, 4)]: amount(80, BLACK),
    [checkCol(12, 4)]: check(false),
  },
  { Account: "예시학원A", Branch: "본점", Manager: "예시A", Team: "BD", Location: "서울", Scale: "M", Importance: "A", Status: "Active", Type: "Direct", Product: "SW", "First Payment": "2026-11-02", Remark: "메모", Sum: "800" },
)

// 고객 B — 12월 w2 빨강 40(시작 12/8 > 오늘 12/4 → 예정), 3월 w5 검정 10, 2월 w4 파랑 20(2월은 네 주).
const CUSTOMER_B = row(
  {
    [monthCol(12)]: amount(40, BLACK),
    [weekCol(12, 2)]: amount(40, RED),
    [checkCol(12, 2)]: check(true),
    [monthCol(2)]: amount(20, BLACK),
    [weekCol(2, 4)]: amount(20, BLUE),
    [checkCol(2, 4)]: check(false),
    [monthCol(3)]: amount(10, BLACK),
    [weekCol(3, 5)]: amount(10, BLACK),
    [checkCol(3, 5)]: check(true),
  },
  { Account: "예시학원B", Manager: "예시B", Team: "MKT" },
)

const HEADER = HEADER_TEXT.map(plain)
const OPTS = { refFy: 2026, today: "2026-12-04" }

describe("v2 '2. 매출' 머리 — 모양", () => {
  it("마지막 머리는 CY, '✓' 는 12월부터 주차마다 하나", () => {
    expect(HEADER_TEXT).toHaveLength((a1LettersToCol("CY") ?? -1) + 1)
    expect(HEADER_TEXT.at(-1)).toBe("✓")
    expect(HEADER_TEXT.filter((h) => h === "✓")).toHaveLength(5 + 5 + 4 + 5)
  })

  it("메타 열은 머리 글자로 찾는다 — Sum 은 계약 목표로 읽지 않는다", () => {
    const cols = resolveRevColumns(HEADER)
    expect(cols).toMatchObject({ customer: 0, branchContact: 1, manager: 2, team: 3, region: 4, importance: 6, status: 7, dealType: 8, productVersion: 9, firstPayment: 10, note: 11, contractTarget: -1, monthlyStart: 13 })
  })

  it("월 블록은 '✓' 열을 주차로 넣지 않는다 — 12·1·3월 다섯 주, 2월 네 주", () => {
    const blocks = resolveRevMonthBlocks(HEADER, 2026)
    expect(blocks.map((b) => b.ym)).toEqual([
      "2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09",
      "2026-10", "2026-11", "2026-12", "2027-01", "2027-02", "2027-03",
    ])
    const dec = blocks.find((b) => b.ym === "2026-12")!
    expect(dec).toEqual({ ym: "2026-12", totalIdx: 61, weekIdxs: [62, 64, 66, 68, 70] })
    expect(dec.weekIdxs.every((i) => HEADER_TEXT[i].startsWith("w"))).toBe(true)
    expect(blocks.find((b) => b.ym === "2027-02")!.weekIdxs).toHaveLength(4)
    expect(blocks.at(-1)).toEqual({ ym: "2027-03", totalIdx: 92, weekIdxs: [93, 95, 97, 99, 101] })
  })
})

describe("v2 '2. 매출' — parseRev", () => {
  const { deals, stats } = parseRevWithStats([TOTAL_ROW, HEADER, CUSTOMER_A, CUSTOMER_B], OPTS)
  const [a, b] = deals

  it("1행(열 합계)은 고객 행이 아니다 — 고객 두 행만, 시트 행 번호 3·4", () => {
    expect(deals.map((d) => [d.sheet_row, d.customer_name])).toEqual([[3, "예시학원A"], [4, "예시학원B"]])
  })

  it("'✓' 열은 금액·못 읽은 칸·월≠주 합 어디에도 들어가지 않는다", () => {
    expect(stats).toEqual({ unparsedAmountCells: 0, unparsedSamples: [], monthWeekMismatches: 0 })
    expect(a.weekly_payments["2026-12"]).toEqual([50, 70, 0, 80, 0])
    expect(b.weekly_payments["2027-02"]).toEqual([0, 0, 0, 20])
    expect(b.weekly_payments["2027-03"]).toEqual([0, 0, 0, 0, 10])
  })

  it("메타 칸", () => {
    expect(a).toMatchObject({
      branch_contact: "본점", manager: "예시A", team: "BD", region: "서울", importance: "A", status: "Active",
      deal_type: "Direct", product_version: "SW", first_payment: "2026-11-02", note: "메모", contract_target: null,
    })
    expect(b).toMatchObject({ manager: "예시B", team: "MKT" })
  })

  it("11월(✓ 없음) — 금액·확도(빨강 확정 · 파랑 고확도 · 검정)", () => {
    expect(a.monthly_payments["2026-11"]).toBe(600)
    expect(a.weekly_payments["2026-11"]).toEqual([100, 0, 200, 0, 300])
    expect(a.monthly_confirmed["2026-11"]).toBe(100)
    expect(a.monthly_high_conf["2026-11"]).toBe(200)
    expect(a.monthly_red["2026-11"]).toBe(true)
    expect(a.raw.weeklyColors).toMatchObject({ "2026-11": "r-b-k" })
  })

  it("12월(✓ 있음) — 지난 주 빨강은 확정, 파랑은 고확도, 검정은 금액만", () => {
    expect(a.monthly_payments["2026-12"]).toBe(200)
    expect(a.monthly_confirmed["2026-12"]).toBe(50)
    expect(a.monthly_high_conf["2026-12"]).toBe(70)
    expect(a.raw.weeklyColors).toMatchObject({ "2026-12": "rb-k-" })
  })

  it("12월 아직 오지 않은 주의 빨강은 예정(확정 0 명시 · pendingCells)", () => {
    expect(b.monthly_payments["2026-12"]).toBe(40)
    expect(b.monthly_confirmed["2026-12"]).toBe(0)
    expect(b.monthly_red["2026-12"]).toBeUndefined()
    // 월~일 주 — 12/1 이 화요일이라 w2 는 7일(월)에 시작한다.
    expect(b.raw.pendingCells).toEqual({ "2026-12": [{ week: 2, start: "2026-12-07", amount: 40 }] })
    expect(b.raw.weeklyColors).toMatchObject({ "2026-12": "-r---", "2027-02": "---b", "2027-03": "----k" })
    expect(b.monthly_high_conf["2027-02"]).toBe(20)
    expect(b.monthly_payments["2027-03"]).toBe(10)
  })

  it("숨김 Row ID 열(CZ, 머리 끝 CY 다음)도 읽는다 — 읽기 범위 DF 안", () => {
    const czIndex = a1LettersToCol("CZ") ?? -1
    expect(czIndex).toBe(HEADER_TEXT.length)
    expect(a1LettersToCol(REV_RANGE.match(/:([A-Z]+)\d+$/)?.[1] ?? "") ?? -1).toBeGreaterThanOrEqual(czIndex)
    const header = [...HEADER, plain("Row ID")]
    expect(resolveRevRowIdColumn(header).col).toBe(czIndex)
    const withId = [...CUSTOMER_A, plain("r_0123456789ab")]
    const [deal] = parseRevWithStats([TOTAL_ROW, header, withId], OPTS).deals
    expect(deal.raw).toMatchObject({ rowId: "r_0123456789ab", rowIdIssue: null })
    expect(deal.monthly_payments["2026-12"]).toBe(200)
  })
})
