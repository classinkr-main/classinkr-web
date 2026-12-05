// 시트 CRM 대조 탭(gid 1900010, '4 CRM점검') 파서 — 장부 "알림" 탭의 "CRM과 달라요" 원천(2026-12-05).
// 픽스처는 2026-12-05 읽기 전용 확인으로 본 배치를 가명 · 가짜 금액으로 다시 만든 것이다(실제 고객 이름 없음).
import { describe, expect, it } from "vitest"

import { CrmCheckLayoutError, normalizeCrmMonth, parseCrmCheckTab, type CrmCheckCell } from "@/lib/branch/parsers/crm-check"

type Cell = string | number | { value: string; numberValue?: number } | null

function row(...cells: Cell[]): CrmCheckCell[] {
  return cells.map((cell) => {
    if (cell == null) return { value: null }
    if (typeof cell === "number") return { value: cell.toLocaleString("en-US"), numberValue: cell }
    if (typeof cell === "string") return { value: cell }
    return cell
  })
}

const blank = () => row()
const DETAIL_HEADER = row("월", "담당", "고객 (매출시트 이름)", "CRM", "매출시트", "차이", "구분", null, "접수", "보고자", "내용", "상태")

/** 실제 탭 모양 — R1 제목 · R4 기준 시각 · R7 합계 머리 · R22 상세 제목 · R23 상세 머리. offset 만큼 빈 줄을 위에 더 넣는다. */
function crmTab(offset = 0): CrmCheckCell[][] {
  const grid: CrmCheckCell[][] = []
  for (let i = 0; i < offset; i += 1) grid.push(blank())
  grid.push(row("CRM 대조")) // R1
  grid.push(row("NEO 수금과 매출시트를 달마다 비교합니다.")) // R2
  grid.push(blank()) // R3
  grid.push(row("CRM 기준 시각", null, "2026-12-04 15:50")) // R4
  grid.push(blank()) // R5
  grid.push(row("월별 합계")) // R6
  grid.push(row("월", "CRM", "매출시트", "차이", "상태")) // R7
  grid.push(row("2026-10", 1_000_000, 1_000_000, { value: "-", numberValue: 0 }, "일치")) // R8
  grid.push(row("2026-11", 2_300_000, 2_500_000, 200_000, "차이")) // R9
  grid.push(row("2026-12", 400_000, 350_000, { value: "(50,000)", numberValue: -50_000 }, "차이")) // R10
  grid.push(blank()) // R11
  grid.push(row("월별 상세 (차이 있는 고객만)", null, null, null, null, null, null, null, "확인 메모")) // R12
  grid.push(DETAIL_HEADER) // R13
  grid.push(row("2026-11", "예시A", "예시 가람학원", 300_000, 500_000, 200_000, "금액 다름")) // R14
  grid.push(row(null, "예시B", "예시 나래학원", 120_000, null, { value: "−120,000" }, "시트에 없음", null, "12/3", "예시C", "환불 처리 확인 중", "확인 중")) // R15
  grid.push(row("2026-12", "예시A", "예시 다솜학원", null, 50_000, 50_000, "CRM에 없음")) // R16
  grid.push(row(null, null, null, null, null, null, null, null, "메모만 있는 줄")) // R17 — 차이 줄 아님
  grid.push(row("2026-12", "예시B", "예시 라온학원", { value: "¥(1,750)" }, 0, { value: "1,750" }, "음수 수금")) // R18
  return grid
}

describe("parseCrmCheckTab — 머리줄을 글자로 찾는다", () => {
  it("기준 시각 · 월별 합계 · 고객별 차이를 읽는다", () => {
    const parsed = parseCrmCheckTab(crmTab())
    expect(parsed.baseAt).toBe("2026-12-04 15:50")
    expect(parsed.warnings).toEqual([])
    expect(parsed.monthTotals.map((t) => [t.month, t.crm, t.sheet, t.diff, t.status])).toEqual([
      ["2026-10", 1_000_000, 1_000_000, null, "일치"], // 회계 형식 0('-')은 빈 칸
      ["2026-11", 2_300_000, 2_500_000, 200_000, "차이"],
      ["2026-12", 400_000, 350_000, -50_000, "차이"],
    ])
    expect(parsed.diffs.map((d) => [d.tabRow, d.month, d.manager, d.customer, d.crm, d.sheet, d.diff, d.kind])).toEqual([
      [14, "2026-11", "예시A", "예시 가람학원", 300_000, 500_000, 200_000, "금액 다름"],
      [15, "2026-11", "예시B", "예시 나래학원", 120_000, null, -120_000, "시트에 없음"], // 빈 월 칸은 앞 줄의 달
      [16, "2026-12", "예시A", "예시 다솜학원", null, 50_000, 50_000, "CRM에 없음"],
      [18, "2026-12", "예시B", "예시 라온학원", -1_750, 0, 1_750, "음수 수금"],
    ])
  })

  it("음수 — 괄호 · U+2212 · 통화 기호 · 실제 숫자 칸 모두 읽는다", () => {
    const parsed = parseCrmCheckTab(crmTab())
    expect(parsed.monthTotals[2].diff).toBe(-50_000)
    expect(parsed.diffs.find((d) => d.customer === "예시 나래학원")?.diff).toBe(-120_000)
    expect(parsed.diffs.find((d) => d.customer === "예시 라온학원")?.crm).toBe(-1_750)
  })

  it("I~L 확인 메모가 있으면 memo, 없으면 null", () => {
    const parsed = parseCrmCheckTab(crmTab())
    expect(parsed.diffs.find((d) => d.customer === "예시 나래학원")?.memo).toEqual({
      receivedAt: "12/3",
      reporter: "예시C",
      text: "환불 처리 확인 중",
      status: "확인 중",
    })
    expect(parsed.diffs.find((d) => d.customer === "예시 가람학원")?.memo).toBeNull()
  })

  it("머리줄이 몇 줄 내려가도(시트 관리자가 줄을 넣음) 같은 결과 — 탭 행 번호만 따라간다", () => {
    const base = parseCrmCheckTab(crmTab())
    const moved = parseCrmCheckTab(crmTab(4))
    expect(moved.baseAt).toBe(base.baseAt)
    expect(moved.monthTotals).toEqual(base.monthTotals)
    expect(moved.diffs.map((d) => ({ ...d, tabRow: d.tabRow - 4 }))).toEqual(base.diffs)
  })

  it("상세 열 순서가 바뀌어도 머리 글자로 칸을 찾는다", () => {
    const grid: CrmCheckCell[][] = [
      row("담당", "월", "매출시트", "CRM", "고객 (매출시트 이름)", "구분", "차이"),
      row("예시A", "2026-11", 500, 300, "예시 가람학원", "금액 다름", 200),
    ]
    const parsed = parseCrmCheckTab(grid)
    expect(parsed.diffs[0]).toMatchObject({ manager: "예시A", month: "2026-11", sheet: 500, crm: 300, customer: "예시 가람학원", kind: "금액 다름", diff: 200, memo: null })
    // 합계 머리가 없으면 합계는 비우고 경고 한 줄.
    expect(parsed.monthTotals).toEqual([])
    expect(parsed.warnings).toHaveLength(1)
  })

  it("상세 머리줄이 없으면 CrmCheckLayoutError — 빈 목록으로 숨기지 않는다", () => {
    const grid = crmTab().filter((cells) => cells !== DETAIL_HEADER && cells[1]?.value !== "담당")
    expect(() => parseCrmCheckTab(grid)).toThrow(CrmCheckLayoutError)
    expect(() => parseCrmCheckTab([])).toThrow(/머리줄을 찾지 못했습니다/)
  })
})

describe("normalizeCrmMonth", () => {
  it("여러 표기를 'YYYY-MM' 로", () => {
    expect(normalizeCrmMonth("2026-11")).toBe("2026-11")
    expect(normalizeCrmMonth("2026.1")).toBe("2026-01")
    expect(normalizeCrmMonth("2026/11/01")).toBe("2026-11")
    expect(normalizeCrmMonth("2026년 11월")).toBe("2026-11")
    expect(normalizeCrmMonth("26-11")).toBe("2026-11")
  })

  it("'11월' 만 있으면 기준 시각의 연도 — 기준 달보다 뒤 달이면 지난해", () => {
    expect(normalizeCrmMonth("11월", "2026-12-04 15:50")).toBe("2026-11")
    expect(normalizeCrmMonth("12월", "2027-01-05 09:00")).toBe("2026-12")
    expect(normalizeCrmMonth("11월")).toBeNull()
  })

  it("못 읽으면 null", () => {
    expect(normalizeCrmMonth("")).toBeNull()
    expect(normalizeCrmMonth("합계")).toBeNull()
    expect(normalizeCrmMonth("2026-13")).toBeNull()
  })
})
