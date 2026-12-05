"use client"

// SalesLedgerWorkbench(부모)와 ledger/* 자식 섹션이 함께 쓰는 공유 심볼(타입·상수·헬퍼·프레젠테이션 컴포넌트).
// 자식 섹션이 부모 파일을 역import하던 부모↔자식 순환 참조를 없애기 위해 부모에서 물리 이동했다.
// 주의: 이 파일은 ../SalesLedgerWorkbench를 import하지 않는다 — 사이클 금지.

import { weekStartDays } from "@/lib/branch/sheet-weeks"
import dynamic from "next/dynamic"
import type { KeyboardEvent as ReactKeyboardEvent } from "react"
import { Loader2 } from "lucide-react"
import { CONFIDENCE_TOKENS } from "@/lib/branch/confidence-tokens"
import {
  ledgerMonthBucket,
  ledgerMonthNet,
  type LedgerRevenueBucket,
} from "@/lib/branch/computations/revenue-core"
import { formatMoney, formatPercent } from "@/lib/branch/ledger-format"
import { classifySalesLedgerProductCategory } from "@/lib/branch/product-category"
import type { BranchKpiMemberRow } from "../types"
// 초안 metadata 판독·장부 행 타입은 서버도 쓰도록 lib 로 옮겼다(2026-11-25) — 이 파일은 같은 이름으로 다시 내보낸다.
import {
  metadataString,
  mergedWeeklyFromMetadata,
  snapshotText,
  weeklyConfidenceFromMetadata,
  type DraftConfidence,
  type DraftKind,
} from "@/lib/branch/ledger-draft-metadata"
import type { LedgerRevenueRow } from "@/lib/branch/ledger-overlay"

// 포매터 SSOT는 lib/branch/ledger-format — 섹션 파일들이 shared를 단일 진입점으로 쓰도록 재수출한다.
export { formatMoney, formatPercent } from "@/lib/branch/ledger-format"

export {
  draftConfidenceFromMetadata,
  isDraftConfidence,
  mergedWeeklyFromMetadata,
  metadataString,
  weeklyConfidenceFromMetadata,
} from "@/lib/branch/ledger-draft-metadata"
export type { DraftConfidence, DraftKind } from "@/lib/branch/ledger-draft-metadata"
export type { LedgerRevenueRow } from "@/lib/branch/ledger-overlay"

export type DraftStatus = "draft" | "checked" | "applied" | "cancelled"

// 품질 웨이브 7 — 항목 4: draft 상태 라벨 SSOT. 이전엔 필터 탭("검토"/"체크"/"적용")과 배지
// ("검토 필요"/"체크 완료"/"적용됨")가 같은 상태를 서로 다른 말로 불렀다 — 뜻은 그대로 두고
// 표기만 이 상수로 통일한다("검토중"/"체크완료"/"적용완료" + 상쇄 표기). "대기"(open — draft와
// checked를 합친 필터 그룹핑)와 "전체"(all)는 단일 DraftStatus가 아니라 이 상수 밖에서 그대로
// 유지한다.
export const DRAFT_STATUS_LABELS: Record<DraftStatus, string> = {
  draft: "검토중",
  checked: "체크완료",
  applied: "적용완료",
  cancelled: "취소됨",
}

// 웨이브 5 — "되돌리기": applied인데 연결 entry가 상쇄된 경우만 "(상쇄)"를 덧붙인다. draft.status
// 자체는 상쇄 후에도 "applied" 그대로다(감사 추적 보존, 백엔드 계약) — 라벨에서만 구분한다.
export function draftStatusLabel(status: DraftStatus, reversed = false): string {
  if (status === "applied" && reversed) return `${DRAFT_STATUS_LABELS.applied}(상쇄)`
  return DRAFT_STATUS_LABELS[status]
}

export type DraftQueueMode = "server" | "local"

export type RevProductCategory = "all" | "software" | "hardware" | "unknown"

export type DraftOperation = "forecast-add" | "period-shift" | "quantity-change" | "amount-change"
export type RevWeeklySource = "explicit" | "inferred" | "month-only" | "empty"

export interface LedgerDraft {
  id: string
  kind: DraftKind
  status: DraftStatus
  sourceDealId?: string
  sourceSheetRow?: number | null
  sourceSnapshot?: Record<string, unknown>
  customer: string
  manager: string
  team: string
  month: string
  amount: number
  currency?: string
  note: string
  metadata?: Record<string, unknown>
  createdAt: string
  updatedAt: string
  // 라운드 4(P0-1·P0-2) — 서버 JSON에는 이미 실려 오던 필드인데 클라 타입에 없었다. 작성자·
  // 체크자 표시(자가 체크 배지 = createdBy === checkedBy)와 배치 API 409 문구 분기에 쓴다.
  createdBy?: string | null
  checkedBy?: string | null
  checkedAt?: string | null
}

// LedgerRevenueRow · DraftConfidence · metadataString · mergedWeeklyFromMetadata · weeklyConfidenceFromMetadata ·
// isDraftConfidence · draftConfidenceFromMetadata 는 lib/branch/{ledger-overlay, ledger-draft-metadata}.ts 로 옮겼다
// (서버 집계·대조 스크립트가 같은 함수를 쓴다). 위 export … from 으로 같은 이름을 다시 내보낸다.

export function isStoredProductCategory(value: unknown): value is Exclude<RevProductCategory, "all"> {
  return value === "software" || value === "hardware" || value === "unknown"
}

export function productCategoryFromText(...values: Array<string | null | undefined>): Exclude<RevProductCategory, "all"> {
  if (values.length >= 0) return classifySalesLedgerProductCategory({ rawText: values })
  const haystack = values.filter(Boolean).join(" ").toLowerCase()
  if (!haystack) return "unknown"
  if (/(^|\s)(hw|hardware)(\s|$)|하드웨어|전자칠판|칠판|보드|board|device|display|camera|terminal|tablet|장비|기기|패드/.test(haystack)) {
    return "hardware"
  }
  if (/(^|\s)(sw|software|saas)(\s|$)|소프트웨어|라이선스|license|licence|subscription|classin|online|cloud|platform|프로그램|서비스/.test(haystack)) {
    return "software"
  }
  return "unknown"
}

export function rowProductCategory(row: Pick<LedgerRevenueRow, "customer" | "productVersion" | "draftMetadata">): Exclude<RevProductCategory, "all"> {
  const stored = metadataString(row.draftMetadata, "productCategory")
  if (stored === "hardware") return "hardware"
  // 저장값이 software든 legacy unknown이든 HW가 아니면 전부 SW로 본다.
  if (isStoredProductCategory(stored)) return "software"
  return classifySalesLedgerProductCategory({
    product: row.productVersion,
    account: row.customer,
    rawText: row.draftMetadata,
  })
}

// 주차 입력 합계와 월 금액이 어긋난 검수 대상 행. 반올림 오차 ¥1 이내는 정상으로 본다.
// 시트에서 주차 셀만 고치고 월 합계를 안 고친(또는 반대) 케이스를 잡는 용도.
// 부호 그대로 비교한다(D2) — 환불 주가 섞인 달 [+100,000 · −130,000] 과 월 −30,000 은 맞는 달이다. 주차 값이 하나도 없는
// 달(월합계만 · 빈 달)은 비교하지 않는다. 월 금액은 순액(rowMonthNet — 0 이하로 자르지 않는다).
export function rowWeeklyMismatch(row: LedgerRevenueRow, month: string): { weekly: number; monthly: number; diff: number } | null {
  const weeks = rowSignedWeeks(row, month)
  if (!weeks || !weeks.some((value) => value !== 0)) return null
  const weekly = weeks.reduce((sum, value) => sum + value, 0)
  const monthly = rowMonthNet(row, month)
  const diff = weekly - monthly
  if (Math.abs(diff) <= 1) return null
  return { weekly, monthly, diff }
}

/** 한 행 × 한 달의 주차 원본 5칸(부호 그대로 — 환불 주는 음수). 주차 배열이 없으면 null. */
export function rowSignedWeeks(row: Pick<LedgerRevenueRow, "weeklyPayments">, month: string): number[] | null {
  const raw = row.weeklyPayments?.[month]
  if (!Array.isArray(raw)) return null
  return Array.from({ length: 5 }, (_unused, index) => {
    const value = Number(raw[index])
    return Number.isFinite(value) ? value : 0
  })
}

/**
 * 그 달에 시트 환불(음수)이 있다 — 순액이 음수이거나 음수 주차가 있다. 환불 달은 장부에서 고치지 않는다('환불 — 시트 값'):
 * 주차 병합 저장(metadata.weekly)은 음수 주차를 0 으로 읽고, 월 대체는 그 달을 통째로 바꿔 환불이 사라진다(환불 초안 종류는 아직 없다).
 */
export function rowMonthHasRefund(row: Pick<LedgerRevenueRow, "weeklyPayments" | "monthlyPayments" | "ledgerOrigin" | "draftMonth" | "revenue">, month: string): boolean {
  if (rowMonthNet(row, month) < 0) return true
  return rowSignedWeeks(row, month)?.some((value) => value < 0) ?? false
}

/** 환불 칸·달의 툴팁 문구(D2) — 매트릭스 칸·시트 칸·레일이 같은 말을 쓴다. */
export const REFUND_CELL_LABEL = "환불 — 시트 값"

// 웨이브 7 2단(I4) — 낙관적 잠금 충돌(409 {error, draft})의 사용자 안내 문구 SSOT. 큐 행 배지
// (recordErrors)·매트릭스 토스트·입력 레일 인라인 피드백이 같은 문장을 공유한다(표현 분화 금지).
// InputRailSection이 부모(SalesLedgerWorkbench)를 역import할 수 없어(순환 금지) 여기에 둔다.
export const DRAFT_CONFLICT_MESSAGE =
  "다른 곳에서 먼저 수정됨 — 서버 값으로 새로고침했습니다. 확인 후 다시 시도하세요."

// 웨이브 7 2단(I4) — POST 200 dedupedRecent(60초 내 동일 입력의 열린 초안 재사용, 더블클릭/더블탭
// 방어) 안내 문구 SSOT. "저장은 됐지만 새 초안이 생긴 건 아니다"를 알려 중복 생성 오인을 막는다.
export const DRAFT_DEDUPED_RECENT_NOTICE =
  "직전 동일 초안 재사용됨 — 60초 내 같은 내용의 초안이 이미 있어 새로 만들지 않았습니다."

// M9-3 — 잠긴 (행, 월) 셀에 수정 초안을 저장하려 할 때의 안내 문구 SSOT. 콕핏 편집기·입력 레일이
// 각자 복붙하던 리터럴을 하나로 통합한다(표현 분화 금지). 제출 사전차단 경고·인라인 배지가 공유한다.
// 2026-11-25: 시트 환불이 든 달도 잠긴다(D2 '환불 — 시트 값') — 괄호 안 예시에 환불을 더했다.
export const LOCK_WARNING_TEXT =
  "이 딜의 해당 월 셀은 이미 잠겨 있습니다(시트 확정·환불·장부 반영 등) — 수정 초안을 저장할 수 없습니다. 다른 월을 선택하거나 체크 큐에서 확인하세요."

// 입력 레일 저장 결과(품질 웨이브 3, 항목 3) — persisted: 서버에 실제로 저장됐으면 true,
// 로컬 폴백(장부 적용 불가)이면 false. deduped: 새 초안을 만드는 대신 같은 딜·같은 셀(월/주차)에
// 이미 열린 초안을 갱신했으면 true(이중계상 가드 발동) — InputRailSection이 "이미 대기 초안
// 있음" 인라인 안내에 쓴다.
export interface DraftSaveResult {
  persisted: boolean
  deduped: boolean
  /** 품질 웨이브 4 — 항목 2: new-row 저장 시 같은 고객명·월 조합의 열린(draft|checked) 신규 초안이
      이미 있으면 true — edit-row의 deduped(자동 PATCH 재지정)와 달리 저장은 그대로 진행(POST)하고
      경고만 얹는다. new-row는 아직 매트릭스 행이 없어 "같은 딜"인지 확정할 수 없기 때문. */
  duplicateWarning?: boolean
  /** 웨이브 7 2단(I4): 낙관적 잠금 충돌(409) — 이번 수정은 반영되지 않았고, 큐의 해당 초안은
      응답에 실려 온 서버 현재본으로 새로고침됐다. 편집 상태는 유지된다(확인 후 재시도). */
  conflict?: boolean
  /** 웨이브 7 2단(I4): POST가 60초 내 동일 입력의 열린 초안을 재사용(200)했음 — 새 초안 아님. */
  dedupedRecent?: boolean
  /** 웨이브 7 2단(I4): 서버 검증 거부(400) 문구 그대로(예: "감액은 장부 가감으로 처리하세요…") —
      큐 강등·로컬 폴백 없이 이 문구만 노출한다. */
  validationMessage?: string
  /**
   * 바로 저장(T-D1)으로 시트에 바로 썼을 때의 결과 — 있으면 큐 문구("체크 큐에서 검수") 대신 이것을 말한다.
   * ok: 시트에 들어갔다 · queued: 시트 쓰기가 꺼져 예전 큐로 들어갔다 · message: 서버 문구(거절이면 그대로).
   */
  directOutcome?: { ok: boolean; queued?: boolean; message: string }
}

// M9-2 — DraftSaveResult → 저장 인라인 피드백({kind, text}) 매핑 SSOT. 콕핏 편집기·입력 레일의
// runSave가 각자 복붙하던 6분기(conflict → validationMessage → !persisted → dedupedRecent →
// deduped → duplicateWarning → 성공)를 순수 함수 하나로 합쳐 문구 드리프트를 없앤다. 분기 순서와
// 문구는 기존 그대로다(변경 시 두 표면 동시 반영). DRAFT_CONFLICT_MESSAGE·
// DRAFT_DEDUPED_RECENT_NOTICE는 각 문구 SSOT를 재사용한다.
export function resultToDraftFeedback(
  result: DraftSaveResult,
): { kind: "success" | "error" | "warning"; text: string } {
  if (result.directOutcome) {
    // 바로 저장(T-D1) — 시트에 바로 썼거나(성공) 거절됐다(서버 문구 그대로). 꺼짐이면 예전 큐로 들어갔다.
    const outcome = result.directOutcome
    if (outcome.queued) return { kind: "success", text: "시트 쓰기가 꺼져 있어 체크 큐에 넣었습니다 — 체크 큐에서 반영하면 장부에 들어갑니다." }
    return outcome.ok ? { kind: "success", text: outcome.message || "시트에 저장했습니다." } : { kind: "error", text: outcome.message }
  }
  if (result.conflict) {
    // 낙관적 잠금 충돌(409) — 이번 수정 미반영, 큐 해당 초안은 서버 현재본으로 새로고침됨.
    return { kind: "error", text: DRAFT_CONFLICT_MESSAGE }
  }
  if (result.validationMessage) {
    // 서버 검증 거부(400) — 서버 문구 그대로.
    return { kind: "error", text: result.validationMessage }
  }
  if (!result.persisted) {
    // 서버 저장 실패(장부 적용 불가) — createDraft 로컬 폴백/updateDraft 실패 공통 문구.
    return { kind: "error", text: "서버 저장에 실패했습니다(장부 적용 불가) — 잠시 후 다시 시도하거나 재연결 후 저장하세요." }
  }
  if (result.dedupedRecent) {
    // POST 200 재사용(60초 내 동일 입력 방어) — 새 초안이 생긴 게 아님을 명시.
    return { kind: "success", text: `${DRAFT_DEDUPED_RECENT_NOTICE} 체크 큐에서 검수(체크 → 적용) 후 장부에 반영됩니다.` }
  }
  if (result.deduped) {
    // 이중계상 가드 — 같은 딜·같은 셀에 이미 열린 초안이 있어 새로 만들지 않고 그 초안을 갱신했다.
    return { kind: "success", text: "이미 대기 초안 있음 — 수정으로 반영됩니다. 체크 큐에서 검수(체크 → 적용) 후 장부에 반영됩니다." }
  }
  if (result.duplicateWarning) {
    // new-row는 매트릭스 대응 행이 없어 자동 재지정할 수 없다. 저장은 진행하고 경고만.
    return { kind: "warning", text: "저장 완료 — 같은 고객·월에 이미 열린 신규 초안이 있습니다. 체크 큐에서 중복 여부를 확인하세요." }
  }
  return { kind: "success", text: "저장 완료 — 체크 큐에서 검수(체크 → 적용) 후 장부에 반영됩니다." }
}

export interface DraftForm {
  operation: DraftOperation
  customer: string
  manager: string
  team: string
  productCategory: Exclude<RevProductCategory, "all">
  month: string
  fromMonth: string
  week: string
  confidence: DraftConfidence
  amount: string
  quantity: string
  note: string
  /** 주차 분해 입력(Ledger-1a "주차별 입력 — 금액만 넣으면 월 합 자동" + Cockpit-1c 주차 그리드):
      true면 amount(단일 금액 버퍼) 대신 weekly 5칸 버퍼가 저장 금액의 원천이 된다 —
      월 합 = 주차 자동합계(직접 수정 불가). 저장 계약은 draftWeeklySaveContract 참조. */
  weeklyMode: boolean
  /** W1~W5 문자열 입력 버퍼 5칸(빈 칸 허용). 숫자 해석·음수/비숫자 0 처리는 draftWeeklyAmounts. */
  weekly: string[]
  /** 라운드 3(P1): W1~W5 주차별 확도 버퍼 5칸(weekly와 병렬, 빈 칸 없음 — 항상 3단 중 하나).
      저장 시에는 금액>0 주차만 이 값이 실리고 나머지는 null로 정규화된다(draftWeeklySaveContract). */
  weeklyConfidence: DraftConfidence[]
  /** REV 시트 쓰기(ADR-011): 사용자가 이 폼에서 확도 버튼을 직접 눌렀는지. 폼을 여는 시드(행 확도·콕핏 톤)는 고른 것이
      아니다 — 시드는 시트 글자색과 다를 수 있어(시트 행은 늘 '예정'으로 시드) 그대로 실으면 손대지 않은 칸 색을 덮는다.
      저장 때 metadata.confidenceTouched 로 실린다. 없으면 false. */
  confidenceTouched?: boolean
  /** 주차별 확도 직접 선택 표시 5칸(weeklyConfidence 와 병렬). 주차 분해 저장 때 metadata.weeklyConfidenceTouched 로
      실린다(금액>0 주차만). 없으면 전부 false. */
  weeklyConfidenceTouched?: boolean[]
  /** 신규 행 계약(F-18) — 시트 Status 어휘 'New'(신규) · 'Renew'(갱신). 신규 입력은 반드시 고른다(newRowClassificationMissing).
      저장 때 sourceSnapshot.status 로 실린다(newRowClassificationSnapshot). 비었으면 null·생략. */
  contract?: NewRowContract | null
  /** 신규 행 경로(F-18) — 시트 Type 어휘 'Direct'(직접) · 'Channel'(채널). 저장 때 sourceSnapshot.dealType. */
  channel?: NewRowChannel | null
}

// ── 신규 행 계약·경로(F-18) ─────────────────────────────────────────────────────────────────────
// 장부에서만 넣은 행은 시트 행이 없어 계약(Status)·경로(Type)를 따로 받는다 — 없으면 신규/갱신·직접/채널 합계와 12/1 뒤
// DSH 실적 분해(SW/HW × New/Renew × Direct/Channel)에서 '기타'·'(미구분)'으로 빠진다. 값은 시트 어휘 그대로 싣는다
// (contractLabel · channelLabel · DSH 분해가 같은 말을 읽는다).

export type NewRowContract = "New" | "Renew"
export type NewRowChannel = "Direct" | "Channel"

export const NEW_ROW_CONTRACT_OPTIONS: ReadonlyArray<{ id: NewRowContract; label: string }> = [
  { id: "New", label: "신규" },
  { id: "Renew", label: "갱신" },
]

export const NEW_ROW_CHANNEL_OPTIONS: ReadonlyArray<{ id: NewRowChannel; label: string }> = [
  { id: "Direct", label: "직접" },
  { id: "Channel", label: "채널" },
]

/** 신규 입력 저장 전 검증 문구 — 레일·콕핏이 같은 말을 쓴다. */
export const NEW_ROW_CLASSIFICATION_MESSAGE = "계약·경로를 고르세요"

/** 시트·스냅샷 글자 → 계약 값. 'New'·'신규' → New, 'Renew'·'갱신' → Renew, 그 밖은 null. */
export function parseNewRowContract(value: unknown): NewRowContract | null {
  if (typeof value !== "string") return null
  const text = value.trim().toLowerCase()
  if (text === "new" || text === "신규") return "New"
  if (text === "renew" || text === "갱신") return "Renew"
  return null
}

/** 시트·스냅샷 글자 → 경로 값. 'Direct'·'직접' → Direct, 'Channel'·'채널' → Channel, 그 밖은 null. */
export function parseNewRowChannel(value: unknown): NewRowChannel | null {
  if (typeof value !== "string") return null
  const text = value.trim().toLowerCase()
  if (text === "direct" || text === "직접") return "Direct"
  if (text === "channel" || text === "채널") return "Channel"
  return null
}

/** 신규 입력인데 계약·경로 중 하나라도 비었나. */
export function newRowClassificationMissing(form: Pick<DraftForm, "contract" | "channel">): boolean {
  return !parseNewRowContract(form.contract) || !parseNewRowChannel(form.channel)
}

/** 신규 행 sourceSnapshot 에 얹을 분류 — { status: 'New'|'Renew', dealType: 'Direct'|'Channel' }. 하나라도 비면 null. */
export function newRowClassificationSnapshot(
  form: Pick<DraftForm, "contract" | "channel">,
): { status: NewRowContract; dealType: NewRowChannel } | null {
  const status = parseNewRowContract(form.contract)
  const dealType = parseNewRowChannel(form.channel)
  return status && dealType ? { status, dealType } : null
}

/**
 * 신규 행 저장 스냅샷 — 기존 스냅샷(재편집 초안의 sourceSnapshot 등)에 status·dealType 을 맨 위 키로 얹는다(snapshotText 는
 * 맨 위 키를 먼저 읽는다). 폼에 분류가 없으면 기존 스냅샷 그대로.
 */
export function withNewRowClassification(
  snapshot: Record<string, unknown> | null | undefined,
  form: Pick<DraftForm, "contract" | "channel">,
): Record<string, unknown> | undefined {
  const classification = newRowClassificationSnapshot(form)
  if (!classification) return snapshot ?? undefined
  return { ...(snapshot ?? {}), ...classification }
}

/** 초안 sourceSnapshot(또는 행)의 status·dealType → 폼 계약·경로(재편집 프리필). 모르는 값은 null. */
export function draftFormClassificationFromSnapshot(
  snapshot: Record<string, unknown> | null | undefined,
): { contract: NewRowContract | null; channel: NewRowChannel | null } {
  return {
    contract: parseNewRowContract(snapshotText(snapshot, "status")),
    channel: parseNewRowChannel(snapshotText(snapshot, "dealType")),
  }
}

/**
 * 신규 입력 계약·경로 선택(F-18) — 레일(InputRailSection)·콕핏(CockpitEditor)이 같은 칸을 쓴다. 폼 안에 있지만 required 속성은
 * 달지 않는다(같은 폼의 수정 초안 저장까지 브라우저 검증이 막는다) — 신규 저장 버튼이 newRowClassificationMissing 으로 막는다.
 */
export function NewRowClassificationFields({
  contract,
  channel,
  onChange,
  variant = "rail",
  caption,
}: {
  contract: NewRowContract | null | undefined
  channel: NewRowChannel | null | undefined
  onChange: (next: { contract?: NewRowContract | null; channel?: NewRowChannel | null }) => void
  variant?: "rail" | "cockpit"
  /** 칸 아래 한 줄(예: 선택한 행이 있을 때 "신규 입력에만 쓰입니다"). */
  caption?: string
}) {
  const labelClass = "block text-[11px] font-bold text-[#615D59]"
  const controlClass = variant === "cockpit"
    ? "mt-1 h-9 w-full rounded-lg border border-[rgba(0,0,0,0.08)] bg-[#FAFAF8] px-2.5 text-[12px] font-semibold text-[#111110] outline-none transition focus:border-[#084734] focus:bg-white"
    : "mt-1 h-9 w-full rounded-md border border-[rgba(0,0,0,0.08)] bg-white px-2 text-[12px] font-semibold text-[#111110] outline-none"
  const contractValue = parseNewRowContract(contract) ?? ""
  const channelValue = parseNewRowChannel(channel) ?? ""
  return (
    <div>
      <div className={variant === "cockpit" ? "grid grid-cols-2 gap-3" : "grid grid-cols-2 gap-2"}>
        <label className={labelClass}>
          계약
          <select
            value={contractValue}
            aria-required="true"
            aria-invalid={contractValue === "" || undefined}
            onChange={(event) => onChange({ contract: parseNewRowContract(event.target.value) })}
            className={controlClass}
          >
            <option value="">고르세요</option>
            {NEW_ROW_CONTRACT_OPTIONS.map((option) => (
              <option key={option.id} value={option.id}>{option.label}</option>
            ))}
          </select>
        </label>
        <label className={labelClass}>
          경로
          <select
            value={channelValue}
            aria-required="true"
            aria-invalid={channelValue === "" || undefined}
            onChange={(event) => onChange({ channel: parseNewRowChannel(event.target.value) })}
            className={controlClass}
          >
            <option value="">고르세요</option>
            {NEW_ROW_CHANNEL_OPTIONS.map((option) => (
              <option key={option.id} value={option.id}>{option.label}</option>
            ))}
          </select>
        </label>
      </div>
      {caption && <p className="mt-1 text-[10.5px] leading-relaxed text-[#615D59]">{caption}</p>}
    </div>
  )
}

/** 장부 행(시트 행·장부 행)의 status·dealType → 폼 계약·경로(같은 고객 신규 입력 프리필). */
export function draftFormClassificationFromRow(
  row: Pick<LedgerRevenueRow, "status" | "dealType"> | null | undefined,
): { contract: NewRowContract | null; channel: NewRowChannel | null } {
  return { contract: parseNewRowContract(row?.status), channel: parseNewRowChannel(row?.dealType) }
}

/** 확도 일괄 버튼 — 단일 확도와 주차 5칸을 모두 직접 고른 것으로 표시한다. */
export function draftFormWithConfidence(form: DraftForm, confidence: DraftConfidence): DraftForm {
  return {
    ...form,
    confidence,
    weeklyConfidence: defaultDraftWeeklyConfidence(confidence),
    confidenceTouched: true,
    weeklyConfidenceTouched: [true, true, true, true, true],
  }
}

/** 주차 확도 한 칸 — 그 주차만 직접 고른 것으로 표시한다. */
export function draftFormWithWeekConfidence(form: DraftForm, index: number, confidence: DraftConfidence): DraftForm {
  const touched = Array.from({ length: 5 }, (_, i) => form.weeklyConfidenceTouched?.[i] === true)
  touched[index] = true
  return {
    ...form,
    weeklyConfidence: form.weeklyConfidence.map((value, i) => (i === index ? confidence : value)),
    weeklyConfidenceTouched: touched,
  }
}

/**
 * 저장 metadata 의 확도 선택 표시(REV 시트 쓰기). 주차 분해 저장이면 금액>0 주차 중 직접 고른 칸만 true 인 5칸과 그
 * 합(하나라도 고름), 단일 금액 저장이면 폼의 단일 표시와 null.
 */
export function draftFormConfidenceTouchedMetadata(
  form: Pick<DraftForm, "confidenceTouched" | "weeklyConfidenceTouched">,
  weeklyConfidence: Array<DraftConfidence | null> | null,
): { confidenceTouched: boolean; weeklyConfidenceTouched: boolean[] | null } {
  if (!weeklyConfidence) return { confidenceTouched: form.confidenceTouched === true, weeklyConfidenceTouched: null }
  const weeklyConfidenceTouched = weeklyConfidence.map(
    (state, index) => state != null && form.weeklyConfidenceTouched?.[index] === true,
  )
  return { confidenceTouched: weeklyConfidenceTouched.some(Boolean), weeklyConfidenceTouched }
}

// 결정 D6(입력 속도 라운드 2026-09-20 §8.5): 확도 어휘("고확도")는 바꾸지 않고, 대신 버튼
// title/aria-label에 병기할 짧은 설명을 hint로 SSOT에 얹는다 — 소비처가 각자 문구를 베끼면
// 드리프트가 생기므로 label 옆에 같이 둔다(다른 소비처는 label/id만 쓰므로 무영향).
export const DRAFT_CONFIDENCE_OPTIONS: Array<{ id: DraftConfidence; label: string; hint: string }> = [
  { id: "expected", label: "예정", hint: "예정 — 아직 확정되지 않은 예상 매출" },
  { id: "high-confidence", label: "고확도", hint: "고확도 — 90%+ 마감 임박(시트 파랑)" },
  { id: "confirmed", label: "확정", hint: "확정 — 입금·계약 확정" },
]

export interface KpiMetricView {
  metric: string
  goal: number
  actual: number
  pct: number
}

export interface RevWeekPoint {
  week: string
  confirmed: number
  highConfidence: number
  open: number
  inferred: number
  monthlyOnly: number
  total: number
  rows: number
}

export interface RevWeeklySplit {
  source: RevWeeklySource
  weeks: number[]
  total: number
}

// 다중월 매트릭스 셀 1칸의 확도 분해. total = confirmed + high + open (불변식). 장부 매출 버킷(revenue-core)과 같은 모양 —
// 부호 그대로(환불 달은 total < 0).
export type RevMonthlyBucket = LedgerRevenueBucket

// 모바일 카드·데스크톱 테이블이 공유하는 행 단위 파생값. 두 렌더가 각자 계산하던
// draftRow/productCategory/weeklySplit/monthAmount/mismatch를 한 번만 계산해 재사용한다.
export interface RevRowView {
  row: LedgerRevenueRow
  draftRow: boolean
  productCategory: Exclude<RevProductCategory, "all">
  weeklySplit: RevWeeklySplit
  monthAmount: number
  monthConfirmedAmount: number
  mismatch: { weekly: number; monthly: number; diff: number } | null
  // 다중월 매트릭스용: 회계연도 12개월 각 셀 버킷 + 행 연간 합계(행 1패스 캐시).
  monthlyByMonth: Record<string, RevMonthlyBucket>
  annual: RevMonthlyBucket
  /** 품질 웨이브 4 — 항목 1: 이 딜의 어떤 월이 이미 적용된 수정(edit-row) 초안으로 대체됐는지
      (editRowOverrideMonths). 그 달은 원본 금액이 0으로 지워져도(adjustedSheetRows) 재편집 가능한
      빈 칸으로 보이면 안 된다 — isMatrixCellLocked에 넘겨 금액과 무관하게 재잠금시킨다. */
  correctedMonths?: Set<string> | null
}

// 같은 고객(normalizedAccountKey — lib/branch/account-key.ts SSOT)의 HW/SW/미분류 행 묶음.
// REV 테이블은 이 그룹 단위로 페이지네이션·아코디언을 돌리고, 하위 행은 그룹을 펼쳤을 때 노출된다.
export interface RevCustomerGroup {
  key: string
  customer: string
  rows: LedgerRevenueRow[]
  monthTotal: number
  monthConfirmed: number
  revenueTotal: number
  weeks: number[]
  hasExplicitWeeks: boolean
  monthOnlyAmount: number
  categoryTotals: Record<Exclude<RevProductCategory, "all">, number>
  categories: Array<Exclude<RevProductCategory, "all">>
  // 고객 펼침 시 카테고리(HW/SW)별 합산 1행을 그리기 위한 12개월 소계 + 연간 소계(카테고리 존재시만).
  categoryMonthly: Partial<Record<Exclude<RevProductCategory, "all">, Record<string, RevMonthlyBucket>>>
  categoryAnnual: Partial<Record<Exclude<RevProductCategory, "all">, RevMonthlyBucket>>
  managers: string[]
  teams: string[]
  regions: string[]
  hasDraft: boolean
  // 검수 배지: selectedMonth가 아니라 표시 열(12개월) 전체에서 주차↔월 불일치가 있는
  // 딜 행 수. mismatchMonths는 불일치가 발견된 달들(회계연도 순 정렬) — 가장 이른 문제월 표시용.
  mismatchCount: number
  mismatchMonths: string[]
  // 다중월 매트릭스: 회계연도 12개월 각각의 확도 분해 + 연간 합계(그룹 1패스 계산).
  monthlyTotals: Record<string, RevMonthlyBucket>
  annualTotal: RevMonthlyBucket
}

export interface KpiMemberView {
  row: BranchKpiMemberRow
  metrics: KpiMetricView[]
  activityGoal: number
  activityActual: number
  activityPct: number
}

export const REV_PRODUCT_FILTERS: Array<{ id: RevProductCategory; label: string }> = [
  { id: "all", label: "상품 전체" },
  { id: "software", label: "SW" },
  { id: "hardware", label: "HW" },
]

export const DRAFT_OPERATIONS: Array<{ id: DraftOperation; label: string; description: string }> = [
  { id: "forecast-add", label: "예상 매출 추가", description: "새 고객 또는 기존 고객의 예상 금액을 큐에 올립니다." },
  { id: "period-shift", label: "기간 이동", description: "예상 매출이 다른 월/주차로 밀릴 때 사용합니다." },
  { id: "quantity-change", label: "예상 수량 변경", description: "라이선스/장비 수량 변화와 금액 변경을 함께 남깁니다." },
  { id: "amount-change", label: "금액 수정", description: "기존 REV 행의 금액 보정 초안을 만듭니다." },
]

export function formatMonthLabel(ym: string): string {
  const [year, month] = ym.split("-")
  return `${year}.${Number(month)}`
}

export function formatDateTime(value: string | null | undefined) {
  if (!value) return "미확인"
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString("ko-KR", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
}

export function productCategoryMeta(category: RevProductCategory) {
  if (category === "software") {
    return {
      label: "SW",
      shortLabel: "SW",
      className: "border-[#084734]/15 bg-gradient-to-b from-[#F2FAF6] to-[#E6F5ED] text-[#084734] shadow-xs",
      color: "#084734",
    }
  }
  if (category === "hardware") {
    // 품질 웨이브 6 — 항목 5: 이전엔 "예정" 확도 칩(CONFIDENCE_TOKENS.expected.chipClass)·
    // "월합계만" 배지(WeeklySourceBadge)와 byte-identical한 Warning 톤(#ECD29C/#FBF1E0/#7A520F)을
    // 써서 세 서로 다른 개념이 같은 색으로 충돌했다. HW는 카테고리 구분일 뿐 경고 신호가 아니므로
    // 뉴트럴로 분리 — "월합계만"은 주의가 필요한 신호라 Warning 톤을 그대로 유지한다.
    return {
      label: "HW",
      shortLabel: "HW",
      className: "border-[rgba(0,0,0,0.08)] bg-[#F6F5F4] text-[#615D59]",
      color: "#615D59",
    }
  }
  if (category === "unknown") {
    // 과거 저장 데이터 호환용 — 신규 분류는 HW 아니면 전부 SW.
    return {
      label: "SW",
      shortLabel: "SW",
      className: "border-[#084734]/15 bg-gradient-to-b from-[#F2FAF6] to-[#E6F5ED] text-[#084734] shadow-xs",
      color: "#084734",
    }
  }
  return {
    label: "전체",
    shortLabel: "전체",
    className: "border-[rgba(0,0,0,0.08)] bg-white text-[#615D59]",
    color: "#615D59",
  }
}

export function ProductCategoryPill({ category, compact = false }: { category: RevProductCategory; compact?: boolean }) {
  const meta = productCategoryMeta(category)
  return (
    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold ${meta.className}`}>
      {compact ? meta.shortLabel : meta.label}
    </span>
  )
}

export function kpiStatusTone(pct: number) {
  if (pct >= 100) return { label: "초과", className: "bg-[#E8F6EF] text-[#084734] font-bold" }
  if (pct >= 75) return { label: "순항", className: "bg-[#F6F5F4] text-[#615D59]" }
  return { label: "주의", className: "bg-[#FBF1E0] text-[#7A520F]" }
}

export function safeAmount(value: string) {
  const normalized = value.replace(/[^\d.-]/g, "")
  const numeric = Number(normalized)
  return Number.isFinite(numeric) ? numeric : 0
}

// ── 주차 분해 입력(입력 레일) — Ledger-1a 편집 다이얼로그·Cockpit-1c 주차 그리드 이식 ──
// 원칙: 월 합 = 주차 자동합계(직접 수정 불가). 저장은 onCommitCell의 주차 병합 초안과 동일한
// metadata 키 규약(weekly 5칸 숫자 + week:"month" + amount=주차 합)을 재사용한다(서버 스키마 호환).

// firstPaymentWeekIndex(ceil(day/7), 4주 상한)와 동일한 달력 구획 라벨 — ForecastBoard 칼럼
// 헤더와 입력 레일 주차 그리드가 공유한다. SSOT는 이 파일(ForecastBoard는 여기서 재수입 —
// shared→ForecastBoard 역방향 import 금지, 사이클 방지).
export const FORECAST_WEEK_RANGE_LABELS = ["1–7일", "8–14일", "15–21일", "22–28일", "29일~"] as const

// 달마다 다른 주차 칸 날짜 구간 — 시트 v2 규칙(월~일, w1 = 1일, w2.. = 그 뒤 월요일마다, 마지막 칸이 남은 날 전부).
// 시작일은 lib/branch/sheet-weeks.ts weekStartDays 한 곳에서 받는다. 2026-12 → ["1–6일", "7–13일", "14–20일", "21–27일", "28–31일"].
// 그 달에 없는 주차(2월 W5)는 "없음". 달을 모르면 예전 고정 라벨(FORECAST_WEEK_RANGE_LABELS)로 돌아간다.
export function weekRangeLabels(month: string | null | undefined): string[] {
  if (!month || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return [...FORECAST_WEEK_RANGE_LABELS]
  const starts = weekStartDays(month)
  const count = ledgerMonthWeekCount(month)
  const [year, mon] = month.split("-").map(Number)
  const lastDay = new Date(Date.UTC(year, mon, 0)).getUTCDate()
  return starts.map((start, index) => {
    if (index >= count) return "없음"
    const end = index === count - 1 ? lastDay : Math.min(lastDay, starts[index + 1] - 1)
    return start === end ? `${start}일` : `${start}–${end}일`
  })
}

// 주차 분해 입력을 노출·저장하는 작업 유형 — forecast-add·amount-change만. 기간 이동(period-shift)·
// 수량 변경(quantity-change)은 기존 단일 금액 UX를 유지한다(이동 프리뷰·수량 검증 위에 주차
// 그리드까지 겹치면 폼이 과밀해지는 것을 피한 스코프 결정 — InputRailSection 노출 조건과
// buildDraftInput 저장 계약이 같은 게이트를 쓴다).
export function operationSupportsWeeklySplit(operation: DraftOperation): boolean {
  return operation === "forecast-add" || operation === "amount-change"
}

// 주차 입력 버퍼 5칸 초기값 — defaultDraftForm·프리필·리셋 경로가 공유(항상 새 배열 반환).
export function emptyDraftWeekly(): string[] {
  return ["", "", "", "", ""]
}

// 주차별 확도 버퍼 5칸 초기값 — emptyDraftWeekly와 대칭(항상 새 배열 반환). 프리필/리셋 경로가
// 초안 단위 확도(또는 기본 "expected")로 전 주차를 시드할 때 쓴다.
export function defaultDraftWeeklyConfidence(confidence: DraftConfidence): DraftConfidence[] {
  return Array.from({ length: 5 }, () => confidence)
}

// 우세 확도(라운드 3 P1): 금액 합이 가장 큰 확도 버킷. 동률은 낮은 확도
// (expected < high-confidence < confirmed) 우선 — 낮은 쪽을 남겨야 큐 배지·매트릭스 pending 등
// metadata.confidence 소비자가 미확정 금액을 상향 왜곡하지 않는다. 상태 null(확도 미기록)인
// 금액>0 주차도 같은 이유로 예정(expected) 버킷으로 계상한다.
export function dominantWeeklyConfidence(
  weekly: number[],
  states: Array<DraftConfidence | null>,
): DraftConfidence {
  const sums: Record<DraftConfidence, number> = { expected: 0, "high-confidence": 0, confirmed: 0 }
  weekly.forEach((value, index) => {
    if (!(value > 0)) return
    sums[states[index] ?? "expected"] += value
  })
  let dominant: DraftConfidence = "expected"
  if (sums["high-confidence"] > sums[dominant]) dominant = "high-confidence"
  if (sums.confirmed > sums[dominant]) dominant = "confirmed"
  return dominant
}

/**
 * 시트 '2. REV' 에서 그 달의 주차 칸 수 — 2월만 W1~W4, 나머지는 W1~W5(시트 머리 '5w' 7월 포함, F-31). 칸 머리는 모든 행이
 * 함께 쓰므로 행의 글자색 길이가 아니라 달력 규칙으로 정한다. 시트 쓰기도 2월 W5 값을 W4 에 합친다(sheet-writeback/target).
 */
export function ledgerMonthWeekCount(month: string): number {
  return month.endsWith("-02") ? 4 : 5
}

/** 그 달에 없는 주차(2월 W5)의 값을 마지막 주차로 합친다 — 5칸 그대로, 없는 주차는 0. */
export function foldWeeksIntoMonth(weeks: readonly number[], month: string | null | undefined): number[] {
  const out = Array.from({ length: 5 }, (_unused, index) => Number(weeks[index] ?? 0) || 0)
  const weekCount = month ? ledgerMonthWeekCount(month) : 5
  for (let index = weekCount; index < 5; index += 1) {
    out[weekCount - 1] += out[index]
    out[index] = 0
  }
  return out
}

// 문자열 버퍼 5칸 → 숫자 5칸. 음수/비숫자는 0 처리(감액은 장부 가감 입력 사용 — 매트릭스 셀
// onAmountClamped와 동일 규약). 버퍼가 5칸 미만이어도 항상 5칸으로 정규화한다.
export function draftWeeklyAmounts(weekly: string[]): number[] {
  return Array.from({ length: 5 }, (_, index) => Math.max(safeAmount(weekly[index] ?? ""), 0))
}

// 월 합 = 주차 자동합계 — 표시(읽기전용 굵은 합계)와 검증(주차 합>0)이 같은 산식을 소비한다.
export function draftWeeklyTotal(weekly: string[]): number {
  return draftWeeklyAmounts(weekly).reduce((sum, value) => sum + value, 0)
}

// 저장 계약: weeklyMode + 지원 작업 유형 + 주차 합>0이면 { amount: 주차 합, weekly: 5칸 숫자,
// week: "month", weeklyConfidence: 5칸 확도, dominantConfidence: 우세 확도 }를 돌려준다 —
// buildDraftInput이 amount(draftForm.amount 무시)·metadata.weekly·metadata.week·
// metadata.weeklyConfidence(라운드 3 P1)·metadata.confidence(우세 확도 자동 기록)에 그대로 싣는다.
// weeklyConfidence는 금액>0 주차만 폼 버퍼 값, 금액 0/빈 주차는 반드시 null(스키마 계약).
// 조건 미충족이면 null(기존 단일 금액 경로 그대로 — 그 경로는 weeklyConfidence: null 명시).
// form.month 가 2월이면 W5 값을 W4 에 합친다(시트에 W5 가 없다, F-31) — W4 확도가 없으면 W5 확도를 쓴다.
export function draftWeeklySaveContract(
  form: Pick<DraftForm, "operation" | "weeklyMode" | "weekly" | "weeklyConfidence"> & Partial<Pick<DraftForm, "month">>,
): {
  amount: number
  weekly: number[]
  week: "month"
  weeklyConfidence: Array<DraftConfidence | null>
  dominantConfidence: DraftConfidence
} | null {
  if (!form.weeklyMode || !operationSupportsWeeklySplit(form.operation)) return null
  const raw = draftWeeklyAmounts(form.weekly)
  const weekly = foldWeeksIntoMonth(raw, form.month)
  const amount = weekly.reduce((sum, value) => sum + value, 0)
  if (amount <= 0) return null
  const weekCount = form.month ? ledgerMonthWeekCount(form.month) : 5
  const weeklyConfidence = weekly.map((value, index) => {
    if (!(value > 0)) return null
    const own = raw[index] > 0 ? form.weeklyConfidence[index] : null
    // 합쳐진 마지막 주차 — 자기 값이 없으면 합쳐 들어온 주차의 확도를 쓴다.
    const folded = index === weekCount - 1 ? form.weeklyConfidence.slice(weekCount).find((_value, offset) => raw[weekCount + offset] > 0) : null
    return own ?? folded ?? form.weeklyConfidence[index] ?? "expected"
  })
  return {
    amount,
    weekly,
    week: "month",
    weeklyConfidence,
    dominantConfidence: dominantWeeklyConfidence(weekly, weeklyConfidence),
  }
}

// ── REV 행 단위 파생 헬퍼 (워크벤치에서 물리 이동, 2026-07-16 역할 재배분) ──
// buildRevWeekProjection을 KR Team 개요(sections/RevenueFlowSection)가 함께 소비하게 되면서
// 부모(SalesLedgerWorkbench) 역import 없이 공유하도록 의존 클로저째로 이 파일에 둔다.

export function mapNumberValue(map: Record<string, number> | null | undefined, key: string) {
  const value = Number(map?.[key] ?? 0)
  return Number.isFinite(value) ? value : 0
}

// 편집 · 잠금 · 주차 분해 전용(양수만). 합계 · 필터 · 표시는 rowMonthBucket(workbench-shared) / rowMonthNet 을 쓴다(D1·D2 —
// 환불 달을 0 으로 자르면 합계가 시트 1행 =Sum() 보다 커진다). 이 값의 소비처: 칸 잠금(isMatrixCellLocked)·칸 시작값·
// 직전 금액(priorAmount)·붙여넣기 비교·주차 분해(rowWeeklySplit)·주차 예상(buildRevWeekProjection).
export function rowMonthAmount(row: LedgerRevenueRow, month: string) {
  const mapped = mapNumberValue(row.monthlyPayments, month)
  if (mapped > 0) return mapped
  if (row.ledgerOrigin === "draft" && row.draftMonth === month) return row.revenue
  return 0
}

/** 한 달 순액(부호 그대로 — 환불 음수·명시 0 유지). 장부 매출 한 정의(revenue-core ledgerMonthNet)와 같은 함수다. */
export function rowMonthNet(row: Pick<LedgerRevenueRow, "monthlyPayments" | "ledgerOrigin" | "draftMonth" | "revenue">, month: string): number {
  return ledgerMonthNet(row, month)
}

// '확정'의 산식은 rev-confirmed.ts 캐논 단일 정의를 revenue-core 경유로 소비한다(마스터플랜 C2).
// 시트행은 캐논 전체 규칙(확정맵→red→무색상 지난달 폴백 — 직접 맵 합산의 과소집계 방지),
// 적용 초안행(ledgerOrigin==="draft")은 확도 맵(appliedDraftConfidenceMaps)이 정본이라
// 무색상 폴백이 꺼진다 — 예정 입력이 적용 즉시 확정으로 인플레되지 않는다.
// 장부 매출 버킷(ledgerMonthBucket)의 한 몫 — 부호 그대로(빨강 환불 −30,000 은 확정 −30,000). today: 읽는 날(KST
// 'YYYY-MM-DD', 생략하면 지금의 KST 영업일).
export function rowMonthConfirmed(row: LedgerRevenueRow, month: string, today?: string) {
  return ledgerMonthBucket(row, month, today).confirmed
}

export function rowMonthHighConfidence(row: LedgerRevenueRow, month: string, today?: string) {
  return ledgerMonthBucket(row, month, today).high
}

function firstPaymentWeekIndex(firstPayment: string | null | undefined, month: string) {
  if (!firstPayment?.startsWith(month)) return null
  const day = Number(firstPayment.slice(8, 10))
  if (!Number.isFinite(day) || day <= 0) return null
  return Math.min(4, Math.max(0, Math.ceil(day / 7) - 1))
}

export function rowWeeklySplit(row: LedgerRevenueRow, month: string): RevWeeklySplit {
  const raw = row.weeklyPayments?.[month]
  if (Array.isArray(raw) && raw.some((value) => Number(value) > 0)) {
    const weeks = raw.slice(0, 5).map((value) => Number(value) || 0)
    return { source: "explicit", weeks, total: weeks.reduce((sum, value) => sum + value, 0) }
  }
  const amount = rowMonthAmount(row, month)
  const firstPaymentIndex = firstPaymentWeekIndex(row.firstPayment, month)
  if (amount > 0 && firstPaymentIndex != null) {
    const weeks = Array.from({ length: 5 }, (_, index) => (index === firstPaymentIndex ? amount : 0))
    return { source: "inferred", weeks, total: amount }
  }
  return {
    source: amount > 0 ? "month-only" : "empty",
    weeks: Array.from({ length: 5 }, () => 0),
    total: amount,
  }
}

export function buildRevWeekProjection(rows: LedgerRevenueRow[], month: string): RevWeekPoint[] {
  const weeks = Array.from({ length: 5 }, (_, index) => ({
    week: `W${index + 1}`,
    confirmed: 0,
    highConfidence: 0,
    open: 0,
    inferred: 0,
    monthlyOnly: 0,
    total: 0,
    rows: 0,
  }))

  for (const row of rows) {
    const amount = rowMonthAmount(row, month)
    if (amount <= 0) continue
    const weeklySplit = rowWeeklySplit(row, month)
    if (weeklySplit.source === "month-only" || weeklySplit.source === "empty") {
      weeks[4].monthlyOnly += amount
      weeks[4].total += amount
      weeks[4].rows += 1
      continue
    }

    if (weeklySplit.source === "inferred") {
      weeklySplit.weeks.forEach((value, index) => {
        if (value <= 0) return
        weeks[index].inferred += value
        weeks[index].total += value
        weeks[index].rows += 1
      })
      continue
    }

    // 라운드 3(P1) — 주차별 확도 exact 경로: 초안 파생 행이 유효한 weekly+weeklyConfidence를
    // 함께 가지면 아래 비례 배분 대신 주차 상태를 confirmed/highConfidence/open 버킷에 직접
    // 집계한다(appliedDraftConfidenceMaps의 월 합 exact와 주차 단위까지 일치). 상태 null(확도
    // 미기록)인 금액>0 주차는 open — dominantWeeklyConfidence·확도 맵과 동일한 보수 판정.
    // draftMonth 가드: metadata.weekly는 초안의 그 달 전용이라 다른 달 셀에 오적용하지 않는다.
    // inferred/월합계만/시트 explicit(비초안) 행은 전부 기존 경로 무변경.
    if (
      row.draftMonth === month &&
      mergedWeeklyFromMetadata(row.draftMetadata) != null
    ) {
      const exactStates = weeklyConfidenceFromMetadata(row.draftMetadata)
      if (exactStates) {
        weeklySplit.weeks.forEach((value, index) => {
          if (value <= 0) return
          const state = exactStates[index]
          if (state === "confirmed") weeks[index].confirmed += value
          else if (state === "high-confidence") weeks[index].highConfidence += value
          else weeks[index].open += value
          weeks[index].total += value
          weeks[index].rows += 1
        })
        continue
      }
    }

    const confirmedRatio = Math.min(rowMonthConfirmed(row, month) / amount, 1)
    const highRatio = Math.min(rowMonthHighConfidence(row, month) / amount, Math.max(1 - confirmedRatio, 0))
    weeklySplit.weeks.forEach((value, index) => {
      if (value <= 0) return
      const confirmed = value * confirmedRatio
      const highConfidence = value * highRatio
      const open = Math.max(value - confirmed - highConfidence, 0)
      weeks[index].confirmed += confirmed
      weeks[index].highConfidence += highConfidence
      weeks[index].open += open
      weeks[index].total += value
      weeks[index].rows += 1
    })
  }

  return weeks
}

export function WeeklySourceBadge({ source }: { source: RevWeeklySource }) {
  const meta: Record<RevWeeklySource, { label: string; className: string }> = {
    explicit: { label: "주차 입력", className: "border-[#084734]/15 bg-gradient-to-b from-[#F2FAF6] to-[#E6F5ED] text-[#084734] shadow-xs" },
    inferred: { label: "일자 추정", className: "border-[#D9D6D0] bg-[#F6F5F4] text-[#615D59]" },
    "month-only": { label: "월합계만", className: "border-[#ECD29C] bg-[#FBF1E0] text-[#7A520F]" },
    empty: { label: "금액 없음", className: "border-[rgba(0,0,0,0.08)] bg-white text-[#615D59]" },
  }
  return (
    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold ${meta[source].className}`}>
      {meta[source].label}
    </span>
  )
}

// 주차/월 매트릭스 셀용 수치 — "만" 축약 없이 원값 전체 자릿수를 콤마 포맷(예: 10,000)으로 표시.
export function formatWeekAmount(value: number) {
  if (!Number.isFinite(value) || value === 0) return "0"
  return value.toLocaleString("ko-KR", { maximumFractionDigits: 0 })
}

// W1~W5 실수치 5칸. explicit=진한 숫자, inferred(일자 추정)=회색 숫자,
// month-only=월합계만 배지+금액, empty=점 5개. 시트 검수용이라 막대 대신 숫자를 그대로 노출한다.
export function WeekNumbersCell({
  weeks,
  inferred = false,
  monthOnlyAmount = 0,
}: {
  weeks: number[]
  inferred?: boolean
  monthOnlyAmount?: number
}) {
  const hasWeeks = weeks.some((value) => value > 0)
  if (!hasWeeks && monthOnlyAmount > 0) {
    return (
      <div className="flex items-center justify-end gap-1.5">
        <span className="rounded bg-[#FBF1E0] px-1.5 py-0.5 text-[9.5px] font-bold text-[#7A520F]">월합계만</span>
        <span className="text-[11px] font-bold tabular-nums text-[#7A520F]">{formatWeekAmount(monthOnlyAmount)}</span>
      </div>
    )
  }
  if (!hasWeeks) {
    return (
      <div className="grid grid-cols-5 gap-1 text-right text-[10.5px] tabular-nums text-[#DDD9D3]">
        {weeks.map((_, index) => (
          <span key={index}>·</span>
        ))}
      </div>
    )
  }
  return (
    <div className="grid grid-cols-5 items-center gap-1 text-right tabular-nums">
      {weeks.map((value, index) => (
        // 품질 웨이브 4 — 항목 10: title은 마우스 hover에만 닿는다 — 값이 있는 칸은 키보드 포커스와
        // aria-label로도 같은 정보(주차·금액)에 닿게 한다. 빈 칸("·")은 시각적으로도 정보가 없어 제외.
        <span
          key={index}
          tabIndex={value > 0 ? 0 : undefined}
          title={`W${index + 1} ${formatMoney(value)}`}
          aria-label={value > 0 ? `W${index + 1} ${formatMoney(value)}` : undefined}
          className={`text-[10.5px] leading-tight ${
            value > 0 ? (inferred ? "font-semibold text-[#615D59]" : "font-bold text-[#111110]") : "text-[#DDD9D3]"
          } ${value > 0 ? "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#084734]/30 focus-visible:rounded" : ""}`}
        >
          {value > 0 ? formatWeekAmount(value) : "·"}
        </span>
      ))}
    </div>
  )
}

export function DonutGauge({
  label,
  pct,
  value,
  goal,
  color = "#084734",
  size = 92,
}: {
  label: string
  pct: number
  value?: string
  goal?: string
  color?: string
  size?: number
}) {
  const stroke = Math.max(8, Math.round(size * 0.095))
  const radius = (size - stroke) / 2
  const circumference = 2 * Math.PI * radius
  const cappedPct = Math.max(0, Math.min(pct, 100))
  const dashOffset = circumference - (cappedPct / 100) * circumference
  const overGoal = pct > 100

  return (
    <div className="flex min-w-[116px] items-center gap-3 rounded-md border border-[rgba(0,0,0,0.08)] bg-white px-3 py-2">
      <div className="relative shrink-0" style={{ width: size, height: size }} aria-label={`${label} ${formatPercent(pct)}`}>
        <svg width={size} height={size} className="-rotate-90">
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="rgba(0,0,0,0.055)"
            strokeWidth={stroke}
          />
          {/* overGoal 스트로크는 캐논 Warning(#A8741A)로 통일(품질 웨이브 3, 항목 7) — 아래
              라벨(text-[#A8741A])과 동일 색으로, 목표 초과 신호가 도넛 링·숫자 라벨 전체에서
              일관되게 읽힌다. */}
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={overGoal ? "#A8741A" : color}
            strokeWidth={stroke}
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            strokeLinecap="round"
          />
        </svg>
        <div className="absolute inset-0 flex items-center justify-center">
          <span className={`text-[17px] font-bold leading-none ${overGoal ? "text-[#A8741A]" : "text-[#111110]"}`}>
            {Math.round(pct)}<span className="text-[10px] text-[#615D59]">%</span>
          </span>
        </div>
      </div>
      <div className="min-w-0">
        <p className="truncate text-[12px] font-bold text-[#111110]">{label}</p>
        {value && <p className="mt-1 text-[11px] font-semibold text-[#615D59]">{value}</p>}
        {goal && <p className="mt-0.5 text-[10.5px] text-[#615D59]">{goal}</p>}
      </div>
    </div>
  )
}

// 예정(잔여) 구간의 빗금 — Board-1b의 '예상' 해칭을 Warning 틴트 페어로 재현(팔레트 준수).
// SSOT는 여기(shared) — ForecastBoard·ConfidenceStackBar가 동일 값을 재수입해 쓴다.
export const OPEN_HATCH_BACKGROUND =
  "repeating-linear-gradient(45deg, #ECD29C, #ECD29C 4px, #FBF1E0 4px, #FBF1E0 8px)"

// 확도 스택 게이지 — 확정(솔리드)·고확도(솔리드)·예정 잔여(Warning 틴트 빗금) 3단 비율 바.
// 라운드 3 P2: 보드 렌즈 헤더(ForecastBoard) 전용이던 시각 문법을 shared로 승격해 REV 렌즈
// 확도 게이지가 같은 컴포넌트를 소비한다(중복 제거). 레전드(라벨·숫자)는 소비처마다 달라
// 이 컴포넌트 밖에 둔다 — Board는 상시 노출 레전드를, REV는 title 툴팁을 쓴다.
export interface ConfidenceStackBarProps {
  /** 스코프(선택월 등) 총액. 0 이하면 아무것도 렌더하지 않는다(보드 헤더와 동일 가드). */
  total: number
  confirmed: number
  high: number
  /** 바 컨테이너에 얹을 추가 클래스(예: 상단 여백) — 기본은 없음(소비처가 배치를 정한다). */
  className?: string
  /** 네이티브 title 툴팁 — 상시 레전드가 없는 소비처(REV)가 확정/고확도/예정 수치를 hover로 노출할 때 쓴다. */
  title?: string
}

export function ConfidenceStackBar({ total, confirmed, high, className = "", title }: ConfidenceStackBarProps) {
  if (total <= 0) return null
  const open = Math.max(total - confirmed - high, 0)
  return (
    <div
      className={`flex h-[10px] overflow-hidden rounded-sm border border-[rgba(0,0,0,0.08)] ${className}`}
      title={title}
    >
      {confirmed > 0 && (
        <div className={CONFIDENCE_TOKENS.confirmed.bgClass} style={{ width: `${(confirmed / total) * 100}%` }} />
      )}
      {high > 0 && (
        <div
          className={CONFIDENCE_TOKENS["high-confidence"].bgClass}
          style={{ width: `${(high / total) * 100}%` }}
        />
      )}
      {open > 0 && (
        <div className="flex-1 border-l border-dashed border-[#ECD29C]" style={{ background: OPEN_HATCH_BACKGROUND }} />
      )}
    </div>
  )
}

export function LoadingPanel({ label }: { label: string }) {
  return (
    <div className="flex min-h-[180px] items-center justify-center rounded-lg border border-[rgba(0,0,0,0.08)] bg-white text-[13px] font-semibold text-[#615D59]">
      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
      {label}
    </div>
  )
}

// recharts 사용 차트 7종은 별도 모듈로 분리해 기본 렌즈(REV)의 초기 번들에서 recharts를 제거한다.
// DSH/KPI 렌즈에서만 실제로 렌더되므로 지연 로드해도 체감 지연이 없다.
export const PacingChart = dynamic(() => import("../SalesLedgerCharts").then((m) => m.PacingChart), {
  ssr: false,
  loading: () => <LoadingPanel label="차트를 불러오는 중" />,
})

export const MemberBarChart = dynamic(() => import("../SalesLedgerCharts").then((m) => m.MemberBarChart), {
  ssr: false,
  loading: () => <LoadingPanel label="차트를 불러오는 중" />,
})

export const RevWeekForecastChart = dynamic(() => import("../SalesLedgerCharts").then((m) => m.RevWeekForecastChart), {
  ssr: false,
  loading: () => <LoadingPanel label="주차별 차트를 불러오는 중" />,
})

export const KpiTeamChart = dynamic(() => import("../SalesLedgerCharts").then((m) => m.KpiTeamChart), {
  ssr: false,
  loading: () => <LoadingPanel label="팀 차트를 불러오는 중" />,
})

export const KpiActivityChart = dynamic(() => import("../SalesLedgerCharts").then((m) => m.KpiActivityChart), {
  ssr: false,
  loading: () => <LoadingPanel label="활동 차트를 불러오는 중" />,
})

export const KpiGapChart = dynamic(() => import("../SalesLedgerCharts").then((m) => m.KpiGapChart), {
  ssr: false,
  loading: () => <LoadingPanel label="갭 차트를 불러오는 중" />,
})

export const KpiRevenueActivityScatter = dynamic(() => import("../SalesLedgerCharts").then((m) => m.KpiRevenueActivityScatter), {
  ssr: false,
  loading: () => <LoadingPanel label="산점도를 불러오는 중" />,
})

export function ChartLegend({ items }: { items: Array<{ label: string; color: string; dashed?: boolean }> }) {
  return (
    <div className="mt-3 flex flex-wrap gap-3 text-[11px] font-semibold text-[#615D59]">
      {items.map((item) => (
        <span key={item.label} className="inline-flex items-center gap-1.5">
          <span
            className={`h-2.5 w-5 rounded-full ${item.dashed ? "border-t-2 border-dashed bg-transparent" : ""}`}
            style={item.dashed ? { borderColor: item.color } : { backgroundColor: item.color }}
          />
          {item.label}
        </span>
      ))}
    </div>
  )
}

export interface BreakdownNumbersRow {
  id: string
  label: React.ReactNode
  confirmed: number
  highConfidence: number
  open: number
  total: number
  count: number
  // 상위 행의 분해(예: SW 하위 유형)라 합계 행에서 다시 더하면 이중 계산되는 행.
  excludeFromTotals?: boolean
}

// 0 은 "–". 음수(환불·차감)는 부호를 붙여 중립색으로 — 확도 색은 0 보다 큰 값에만 칠한다(D2).
export function numberCell(value: number, tone = "text-[#111110]") {
  if (!Number.isFinite(value) || value === 0) return <span className="font-semibold text-[#C9C5BF]">–</span>
  if (value < 0) return <span className="font-semibold text-[#31302E]">{formatMoney(value)}</span>
  return <span className={`font-bold ${tone}`}>{formatMoney(value)}</span>
}

export function BreakdownNumbersTable({
  rows,
  emptyLabel,
  onRowClick,
  activeId = null,
}: {
  rows: BreakdownNumbersRow[]
  emptyLabel: string
  // 있으면 행이 클릭·키보드(Enter/Space) 가능해진다(예: 담당자별 수치 → 담당자 필터, 항목 6).
  onRowClick?: (id: string) => void
  activeId?: string | null
}) {
  if (rows.length === 0) {
    return (
      <div className="rounded-md border border-dashed border-[rgba(0,0,0,0.12)] bg-[#FAFAF8] p-3 text-[11px] leading-relaxed text-[#615D59]">
        {emptyLabel}
      </div>
    )
  }
  const totals = rows.filter((row) => !row.excludeFromTotals).reduce(
    (acc, row) => ({
      confirmed: acc.confirmed + row.confirmed,
      highConfidence: acc.highConfidence + row.highConfidence,
      open: acc.open + row.open,
      total: acc.total + row.total,
      count: acc.count + row.count,
    }),
    { confirmed: 0, highConfidence: 0, open: 0, total: 0, count: 0 },
  )
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[430px] text-right text-[11.5px] tabular-nums">
        <thead>
          <tr className="text-[10px] uppercase tracking-[0.08em] text-[#615D59]">
            <th className="py-1.5 pr-2 text-left font-bold">구분</th>
            <th className="px-2 py-1.5 font-bold">확정</th>
            <th className="px-2 py-1.5 font-bold">고확도</th>
            <th className="px-2 py-1.5 font-bold">예정</th>
            <th className="px-2 py-1.5 font-bold">합계</th>
            <th className="py-1.5 pl-2 font-bold">건</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const clickable = Boolean(onRowClick)
            const active = activeId != null && activeId === row.id
            return (
              <tr
                key={row.id}
                className={`border-t border-[#F0F0EC] ${clickable ? "cursor-pointer hover:bg-[#FAFAF8]" : ""} ${
                  active ? "bg-[#EAF6F0]" : ""
                } ${clickable ? "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#084734]/40" : ""}`}
                {...(clickable
                  ? {
                      role: "button" as const,
                      tabIndex: 0,
                      "aria-pressed": active,
                      onClick: () => onRowClick!(row.id),
                      onKeyDown: (event: ReactKeyboardEvent<HTMLTableRowElement>) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault()
                          onRowClick!(row.id)
                        }
                      },
                    }
                  : {})}
              >
                <td className="max-w-[160px] truncate py-2 pr-2 text-left font-bold text-[#111110]">{row.label}</td>
                <td className="px-2 py-2">{numberCell(row.confirmed, CONFIDENCE_TOKENS.confirmed.textClass)}</td>
                <td className="px-2 py-2">{numberCell(row.highConfidence, CONFIDENCE_TOKENS["high-confidence"].textClass)}</td>
                <td className="px-2 py-2">{numberCell(row.open, CONFIDENCE_TOKENS.expected.textStrongClass)}</td>
                <td className="px-2 py-2">{numberCell(row.total)}</td>
                <td className="py-2 pl-2 font-semibold text-[#615D59]">{row.count}</td>
              </tr>
            )
          })}
        </tbody>
        <tfoot>
          <tr className="border-t-2 border-[rgba(0,0,0,0.12)] bg-[#FAFAF8] text-[12px]">
            <td className="py-2 pr-2 text-left font-bold text-[#111110]">합계</td>
            <td className="px-2 py-2">{numberCell(totals.confirmed, CONFIDENCE_TOKENS.confirmed.textClass)}</td>
            <td className="px-2 py-2">{numberCell(totals.highConfidence, CONFIDENCE_TOKENS["high-confidence"].textClass)}</td>
            <td className="px-2 py-2">{numberCell(totals.open, CONFIDENCE_TOKENS.expected.textStrongClass)}</td>
            <td className="px-2 py-2">{numberCell(totals.total)}</td>
            <td className="py-2 pl-2 font-bold text-[#111110]">{totals.count}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  )
}

export function RevWeekNumbersTable({
  data,
  month,
  monthGoal,
  monthRowCount,
}: {
  data: RevWeekPoint[]
  month: string
  monthGoal: number | null
  monthRowCount: number
}) {
  const monthTotal = data.reduce((sum, week) => sum + week.total, 0)
  if (monthTotal <= 0) {
    return (
      <div className="rounded-lg border border-dashed border-[rgba(0,0,0,0.12)] bg-[#FAFAF8] p-6 text-center text-[12px] leading-relaxed text-[#615D59]">
        선택 월에 표시할 주차별 REV 금액이 없습니다.
      </div>
    )
  }
  const peakIndex = data.reduce((best, week, index) => (week.total > data[best].total ? index : best), 0)
  const cumulative = data.map((_, index) =>
    data.slice(0, index + 1).reduce((sum, week) => sum + week.total, 0),
  )
  // 월 목표를 일수 비중으로 주차에 분배한 누적 목표선(pace).
  // W1=1~7일 … W5=29일~말일. 누적 달성률이 pace보다 뒤지면 경고 톤.
  const [paceYear, paceMonth] = month.split("-").map(Number)
  const daysInMonth = Number.isFinite(paceYear) && Number.isFinite(paceMonth)
    ? new Date(Date.UTC(paceYear, paceMonth, 0)).getUTCDate()
    : 30
  const paceRatios = data.map((_, index) => Math.min((index + 1) * 7, daysInMonth) / daysInMonth)
  const paceAmounts = monthGoal != null && monthGoal > 0 ? paceRatios.map((ratio) => monthGoal * ratio) : null
  const seriesRows = [
    // 확도 3단은 CONFIDENCE_TOKENS SSOT 소비(밀도 표라 예정은 강조 변형) — 일자 추정·월합계만은 확도가 아니라 중립 유지.
    { key: "confirmed" as const, label: CONFIDENCE_TOKENS.confirmed.label, tone: CONFIDENCE_TOKENS.confirmed.textClass },
    { key: "highConfidence" as const, label: CONFIDENCE_TOKENS["high-confidence"].label, tone: CONFIDENCE_TOKENS["high-confidence"].textClass },
    { key: "open" as const, label: CONFIDENCE_TOKENS.expected.label, tone: CONFIDENCE_TOKENS.expected.textStrongClass },
    { key: "inferred" as const, label: "일자 추정", tone: "text-[#615D59]" },
    { key: "monthlyOnly" as const, label: "월합계만", tone: "text-[#615D59]" },
  ]

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[660px] text-right text-[12px] tabular-nums">
        <thead>
          <tr className="text-[10px] uppercase tracking-[0.08em] text-[#615D59]">
            <th className="py-2 pr-2 text-left font-bold">구분</th>
            {data.map((week, index) => (
              <th key={week.week} className={`px-2 py-2 font-bold ${index === peakIndex ? "text-[#084734]" : ""}`}>
                {week.week}
                {index === peakIndex && (
                  <span className="ml-1 rounded-full border border-[#084734]/15 bg-gradient-to-b from-[#F2FAF6] to-[#E6F5ED] px-1.5 py-0.5 text-[9px] font-bold text-[#084734] shadow-2xs">피크</span>
                )}
              </th>
            ))}
            <th className="py-2 pl-2 font-bold text-[#111110]">월 합계</th>
          </tr>
        </thead>
        <tbody>
          {seriesRows.map((series) => {
            const seriesTotal = data.reduce((sum, week) => sum + week[series.key], 0)
            return (
              <tr key={series.key} className="border-t border-[#F0F0EC]">
                <td className="py-2 pr-2 text-left font-bold text-[#615D59]">{series.label}</td>
                {data.map((week, index) => (
                  <td key={`${series.key}-${week.week}`} className={`px-2 py-2 ${index === peakIndex ? "bg-[#FAFAF8]" : ""}`}>
                    {numberCell(week[series.key], series.tone)}
                  </td>
                ))}
                <td className="py-2 pl-2">{numberCell(seriesTotal, series.tone)}</td>
              </tr>
            )
          })}
          <tr className="border-t-2 border-[rgba(0,0,0,0.12)] bg-[#FAFAF8] text-[13px]">
            <td className="py-2.5 pr-2 text-left font-bold text-[#111110]">주간 합계</td>
            {data.map((week, index) => (
              <td key={`total-${week.week}`} className={`px-2 py-2.5 font-bold ${index === peakIndex ? "text-[#084734]" : "text-[#111110]"}`}>
                {week.total > 0 ? formatMoney(week.total) : <span className="font-semibold text-[#C9C5BF]">–</span>}
              </td>
            ))}
            <td className="py-2.5 pl-2 font-bold text-[#111110]">{formatMoney(monthTotal)}</td>
          </tr>
          {paceAmounts && (
            <tr className="border-t border-[#F0F0EC] text-[11px]">
              <td className="py-2 pr-2 text-left font-bold text-[#615D59]">누적 목표(pace)</td>
              {data.map((week, index) => (
                <td key={`pace-${week.week}`} className="px-2 py-2">
                  <p className="font-semibold text-[#615D59]">{formatMoney(paceAmounts[index])}</p>
                  <p className="mt-0.5 text-[9.5px] font-semibold text-[#615D59]">{formatPercent(paceRatios[index] * 100)}</p>
                </td>
              ))}
              <td className="py-2 pl-2 font-semibold text-[#615D59]">{formatMoney(monthGoal ?? 0)}</td>
            </tr>
          )}
          <tr className="border-t border-[#F0F0EC]">
            <td className="py-2 pr-2 text-left font-bold text-[#615D59]">누적{monthGoal != null && monthGoal > 0 ? " · 달성률" : ""}</td>
            {data.map((week, index) => {
              const behindPace = paceAmounts ? cumulative[index] < paceAmounts[index] : false
              return (
                <td key={`cum-${week.week}`} className="px-2 py-2">
                  <p className="font-bold text-[#111110]">{formatMoney(cumulative[index])}</p>
                  {monthGoal != null && monthGoal > 0 && (
                    <p className={`mt-0.5 text-[9.5px] font-bold ${behindPace ? "text-[#B43E3E]" : "text-[#084734]"}`}>
                      {formatPercent((cumulative[index] / monthGoal) * 100)}
                    </p>
                  )}
                </td>
              )
            })}
            <td className="py-2 pl-2">
              <p className="font-bold text-[#111110]">{formatMoney(monthTotal)}</p>
              {monthGoal != null && monthGoal > 0 && (
                <p className={`mt-0.5 text-[9.5px] font-bold ${monthTotal < monthGoal ? "text-[#B43E3E]" : "text-[#084734]"}`}>
                  {formatPercent((monthTotal / monthGoal) * 100)}
                </p>
              )}
            </td>
          </tr>
          <tr className="border-t border-[#F0F0EC] text-[11px]">
            <td className="py-2 pr-2 text-left font-bold text-[#615D59]">입력 행</td>
            {data.map((week) => (
              <td key={`rows-${week.week}`} className="px-2 py-2 font-semibold text-[#615D59]">
                {week.rows > 0 ? `${week.rows}건` : <span className="text-[#C9C5BF]">–</span>}
              </td>
            ))}
            <td className="py-2 pl-2 font-semibold text-[#615D59]">{monthRowCount}건</td>
          </tr>
        </tbody>
      </table>
    </div>
  )
}

export interface MonthlyPlanRow {
  month: string
  goal: number
  actual: number
  trend: number
  goalCum: number
  actualCum: number
  trendCum: number
  confirmed: boolean
}

export interface WeeklyCloseRunView {
  id: string
  startedAt: string
  sourceName: string
  rowCounts: Record<string, number>
  dataSource: string
}

export type WeeklyCloseBucketId = "new" | "increased" | "decreased" | "dropped" | "unchanged"

export interface WeeklyCloseBucketView {
  count: number
  baseAmount: number
  headAmount: number
  delta: number
}

export interface WeeklyCloseDiffView {
  month: string
  baseTotal: number
  headTotal: number
  delta: number
  buckets: Record<WeeklyCloseBucketId, WeeklyCloseBucketView>
  confirmedDelta: number
  highConfidenceDelta: number
  movers: Array<{
    key: string
    account: string
    team: string | null
    manager: string | null
    baseAmount: number
    headAmount: number
    delta: number
    bucket: WeeklyCloseBucketId
  }>
}

// "증액"은 확도 신호(#1E5DA8, 확정/고확도/예정 3단 전용)가 아니라 캐논 Warning(#A8741A)로
// 정정(품질 웨이브 3, 항목 7) — 증액은 검수자가 주의 깊게 봐야 할 변동이라 Warning 계열이
// 의미상 더 맞고, #1E5DA8은 확도 맥락 밖 사용이 팔레트 위반이었다.
export const WEEKLY_CLOSE_BUCKET_META: Array<{ id: WeeklyCloseBucketId; label: string; tone: string }> = [
  { id: "new", label: "신규", tone: "text-[#084734]" },
  { id: "increased", label: "증액", tone: "text-[#A8741A]" },
  { id: "decreased", label: "감액", tone: "text-[#A8741A]" },
  { id: "dropped", label: "소멸", tone: "text-[#B43E3E]" },
  { id: "unchanged", label: "유지", tone: "text-[#615D59]" },
]

export function formatSignedMoney(value: number) {
  if (value === 0) return "±0"
  const sign = value > 0 ? "+" : "-"
  return `${sign}${formatMoney(Math.abs(value))}`
}

export function DshMonthlyNumbersTable({ rows, selectedMonth }: { rows: MonthlyPlanRow[]; selectedMonth: string }) {
  if (rows.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-[rgba(0,0,0,0.12)] bg-[#FAFAF8] p-6 text-center text-[12px] text-[#615D59]">
        월별 누적 데이터가 아직 없습니다.
      </div>
    )
  }
  const last = rows[rows.length - 1]
  const totalPct = last.goalCum > 0 ? (last.actualCum / last.goalCum) * 100 : 0
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[560px] text-right text-[11.5px] tabular-nums">
        <thead>
          <tr className="text-[10px] uppercase tracking-[0.08em] text-[#615D59]">
            <th className="py-2 pr-2 text-left font-bold">월</th>
            <th className="px-2 py-2 font-bold">목표</th>
            <th className="px-2 py-2 font-bold">실적</th>
            <th className="px-2 py-2 font-bold">예상 포함</th>
            <th className="px-2 py-2 font-bold">달성률</th>
            <th className="py-2 pl-2 font-bold">누적 달성률</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const selected = row.month === selectedMonth
            const pct = row.goal > 0 ? (row.actual / row.goal) * 100 : 0
            const cumPct = row.goalCum > 0 ? (row.actualCum / row.goalCum) * 100 : 0
            const pctTone = !row.confirmed
              ? "text-[#615D59]"
              : pct >= 100
                ? "text-[#084734]"
                : pct >= 75
                  ? "text-[#111110]"
                  : "text-[#A8741A]"
            return (
              <tr key={row.month} className={`border-t border-[#F0F0EC] ${selected ? "bg-[#EAF6F0]" : ""}`}>
                <td className="py-2 pr-2 text-left">
                  <span className="font-bold text-[#111110]">{formatMonthLabel(row.month)}</span>
                  {selected && <span className="ml-1.5 rounded-full bg-white px-1.5 py-0.5 text-[9px] font-bold text-[#084734]">선택</span>}
                  {!row.confirmed && <span className="ml-1.5 text-[9.5px] font-semibold text-[#615D59]">예상 구간</span>}
                </td>
                <td className="px-2 py-2">{numberCell(row.goal)}</td>
                <td className="px-2 py-2">
                  {row.confirmed || row.actual > 0 ? numberCell(row.actual, "text-[#084734]") : <span className="font-semibold text-[#C9C5BF]">–</span>}
                </td>
                <td className="px-2 py-2">{numberCell(row.trend, "text-[#7A520F]")}</td>
                <td className={`px-2 py-2 font-bold ${pctTone}`}>{row.goal > 0 ? formatPercent(pct) : "–"}</td>
                <td className="py-2 pl-2 font-semibold text-[#615D59]">{row.goalCum > 0 ? formatPercent(cumPct) : "–"}</td>
              </tr>
            )
          })}
        </tbody>
        <tfoot>
          <tr className="border-t-2 border-[rgba(0,0,0,0.12)] bg-[#FAFAF8] text-[12px]">
            <td className="py-2.5 pr-2 text-left font-bold text-[#111110]">FY 합계</td>
            <td className="px-2 py-2.5 font-bold text-[#111110]">{formatMoney(last.goalCum)}</td>
            <td className="px-2 py-2.5 font-bold text-[#084734]">{formatMoney(last.actualCum)}</td>
            <td className="px-2 py-2.5 font-bold text-[#7A520F]">{formatMoney(last.trendCum)}</td>
            <td className="px-2 py-2.5 font-bold text-[#111110]">{formatPercent(totalPct)}</td>
            <td className="py-2.5 pl-2 font-bold text-[#111110]">{formatPercent(totalPct)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  )
}

export function KpiBottleneckMatrix({
  rows,
  onMemberClick,
}: {
  rows: KpiMemberView[]
  onMemberClick: (member: string) => void
}) {
  const visible = rows.slice(0, 8)
  const metricNames = Array.from(new Set(rows.flatMap((item) => item.metrics.map((metric) => metric.metric)))).slice(0, 5)
  if (visible.length === 0) return null
  return (
    <div className="overflow-x-auto">
      <table className="min-w-[620px] w-full text-left text-[11px]">
        <thead className="text-[#615D59]">
          <tr>
            <th className="pb-2 pr-3 font-bold">담당자</th>
            {metricNames.map((metric) => (
              <th key={metric} className="pb-2 px-1 text-center font-bold">{metric}</th>
            ))}
            <th className="pb-2 pl-3 text-right font-bold">활동</th>
          </tr>
        </thead>
        <tbody>
          {visible.map(({ row, metrics, activityPct }) => {
            const metricMap = new Map(metrics.map((metric) => [metric.metric, metric]))
            return (
              <tr key={row.member} className="border-t border-[#F0F0EC]">
                <td className="py-2 pr-3">
                  <button
                    type="button"
                    onClick={() => onMemberClick(row.member)}
                    className="font-bold text-[#111110] underline-offset-2 hover:text-[#084734] hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#084734]"
                  >
                    {row.member}
                  </button>
                </td>
                {metricNames.map((metricName) => {
                  const metric = metricMap.get(metricName)
                  const pct = metric?.pct ?? 0
                  const tone = kpiStatusTone(pct)
                  return (
                    <td key={`${row.member}-${metricName}`} className="px-1 py-2 text-center">
                      <span className={`inline-flex min-w-[54px] justify-center rounded-md px-2 py-1 font-bold ${tone.className}`}>
                        {formatPercent(pct)}
                      </span>
                      <span className="mt-0.5 block text-[10px] text-[#615D59]">
                        {metric ? `${metric.actual}/${metric.goal}` : "0/0"}
                      </span>
                    </td>
                  )
                })}
                <td className="py-2 pl-3 text-right font-bold text-[#111110]">{formatPercent(activityPct)}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
