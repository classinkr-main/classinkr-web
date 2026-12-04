"use client"

// REV 매트릭스 순수 로직 분리(품질 감사 2026-09-10 — #2 번들 다이어트).
// ledger/RevMatrix.tsx(2,158줄)는 JSX 프레젠테이션(행/셀/팝오버/붙여넣기 다이얼로그)과 순수
// 좌표·잠금·pending·붙여넣기계획 로직 + useMatrixEditor 훅이 한 파일에 섞여 있었다. 기본 렌즈
// (REV)에서도 SalesLedgerWorkbench가 그 파일을 "정적" import(컴포넌트 5종 + 순수 함수 다수를
// 같은 import 문으로)해, 컴포넌트만 다시 next/dynamic으로 감싸도 이 로직들이 같은 모듈에 남아
// 있으면 정적 import 엣지가 그대로 남아 전체 파일이 결국 메인 청크에 딸려 들어간다 — 분리 자체가
// 무효화된다. 그래서 "JSX가 없는 것"(순수 함수·상수·타입 + useMatrixEditor — 훅은 JSX를 반환하지
// 않아 .ts로 옮겨도 무방하고, SalesLedgerWorkbench 최상위에서 무조건 호출되는 훅이라 애초에
// dynamic() 대상이 될 수 없다)을 전부 이 파일로 물리 이동했다. 로직 자체는 문자 그대로 무변경 —
// RevMatrix.tsx는 이 파일에서 다시 import해 자기 컴포넌트 내부에서 그대로 쓰고, 기존 표면 유지를
// 위해 재수출도 한다. 회귀 테스트(tests/branch/rail-lock-precheck 등)는 SalesLedgerWorkbench의
// 재수출 경로로 import하므로 이 물리 이동만으로는 영향받지 않는다(직접 실행 검증, 소스 스캔 아님).

import { useCallback, useEffect, useMemo, useRef, useState } from "react"

import { normalizedAccountKey } from "@/lib/branch/account-key"
import { resolveRevReadDate } from "@/lib/branch/computations/rev-confirmed"
import { ledgerMonthBucket } from "@/lib/branch/computations/revenue-core"
import { weekIndexFromToken } from "@/lib/branch/ledger-draft-metadata"

import { confidenceFromShortcut } from "./confidence-shortcuts"
import { directMonthLock, monthHasRedWeek, redWeekMask } from "./ledger-direct-locks"
// 라운드 4 P1-5 — buildPasteNewRowInputs가 만드는 초안의 타입. 이 파일은 순수 로직만 담아
// useLedgerDraftQueue(훅)를 값으로 import하지 않으므로 type-only만 가져온다(순환 없음 —
// useLedgerDraftQueue.ts는 rev-matrix-logic을 import하지 않는다).
import type { LedgerDraftInput } from "./useLedgerDraftQueue"

import {
  draftConfidenceFromMetadata,
  foldWeeksIntoMonth,
  isDraftConfidence,
  ledgerMonthWeekCount,
  mapNumberValue,
  mergedWeeklyFromMetadata,
  metadataString,
  rowMonthAmount,
  rowMonthHasRefund,
  rowProductCategory,
  rowWeeklySplit,
  weeklyConfidenceFromMetadata,
  type DraftConfidence,
  type DraftKind,
  type LedgerDraft,
  type LedgerRevenueRow,
  type RevMonthlyBucket,
  type RevProductCategory,
} from "./shared"

// 매트릭스 1개 열(회계월) = 필터 반영 그랜드토탈 + 해당 월 목표(DSH 시리즈, 없으면 null).
export interface RevMatrixColumn extends RevMonthlyBucket {
  month: string
  label: string
  current: boolean
  goal: number | null
}

// 다중월 밀도 매트릭스 열 폭(px). 해당 월과 다음 달 주차를 넓게(W1~W5 66px, 월계 84px) 배치하여 바로 연간 합계가 보이고 2달 뒤부터 스크롤되도록 맞춤.
export const MATRIX_CUSTOMER_W = 200
export const MATRIX_PRODUCT_W = 56
export const MATRIX_MONTH_W = 84
export const MATRIX_WEEK_W = 66
export const MATRIX_ANNUAL_W = 108

// 매트릭스 행 밀도(표시만 — 셀 폭·편집 로직 불변). localStorage에 저장해 재방문 시 복원.
export type MatrixDensity = "condensed" | "regular" | "relaxed"
export const MATRIX_DENSITY_STORAGE_KEY = "classin:rev-matrix-density"
export const MATRIX_DENSITY_OPTIONS: Array<{ id: MatrixDensity; label: string; title: string }> = [
  { id: "condensed", label: "좁게", title: "행 높이를 좁혀 더 많은 행을 한 화면에 봅니다" },
  { id: "regular", label: "보통", title: "기본 행 높이" },
  { id: "relaxed", label: "넓게", title: "행 높이를 넓혀 여유 있게 봅니다" },
]
export function isMatrixDensity(value: unknown): value is MatrixDensity {
  return value === "condensed" || value === "regular" || value === "relaxed"
}

// 셀 좌표 = 행 id + 회계월. 편집가능 셀 순회(방향키/Tab)의 단위.
export interface MatrixCellCoord {
  rowId: string
  month: string
  week?: number // 0~4 = 확장된 월의 w1~w5 주차 칸. 없으면 월 요약 셀.
}

// 셀 좌표 → 안정 키. 월 셀은 `rowId::month`(Phase 2와 동일), 주차 셀은 `rowId::month::wN`.
// 월 셀 키를 그대로 유지해 기존 순회/pending 매칭 회귀를 막는다.
export function matrixCoordKey(coord: MatrixCellCoord): string {
  return coord.week == null ? `${coord.rowId}::${coord.month}` : `${coord.rowId}::${coord.month}::w${coord.week + 1}`
}

// 두 좌표가 같은 세로 열(같은 월·같은 주차)인지 — 아래/위 이동·fill-down 소스 판정용.
function matrixSameColumn(a: MatrixCellCoord, b: MatrixCellCoord): boolean {
  return a.month === b.month && (a.week ?? -1) === (b.week ?? -1)
}

// 이 행의 칸을 고치면 어떤 초안이 되는가 — 원천 딜이 있는 행(시트 행·수정 초안 파생 행)은 그 딜의 수정(edit-row),
// 원천 딜이 없는 행(신규 초안 파생 행)은 신규(new-row). buildCellDraftInput 과 같은 판정의 단일 소스.
export function rowCommitKind(row: Pick<LedgerRevenueRow, "sourceDealId" | "ledgerOrigin" | "id">): DraftKind {
  return (row.sourceDealId ?? (row.ledgerOrigin === "sheet" ? row.id : undefined)) ? "edit-row" : "new-row"
}

// 대기 초안이 이 종류 커밋의 "편집 대상"이 될 수 있는가. 신규 초안은 고객명으로 기존 시트 행 칸에도 걸리지만
// 적용되면 별도 행으로 더해지는 값이다 — 기존 딜 칸 재편집(수정 초안)이 그 신규 초안을 PATCH 하면 신규가 수정으로
// 바뀌거나 금액이 섞인다. kind 가 없는 요약(과거 호출부·테스트)은 수정으로 본다.
export function pendingMatchesKind(pending: Pick<MatrixPendingDraft, "kind">, kind: DraftKind): boolean {
  return kind === "new-row" ? pending.kind === "new-row" : pending.kind !== "new-row"
}

// 좌표 → 그 셀에 걸린 미검수 초안(있으면). 주차 좌표면 주차 키 우선, 없으면 월 키로 폴백
// (월 단위로만 걸린 초안도 주차 칸 재편집 시 "이미 이 달에 초안이 있다"는 신호로 쓴다).
// matrixCellValue(재편집 시작값)·matrixCellConfidence·onCommitCell(PATCH-vs-POST 타겟)이 공유.
// kind 를 주면 그 종류 커밋의 편집 대상이 될 수 있는 초안만 돌려준다(pendingMatchesKind) — 값·확도·저장 대상
// 판정은 항상 kind 를 준다. 표시(점)만 쓰는 호출부는 kind 없이 어떤 초안이든 받는다.
export function lookupMatrixPending(
  pendingByCell: Map<string, MatrixPendingDraft>,
  coord: MatrixCellCoord,
  kind?: DraftKind,
): MatrixPendingDraft | null {
  const accept = (pending: MatrixPendingDraft | undefined) =>
    pending && (!kind || pendingMatchesKind(pending, kind)) ? pending : null
  const weekKey = coord.week != null ? matrixCoordKey(coord) : null
  return (weekKey ? accept(pendingByCell.get(weekKey)) : null) ?? accept(pendingByCell.get(matrixCoordKey({ rowId: coord.rowId, month: coord.month }))) ?? null
}

// weekIndexFromToken(metadata.week "w1".."w5" → 0~4) · weeklyPaymentsFromDraftMetadata(적용 초안 행의 주차 맵)는
// 장부 오버레이와 함께 lib/branch/ledger-draft-metadata.ts 로 옮겼다(2026-11-25). 같은 이름으로 다시 내보낸다.
export { weekIndexFromToken, weeklyPaymentsFromDraftMetadata } from "@/lib/branch/ledger-draft-metadata"

// 셀에 걸린 미검수(draft|checked) 초안 요약. 낙관적 앰버 표시·툴팁용 + 재편집/커밋 타겟 판정용.
// id: PATCH 타겟(같은 셀 재편집 시 새 초안 대신 이 초안을 갱신). weekly: 주차 병합 배열(metadata.weekly) —
// 있으면 주차별 금액 조회에 쓴다(없으면 amount가 곧 그 셀 금액, 주차 단일대체 규약과 동일).
export interface MatrixPendingDraft {
  id: string
  /** 초안 종류 — 신규(new-row)는 기존 행 칸에 이름으로 걸려도 그 칸의 편집 대상이 아니다(pendingMatchesKind).
      없으면(과거 호출부) 수정으로 본다. */
  kind?: DraftKind
  amount: number
  confidence: DraftConfidence
  weekly: number[] | null
  /** 주차별 확도(metadata.weeklyConfidence, 라운드 3 P1) — 주차 셀 팝오버 기본값이 슬롯 상태를
      우선하도록 pending 요약에 동봉한다. 없으면 null(초안 단위 confidence 폴백). */
  weeklyConfidence: (DraftConfidence | null)[] | null
  /** REV 시트 쓰기(ADR-011) — 이 초안에서 사용자가 확도를 직접 골랐는지(metadata.confidenceTouched). 같은 칸을 다시
      고쳐 PATCH 할 때 앞서 고른 확도 표시를 잃지 않게 동봉한다. 없으면 false. */
  confidenceTouched?: boolean
  /** 주차별 확도 직접 선택 표시(metadata.weeklyConfidenceTouched, 5칸). 없으면 null. */
  weeklyConfidenceTouched?: boolean[] | null
  /** 초안이 가리킨 주차(metadata.week "w1".."w5" → 0~4). 월 칸 초안·주차 병합 초안("month")이면 null. 주차 병합이 없는
      한 주차 초안의 금액이 어느 칸 것인지 — 같은 달 다른 주차를 이어 고칠 때 그 칸 값을 지키는 데 쓴다(mergeWeekCellCommit). */
  week?: number | null
}

/** metadata.weeklyConfidenceTouched(5칸 불리언) — 모양이 틀리면 null. */
export function weeklyConfidenceTouchedFromMetadata(metadata: Record<string, unknown> | null | undefined): boolean[] | null {
  const raw = metadata?.weeklyConfidenceTouched
  if (!Array.isArray(raw) || raw.length !== 5 || !raw.every((value) => typeof value === "boolean")) return null
  return raw as boolean[]
}

/**
 * 셀 커밋 초안의 확도 선택 표시(REV 시트 쓰기, ADR-011 — metadata.confidenceTouched·weeklyConfidenceTouched).
 * 서버는 값 있는 시트 칸의 글자색을 이 표시가 있을 때만 쓴다. 그래서
 *  - picked(호출부의 "명시 선택": 팝오버 확도·E/H/C·편집 바·붙여넣기 확도 고르기)가 아니면 고른 것이 아니다 —
 *    팝오버 기본값은 그 달 우세 확도라 시작 전 빨강 주차를 '예정'으로, 주차 칸에도 달 전체 확도를 보인다.
 *  - 골랐어도 화면이 보이던 확도(shownConfidence)와 같으면 바뀐 것이 없다.
 *  - 같은 칸 대기 초안(pending)이 앞서 고른 표시는 이어 받는다(그 초안을 PATCH 하면서 선택을 지우지 않는다).
 *  - 주차 병합(mergedWeekly)이면 주차별 5칸: 편집한 주차만 이번 선택, 나머지는 대기 초안의 표시. 금액 0 주차는 false.
 */
export function cellDraftConfidenceTouched(input: {
  picked: boolean
  confidence: DraftConfidence
  shownConfidence: DraftConfidence
  pending: Pick<MatrixPendingDraft, "confidenceTouched" | "weeklyConfidenceTouched"> | null | undefined
  week?: number
  mergedWeekly: number[] | null
}): { confidenceTouched: boolean; weeklyConfidenceTouched: boolean[] | null } {
  const pickedNow = input.picked && input.confidence !== input.shownConfidence
  if (!input.mergedWeekly || input.week == null) {
    return { confidenceTouched: pickedNow || input.pending?.confidenceTouched === true, weeklyConfidenceTouched: null }
  }
  const earlier = input.pending?.weeklyConfidenceTouched ?? null
  const weeklyConfidenceTouched = input.mergedWeekly.map((value, index) => {
    if (!(value > 0)) return false
    const before = earlier?.[index] === true
    return index === input.week ? pickedNow || before : before
  })
  return { confidenceTouched: weeklyConfidenceTouched.some(Boolean), weeklyConfidenceTouched }
}

// pending 요약에서 좌표(coord) 기준 실제 셀 금액을 뽑는다. 주차 좌표 + weekly 병합 배열이 있으면
// 그 주차 값, 아니면(월 좌표거나 병합 배열이 없는 단일대체 케이스) summary.amount 그대로.
export function pendingCellAmount(pending: MatrixPendingDraft, week?: number): number {
  if (week != null && pending.weekly) return pending.weekly[week] ?? 0
  return pending.amount
}

// 입력 레일 저장 시 이중계상 회피 대상 판정(품질 웨이브 3, 항목 3) — 매트릭스 셀 재편집(onCommitCell)과
// 동일한 lookupMatrixPending 판정을, 레일 폼이 다루는 좌표(딜 행 rowId + 타겟 월/주차)에 그대로 적용한다.
// 있으면 saveDraft가 새 POST(createDraft) 대신 이 초안을 PATCH(updateDraft)로 갱신해 같은 셀에
// 열린 초안이 중복 생성되는 것을 막는다 — 두 초안이 모두 적용되면 같은 셀 매출이 이중 계상된다.
// excludeDraftId: 지금 편집 중인 초안 자신(재저장 시 자기 자신과의 "충돌"로 오탐하지 않게) —
// 신규 저장(saveDraft)에서는 항상 null.
// 기간이동(period-shift)처럼 타겟 월이 실제로 다르면 coord.month가 달라 매칭되지 않으므로,
// 같은 딜이라도 다른 달을 타겟하는 정당한 별건 초안까지 막지 않는다(차단이 아니라 타겟 재지정일 뿐).
export function railDedupTarget(
  pendingByCell: Map<string, MatrixPendingDraft>,
  rowId: string,
  month: string,
  weekToken: string | null | undefined,
  excludeDraftId: string | null,
  kind: DraftKind = "edit-row",
): MatrixPendingDraft | null {
  const weekIdx = weekIndexFromToken(weekToken)
  const coord: MatrixCellCoord = weekIdx == null ? { rowId, month } : { rowId, month, week: weekIdx }
  const pending = lookupMatrixPending(pendingByCell, coord, kind)
  if (!pending || pending.id === excludeDraftId) return null
  return pending
}

// 품질 웨이브 4 — 항목 2: new-row 저장 전, 같은 고객명·월 조합의 열린(draft|checked) 신규 초안이
// 이미 있는지 검사한다. edit-row의 railDedupTarget(같은 셀 감지 시 자동 PATCH 재지정)과 달리
// new-row는 아직 매트릭스에 대응 행이 없어 "같은 딜"인지 확정할 수 없다 — 그래서 저장을 막거나
// 재지정하지 않고 그대로 새로 저장한 뒤, 사용자가 판단하도록 경고만 낸다.
export function findOpenNewRowDuplicate(
  drafts: LedgerDraft[],
  customer: string,
  month: string,
): LedgerDraft | null {
  const normalizedCustomer = customer.trim().toLowerCase()
  if (!normalizedCustomer) return null
  return (
    drafts.find(
      (draft) =>
        draft.kind === "new-row" &&
        (draft.status === "draft" || draft.status === "checked") &&
        draft.month === month &&
        draft.customer.trim().toLowerCase() === normalizedCustomer,
    ) ?? null
  )
}

// 미검수(draft|checked) 초안 → 셀 낙관적 표시 + 재편집/커밋 타겟 판정 맵. drafts에서 파생(별도 버퍼 없음).
// 매칭: 초안 sourceDealId == 행 sourceDealId(또는 id) && 초안 month == 셀 month.
// 월 키(`rowId::month`)와 주차 키(`rowId::month::wN`)를 각각 채운다:
//   - 월 키: 그 달에 걸린 최신 초안(주차 초안 포함) → 접힌 월 셀 앰버 점 + 월 단위 재편집 타겟.
//   - 주차 키: metadata.week가 wN인 초안만 → 확장 주차 칸 앰버 점 + 그 주차 재편집 타겟.
// 같은 키에 여러 초안이 있으면 가장 최근(drafts 배열 앞쪽) 것을 표시 — 컴포넌트는 항상 최신순으로 prepend한다.
// 단 같은 칸에 수정 초안과 (고객명으로 걸린) 신규 초안이 함께 있으면 수정 초안이 그 칸을 차지한다 — 신규가 앞서면
// 그 칸의 재편집이 기존 수정 초안을 못 찾아 새 수정 초안을 만들고, 둘 다 적용되면 이중 계상된다.
// 순수 함수로 분리(useMemo 밖) — 컴포넌트 렌더 없이 회귀 테스트(같은 셀 재편집 시 초안 1건 유지) 가능.
export function buildMatrixPendingByCell(
  drafts: LedgerDraft[],
  visibleDealRows: LedgerRevenueRow[],
): Map<string, MatrixPendingDraft> {
  const map = new Map<string, MatrixPendingDraft>()
  const pending = drafts.filter((draft) => draft.status === "draft" || draft.status === "checked")
  for (const row of visibleDealRows) {
    const dealKey = row.sourceDealId ?? row.id
    for (const draft of pending) {
      const draftDealId = draft.sourceDealId ?? metadataString(draft.metadata, "sourceDealId")
      if (draft.kind === "edit-row" ? draftDealId !== dealKey : draft.customer.trim() !== row.customer.trim()) continue
      const summary: MatrixPendingDraft = {
        id: draft.id,
        kind: draft.kind,
        amount: draft.amount,
        confidence: draftConfidenceFromMetadata(draft.metadata),
        weekly: mergedWeeklyFromMetadata(draft.metadata),
        weeklyConfidence: weeklyConfidenceFromMetadata(draft.metadata),
        confidenceTouched: draft.metadata?.confidenceTouched === true,
        weeklyConfidenceTouched: weeklyConfidenceTouchedFromMetadata(draft.metadata),
        week: weekIndexFromToken(metadataString(draft.metadata, "week")),
      }
      // 비어 있거나, 먼저 들어온 것이 신규 초안인데 이번 것이 수정 초안이면 이번 것으로(수정 우선).
      const claim = (key: string) => {
        const current = map.get(key)
        if (!current || (current.kind === "new-row" && draft.kind === "edit-row")) map.set(key, summary)
      }
      claim(matrixCoordKey({ rowId: row.id, month: draft.month })) // 월 셀: 첫(=최신) 초안
      const weekIdx = weekIndexFromToken(metadataString(draft.metadata, "week"))
      if (weekIdx != null) claim(matrixCoordKey({ rowId: row.id, month: draft.month, week: weekIdx })) // 주차 칸
    }
  }
  return map
}

// 편집 input이 받는 문자열 → 원 단위 정수 + 음수 클램프 여부. rail의 safeAmount와 동일 규칙
// (¥·콤마·공백 제거). 만 단위 입력은 지원하지 않는다(rail이 원 단위 String을 쓰므로 단위 고정).
// clamped=true면 파싱값이 음수라 0으로 잘렸다는 뜻 — 호출부가 무경고로 삼키지 않도록 신호를 남긴다.
function parseMatrixAmountResult(value: string): { amount: number; clamped: boolean } {
  const normalized = value.replace(/[^\d.-]/g, "")
  if (!normalized) return { amount: 0, clamped: false }
  const numeric = Number(normalized)
  if (!Number.isFinite(numeric)) return { amount: 0, clamped: false }
  const rounded = Math.round(numeric)
  return { amount: Math.max(rounded, 0), clamped: rounded < 0 }
}

function parseMatrixAmount(value: string): number {
  return parseMatrixAmountResult(value).amount
}

// 딜행 × 월 셀이 확정 잠금(편집 불가)인지. monthlyRed 플래그 또는 확정액이 그 달 금액을 덮으면 잠금.
// 적용된 초안(ledgerOrigin==="draft")은 확도와 무관하게 잠금 — 셀 편집이 만드는 새 초안은 sourceDealId
// 기준이라 장부 반영분과 겹치면 이중계상이 되므로, 적용분 수정·취소는 입력 큐에서만 한다.
//
// correctedMonths(품질 웨이브 4 — 항목 1, 회귀 방지): 이 행(원본 시트 딜)의 이 달이 이미 적용된 수정
// (edit-row) 초안으로 대체됐는지 — editRowOverrideMonths.get(row.id). rows 파생 단계(adjustedSheetRows)가
// 그 달의 원본 금액을 지워 amount<=0으로 만들기 때문에, 이 체크가 없으면 아래 "미입력=편집 가능" 분기로
// 새어 정정 적용 직후 원본 셀이 재편집 가능해진다 — 새 셀 입력이 쌓이면 적용된 정정 + 신규 초안이 같은
// (딜, 월)에 겹쳐 이중계상된다. 그래서 금액 판정보다 먼저, 금액과 무관하게 잠근다.
//
// 환불 달(D2): 그 달에 시트 환불(순액 < 0 이거나 음수 주차)이 있으면 금액과 무관하게 잠근다('환불 — 시트 값'). 주차 병합
// 저장은 음수 주차를 0 으로 읽고(mergedWeeklyFromMetadata), 월 대체는 그 달을 통째로 바꿔 환불이 소리 없이 사라진다 —
// 환불 초안 종류가 생기기 전까지 장부에서 고치지 않는다.
export function isMatrixCellLocked(row: LedgerRevenueRow, month: string, correctedMonths?: Set<string> | null, today?: string): boolean {
  return matrixCellLockKind(row, month, correctedMonths, today) != null
}

/**
 * 그 달의 확정 금액 — 파싱 때의 확정 맵 + 읽는 날까지 시작한 빨간 예정 칸(R-25). 캐논(rev-confirmed.ts effectiveConfirmed)과
 * 같은 규칙이다: 확정 맵에 그 달 키가 없으면(정정이 달을 갈아 끼운 행) 예정 칸을 올리지 않는다. 시트 동기화가 멈춰 있어도
 * 그 주가 오면 확정이 되므로, 잠금도 파싱 시점이 아니라 오늘을 본다. today = KST 'YYYY-MM-DD'(없으면 지금의 영업일).
 */
export function effectiveMonthConfirmed(
  row: Pick<LedgerRevenueRow, "monthlyConfirmed" | "pendingCells">,
  month: string,
  today?: string,
): number {
  const base = mapNumberValue(row.monthlyConfirmed, month)
  if (row.monthlyConfirmed?.[month] == null) return base
  const at = resolveRevReadDate(today).date
  let promoted = 0
  for (const cell of row.pendingCells?.[month] ?? []) {
    if (typeof cell?.start === "string" && cell.start <= at && Number.isFinite(cell.amount)) promoted += cell.amount
  }
  return base + promoted
}

/**
 * 잠긴 까닭(툴팁·칸 모양이 이것으로 갈린다). 잠기지 않았으면 null.
 *  - "corrected": 장부 정정이 그 달을 대체했다 — 원래 행의 그 달은 전부 잠근다(F-04).
 *  - "refund":    그 달에 시트 환불이 있다 — 전부 잠근다(D2 '환불 — 시트 값').
 *  - "ledger":    적용된 장부 입력 행의 자기 달.
 *  - "confirmed": 시트 확정(빨강 · 확정액이 그 달 금액을 덮는다) — 주차 칸은 값 있는 칸만 잠근다(computeWeekCellStates).
 *    확정액은 읽는 날까지 시작한 빨간 예정 칸을 포함한다(R-25 — effectiveMonthConfirmed).
 * 바로 저장(T-D1)일 때만(행에 directLocks — ledger-direct-locks.ts):
 *  - "other-manager": 다른 담당자의 행 — 그 달 전부(빈 칸 포함).
 *  - "past-month":    지난 달 이전 — 그 달 전부(빈 칸 포함). 이번 달의 지난 주는 연다.
 *  - "red":           그 달 일부 주차가 빨강(확정) — 월 칸(한 덩어리 입력)만 잠그고, 주차 칸은 빨간 칸만 잠근다(redWeekMask).
 */
export type MatrixCellLockKind = "corrected" | "refund" | "ledger" | "confirmed" | "other-manager" | "past-month" | "red"

export function matrixCellLockKind(
  row: LedgerRevenueRow,
  month: string,
  correctedMonths?: Set<string> | null,
  today?: string,
): MatrixCellLockKind | null {
  const direct = directMonthLock(row, month)
  if (direct) return direct
  if (correctedMonths?.has(month)) return "corrected"
  if (rowMonthHasRefund(row, month)) return "refund"
  const amount = rowMonthAmount(row, month)
  if (amount <= 0) return null // 미입력 = 편집 가능(예정 추가)
  if (row.ledgerOrigin === "draft" && row.draftMonth === month) return "ledger"
  if (row.monthlyRed?.[month]) return "confirmed"
  const confirmed = effectiveMonthConfirmed(row, month, today)
  if (confirmed > 0 && confirmed >= amount) return "confirmed"
  return monthHasRedWeek(row, month) ? "red" : null
}

/**
 * 그 달 주차 칸을 전부 잠그는 까닭인가(정정 대체 · 환불 · 장부 행의 자기 달 · 남의 행 · 지난 달) — 확정 잠금은 값 있는 칸만
 * 잠근다(빈 칸은 열린다, 2026-07-20). 장부 행의 자기 달 빈 칸을 열어 두면 그 항목의 주차를 새 초안으로 다시 보내 두 번 센다(R-15).
 */
export function isWholeMonthLock(kind: MatrixCellLockKind | null | undefined): boolean {
  return kind === "corrected" || kind === "refund" || kind === "ledger" || kind === "other-manager" || kind === "past-month"
}

/**
 * 주차 칸의 "값 있는 칸 잠금"(computeWeekCellStates 의 monthLocked)으로 쓸 달 잠금인가. "red"(일부 주차만 빨강)는 월 칸만
 * 잠그고 주차 칸은 빨간 칸만 잠그므로(redWeekMask) 여기서 빠진다 — 파랑 · 검정 주차까지 잠그지 않게.
 */
export function isWeekValueLock(kind: MatrixCellLockKind | null | undefined): boolean {
  return kind != null && kind !== "red"
}

// 딜행 셀이 편집 가능한지 — 딜행(그룹 소계 제외)이면서 잠금 아님. 미래월 제한은 두지 않는다.
export function isMatrixCellEditable(row: LedgerRevenueRow, month: string, correctedMonths?: Set<string> | null, today?: string): boolean {
  return !isMatrixCellLocked(row, month, correctedMonths, today)
}

/**
 * 주차 칸 하나의 바로 저장 잠금(빨간 칸). 달 전체 잠금은 matrixCellLockKind 가 따로 본다. 바로 저장이 아니면 늘 false.
 */
export function isRedWeekCell(row: LedgerRevenueRow, month: string, week: number): boolean {
  return redWeekMask(row, month)[week] === true
}

/** 대기 초안이 그 주차 칸에 싣는 금액(R-16). 주차 병합이면 그 주차 값, 한 주차 초안이면 그 주차일 때만, 월 초안이면 null. */
export function pendingWeekAmount(pending: Pick<MatrixPendingDraft, "amount" | "weekly" | "week">, week: number): number | null {
  if (pending.weekly) return pending.weekly[week] ?? 0
  if (pending.week != null && pending.week === week) return pending.amount
  return null
}

/** 대기 초안이 그 주차 칸에 싣는 확도(R-16) — pendingWeekAmount 와 같은 규칙. 싣지 않으면 null. */
export function pendingWeekConfidence(
  pending: Pick<MatrixPendingDraft, "confidence" | "weekly" | "weeklyConfidence" | "week">,
  week: number,
): DraftConfidence | null {
  if (pending.weekly) return pending.weeklyConfidence?.[week] ?? (pending.weekly[week] ? pending.confidence : null)
  if (pending.week != null && pending.week === week) return pending.weeklyConfidence?.[week] ?? pending.confidence
  return null
}

// 품질 웨이브 7 — 항목 1: 레일 폼(InputRailSection) 저장이 실제로 targeting할 (행, 월)을 찾는다.
// new-row(신규 고객)는 대응 매트릭스 행이 없어 항상 undefined — 잠금 사전검사 대상이 아니다.
// editingDraft가 있으면(레일에서 초안을 편집 중) 그 초안의 딜 정체성(sourceDealId 우선,
// metadata.sourceDealId 폴백 — saveEditedDraft의 dedupRow 판정과 동일 규약)으로 대응 행을 찾고,
// 없으면(방금 선택한 행 기준 새 edit-row 초안을 만드는 중) selectedRow를 그대로 쓴다.
export function resolveDraftEditTargetRow(
  editingDraft: LedgerDraft | null,
  selectedRow: LedgerRevenueRow | null,
  rowByDealKey: Map<string, LedgerRevenueRow>,
): LedgerRevenueRow | undefined {
  if (!editingDraft) return selectedRow ?? undefined
  if (editingDraft.kind !== "edit-row") return undefined
  const dealKey = editingDraft.sourceDealId ?? metadataString(editingDraft.metadata, "sourceDealId")
  return dealKey ? rowByDealKey.get(dealKey) : undefined
}

// 품질 웨이브 7 — 항목 1: 레일 폼이 지금 저장하면 그 (행, 월) 셀이 이미 확정/장부반영 등으로
// 잠긴 상태인지 판정한다. isEditRowTarget이 false면(new-row 저장, 또는 아직 edit-row를 만들 수
// 없는 상태) 애초에 잠길 대상이 없으므로 항상 false — saveDraft(new-row)/신규 입력 버튼은
// 이 사전검사로 절대 막히지 않는다. isMatrixCellLocked(매트릭스 셀 잠금)와 동일 판정을 재사용해
// 제출 전에 서버 PATCH가 409로 튕기는 헛수고를 없앤다.
export function isDraftFormTargetLocked(
  isEditRowTarget: boolean,
  targetRow: LedgerRevenueRow | null | undefined,
  month: string,
  correctedMonths?: Set<string> | null,
): boolean {
  if (!isEditRowTarget || !targetRow) return false
  return isMatrixCellLocked(targetRow, month, correctedMonths)
}

// ── SL-2: 엑셀 클립보드 TSV 붙여넣기 → 초안 큐 벌크 라우팅 ──────────────────────
// 선택된 월 셀을 앵커로 TSV 그리드를 (행: 보이는 딜행 순서 아래로, 열: 회계월 순서 오른쪽으로)
// 투영해 "무엇이 어떤 셀로 가는지" 프리뷰 계획을 만든다. 커밋은 셀 편집과 완전히 같은
// onCommitCell → createDraft(초안 2단 게이트: draft → checked → apply) 경로만 사용한다 —
// 새 저장 경로 없음. 잠금 셀(시트확정/장부반영)은 계획 단계에서 제외되고, 주차 칸은 대상이
// 아니므로 B1 주차 병합 규약과 셀 상태기계는 문자 단위로 불변이다.
//
// 라운드 4 P1-5 — 이름 매칭: 시트에서 복사한 블록의 행 순서가 화면 정렬과 다르면 위치 투영은
// 엉뚱한 행에 값을 꽂는다(프리뷰가 막아 주지만 다시 쳐야 함). 첫 열이 숫자형이 아니면 고객명
// 열로 보고 normalizedAccountKey(SSOT — customer-suggest.ts와 동일 키)로 기존 딜 행에 매칭해
// 행 순서와 무관하게 투영한다. 위치 투영으로는 애초에 대상 행이 없어 붙여넣을 수 없던, 시트에만
// 있는 새 고객은 매칭 실패(unmatched)로 보존해두고, 프리뷰에서 승인한 이름만
// buildPasteNewRowInputs(아래)가 new-row 초안으로 만든다.

export interface MatrixPasteCellPlan {
  rowId: string
  customer: string
  productCategory: Exclude<RevProductCategory, "all">
  month: string
  current: number
  next: number
  status: "apply" | "locked" | "unchanged"
}

// 라운드 4 P1-5 — 매칭되는 딜 행이 없는 이름 한 줄과 그 금액 칸(빈 칸·0 제외 보존). 프리뷰의
// "시트에 없는 고객" 섹션이 그대로 렌더하고, 체크된 이름만 buildPasteNewRowInputs가 소비한다.
export interface MatrixPasteUnmatchedRow {
  name: string
  cells: Array<{ month: string; amount: number }>
}

export interface MatrixPastePlan {
  anchorCustomer: string
  // "positional"(기존) = 앵커 행 기준 위치 투영. "by-name"(P1-5) = 첫 열을 고객명으로 보고
  // normalizedAccountKey로 매칭 — 이 모드에서 앵커 행은 월 열 시작점(colStart) 제공에만 쓰인다.
  mode: "positional" | "by-name"
  cells: MatrixPasteCellPlan[]
  applyCount: number
  lockedCount: number
  unchangedCount: number
  nonNumericCount: number
  outOfRangeCount: number
  // by-name 모드에서 정확히 1개 딜 행에 매칭되어 투영된 행 수(positional 모드는 항상 0).
  matchedRowCount: number
  // 같은 정규화 키의 딜 행이 2개 이상(같은 고객의 상품군별 행 등)이라 어느 행인지 정할 수 없어
  // 셀을 만들지 않고 건너뛴 이름들 — 프리뷰가 "매트릭스에서 직접 입력" 안내로 노출한다.
  ambiguousNames: string[]
  // 매칭되는 딜 행이 0개인 이름과 그 금액 칸 — 프리뷰의 "새 행으로 생성" 체크 대상(승인제).
  unmatched: MatrixPasteUnmatchedRow[]
}

// 오조작(전체 시트 복사 등) 방어 상한 — 12개월 × 50행. 넘치는 칸은 범위 밖으로 집계만 한다.
// by-name 모드도 매칭 셀 + 미매칭 보존 칸을 합산해 같은 예산 하나를 그대로 쓴다(라운드 4 P1-5).
const MATRIX_PASTE_MAX_CELLS = 600

function parseTsvGrid(text: string): string[][] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n")
  while (lines.length > 0 && lines[lines.length - 1].trim() === "") lines.pop()
  return lines.map((line) => line.split("\t"))
}

// 전체가 숫자형(통화기호·콤마·공백·부호 허용)인 칸만 금액으로 인정 — "Q4 2026"·"2026-04" 같은
// 숫자 섞인 라벨을 금액으로 오독(42026·0 덮어쓰기)하지 않는다. 라운드 4 P1-5의 이름 열 판정도
// 같은 기준을 재사용한다(새 숫자형 판정 기준을 만들지 않는다).
function isNumericMatrixToken(raw: string): boolean {
  return /^[\s¥₩$,.\-+]*\d[\d\s¥₩$,.\-+]*$/.test(raw) && Number.isFinite(Number(raw.replace(/[^\d.-]/g, "")))
}

// 라운드 4 P1-5 — 파싱된 그리드의 첫 열이 고객명 열인지 판정: 비어 있지 않은 칸 중 과반이
// 비숫자면 이름 열로 본다. 첫 열이 전부 빈 칸이면 판단 근거가 없어 기존 위치 투영으로 폴백한다.
function detectPasteMode(grid: string[][]): MatrixPastePlan["mode"] {
  let nonEmpty = 0
  let nonNumeric = 0
  for (const row of grid) {
    const raw = (row[0] ?? "").trim()
    if (!raw) continue
    nonEmpty += 1
    if (!isNumericMatrixToken(raw)) nonNumeric += 1
  }
  return nonEmpty > 0 && nonNumeric * 2 > nonEmpty ? "by-name" : "positional"
}

export function buildMatrixPastePlan(
  text: string,
  anchor: MatrixCellCoord,
  dealRows: LedgerRevenueRow[],
  months: string[],
  // 품질 웨이브 4 — 항목 1: 정정 적용으로 재잠긴 (딜, 월) 칸을 붙여넣기 계획에서도 locked로
  // 판정하기 위한 dealId → 대체된 월 집합(editRowOverrideMonths).
  overrideMonthsByRow: Map<string, Set<string>>,
): MatrixPastePlan | null {
  const grid = parseTsvGrid(text)
  if (grid.length === 0) return null
  const rowStart = dealRows.findIndex((row) => row.id === anchor.rowId)
  const colStart = months.indexOf(anchor.month)
  if (rowStart < 0 || colStart < 0) return null

  const mode = detectPasteMode(grid)
  const plan: MatrixPastePlan = {
    anchorCustomer: dealRows[rowStart].customer,
    mode,
    cells: [],
    applyCount: 0,
    lockedCount: 0,
    unchangedCount: 0,
    nonNumericCount: 0,
    outOfRangeCount: 0,
    matchedRowCount: 0,
    ambiguousNames: [],
    unmatched: [],
  }
  let cellBudget = MATRIX_PASTE_MAX_CELLS

  if (mode === "by-name") {
    // 이름 → normalizedAccountKey(SSOT) → 같은 키의 딜 행들. 그리드를 화면 순서와 무관하게
    // 그대로 순회한다 — 시트 행 순서가 화면 정렬과 달라도 이름으로 정확히 투영하는 것이 목적.
    const rowsByKey = new Map<string, LedgerRevenueRow[]>()
    for (const dealRow of dealRows) {
      const key = normalizedAccountKey(dealRow.customer)
      const bucket = rowsByKey.get(key)
      if (bucket) bucket.push(dealRow)
      else rowsByKey.set(key, [dealRow])
    }
    const seenAmbiguous = new Set<string>()
    for (let r = 0; r < grid.length; r += 1) {
      const name = (grid[r][0] ?? "").trim()
      if (!name) continue // 이름 없는 행(빈 칸) — 엑셀 부분 범위 복사 관용과 동일 취급
      // 구분 기호뿐인 이름("---" 등)은 정규화 키가 빈 문자열이 되어 서로 무관한 행끼리 거짓
      // 매칭될 수 있다(customer-suggest.ts findCustomerSpellingMatch와 동일 가드) — 의미 있는
      // 키가 없으면 매칭을 시도하지 않고 곧장 미매칭으로 본다.
      const key = normalizedAccountKey(name)
      const matches = key ? (rowsByKey.get(key) ?? []) : []
      if (matches.length > 1) {
        if (!seenAmbiguous.has(name)) {
          seenAmbiguous.add(name)
          plan.ambiguousNames.push(name)
        }
        continue // 스펙: 어느 행인지 정할 수 없으므로 셀을 만들지 않는다
      }
      const matchedRow = matches[0] ?? null
      if (matchedRow) plan.matchedRowCount += 1
      const unmatchedCells: Array<{ month: string; amount: number }> = []
      for (let c = 1; c < grid[r].length; c += 1) {
        const raw = (grid[r][c] ?? "").trim()
        if (raw === "") continue
        if (!isNumericMatrixToken(raw)) {
          plan.nonNumericCount += 1
          continue
        }
        const month = months[colStart + (c - 1)]
        if (!month) {
          plan.outOfRangeCount += 1
          continue
        }
        const next = parseMatrixAmount(raw)
        if (matchedRow) {
          if (cellBudget <= 0) {
            plan.outOfRangeCount += 1
            continue
          }
          cellBudget -= 1
          const current = rowMonthAmount(matchedRow, month)
          const locked = isMatrixCellLocked(matchedRow, month, overrideMonthsByRow.get(matchedRow.id))
          // 동일 금액은 초안을 만들지 않는다(commitBuffer의 중복 커밋 가드와 같은 취지).
          const status: MatrixPasteCellPlan["status"] =
            locked ? "locked" : next === current || (next <= 0 && current <= 0) ? "unchanged" : "apply"
          plan.cells.push({
            rowId: matchedRow.id,
            customer: matchedRow.customer,
            productCategory: rowProductCategory(matchedRow),
            month,
            current,
            next,
            status,
          })
          if (status === "apply") plan.applyCount += 1
          else if (status === "locked") plan.lockedCount += 1
          else plan.unchangedCount += 1
        } else {
          // 미매칭 보존은 빈 칸·0 제외(스펙) — 0은 값 없는 칸과 동일 취급이라 예산도 쓰지 않는다.
          if (next <= 0) continue
          if (cellBudget <= 0) {
            plan.outOfRangeCount += 1
            continue
          }
          cellBudget -= 1
          unmatchedCells.push({ month, amount: next })
        }
      }
      if (!matchedRow && unmatchedCells.length > 0) plan.unmatched.push({ name, cells: unmatchedCells })
    }
  } else {
    for (let r = 0; r < grid.length; r += 1) {
      const row = dealRows[rowStart + r]
      for (let c = 0; c < grid[r].length; c += 1) {
        const raw = grid[r][c].trim()
        if (raw === "") continue // 빈 칸은 건드리지 않는다(엑셀 부분 범위 복사 관용)
        if (!isNumericMatrixToken(raw)) {
          plan.nonNumericCount += 1 // 헤더/라벨 텍스트 등 — 값으로 오독하지 않고 집계만
          continue
        }
        const month = months[colStart + c]
        if (!row || !month) {
          plan.outOfRangeCount += 1
          continue
        }
        if (cellBudget <= 0) {
          plan.outOfRangeCount += 1
          continue
        }
        cellBudget -= 1
        const next = parseMatrixAmount(raw)
        const current = rowMonthAmount(row, month)
        const locked = isMatrixCellLocked(row, month, overrideMonthsByRow.get(row.id))
        // 동일 금액은 초안을 만들지 않는다(commitBuffer의 중복 커밋 가드와 같은 취지).
        const status: MatrixPasteCellPlan["status"] =
          locked ? "locked" : next === current || (next <= 0 && current <= 0) ? "unchanged" : "apply"
        plan.cells.push({
          rowId: row.id,
          customer: row.customer,
          productCategory: rowProductCategory(row),
          month,
          current,
          next,
          status,
        })
        if (status === "apply") plan.applyCount += 1
        else if (status === "locked") plan.lockedCount += 1
        else plan.unchangedCount += 1
      }
    }
  }

  // 이름 열이 있어도 매칭·미매칭 셀이 하나도 없고 비숫자/범위밖 집계도 0이면 기존과 동일하게
  // "붙여넣을 값 없음"으로 본다(positional 모드는 원래 판정 그대로 — unmatched는 늘 비어 있다).
  // ambiguousNames도 본다 — 붙여넣기가 같은 이름의 중복 행뿐이면 셀·미매칭이 전부 0이라도 "건너뜀"
  // 안내를 프리뷰에 띄워야 한다(null이면 호출부가 "숫자 값을 찾지 못했다"고 잘못 말한다).
  if (
    plan.cells.length === 0 &&
    plan.nonNumericCount === 0 &&
    plan.outOfRangeCount === 0 &&
    plan.unmatched.length === 0 &&
    plan.ambiguousNames.length === 0
  ) {
    return null
  }
  return plan
}

// 라운드 4 P1-5 — 프리뷰에서 승인된 미매칭 이름만 new-row 초안 입력으로 뒤집는 순수 헬퍼.
// 월 1개당 초안 1건(그 이름의 보존된 금액 칸 수만큼). 시트에 없던 행을 새로 만드는 동작이라
// status를 싣지 않는다 — 매트릭스 셀 커밋(buildCellDraftInput)의 자가 체크(P0-2)와 달리, 레일
// new-row(buildDraftInput)와 같은 3단(초안→체크→적용) 게이트를 그대로 유지한다는 결정(D1(a))과
// 동일 이유: 시트를 보며 값을 옮기는 게 아니라 화면에 없던 행을 만드는 것이라 검수 가치가 있다.
export function buildPasteNewRowInputs(
  plan: MatrixPastePlan,
  selectedNames: readonly string[],
  context: {
    team: string
    manager: string
    productCategory: Exclude<RevProductCategory, "all">
    confidence: DraftConfidence
    lens: string
    period: string
  },
): LedgerDraftInput[] {
  const selected = new Set(selectedNames)
  const inputs: LedgerDraftInput[] = []
  for (const row of plan.unmatched) {
    if (!selected.has(row.name)) continue
    for (const cell of row.cells) {
      const input: LedgerDraftInput = {
        kind: "new-row",
        customer: row.name.trim(),
        manager: context.manager,
        team: context.team,
        month: cell.month,
        amount: cell.amount,
        note: "",
        sourceSheetRow: null,
        sourceSnapshot: {
          capturedAt: new Date().toISOString(),
          origin: "rev-matrix-paste",
          selectedMonth: cell.month,
          week: "month",
          row: null,
        },
        metadata: {
          source: "sales-ledger-workbench",
          origin: "rev-matrix-paste",
          lens: context.lens,
          period: context.period,
          team: context.team,
          operation: "forecast-add",
          productCategory: context.productCategory,
          fromMonth: cell.month,
          week: "month",
          weekly: null,
          weeklyConfidence: null,
          confidence: context.confidence,
          quantity: null,
          sourceDealId: null,
        },
      }
      inputs.push(input)
    }
  }
  return inputs
}

// 셀의 우세 확도 → 편집 팝오버 기본 선택값. 확정>고확도>예정 순, 없으면 예정.
export function dominantCellConfidence(bucket: RevMonthlyBucket): DraftConfidence {
  if (bucket.total <= 0) return "expected"
  if (bucket.confirmed >= bucket.high && bucket.confirmed >= bucket.open) return "confirmed"
  if (bucket.high >= bucket.open) return "high-confidence"
  return "expected"
}

function uniformConfidence(bucket: RevMonthlyBucket): DraftConfidence | null {
  if (bucket.total <= 0) return null
  if (bucket.confirmed >= bucket.total) return "confirmed"
  if (bucket.confirmed <= 0 && bucket.open <= 0) return "high-confidence"
  if (bucket.confirmed <= 0 && bucket.high <= 0) return "expected"
  return null
}

/**
 * 주차 칸별 확도(표시·필터용). 월 확도 분해(bucket)가 정본이라 그 합을 넘겨 칠하지 않는다.
 *  - 합계가 0 이하인 달(환불 · 상계)은 칠하지 않는다(D2 — 확도 색은 합계가 0 보다 클 때만).
 *  - 그 달이 한 가지 확도뿐이면 값 있는 칸 전부 그 확도.
 *  - 섞였으면 장부 입력 행은 저장된 주차별 확도, 시트 행은 칸 글자색(weeklyColors: r 빨강 · b 파랑 · k 그 밖)을
 *    읽되, 빨강·파랑 칸은 그 달의 확정·고확도 금액이 남아 있을 때만 그 확도로 본다(아직 오지 않은 주차의 빨강은
 *    정본에서 예정이다). 글자색을 모르면 그 달의 우세 확도.
 */
export function weekCellConfidences(
  row: Pick<LedgerRevenueRow, "weeklyColors" | "draftMetadata" | "draftMonth">,
  month: string,
  displays: number[],
  bucket: RevMonthlyBucket,
): Array<DraftConfidence | null> {
  const uniform = uniformConfidence(bucket)
  if (bucket.total <= 0) return displays.map(() => null)
  if (uniform) return displays.map((value) => (value > 0 ? uniform : null))
  const stored = row.draftMonth === month ? weeklyConfidenceFromMetadata(row.draftMetadata) : null
  const marks = row.weeklyColors?.[month] ?? ""
  const dominant = dominantCellConfidence(bucket)
  let confirmedLeft = bucket.confirmed
  let highLeft = bucket.high
  return displays.map((value, index) => {
    if (value <= 0) return null
    if (stored?.[index]) return stored[index]
    const mark = marks[index]
    if (mark === "r" && confirmedLeft >= value - 1) {
      confirmedLeft -= value
      return "confirmed"
    }
    if (mark === "b" && highLeft >= value - 1) {
      highLeft -= value
      return "high-confidence"
    }
    if (mark === "r" || mark === "b" || mark === "k") return "expected"
    return dominant
  })
}

// SL-6: 마지막으로 "명시 선택"한 확도 기억(localStorage). 빈 셀 편집 진입의 기본값으로만 쓰여
// 확정 수납액이 기본 '예정' 버킷으로 새는 과소집계를 막는다. 값이 있는 셀은 기존 우세 확도 유지,
// 커밋·집계(A1 확도 분배) 경로는 문자 단위 불변 — 기본 선택값만 바뀐다(팝오버에 항상 노출됨).
const MATRIX_LAST_CONFIDENCE_STORAGE_KEY = "classin:rev-matrix-last-confidence:v1"

export function loadStoredMatrixConfidence(): DraftConfidence | null {
  if (typeof window === "undefined") return null
  try {
    const raw = window.localStorage.getItem(MATRIX_LAST_CONFIDENCE_STORAGE_KEY)
    return isDraftConfidence(raw) ? raw : null
  } catch {
    return null
  }
}

export function storeMatrixConfidence(value: DraftConfidence) {
  try {
    window.localStorage.setItem(MATRIX_LAST_CONFIDENCE_STORAGE_KEY, value)
  } catch {
    // 저장 실패(프라이빗 모드 등)는 무해 — 다음 명시 선택이 다시 시도한다.
  }
}

// ── Phase 2 인라인 편집 상태기계(useMatrixEditor) ───────────────────────────
// JSX를 반환하지 않는 훅 — SalesLedgerWorkbench 최상위에서 무조건 호출되므로(Rules of Hooks)
// next/dynamic 대상이 될 수 없다. RevMatrix.tsx의 행/셀 컴포넌트가 이 훅의 반환값(actions 등)을
// prop으로 받아 렌더만 한다.
export function useMatrixEditor({
  editableCells,
  cellValue,
  cellConfidence,
  onCommitCell,
  onAmountClamped,
  allowClear = false,
}: {
  editableCells: MatrixCellCoord[] // 렌더 순서(행 위→아래, 월 좌→우, 확장월은 w1→w5)로 정렬된 편집가능 셀
  cellValue: (coord: MatrixCellCoord) => number // 커밋 기준값(원 단위) — fill-down 소스
  cellConfidence: (coord: MatrixCellCoord) => DraftConfidence // 셀 우세 확도(팝오버 기본값)
  // options.confidenceTouched(REV 시트 쓰기, ADR-011): 사용자가 이 커밋에서 확도를 직접 골랐는지 — 팝오버 확도 선택·
  // E/H/C·편집 바로 고른 경우만 true. 기본값으로 흘러간 확도(금액만 고친 Enter·Ctrl+D)는 false 라 시트 글자색을 덮지 않는다.
  onCommitCell: (
    rowId: string,
    month: string,
    amount: number,
    confidence: DraftConfidence,
    week?: number,
    options?: { confidenceTouched?: boolean },
  ) => void
  // 음수 입력이 0으로 클램프될 때 호출(커밋 결과와 무관 — 무입력 취급되는 경우도 포함). 항목 3.
  onAmountClamped?: () => void
  // 바로 저장(T-D1): 선택한 칸에서 Delete · Backspace = 그 칸 비우기(금액 0 커밋). 같은 달 안에서 금액 옮기기는 비우기 + 다른 주차
  // 입력이다(서버가 같은 달 안 옮기기 · 비우기를 받는다, 기획 P1-5). 꺼짐(기본)이면 지금처럼 아무 일도 없다.
  allowClear?: boolean
}) {
  const [selected, setSelected] = useState<MatrixCellCoord | null>(null)
  const [editing, setEditing] = useState<MatrixCellCoord | null>(null)
  const [buffer, setBuffer] = useState("")
  const [editConfidence, setEditConfidence] = useState<DraftConfidence>("expected")

  // 편집 버퍼·확도의 최신값 미러(latest-ref). commitBuffer/onEditingKeyDown가 이 값을 클로저 대신
  // 여기서 읽어 콜백 identity를 buffer/editConfidence 변화와 무관하게 고정한다 — actions 객체가
  // 매 키입력마다 새로 만들어져 수백 셀 memo를 깨는 문제를 없애기 위함(편집 셀만 리렌더).
  // 두 ref는 커밋 후 effect에서 갱신한다(렌더 중 ref 쓰기 금지 규칙). 읽는 쪽(commitBuffer/
  // onEditingKeyDown)은 전부 사용자 이벤트 핸들러라, 직전 렌더의 effect가 이미 반영된 뒤 실행돼 stale 없음.
  const bufferRef = useRef(buffer)
  const editConfidenceRef = useRef(editConfidence)
  // 이번 편집에서 확도를 "명시 선택"했는가(REV 시트 쓰기 — 칸 글자색을 쓸지). beginEdit 가 false 로 되돌리고
  // pickEditConfidence(팝오버·E/H/C·편집 바)만 true 로 바꾼다. 이벤트 핸들러에서만 읽고 쓴다(렌더 중 접근 없음).
  const confidencePickedRef = useRef(false)
  useEffect(() => {
    bufferRef.current = buffer
    editConfidenceRef.current = editConfidence
  }, [buffer, editConfidence])

  // 편집가능 셀 순번 조회 O(1) — 방향키/Tab 이동에 사용. 주차 셀은 `::wN`까지 포함한 키.
  const indexByKey = useMemo(() => {
    const map = new Map<string, number>()
    editableCells.forEach((coord, index) => map.set(matrixCoordKey(coord), index))
    return map
  }, [editableCells])

  const selectCell = useCallback((rowId: string, month: string, week?: number) => {
    setEditing(null)
    setSelected({ rowId, month, week })
  }, [])

  const beginEdit = useCallback(
    (rowId: string, month: string, seed?: string, week?: number) => {
      const coord: MatrixCellCoord = { rowId, month, week }
      setSelected(coord)
      // 기본 확도: 값이 있거나(우세 확도) 미검수 초안이 확도를 남긴 셀은 그대로, 완전 빈 셀만
      // 마지막 명시 선택 확도(localStorage)로 시작한다 — SL-6, A1 확도-분배 로직 회귀 없음.
      const current = cellValue(coord)
      const base = cellConfidence(coord)
      confidencePickedRef.current = false
      setEditConfidence(current <= 0 && base === "expected" ? (loadStoredMatrixConfidence() ?? base) : base)
      // seed(타이핑 첫 글자)면 그 값으로, 아니면 기존 커밋값(0은 빈칸)으로 시작.
      if (seed != null) {
        setBuffer(seed.replace(/[^\d]/g, ""))
      } else {
        setBuffer(current > 0 ? String(current) : "")
      }
      setEditing(coord)
    },
    [cellConfidence, cellValue],
  )

  const cancelEdit = useCallback(() => {
    setEditing(null)
    setBuffer("")
  }, [])

  // 확도 팝오버의 "명시 선택"만 기억한다 — 기본값으로 흘러간 확도는 기록하지 않아
  // 한 번의 확정 선택이 이후 빈 셀 입력의 기본값이 된다(SL-6 세션 기억).
  const pickEditConfidence = useCallback((next: DraftConfidence) => {
    storeMatrixConfidence(next)
    confidencePickedRef.current = true
    setEditConfidence(next)
  }, [])

  // 현재 편집 버퍼를 커밋(부모 onCommitCell). 값이 이전과 같으면 스킵(중복 draft 방지).
  // buffer는 latest-ref(bufferRef)로 읽어 콜백 identity를 고정한다(actions 안정화).
  const commitBuffer = useCallback(
    (coord: MatrixCellCoord, confidence: DraftConfidence): boolean => {
      const parsed = parseMatrixAmountResult(bufferRef.current)
      // 클램프 여부는 커밋이 실제로 값을 바꾸는지와 무관하게 신호를 보낸다 — 그래야 "음수를 쳤는데
      // 아무 일도 안 일어났다"는 무경고 0 클램프가 (아래 dup-guard로 조기 return 되더라도) 항상 뜬다.
      if (parsed.clamped) onAmountClamped?.()
      const amount = parsed.amount
      const previous = cellValue(coord)
      const previousConfidence = cellConfidence(coord)
      // 금액·확도 둘 다 그대로면 저장하지 않는다. (주차 셀도 cellValue/cellConfidence가 주차 기준이라 동일 가드 적용)
      if (amount === previous && confidence === previousConfidence) return false
      if (amount <= 0 && previous <= 0) return false
      onCommitCell(coord.rowId, coord.month, amount, confidence, coord.week, { confidenceTouched: confidencePickedRef.current })
      return true
    },
    [cellConfidence, cellValue, onAmountClamped, onCommitCell],
  )

  const moveSelection = useCallback(
    (from: MatrixCellCoord, delta: number) => {
      const index = indexByKey.get(matrixCoordKey(from))
      if (index == null) return
      const nextIndex = index + delta
      if (nextIndex < 0 || nextIndex >= editableCells.length) return
      setEditing(null)
      setSelected(editableCells[nextIndex])
    },
    [editableCells, indexByKey],
  )

  // 같은 행에서 다음 셀(오른쪽 우선). Tab/Shift+Tab·Enter(아래) 커밋 후 이동에 공유.
  const moveWithinRowOrNext = useCallback(
    (from: MatrixCellCoord, direction: "right" | "left" | "down") => {
      const index = indexByKey.get(matrixCoordKey(from))
      if (index == null) return
      if (direction === "down") {
        // 아래 = 같은 세로 열(같은 월·같은 주차)에서 index 뒤쪽 첫 번째 셀.
        for (let i = index + 1; i < editableCells.length; i += 1) {
          if (matrixSameColumn(editableCells[i], from)) {
            setSelected(editableCells[i])
            return
          }
        }
        return
      }
      const delta = direction === "right" ? 1 : -1
      const nextIndex = index + delta
      if (nextIndex < 0 || nextIndex >= editableCells.length) return
      setSelected(editableCells[nextIndex])
    },
    [editableCells, indexByKey],
  )

  // 편집 중 input keydown. Enter=커밋+아래, Tab=커밋+오른쪽, Shift+Tab=커밋+왼쪽, Esc=취소.
  // 방향키는 캐럿 이동(기본 동작) — stopPropagation 없이 통과시킨다.
  const onEditingKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLInputElement>, coord: MatrixCellCoord) => {
      // E/H/C = 확도 선택(팝오버 클릭과 같은 명시 선택 — 다음 빈 셀 기본값으로도 기억). 금액 버퍼는
      // 숫자만 받으므로 문자 키와 겹치지 않는다. 한글 자판·조합 중 판정은 confidence-shortcuts.ts.
      const shortcut = confidenceFromShortcut({ code: event.code, ctrlKey: event.ctrlKey, metaKey: event.metaKey, altKey: event.altKey, isComposing: event.nativeEvent.isComposing })
      if (shortcut) {
        event.preventDefault()
        pickEditConfidence(shortcut)
        return
      }
      if (event.key === "Enter") {
        event.preventDefault()
        commitBuffer(coord, editConfidenceRef.current)
        setEditing(null)
        moveWithinRowOrNext(coord, "down")
        return
      }
      if (event.key === "Tab") {
        event.preventDefault()
        commitBuffer(coord, editConfidenceRef.current)
        setEditing(null)
        moveWithinRowOrNext(coord, event.shiftKey ? "left" : "right")
        return
      }
      if (event.key === "Escape") {
        event.preventDefault()
        cancelEdit()
      }
    },
    [cancelEdit, commitBuffer, moveWithinRowOrNext, pickEditConfidence],
  )

  // 셀렉트(비편집) keydown. 방향키=이동, Enter/F2/숫자=편집 진입, Ctrl/Cmd+D=위 값 채우기.
  const onSelectedKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLTableCellElement>, coord: MatrixCellCoord) => {
      if ((event.ctrlKey || event.metaKey) && (event.key === "d" || event.key === "D")) {
        event.preventDefault()
        // 위 셀 = 같은 세로 열(같은 월·같은 주차)에서 index 앞쪽 첫 번째 셀의 커밋값.
        const index = indexByKey.get(matrixCoordKey(coord))
        if (index == null) return
        for (let i = index - 1; i >= 0; i -= 1) {
          if (matrixSameColumn(editableCells[i], coord)) {
            const value = cellValue(editableCells[i])
            // 위 값 채우기는 금액만 옮긴다 — 확도는 그 칸 기본값이라 고른 것이 아니다(시트 글자색 그대로).
            if (value > 0) onCommitCell(coord.rowId, coord.month, value, cellConfidence(coord), coord.week, { confidenceTouched: false })
            return
          }
        }
        return
      }
      if (allowClear && (event.key === "Delete" || event.key === "Backspace")) {
        event.preventDefault()
        if (cellValue(coord) > 0) onCommitCell(coord.rowId, coord.month, 0, cellConfidence(coord), coord.week, { confidenceTouched: false })
        return
      }
      // 선택 중 E/H/C = 그 칸 금액은 그대로 두고 확도만 바꾼다(시트에서 글자색만 바꾸는 동작).
      // 빈 칸은 바꿀 금액이 없고, 같은 확도면 초안을 만들지 않는다 — 결과는 기존과 같은 검토 초안 1건.
      const shortcut = confidenceFromShortcut({ code: event.code, ctrlKey: event.ctrlKey, metaKey: event.metaKey, altKey: event.altKey, isComposing: event.nativeEvent.isComposing })
      if (shortcut) {
        event.preventDefault()
        const value = cellValue(coord)
        if (value > 0 && shortcut !== cellConfidence(coord)) {
          onCommitCell(coord.rowId, coord.month, value, shortcut, coord.week, { confidenceTouched: true })
        }
        return
      }
      if (event.key === "ArrowRight") {
        event.preventDefault()
        moveSelection(coord, 1)
        return
      }
      if (event.key === "ArrowLeft") {
        event.preventDefault()
        moveSelection(coord, -1)
        return
      }
      if (event.key === "ArrowDown") {
        event.preventDefault()
        moveWithinRowOrNext(coord, "down")
        return
      }
      if (event.key === "ArrowUp") {
        event.preventDefault()
        const index = indexByKey.get(matrixCoordKey(coord))
        if (index == null) return
        for (let i = index - 1; i >= 0; i -= 1) {
          if (matrixSameColumn(editableCells[i], coord)) {
            setSelected(editableCells[i])
            return
          }
        }
        return
      }
      if (event.key === "Enter" || event.key === "F2") {
        event.preventDefault()
        beginEdit(coord.rowId, coord.month, undefined, coord.week)
        return
      }
      if (/^[0-9]$/.test(event.key)) {
        event.preventDefault()
        beginEdit(coord.rowId, coord.month, event.key, coord.week)
      }
    },
    [allowClear, beginEdit, cellConfidence, cellValue, editableCells, indexByKey, moveSelection, moveWithinRowOrNext, onCommitCell],
  )

  // 셀 핸들러가 호출하는 액션들 — 전부 identity 안정(콜백 deps가 데이터/펼침에만 반응).
  // selected/editing/buffer/editConfidence 같은 잦은 상태는 여기 넣지 않고 별도 경로로 내려,
  // 이 객체를 prop으로 받는 memo 셀들이 선택·타이핑마다 얕은비교가 깨지지 않게 한다.
  const actions = useMemo(
    () => ({
      setBuffer,
      // 팝오버 선택 = 명시 선택 → localStorage 기억까지 수행(pickEditConfidence). 액션 키 이름은
      // 기존 셀 콜사이트 호환을 위해 유지한다.
      setEditConfidence: pickEditConfidence,
      selectCell,
      beginEdit,
      cancelEdit,
      commitBuffer,
      onEditingKeyDown,
      onSelectedKeyDown,
    }),
    [setBuffer, pickEditConfidence, selectCell, beginEdit, cancelEdit, commitBuffer, onEditingKeyDown, onSelectedKeyDown],
  )

  return {
    selected,
    editing,
    buffer,
    editConfidence,
    actions,
  }
}

export type MatrixEditor = ReturnType<typeof useMatrixEditor>
export type MatrixEditorActions = MatrixEditor["actions"]

// 주차 5칸(W1~W5)의 표시 금액·월합계만 여부·잠금 상태를 순수 계산한다 — 렌더 없이 테스트 가능하게 분리.
// 버그(2026-07-20) 회귀 방지의 핵심 규칙: 월이 확정으로 잠겨도(monthLocked) 실제 확정액이 찍힌 칸
// (display>0)만 잠그고, 빈 칸은 같은 달이어도 편집 가능하게 둔다 — 아직 안 지난 주차(예: 당월 W5)
// 입력을 월 단위 잠금이 통째로 막던 문제를 잡는다. 이전 구현은 월 단위 잠금(monthLockedOf)과
// isMatrixCellEditable(=!monthLocked)을 AND로 겹쳐 5칸을 통째로 잠갔다. display 산식은 월합계만 행
// (마지막 주차에 monthOnlyAmount 얹기)까지 포함해 실제 렌더와 1:1로 맞춘다.
//
// 2026-11-25(시트 고정 전):
//  - display 는 그대로 양수만이다. 시트 음수(환불) 주차는 refund(≤ 0)로 따로 싣고 잠근다(D2 '환불 — 시트 값'). 주차 값이
//    하나도 없는 환불 달은 monthOnlyAmount 에 순액(음수)을 넘기면 마지막 주차의 refund 로 둔다(월합계만과 같은 자리).
//  - weekCount(F-31): 그 달의 시트 주차 칸 수(ledgerMonthWeekCount — 2월 4). 5칸은 늘 돌려주되(표 정렬) 없는 주차는
//    absent(표시 0 · 잠금)이고, 거기 놓일 값(월합계만·W5 값)은 마지막 주차로 합친다(시트 쓰기도 2월 W5 를 W4 에 쓴다).
//    생략하면 5 — 예전과 같은 결과다.
export function computeWeekCellStates(
  weeks: number[],
  monthOnlyAmount: number,
  monthLocked: boolean,
  weekCount = 5,
): Array<{ display: number; isMonthOnly: boolean; locked: boolean; refund?: number; absent?: boolean }> {
  const count = Math.min(Math.max(Math.floor(weekCount), 1), 5)
  const last = count - 1
  const anyExplicit = weeks.some((w) => w > 0)
  const anyValue = weeks.some((w) => Number(w) !== 0)
  const displays = Array.from({ length: 5 }, (_unused, index) => {
    const value = weeks[index] ?? 0
    // 월합계만 있는 행은 마지막 칸에 금액을 얹어 시트 검수 감각을 유지한다.
    return value > 0 ? value : index === last && monthOnlyAmount > 0 && !anyExplicit ? monthOnlyAmount : 0
  })
  const monthOnly = displays.map((display, index) => display > 0 && !((weeks[index] ?? 0) > 0))
  const refunds = Array.from({ length: 5 }, (_unused, index) => Math.min(Number(weeks[index] ?? 0) || 0, 0))
  if (!anyValue && monthOnlyAmount < 0) {
    refunds[last] = monthOnlyAmount
    monthOnly[last] = true
  }
  // 그 달에 없는 주차의 값은 마지막 주차로 합친다.
  for (let index = count; index < 5; index += 1) {
    displays[last] += displays[index]
    refunds[last] += refunds[index]
    monthOnly[last] = monthOnly[last] || monthOnly[index]
    displays[index] = 0
    refunds[index] = 0
    monthOnly[index] = false
  }
  // refund · absent 는 해당할 때만 싣는다(없으면 생략 — 예전 모양 { display, isMonthOnly, locked } 그대로).
  return displays.map((display, index) => {
    const absent = index >= count
    const refund = refunds[index]
    return {
      display,
      isMonthOnly: monthOnly[index] && (display > 0 || refund < 0),
      locked: absent || refund < 0 || (monthLocked && display > 0),
      ...(refund < 0 ? { refund } : {}),
      ...(absent ? { absent } : {}),
    }
  })
}

// ── 주차 칸 커밋 병합(F-02 · F-05) ─────────────────────────────────────────────────────────────

/** 대기 초안(서버 목록) 또는 응답 전 저장(pendingFromDraftInput)의 요약 — 병합 기준. */
export type WeekCommitPending = Pick<MatrixPendingDraft, "amount" | "weekly" | "weeklyConfidence"> &
  Partial<Pick<MatrixPendingDraft, "confidence" | "week">>

export interface WeekCellCommitInput {
  /** 같은 (행, 달)·같은 종류(pendingMatchesKind)의 대기 초안 — 서버 목록의 것이든, 아직 응답이 오지 않은 저장이든. 없으면 null. */
  pendingDraft: WeekCommitPending | null | undefined
  /** 칸이 있는 행 — 대기 초안이 싣지 않은 주차는 이 행의 시트 주차(rowWeeklySplit 의 explicit)로 채운다. */
  sheetRow: LedgerRevenueRow
  month: string
  /** 고친 주차(0~4). 그 달에 없는 주차(2월 W5)는 마지막 주차로 놓는다. */
  week: number
  /** 그 주차의 새 금액(원). 음수는 0. */
  amount: number
  /** 고친 주차의 확도. 생략하면 예정. */
  confidence?: DraftConfidence
  /** 시트 주차 확도를 읽는 날(KST 'YYYY-MM-DD'). 생략하면 오늘(캐논 기본값). */
  today?: string
}

export interface WeekCellCommitResult {
  /** 그 달 금액 = 주차 합. */
  amount: number
  /** metadata.weekly — 늘 5칸(그 달에 없는 주차는 0). */
  weekly: number[]
  /** metadata.weeklyConfidence — 금액 > 0 주차만 확도, 나머지 null. */
  weeklyConfidence: Array<DraftConfidence | null>
  /** 금액이 실제로 놓인 주차(2월 W5 → W4). */
  week: number
  /** 무엇 위에 얹었나 — pending: 대기 초안의 주차 · sheet: 행의 시트 주차 · empty: 빈 달(놓을 주차 없음). */
  base: "pending" | "sheet" | "empty"
  /**
   * 대기 초안이 주차 없는 월 금액 초안이었다 — 그 월 금액은 주차로 나눌 수 없어 이번 저장이 그 달을 주차 합으로 대체한다
   * (호출부가 "이 달 전체가 주차 합으로 바뀝니다"라고 알린다).
   */
  replacedMonthDraft: boolean
}

function clampWeeks(weeks: readonly number[]): number[] {
  return Array.from({ length: 5 }, (_unused, index) => Math.max(Number(weeks[index] ?? 0) || 0, 0))
}

function foldStates(states: ReadonlyArray<DraftConfidence | null> | null | undefined, weekCount: number): Array<DraftConfidence | null> | null {
  if (!states) return null
  const out = Array.from({ length: 5 }, (_unused, index) => states[index] ?? null)
  for (let index = weekCount; index < 5; index += 1) {
    out[weekCount - 1] = out[weekCount - 1] ?? out[index]
    out[index] = null
  }
  return out
}

/**
 * 주차 칸 커밋의 그 달 주차 5칸(F-02). 같은 (행, 달)에 대기 초안이 있으면 그 초안의 주차(metadata.weekly, 없으면 그 초안의 한
 * 주차 금액)에서 시작하고, 초안이 싣지 않은 주차만 행의 시트 주차(explicit)로 채운 뒤 이번 주차를 얹는다 — 같은 달 두 번째 주차
 * 입력이 첫 주차를 지우지 않는다. 응답이 오기 전에 다시 고친 경우(F-05)는 호출부가 그 저장의 입력을 pendingFromDraftInput 으로
 * 바꿔 pendingDraft 로 넘긴다. 결과는 늘 metadata.weekly(5칸)다 — 큐는 주차 병합 초안으로 보이고 '월 전체 대체' 경고가 없다.
 * 시트 주차가 일자 추정(inferred)·월합계만이면 지킬 실주차가 없어(지금과 같은 단일 주차 대체 규약) 그 달은 주차 합으로 바뀐다.
 */
export function mergeWeekCellCommit(input: WeekCellCommitInput): WeekCellCommitResult {
  const { pendingDraft: pending, sheetRow, month } = input
  const weekCount = ledgerMonthWeekCount(month)
  const target = Math.min(Math.max(Math.floor(input.week), 0), weekCount - 1)
  const split = rowWeeklySplit(sheetRow, month)
  const explicit = split.source === "explicit"
  const rowWeeks = explicit ? foldWeeksIntoMonth(clampWeeks(split.weeks), month) : [0, 0, 0, 0, 0]
  // 행 쪽 주차 확도 — 적용 초안 행(장부 입력)의 자기 달은 저장된 주차별 확도, 그 밖의 시트 주차는 화면 칸과 같은 판정
  // (weekCellConfidences). 시트 주차 확도를 null 로 실으면 반영 때 확정 주차가 예정으로 떨어진다(R-14).
  const draftStates = sheetRow.draftMonth === month ? foldStates(weeklyConfidenceFromMetadata(sheetRow.draftMetadata), weekCount) : null
  const sheetStates = explicit ? weekCellConfidences(sheetRow, month, rowWeeks, ledgerMonthBucket(sheetRow, month, input.today)) : null
  const rowStates = draftStates || sheetStates ? rowWeeks.map((_value, index) => draftStates?.[index] ?? sheetStates?.[index] ?? null) : null
  let weeks: number[]
  let states: Array<DraftConfidence | null>
  let base: WeekCellCommitResult["base"] = explicit ? "sheet" : "empty"
  let replacedMonthDraft = false
  if (pending?.weekly) {
    weeks = foldWeeksIntoMonth(clampWeeks(pending.weekly), month)
    const pendingStates = foldStates(pending.weeklyConfidence, weekCount)
    states = weeks.map((_value, index) => pendingStates?.[index] ?? rowStates?.[index] ?? null)
    base = "pending"
  } else if (pending && pending.week != null) {
    weeks = rowWeeks.slice()
    const at = Math.min(Math.max(pending.week, 0), weekCount - 1)
    weeks[at] = Math.max(Number(pending.amount) || 0, 0)
    states = weeks.map((_value, index) =>
      index === at ? pending.weeklyConfidence?.[index] ?? pending.confidence ?? null : rowStates?.[index] ?? null,
    )
    base = "pending"
  } else {
    weeks = rowWeeks.slice()
    states = weeks.map((_value, index) => rowStates?.[index] ?? null)
    replacedMonthDraft = Boolean(pending)
  }
  weeks[target] = Math.max(Math.round(Number(input.amount) || 0), 0)
  const weeklyConfidence = weeks.map((value, index) => {
    if (!(value > 0)) return null
    return index === target ? input.confidence ?? "expected" : states[index] ?? null
  })
  return {
    amount: weeks.reduce((sum, value) => sum + value, 0),
    weekly: weeks,
    weeklyConfidence,
    week: target,
    base,
    replacedMonthDraft,
  }
}

/**
 * 아직 응답이 오지 않은(또는 방금 보낸) 칸 저장의 입력 → 병합 기준 요약(F-05). 호출부는 (행, 달)마다 마지막으로 보낸 입력을
 * 들고 있다가, 그 응답이 목록(drafts)에 들어오기 전에 같은 달을 다시 고치면 이것을 mergeWeekCellCommit 의 pendingDraft 로 넘긴다.
 */
export function pendingFromDraftInput(
  input: Pick<LedgerDraftInput, "kind" | "amount" | "metadata">,
  id = "in-flight",
): MatrixPendingDraft {
  return {
    id,
    kind: input.kind,
    amount: input.amount,
    confidence: draftConfidenceFromMetadata(input.metadata),
    weekly: mergedWeeklyFromMetadata(input.metadata),
    weeklyConfidence: weeklyConfidenceFromMetadata(input.metadata),
    confidenceTouched: input.metadata?.confidenceTouched === true,
    weeklyConfidenceTouched: weeklyConfidenceTouchedFromMetadata(input.metadata),
    week: weekIndexFromToken(metadataString(input.metadata, "week")),
  }
}

/** 칸 저장의 (행, 달) 키 — 같은 달의 다른 주차 저장도 같은 기준(마지막 입력)을 잇도록 주차는 넣지 않는다. */
export function cellCommitMonthKey(rowId: string, month: string, kind: DraftKind): string {
  return `${kind}::${matrixCoordKey({ rowId, month })}`
}

/**
 * 칸 저장 스냅샷의 행 요약(sourceSnapshot.row). 계약·경로·계약 목표·중요도(status · dealType · contractTarget · importance)를
 * 함께 싣는다(F-17) — 12/1 뒤에는 시트 행을 다시 읽을 수 없어 정정·장부 행이 자기 분류를 들고 있어야 신규/갱신·직접/채널
 * 합계와 DSH 실적 분해에서 '기타'로 빠지지 않는다. 장부에서 넣은 행(신규)의 칸을 고칠 때도 그 행의 분류를 잇는다(F-18).
 */
export function cellDraftSnapshotRow(
  row: Pick<LedgerRevenueRow, "id" | "customer" | "manager" | "team" | "region" | "productVersion" | "firstPayment" | "status" | "dealType" | "contractTarget" | "importance">,
  monthAmount: number,
): Record<string, unknown> {
  return {
    id: row.id,
    customer: row.customer,
    manager: row.manager,
    team: row.team,
    region: row.region,
    productVersion: row.productVersion,
    firstPayment: row.firstPayment ?? null,
    status: row.status ?? null,
    dealType: row.dealType ?? null,
    contractTarget: row.contractTarget ?? null,
    importance: row.importance ?? null,
    monthAmount,
  }
}

// 콕핏/입력 레일의 주차 그리드(W1~W5) 칸별 잠금 마스크 — "확정 주차 읽기전용, 빈 주차 추가만 허용"
// (2026-07-23, 매트릭스 규약과 동일). 확정으로 잠긴 달에서 이미 explicit 주차 금액이 있는 칸만 잠근다:
// 그 칸은 읽기전용으로 두어 실수 덮어쓰기를 막고(저장은 병합이라 확정 주차 보존), 빈 칸에만 아직 안 지난
// 주차를 새로 넣게 한다. explicit 주차가 없으면(월합계만/미입력) 개별로 보존할 주차가 없어 전(全) false를
// 돌려주고 — 그 경우 폼 전체 잠금(단일 금액 경로 가드, isDraftFormTargetLocked)이 확정 달을 그대로 보호한다.
export function weeklyEditLockMask(monthLocked: boolean, hasExplicitWeeks: boolean, weeks: number[]): boolean[] {
  if (!monthLocked || !hasExplicitWeeks) return [false, false, false, false, false]
  return Array.from({ length: 5 }, (_unused, index) => (weeks[index] ?? 0) > 0)
}

export const EMPTY_BUCKET: RevMonthlyBucket = { total: 0, confirmed: 0, high: 0, open: 0 }
