import { describe, expect, it } from "vitest"

import { collectionReconcileMonths, computeCollectionReconcile, type CollectionReconInput } from "@/lib/crm/collection-reconcile"

// epoch ms(KST 정오) — 월 경계 시간대 실수가 나지 않게 한낮으로 둔다
const at = (day: string) => Date.parse(`${day}T03:00:00Z`)
const rev = (customer_name: string, payments: Record<string, number>, sheet_row = 1) => ({
  sheet_row,
  customer_name,
  manager: "Han",
  deal_type: "Direct",
  product_version: "Hardware",
  monthly_payments: payments,
  monthly_confirmed: payments, // 빨간 글자 = 확정
})
const account = (id: string, accountName: string) => ({ external_id: id, payload: { accountName } })
const sp = (id: string, accountId: string, day: string, amount: number) => ({
  external_id: id,
  payload: { Account__c: accountId, GetDate__c: at(day), amount_Collected__c: amount },
})

function input(overrides: Partial<CollectionReconInput>): CollectionReconInput {
  return { months: ["2026-08", "2026-09", "2026-10"], revDeals: [], accounts: [], shroffAccounts: [], salesPerformances: [], collections: [], aliases: [], ...overrides }
}

describe("computeCollectionReconcile", () => {
  it("이름이 같고 금액이 같으면 일치, 달만 다르면 월 차이로 나눈다", () => {
    const r = computeCollectionReconcile(
      input({
        revDeals: [rev("엔에스과학수학", { "2026-08": 117500 }), rev("과사람", { "2026-09": 1000 })],
        accounts: [account("1", "엔에스과학수학학원"), account("2", "과사람")],
        salesPerformances: [sp("a", "1", "2026-08-20", 5000), sp("b", "1", "2026-09-01", 112500), sp("c", "2", "2026-09-10", 1000)],
      })
    )
    expect(r.groups.find((g) => g.revNames[0] === "엔에스과학수학")?.class).toBe("month_shift")
    expect(r.groups.find((g) => g.revNames[0] === "과사람")?.class).toBe("match")
    expect(r.totals).toMatchObject({ rev: 118500, neo: 118500 })
  })

  it("장부 확정인데 NEO 계정에 실적이 없으면 미수 의심, 계정이 없으면 계정 없음", () => {
    const r = computeCollectionReconcile(
      input({
        revDeals: [rev("제이스칸", { "2026-10": 42600 }), rev("성남여고", { "2026-10": 10000 })],
        accounts: [account("1", "제이스칸학원")],
      })
    )
    expect(r.groups.map((g) => [g.revNames[0], g.class])).toEqual([
      ["제이스칸", "rev_no_neo"],
      ["성남여고", "rev_no_account"],
    ])
    expect(r.byClass.rev_no_neo).toMatchObject({ count: 1, diff: 42600 })
  })

  it("수기 연결(별칭)은 이름이 달라도 한 고객으로 묶고, 해제할 id 를 돌려준다", () => {
    const r = computeCollectionReconcile(
      input({
        revDeals: [rev("부천유튜엠", { "2026-08": 40460 })],
        accounts: [account("9", "부천유투엠")],
        salesPerformances: [sp("a", "9", "2026-08-25", 40460)],
        aliases: [{ id: "alias-1", alias: "부천유튜엠", normalizedAlias: "부천유튜엠", accountId: "9" }],
      })
    )
    expect(r.groups).toHaveLength(1)
    expect(r.groups[0]).toMatchObject({ class: "match", manualLinks: [{ aliasId: "alias-1", accountId: "9" }] })
  })

  it("장부만 남은 달과 NEO만 남은 달이 같은 금액으로 하나뿐이면 짝으로 추천한다", () => {
    const r = computeCollectionReconcile(
      input({
        revDeals: [rev("쿼드러닝", { "2026-08": 39634 }), rev("온라인", { "2026-08": 100 })],
        accounts: [account("5", "미크론학습관"), account("6", "다른학원")],
        salesPerformances: [sp("a", "5", "2026-08-30", 39633), sp("b", "6", "2026-08-30", 100)],
      })
    )
    expect(r.suggestions).toEqual([
      { revName: "쿼드러닝", accountId: "5", accountName: "미크론학습관", matches: [{ month: "2026-08", revAmount: 39634, neoAmount: 39633 }] },
    ])
  })

  it("回款 통화는 같은 계정 业绩과의 비율로 가려 위안으로 환산한다", () => {
    const col = (id: string, amount: number, day: string, status = 3) => ({
      external_id: id,
      payload: { orderAccountId__c: "1", Amount__c: amount, ActualTime__c: at(day), approvalStatus: status, name: `O-${id}` },
    })
    const r = computeCollectionReconcile(
      input({
        revDeals: [rev("윤유경플러스", { "2026-09": 90000, "2026-10": 15400 })],
        accounts: [account("1", "윤유경플러스")],
        salesPerformances: [sp("a", "1", "2026-09-23", 90000), sp("b", "1", "2026-10-07", 15400)],
        collections: [col("krw", 18_000_000, "2026-09-23"), col("usd", 2200, "2026-10-07"), col("draft", 5000, "2026-10-08", 0)],
      })
    )
    expect(r.groups[0]).toMatchObject({ collectionApprovedCny: 105400, collectionPendingCny: 5000 })
    expect(r.pendingManualCollections.map((c) => c.id)).toEqual(["draft"])
  })
})

describe("collectionReconcileMonths", () => {
  it("NEO 가 11/9 에 반영됐으면 4~10월", () => {
    expect(collectionReconcileMonths("2026-11-20", "2026-11-09")).toEqual(["2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10"])
  })
  it("4월 초처럼 완료된 달이 없으면 직전 회계연도 12개월", () => {
    const months = collectionReconcileMonths("2027-04-02", "2027-04-01")
    expect(months[0]).toBe("2026-04")
    expect(months).toHaveLength(12)
  })
})
