import type { PartnerSettlementSnapshot } from "@/lib/partner-settlement"

// 합성 정산 스냅샷 — 실제 고객·금액이 아니다. 쿼드러닝 계정 보드 테스트가 함께 쓴다.
// 일부러 넣은 모양: 정산 기간(3~6월) 전에 먼저 들어온 입금 1건, 카드 + 이체가 섞인 건, 장부 기준 입금 1건,
// NEO 에만 있는 금액 1건, 쿼드로 보낸 돈 1건.
//
//   청구 31,940,000 − 이체 10,600,000 − 카드 13,000,000 − 장부 기준 4,700,000 = 잔액 3,640,000

export function makePartnerSettlementSnapshot(): PartnerSettlementSnapshot {
  return {
    generatedAt: "2026-06-30T10:00+09:00",
    partner: "테스트 총판",
    krwPerCny: 200,
    rule: { item: "보드 1세트", market: 6_000_000, supply: 4_800_000, margin: 1_200_000 },
    sources: [
      { key: "sheet", name: "정산시트", detail: "합성 데이터 · 3~6월 탭" },
      { key: "bank", name: "통장", detail: "합성 데이터 · 총판 명의 거래" },
    ],
    totals: {
      supply: 31_940_000,
      transfer: 10_600_000,
      card: 13_000_000,
      ledgerPaid: 4_700_000,
      transferCount: 3,
      cardCount: 2,
      ledgerCount: 1,
      receiptCount: 6,
      bankMatched: 3,
      unallocated: 0,
      outflow: 1_500_000,
      due: 4_040_000,
      credit: 400_000,
      neoOnly: 840_000,
      counts: { due: 2, credit: 1, unverified: 1, settled: 2 },
      balance: 3_640_000,
      low: 2_800_000,
      high: 5_140_000,
    },
    deals: [
      { id: "d1", customer: "가람학원", owner: "담당 갑", installDate: "3/3", supply: 4_800_000, card: 0, transfer: 4_800_000, ledgerPaid: 0, paid: 4_800_000, diff: 0, route: "partner", status: "settled", note: "2/27 이체로 끝." },
      { id: "d2", customer: "나래수학", owner: "담당 을", installDate: "3/12", supply: 9_600_000, card: 10_000_000, transfer: 0, ledgerPaid: 0, paid: 10_000_000, diff: -400_000, route: "card", status: "credit", note: "카드 1,000만 − 공급가 960만 = 총판 몫 40만 보유." },
      { id: "d3", customer: "다온영어", owner: "담당 갑", installDate: "4/5", supply: 6_200_000, card: 0, transfer: 3_000_000, ledgerPaid: 0, paid: 3_000_000, diff: 3_200_000, route: "partner", status: "due", note: "4/20 이체 300만. 320만 부족." },
      { id: "d4", customer: "라온과학", owner: "담당 병", installDate: "5/8", supply: 5_800_000, card: 3_000_000, transfer: 2_800_000, ledgerPaid: 0, paid: 5_800_000, diff: 0, route: "mixed", status: "settled", note: "카드 300만 + 이체 280만 = 공급가." },
      { id: "d5", customer: "마루국어", owner: "담당 을", installDate: "5/25", supply: 840_000, card: 0, transfer: 0, ledgerPaid: 0, paid: 0, diff: 840_000, route: "partner", status: "due", note: "이체·카드 어디에도 없음." },
      { id: "d6", customer: "바른학원", owner: "담당 병", installDate: "6/2", supply: 4_700_000, card: 0, transfer: 0, ledgerPaid: 4_700_000, paid: 4_700_000, diff: 0, route: "partner", status: "unverified", note: "입금 근거가 장부뿐." },
    ],
    receipts: [
      { id: "r1", dateLabel: "2/27", kind: "transfer", amount: 4_800_000, label: "가람", deal: "d1", customer: "가람학원", evidence: "정산시트 이체 목록", bank: { at: "2026-02-27 15:38", amount: 4_800_000, source: "통장 · 총판 명의" } },
      { id: "r2", dateLabel: "3/28", kind: "card", amount: 10_000_000, label: "나래수학", deal: "d2", customer: "나래수학", evidence: "정산시트 카드", bank: null },
      { id: "r3", dateLabel: "4/20", kind: "transfer", amount: 3_000_000, label: "다온", deal: "d3", customer: "다온영어", evidence: "정산시트 이체 목록", bank: { at: "2026-04-20 09:12", amount: 3_000_000, source: "통장 · 총판 명의" } },
      { id: "r4", dateLabel: "5/9", kind: "card", amount: 3_000_000, label: "라온과학", deal: "d4", customer: "라온과학", evidence: "정산시트 카드", bank: null },
      { id: "r5", dateLabel: "5/21", kind: "transfer", amount: 2_800_000, label: "라온", deal: "d4", customer: "라온과학", evidence: "정산시트 이체 목록", bank: { at: "2026-05-21 18:40", amount: 2_800_000, source: "통장 · 총판 명의" } },
      { id: "r6", dateLabel: "6/15", kind: "ledger", amount: 4_700_000, label: "바른학원", deal: "d6", customer: "바른학원", evidence: "매출장부", bank: null },
    ],
    neoOnly: [{ customer: "마루국어", amount: 840_000, channel: "신한", ref: "O-TEST-0001", collected: "2026-05-30", receipt: null, receiptLabel: null }],
    neoSameTransfer: [{ customer: "다온영어", amount: 6_200_000, channel: "신한", ref: "O-TEST-0002", collected: "2026-04-20", receipt: "r3", receiptLabel: "4/20" }],
    statement: [
      { date: "2026-02-27", dateLabel: "2/27", type: "transfer", label: "가람학원", detail: "가람", amount: -4_800_000, balance: -4_800_000, deal: "d1", evidence: "정산시트 이체 목록" },
      { date: "2026-03-03", dateLabel: "3/3", type: "charge", label: "가람학원", detail: "보드 1세트", amount: 4_800_000, balance: 0, deal: "d1", evidence: "정산시트 청구" },
      { date: "2026-03-12", dateLabel: "3/12", type: "charge", label: "나래수학", detail: "보드 2세트", amount: 9_600_000, balance: 9_600_000, deal: "d2", evidence: "정산시트 청구" },
      { date: "2026-03-28", dateLabel: "3/28", type: "card", label: "나래수학", detail: "나래수학", amount: -10_000_000, balance: -400_000, deal: "d2", evidence: "정산시트 카드" },
      { date: "2026-04-05", dateLabel: "4/5", type: "charge", label: "다온영어", detail: "보드 1세트 + 카메라", amount: 6_200_000, balance: 5_800_000, deal: "d3", evidence: "정산시트 청구" },
      { date: "2026-04-20", dateLabel: "4/20", type: "transfer", label: "다온영어", detail: "다온", amount: -3_000_000, balance: 2_800_000, deal: "d3", evidence: "정산시트 이체 목록" },
      { date: "2026-05-08", dateLabel: "5/8", type: "charge", label: "라온과학", detail: "보드 1세트", amount: 5_800_000, balance: 8_600_000, deal: "d4", evidence: "정산시트 청구" },
      { date: "2026-05-09", dateLabel: "5/9", type: "card", label: "라온과학", detail: "라온과학", amount: -3_000_000, balance: 5_600_000, deal: "d4", evidence: "정산시트 카드" },
      { date: "2026-05-21", dateLabel: "5/21", type: "transfer", label: "라온과학", detail: "라온", amount: -2_800_000, balance: 2_800_000, deal: "d4", evidence: "정산시트 이체 목록" },
      { date: "2026-05-25", dateLabel: "5/25", type: "charge", label: "마루국어", detail: "카메라 1대", amount: 840_000, balance: 3_640_000, deal: "d5", evidence: "정산시트 청구" },
      { date: "2026-06-02", dateLabel: "6/2", type: "charge", label: "바른학원", detail: "보드 1대", amount: 4_700_000, balance: 8_340_000, deal: "d6", evidence: "정산시트 청구" },
      { date: "2026-06-15", dateLabel: "6/15", type: "ledger", label: "바른학원", detail: "바른학원", amount: -4_700_000, balance: 3_640_000, deal: "d6", evidence: "매출장부" },
    ],
    months: [
      { month: "3월", charges: 14_400_000, chargeCount: 2, transfer: 4_800_000, card: 10_000_000, ledger: 0, endBalance: -400_000 },
      { month: "4월", charges: 6_200_000, chargeCount: 1, transfer: 3_000_000, card: 0, ledger: 0, endBalance: 2_800_000 },
      { month: "5월", charges: 6_640_000, chargeCount: 2, transfer: 2_800_000, card: 3_000_000, ledger: 0, endBalance: 3_640_000 },
      { month: "6월", charges: 4_700_000, chargeCount: 1, transfer: 0, card: 0, ledger: 4_700_000, endBalance: 3_640_000 },
    ],
    issues: [
      { id: "i1", severity: "high", kind: "카드 대조", title: "고객 카드 2건은 카드 내역과 맞춰 보기 전", amount: 13_000_000, deals: ["d2", "d4"], detail: "정산시트에 적힌 금액이다.", effect: "금액이 다르면 그만큼 잔액이 바뀜", action: "카드 결제 내역을 받아 건별로 대조" },
      { id: "i2", severity: "mid", kind: "매출 보고", title: "마루국어: 매출 보고 없음", amount: 840_000, deals: ["d5"], detail: "정산시트에만 있다.", effect: "잔액에는 영향 없음", action: "매출 보고 등록" },
    ],
    resolved: [{ title: "이체 3건은 날짜와 금액이 통장과 같음", amount: 10_600_000, detail: "2/27 · 4/20 · 5/21." }],
    backlog: [{ title: "7월 설치 2세트", amount: 9_600_000, rows: [101, 102], detail: "다음 정산에 청구로 추가." }],
    outflows: [{ at: "2026-06-10 14:20", amount: 1_500_000, memo: "테스트 출금", label: null }],
    outflowNote: "",
    preAugust: [{ at: "2026-02-10 10:05", amount: 2_000_000 }],
    priceTable: [
      {
        product: "보드",
        tiers: [
          { qty: "2~10", supply: 4_700_000, market: 5_800_000 },
          { qty: "1", supply: 4_800_000, market: 6_000_000 },
        ],
      },
    ],
    priceNote: "합성 가격표.",
  }
}
