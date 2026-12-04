import { describe, expect, it } from "vitest"

import { buildMonthFlows, parsePartnerSettlementSnapshot, summarizePartnerSettlement } from "@/lib/partner-settlement"
import { makePartnerSettlementSnapshot } from "@/tests/fixtures/partner-settlement-snapshot"

// 합성 스냅샷 — 실제 고객·금액이 아니다. 보드가 바로 읽는 머리값만 채운다.
function snapshot() {
  return {
    generatedAt: "2026-01-31T09:00+09:00",
    partner: "테스트 총판",
    rule: { item: "보드 1세트", market: 1_000, supply: 800, margin: 200 },
    sources: [],
    totals: {
      supply: 10_000, transfer: 6_000, card: 1_000, ledgerPaid: 500,
      transferCount: 2, cardCount: 1, ledgerCount: 1, receiptCount: 4, bankMatched: 2,
      unallocated: 0, outflow: 0, due: 3_000, credit: 500, neoOnly: 0,
      counts: { due: 1, credit: 1, unverified: 1, settled: 0 },
      balance: 2_500, low: 2_500, high: 2_500,
    },
    deals: [],
    receipts: [],
    neoOnly: [],
    neoSameTransfer: [],
    statement: [{ date: "2026-01-05", dateLabel: "1/5", type: "charge", label: "청구", detail: "", amount: 10_000, balance: 10_000, deal: null, evidence: "" }],
    months: [{ month: "1월", endBalance: 2_500 }],
    issues: [],
    resolved: [],
    backlog: [],
    outflows: [],
    outflowNote: "",
    preAugust: [],
    priceTable: [],
    priceNote: "",
  }
}

describe("partner settlement snapshot", () => {
  it("accepts a well-formed snapshot and sums it for the Overview card", () => {
    const parsed = parsePartnerSettlementSnapshot(snapshot())
    expect(parsed).not.toBeNull()
    expect(summarizePartnerSettlement(parsed!)).toEqual({
      billed: 10_000,
      transfers: 6_000,
      card: 1_000,
      ledger: 500,
      balance: 2_500,
      generatedAt: "2026-01-31T09:00+09:00",
    })
  })

  it("rejects rows the board cannot draw instead of crashing it", () => {
    const missingTotal = snapshot() as Record<string, unknown>
    ;(missingTotal.totals as Record<string, unknown>).balance = "2500"
    const notAList = { ...snapshot(), deals: {} }
    const emptyChart = { ...snapshot(), statement: [] }

    for (const raw of [null, "{}", [], { ...snapshot(), generatedAt: 1 }, missingTotal, notAList, emptyChart]) {
      expect(parsePartnerSettlementSnapshot(raw)).toBeNull()
    }
  })
})

describe("partner settlement month flows", () => {
  it("chains each month from the previous closing balance and keeps the snapshot's month totals", () => {
    const flows = buildMonthFlows(makePartnerSettlementSnapshot())

    expect(flows.map((f) => [f.month, f.startBalance, f.charges, f.chargeCount, f.transfer, f.card, f.ledger, f.endBalance])).toEqual([
      ["3월", 0, 14_400_000, 2, 4_800_000, 10_000_000, 0, -400_000],
      ["4월", -400_000, 6_200_000, 1, 3_000_000, 0, 0, 2_800_000],
      ["5월", 2_800_000, 6_640_000, 2, 2_800_000, 3_000_000, 0, 3_640_000],
      ["6월", 3_640_000, 4_700_000, 1, 0, 0, 4_700_000, 3_640_000],
    ])
    // 달마다 시작 잔액 + 청구 − 받은 돈 = 월말 잔액
    for (const f of flows) expect(f.startBalance + f.charges - f.transfer - f.card - f.ledger).toBe(f.endBalance)
  })

  it("counts from the account statement when a month row has only its closing balance", () => {
    const snapshot = makePartnerSettlementSnapshot()
    const expected = buildMonthFlows(snapshot)
    const bare = { ...snapshot, months: snapshot.months.map((m) => ({ month: m.month, endBalance: m.endBalance })) }

    expect(buildMonthFlows(bare)).toEqual(expected)
  })

  it("puts statement lines dated before the first month into the first month", () => {
    const [march, april] = buildMonthFlows(makePartnerSettlementSnapshot())

    expect(march.entries.transfer.map((e) => e.dateLabel)).toEqual(["2/27"])
    expect(march.entries.charge.map((e) => e.dateLabel)).toEqual(["3/3", "3/12"])
    expect(april.entries.transfer.map((e) => e.dateLabel)).toEqual(["4/20"])
  })
})
