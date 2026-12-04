// 주차 Forecast 보드 모델(렌즈 "board") — 순수 함수만. 화면은 ledger/ForecastBoard.tsx, 콕핏 "이번 주 확인"도 같은 모델을
// 읽는다(ledger/cockpit-logic.ts). ForecastBoard.tsx 에서 옮겼다(2026-12-04) — 콕핏 논리가 보드 화면 컴포넌트를
// 끌어오지 않게(지연 로드 청크 분리 유지). ForecastBoard.tsx 가 같은 이름으로 다시 내보낸다.
//
// REV 행을 "선택월 × 주차(W1~W5)" 칸반으로 재배열한다. 데이터 산식은 매트릭스와 동일한 shared 헬퍼(rowWeeklySplit·rowMonth*)만
// 쓴다 — 별도 집계 금지. 주차가 없는 행(월합계만)은 실주차와 섞지 않고 전용 칼럼으로 분리한다(추정 배치와 구분).

import type { ConfidenceKey } from "@/lib/branch/confidence-tokens"
import { isZeroLedgerBucket } from "@/lib/branch/computations/revenue-core"
import { weekCellConfidences } from "./ledger-sheet-logic"
import {
  FORECAST_WEEK_RANGE_LABELS,
  mergedWeeklyFromMetadata,
  rowProductCategory,
  rowWeeklySplit,
  weeklyConfidenceFromMetadata,
  type LedgerRevenueRow,
  type RevProductCategory,
} from "./shared"
import { rowMonthBucket } from "./workbench-shared"

// 칼럼당 기본 노출 카드 수 — 초과분은 칼럼별 "더 보기"로 펼친다(숨김이 아니라 접힘, 건수 명시).
export const FORECAST_BOARD_COLUMN_CAP = 30

export interface ForecastBoardCard {
  rowId: string
  customer: string
  productCategory: Exclude<RevProductCategory, "all">
  amount: number
  confidence: ConfidenceKey
  /** 월 금액 중 확정 비율(0~1) — 부분 확정 카드의 하단 마이크로 바용. */
  confirmedRatio: number
  highRatio: number
  /** 주차 명시 입력이 아니라 firstPayment 일자로 추정 배치된 카드. */
  inferred: boolean
  /** 장부 입력(적용 초안) 파생 행. */
  draft: boolean
  /** 카드가 놓인 주차(0~4). 월합계만 칼럼이면 null. */
  week: number | null
  /** 담당 매니저 · 팀 — 보드 카드의 담당자 표시, 콕핏 이번 주 확인 줄의 메타. */
  manager: string | null
  team: string | null
  /** 시트 행 번호('2. 매출' 탭) — 없으면(장부에만 있는 새 행) null. */
  sheetRow: number | null
  /** 카드 확도가 그 주차 칸의 상태(적용 초안의 주차별 확도 · 시트 칸 글자색)에서 왔는가 — 아니면 그 달 전체 톤. */
  weekExact: boolean
}

export interface ForecastBoardColumn {
  id: "w1" | "w2" | "w3" | "w4" | "w5" | "month-only"
  label: string
  subLabel: string
  total: number
  cards: ForecastBoardCard[]
}

export interface ForecastBoardModel {
  columns: ForecastBoardColumn[]
  monthTotal: number
  monthConfirmed: number
  monthHighConfidence: number
  monthOpen: number
  dealCount: number
}

// 확도 톤 판정 — 매트릭스 셀과 동일한 rowMonth* 산식 기반. 전액 확정(¥1 오차 허용)=확정,
// 고확도 금액 보유=고확도, 나머지=예정. 부분 확정은 톤을 올리지 않고 ratio로만 표기한다
// (부분을 '확정'으로 승격하면 셀 합산 인플레와 같은 착시를 만든다).
function cardConfidence(amount: number, confirmed: number, high: number): ConfidenceKey {
  if (confirmed >= amount - 1) return "confirmed"
  if (high > 0) return "high-confidence"
  return "expected"
}

// 머리 합계는 장부 매출 한 정의(D1·D2) — 버킷을 부호 그대로 더한다(환불 달은 빠지고, 네 값이 모두 0 인 행만 건너뛴다).
// 칸반 카드·칼럼은 양수 달만(환불 카드는 없다). today: 확도를 읽는 날(KST, 생략 = 오늘).
export function buildForecastBoardModel(rows: LedgerRevenueRow[], month: string, today?: string): ForecastBoardModel {
  const columns: ForecastBoardColumn[] = [
    ...([0, 1, 2, 3, 4] as const).map((index) => ({
      id: `w${index + 1}` as ForecastBoardColumn["id"],
      label: `W${index + 1}`,
      subLabel: FORECAST_WEEK_RANGE_LABELS[index],
      total: 0,
      cards: [] as ForecastBoardCard[],
    })),
    { id: "month-only", label: "월합계만", subLabel: "주차 미배정", total: 0, cards: [] },
  ]

  let monthTotal = 0
  let monthConfirmed = 0
  let monthHighConfidence = 0
  let monthOpen = 0
  let dealCount = 0

  for (const row of rows) {
    const bucket = rowMonthBucket(row, month, today)
    if (isZeroLedgerBucket(bucket)) continue
    monthTotal += bucket.total
    monthConfirmed += bucket.confirmed
    monthHighConfidence += bucket.high
    monthOpen += bucket.open
    dealCount += 1
    // 칸반은 양수 달만 — 환불(음수) 달·상계로 0 이 된 달은 머리 합계에만 든다.
    if (bucket.total <= 0) continue
    const amount = bucket.total
    const confirmed = bucket.confirmed
    const high = bucket.high

    const base = {
      rowId: row.id,
      customer: row.customer,
      productCategory: rowProductCategory(row),
      confidence: cardConfidence(amount, confirmed, high),
      confirmedRatio: amount > 0 ? Math.min(confirmed / amount, 1) : 0,
      highRatio: amount > 0 ? Math.min(high / amount, Math.max(1 - confirmed / amount, 0)) : 0,
      draft: row.ledgerOrigin === "draft",
      manager: row.manager ?? null,
      team: row.team ?? null,
      sheetRow: row.sheetRow ?? null,
      weekExact: false,
    }

    const split = rowWeeklySplit(row, month)
    if (split.source === "explicit" || split.source === "inferred") {
      // 라운드 3(P1) — 주차별 확도 exact: 초안 파생 행이 유효한 weekly+weeklyConfidence를 가지면
      // 카드 확도를 월 확도(cardConfidence) 대신 그 주차 슬롯의 상태로 직접 칠한다 —
      // appliedDraftConfidenceMaps의 exact 합·buildRevWeekProjection exact 버킷과 동일 판정.
      // draftMonth 가드: metadata.weekly는 초안의 그 달 전용. 그 외(시트 행·기존 초안)는 현행 유지.
      const exactStates =
        base.draft && row.draftMonth === month && split.source === "explicit" && mergedWeeklyFromMetadata(row.draftMetadata) != null
          ? weeklyConfidenceFromMetadata(row.draftMetadata)
          : null
      // 시트 행의 주차 칸 글자색(weeklyColors) — 건별 시트가 칸을 칠하는 정본 헬퍼(weekCellConfidences)를 그대로 쓴다.
      // 글자색이 있는 주차 명시 행만(없으면 그 달 전체 톤 — 예전과 같다). 빨강 칸도 그 달 확정 금액이 남아 있을 때만 확정이다.
      const sheetStates =
        !exactStates && split.source === "explicit" && row.weeklyColors?.[month]
          ? weekCellConfidences(row, month, split.weeks, bucket)
          : null
      split.weeks.forEach((value, index) => {
        if (value <= 0) return
        columns[index].total += value
        const slotState = exactStates?.[index] ?? sheetStates?.[index] ?? null
        if (slotState) {
          // 주차 슬롯은 통째로 한 상태라 부분 확정 ratio 표기가 성립하지 않는다 — 1/0으로 고정해
          // 카드 하단 마이크로 바(partial)가 뜨지 않게 한다.
          columns[index].cards.push({
            ...base,
            amount: value,
            inferred: false,
            week: index,
            weekExact: true,
            confidence: slotState,
            confirmedRatio: slotState === "confirmed" ? 1 : 0,
            highRatio: slotState === "high-confidence" ? 1 : 0,
          })
          return
        }
        columns[index].cards.push({ ...base, amount: value, inferred: split.source === "inferred", week: index })
      })
      continue
    }
    // month-only(또는 금액만 있는 empty 변형)는 실주차와 섞지 않는다.
    columns[5].total += amount
    columns[5].cards.push({ ...base, amount, inferred: false, week: null })
  }

  for (const column of columns) {
    column.cards.sort((a, b) => b.amount - a.amount || a.customer.localeCompare(b.customer, "ko"))
  }

  return {
    columns,
    monthTotal,
    monthConfirmed,
    monthHighConfidence,
    // 자르지 않는다 — 확정 + 고확도 + 예정 = 합계가 늘 성립한다(버킷 불변식).
    monthOpen,
    dealCount,
  }
}

/** 칼럼의 확정 · 고확도 몫(카드 금액 × 비율) — 칼럼 머리의 "확정 n% · m건"과 미니 스택 바. 새 산식 없이 카드 값을 더한다. */
export function forecastColumnShares(column: Pick<ForecastBoardColumn, "cards">): { total: number; confirmed: number; high: number } {
  let total = 0
  let confirmed = 0
  let high = 0
  for (const card of column.cards) {
    total += card.amount
    confirmed += card.amount * card.confirmedRatio
    high += card.amount * card.highRatio
  }
  return { total, confirmed, high }
}
