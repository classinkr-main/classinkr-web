import { describe, expect, it } from "vitest"

import { FY2026_CHANNEL_SUPPLY_PRICE_RULES, buildDistributorLinesFromQuote } from "@/lib/distributor-settlements"
import { findSupplyTierMismatch } from "@/lib/hardware-market-price-tiers"

// 2026-12-01 제보: T1 카메라 1대 견적에 고객 단가 1,000,000원(11~20대 시장가 — 누적 구간가 추천 적용)인데
// 총판 공급가는 1대 구간 840,000원으로 잡혔다. 정책표 짝은 1,000,000 ↔ 800,000.

const cameraLine = (unitPrice: number, quantity = 1) => ({
  sortOrder: 1,
  lineNumber: 1,
  itemType: "hardware" as const,
  itemCode: "camera-t1",
  itemName: "T1 카메라",
  quantity,
  unitPrice,
})

describe("총판 공급가 구간 — 누적 대수", () => {
  it("이전 구매가 없으면 줄 수량 구간(1대 → 840,000원)", () => {
    const [line] = buildDistributorLinesFromQuote([cameraLine(1_200_000)], { rules: FY2026_CHANNEL_SUPPLY_PRICE_RULES })
    expect(line.unitPrice).toBe(840_000)
  })

  it("이전 10대 + 이번 1대 = 11대 → 11~20대 구간 공급가 800,000원(고객 누적 구간가 추천과 같은 기준)", () => {
    const [line] = buildDistributorLinesFromQuote([cameraLine(1_000_000)], {
      rules: FY2026_CHANNEL_SUPPLY_PRICE_RULES,
      priorUnitsByItemCode: { "camera-t1": 10 },
    })
    expect(line.unitPrice).toBe(800_000)
    expect(line.quantity).toBe(1)
  })

  it("다른 품목의 이전 구매는 영향이 없다", () => {
    const [line] = buildDistributorLinesFromQuote([cameraLine(1_200_000)], {
      rules: FY2026_CHANNEL_SUPPLY_PRICE_RULES,
      priorUnitsByItemCode: { "board-86": 30 },
    })
    expect(line.unitPrice).toBe(840_000)
  })
})

describe("고객 단가 ↔ 공급가 구간 불일치 경고", () => {
  it("1대 견적에 고객 단가 1,000,000원, 공급가 840,000원 → 11~20대 구간 짝 800,000원을 알린다", () => {
    expect(
      findSupplyTierMismatch(
        { itemCode: "camera-t1", itemName: "T1 카메라", customerUnitPrice: 1_000_000, unitPrice: 840_000 },
        1,
        FY2026_CHANNEL_SUPPLY_PRICE_RULES
      )
    ).toMatchObject({ customerTierLabel: "11~20대", supplyTierLabel: "1대", pairedSupplyUnitPrice: 800_000 })
  })

  it("고객 단가가 정책표 1대 시장가(1,200,000원)면 경고하지 않는다", () => {
    expect(
      findSupplyTierMismatch(
        { itemCode: "camera-t1", itemName: "T1 카메라", customerUnitPrice: 1_200_000, unitPrice: 840_000 },
        1,
        FY2026_CHANNEL_SUPPLY_PRICE_RULES
      )
    ).toBeNull()
  })

  it("누적 대수로 공급가도 같은 구간이면 경고하지 않는다", () => {
    expect(
      findSupplyTierMismatch(
        { itemCode: "camera-t1", itemName: "T1 카메라", customerUnitPrice: 1_000_000, unitPrice: 800_000 },
        11,
        FY2026_CHANNEL_SUPPLY_PRICE_RULES
      )
    ).toBeNull()
  })

  it("전자칠판 86형 2대에 5,500,000원(11~20대 시장가) → 공급가 4,870,000원, 짝 4,670,000원", () => {
    expect(
      findSupplyTierMismatch(
        { itemCode: "board-86", itemName: '전자칠판 86"', customerUnitPrice: 5_500_000, unitPrice: 4_870_000 },
        2,
        FY2026_CHANNEL_SUPPLY_PRICE_RULES
      )
    ).toMatchObject({ customerTierLabel: "11~20대", pairedSupplyUnitPrice: 4_670_000 })
  })

  it("공급가를 이미 낮춰 둔 줄이나 정책표에 없는 품목은 경고하지 않는다", () => {
    expect(
      findSupplyTierMismatch(
        { itemCode: "camera-t1", itemName: "T1 카메라", customerUnitPrice: 1_000_000, unitPrice: 780_000 },
        1,
        FY2026_CHANNEL_SUPPLY_PRICE_RULES
      )
    ).toBeNull()
    expect(
      findSupplyTierMismatch(
        { itemCode: "wall-mount", itemName: "벽걸이", customerUnitPrice: 10_000, unitPrice: 50_000 },
        1,
        FY2026_CHANNEL_SUPPLY_PRICE_RULES
      )
    ).toBeNull()
  })
})
