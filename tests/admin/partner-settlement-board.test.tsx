/**
 * 쿼드러닝 계정 보드(견적·문서 › 총판 미수금 위쪽) — 합성 스냅샷으로 그린 서버 마크업.
 * 월별 계산은 lib/partner-settlement.ts 의 buildMonthFlows 가 하고(tests/lib/partner-settlement.test.ts),
 * 여기서는 화면이 스냅샷 상태에 맞는 줄만 내는지를 본다.
 */
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"

import { PartnerSettlementBoardView, panelTabFromHash } from "@/components/admin/documents/partner-settlement/board"
import { niceStep } from "@/components/admin/documents/partner-settlement/flow-chart"
import type { PartnerSettlementSnapshot } from "@/lib/partner-settlement"
import { makePartnerSettlementSnapshot } from "@/tests/fixtures/partner-settlement-snapshot"

const render = (snapshot: PartnerSettlementSnapshot) => renderToStaticMarkup(<PartnerSettlementBoardView snapshot={snapshot} />)

/** 그래프의 칸 하나(aria-label)를 찾는다 */
const segment = (html: string, label: string) => html.includes(`aria-label="${label}"`)

/** 통장 대조가 끝난 모양 — 장부 기준 · NEO 에만 있는 것 · 쿼드로 보낸 돈이 모두 없다 */
function reconciledSnapshot(): PartnerSettlementSnapshot {
  const s = makePartnerSettlementSnapshot()
  s.deals = s.deals.filter((d) => d.status !== "unverified")
  s.receipts = s.receipts.filter((r) => r.kind !== "ledger")
  s.statement = s.statement.filter((e) => e.deal !== "d6")
  s.months = s.months.map((m) => (m.month === "6월" ? { ...m, charges: 0, chargeCount: 0, ledger: 0 } : m))
  s.neoOnly = []
  s.outflows = []
  s.totals = {
    ...s.totals,
    supply: s.totals.supply - 4_700_000,
    ledgerPaid: 0,
    ledgerCount: 0,
    receiptCount: 5,
    bankMatched: 5,
    neoOnly: 0,
    outflow: 0,
    low: s.totals.balance,
    high: s.totals.balance,
    counts: { ...s.totals.counts, unverified: 0 },
  }
  return s
}

describe("partner settlement board", () => {
  it("draws one charge bar and one bar per receipt route for each month", () => {
    const html = render(makePartnerSettlementSnapshot())

    expect(html).toContain("청구만큼 올라가고 받은 만큼 내려갑니다")
    expect(segment(html, "3월 청구 14,400,000원, 2건")).toBe(true)
    // 정산 기간 전(2/27)에 먼저 들어온 이체는 첫 달의 받은 돈으로 센다
    expect(segment(html, "3월 쿼드 이체 4,800,000원, 1건")).toBe(true)
    expect(segment(html, "3월 고객 카드 10,000,000원, 1건")).toBe(true)
    expect(segment(html, "6월 장부 기준 4,700,000원, 1건")).toBe(true)
    // 그 달에 없는 경로는 칸을 그리지 않는다
    expect(html).not.toContain('aria-label="4월 고객 카드')
    expect(html).toContain("월별 청구와 받은 돈. 월말 잔액은 3월 −40만, 4월 280만, 5월 364만, 6월 364만 원입니다.")
  })

  it("draws the same bars from the account statement when the month rows carry only the closing balance", () => {
    const old = makePartnerSettlementSnapshot()
    old.months = old.months.map((m) => ({ month: m.month, endBalance: m.endBalance }))
    const html = render(old)

    expect(segment(html, "3월 청구 14,400,000원, 2건")).toBe(true)
    expect(segment(html, "3월 쿼드 이체 4,800,000원, 1건")).toBe(true)
    expect(segment(html, "5월 고객 카드 3,000,000원, 1건")).toBe(true)
    expect(segment(html, "6월 장부 기준 4,700,000원, 1건")).toBe(true)
  })

  it("shows the ledger-based row, the NEO-only line and the outflow note only while they exist", () => {
    const open = render(makePartnerSettlementSnapshot())
    expect(open).toContain("− 장부 기준 · ")
    expect(open).toContain("NEO에만 있는 마루국어 신한 84만이 실제 결제면")
    expect(open).toContain("쿼드로 보낸 돈이 더 받은 돈 반환이면")
    expect(open).toContain("장부 기준 (미확인)")
    expect(open).toContain("입금 미확인")

    const closed = render(reconciledSnapshot())
    expect(closed).not.toContain("− 장부 기준 · ")
    expect(closed).not.toContain("NEO에만 있는")
    expect(closed).not.toContain("쿼드로 보낸 돈이 더 받은 돈 반환이면")
    expect(closed).not.toContain("장부 기준 (미확인)")
    // 건이 없는 상태는 타일로 내지 않는다
    expect(closed).not.toContain("입금 미확인")
    expect(closed).toContain("끝난 건")
  })

  it("leaves a receipt route out of the balance equation when it has no receipts", () => {
    const withCard = render(makePartnerSettlementSnapshot())
    expect(withCard).toContain("− 고객 카드 · ")
    expect(withCard).toContain("Airwallex 확인 전")

    const noCard = makePartnerSettlementSnapshot()
    noCard.totals = { ...noCard.totals, card: 0, cardCount: 0 }
    const html = render(noCard)
    expect(html).not.toContain("− 고객 카드 · ")
    expect(html).not.toContain("Airwallex 확인 전")
    expect(html).toContain("− 쿼드 이체 · ")
  })

  it("marks the bank-match chip as done only when every receipt is matched", () => {
    const pending = render(makePartnerSettlementSnapshot())
    const done = render(reconciledSnapshot())
    const chipClass = (html: string) => /<span class="([^"]*)">통장 대조/.exec(html)?.[1] ?? ""

    expect(chipClass(pending)).toContain("text-[#A8741A]")
    expect(chipClass(done)).toContain("text-[#084734]")
  })

  it("reads the lower panel tab from the address hash", () => {
    expect(panelTabFromHash("#checks")).toBe("checks")
    expect(panelTabFromHash("#receipts")).toBe("receipts")
    expect(panelTabFromHash("")).toBeNull()
    expect(panelTabFromHash("#hardware-row-3")).toBeNull()
  })

  it("rounds chart grid steps to 1, 2 or 5 times a power of ten", () => {
    expect(niceStep(16_770_000)).toBe(20_000_000)
    expect(niceStep(3_700_000)).toBe(5_000_000)
    expect(niceStep(1_000_000)).toBe(1_000_000)
    expect(niceStep(0)).toBe(1)
  })
})
