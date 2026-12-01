// R-31(막는 것) — 12/1 스냅샷 다시 읽기(임포트 캡처)가 뒤 주차의 빨간 환불을 두 번 저장하면 안 된다.
// 예: 12월 순액 500 = W1 +1,000 빨강(시작함) · W3 −500 빨강(12/15 시작, raw.pendingCells). 미러는 12/20 에 확정 500 인데
// 임포트는 캡처 때 확정을 순액 500 으로 잘라 두고 읽을 때 예정 칸 −500 을 또 더해 0 이 됐다. 두 경로는 늘 같아야 한다.
import { describe, expect, it, vi } from "vitest"

vi.mock("next/cache", () => ({ unstable_cache: (fn: unknown) => fn, revalidateTag: vi.fn() }))

import { dealHasColorData, splitMonthConfidence } from "@/lib/branch/computations/rev-confirmed"
import type { BranchRevDeal } from "@/lib/repositories/branch-deals"
import { mapRevLineToDeal, type RevLineDbRow, type RevPeriodEntryDbRow } from "@/lib/repositories/sales-ledger-imports"
import { revImportEntriesForDeal } from "@/lib/repositories/sales-ledger-rev-import"

const DEC = "2026-12"

const deal = {
  id: "deal-1",
  sheet_row: 10,
  customer_name: "예시학원",
  monthly_payments: { [DEC]: 500 },
  monthly_red: { [DEC]: true },
  monthly_confirmed: { [DEC]: 1_000 },
  monthly_high_conf: {},
  raw: { pendingCells: { [DEC]: [{ week: 3, start: "2026-12-15", amount: -500 }] }, monthlyPending: { [DEC]: -500 } },
} as unknown as BranchRevDeal

function importedDeal(source: BranchRevDeal): BranchRevDeal {
  const line = {
    id: "line-1",
    source_row: source.sheet_row,
    source_record_key: "k",
    account_name: source.customer_name,
    raw: source.raw,
    created_at: "2026-12-01T00:00:00Z",
  } as unknown as RevLineDbRow
  const entries = revImportEntriesForDeal(source).map((entry) => ({
    rev_line_id: "line-1",
    period_month: entry.period_month,
    amount: entry.amount,
    confidence: entry.confidence,
    source_week: null,
  })) as unknown as RevPeriodEntryDbRow[]
  return mapRevLineToDeal(line, entries)
}

function confirmedOn(source: BranchRevDeal, today: string): number {
  return splitMonthConfidence(source, DEC, 500, dealHasColorData(source), today).confirmed
}

describe("revImportEntriesForDeal — 뒤 주차 빨간 환불(R-31)", () => {
  it.each(["2026-12-10", "2026-12-20"])("%s: 임포트와 미러의 확정이 같다", (today) => {
    const back = importedDeal(deal)
    expect(back.monthly_payments?.[DEC]).toBe(500)
    expect(confirmedOn(back, today)).toBe(confirmedOn(deal, today))
  })

  it("12/20 확정은 500 — 환불을 한 번만 뺀다", () => {
    expect(confirmedOn(deal, "2026-12-20")).toBe(500)
    expect(confirmedOn(importedDeal(deal), "2026-12-20")).toBe(500)
  })
})
