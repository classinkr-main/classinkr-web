import "server-only"

// 매출 장부 "반영(apply)"의 유일한 진입점 — 시트 쓰기 스위치가 켜져 있으면 '2. REV' 에도 쓴다.
//
// 꺼짐(off): 지금과 똑같이 각 초안을 applyBranchSalesLedgerDraft 로 장부(DB)에만 반영한다.
// 켜짐(on), 한 번에 REV_WRITE_MAX_DRAFTS 건까지:
//   1) 초안 조회 — checked 가 아니면 409(시트·장부 모두 그대로)
//   2) new-row → 장부에만(new_row_app_only)
//   3) edit-row → 시트 다시 읽기(실패하면 아무것도 쓰지 않음) → 계획(planDraftWrites)
//   4) 거절 → 감사 행 refused · 409 · 초안 checked 그대로
//   5) 같은 딜·월에 이미 활성 정정이 있으면(장부 유일성 제약에 걸릴 것이 확실) 시트에 쓰기 전에 거절(active_correction)
//   6) 쓸 것·이미 쓰인 것·바꿀 것 없음 → 감사 행 sending 을 먼저 남긴다(못 남기면 쓰지 않는다)
//   7) batchUpdate 한 번(재시도 없음) — 4xx 면 failed, 5xx·마감·모름이면 unknown(다시 보내지 않음, 장부 그대로)
//   8) 되읽은 그리드로 확인 — 머리 구조가 바뀌었으면 되돌리지 않고 failed/row_shifted_unrestored, 행이 움직였으면 한 번
//      되돌리기 시도 후 failed/row_shifted(되돌림 확인) 또는 row_shifted_unrestored(못 되돌림), 값이 다르면 verify_mismatch
//   9) 확인된 것·이미 쓰인 것·바꿀 것 없음(no_change)만 장부에 반영 → written. 계획할 때 본 초안(updated_at)이 그대로일
//      때만 적는다(그사이 고쳐졌으면 draft_changed — 시트에 쓴 것과 다른 금액을 장부에 남기지 않는다). 장부 반영이 실패하면
//      written + db_apply_failed(다시 누르면 시트가 이미 의도한 값이라 already_written 경로로 마무리된다)
// 최악 시간: 읽기 8s + 쓰기 8s + 되돌리기 8s + DB — 라우트 maxDuration 60 안.
//
// 항목 오류는 던지지 않고 결과에 담는다(한 건의 실패가 나머지를 막지 않는다). 기존 라우트의 번역과 같은
// 상태·문구: 마이그레이션 미적용 503 · 활성 정정 중복 409 · 0 이하 금액 400 · 그 밖 500.
//
// 시트 고정(BRANCH_REV_SHEET_LOCKED_AT — lib/branch/rev-sheet-lock.ts)이 active 면 config.ts 가 모드를 off 로 만든다 —
// 시트 호출·감사 행이 하나도 없다. 그때 꺼짐 갈래는 지금 경로에 두 가지를 더한다(고정 전 꺼짐은 지금과 같다):
//   - 같은 시트 행(Row ID)·월에 활성 정정이 이미 있으면 반영하지 않는다(row_corrected, F-04 — 동기화마다 바뀌는 딜 id 로는
//     못 막는 겹침). 켜짐 갈래도 시트에 쓰기 전에 같은 검사를 한다.
//   - 동시에 들어온 다른 반영 요청이 방금 반영한 초안은 실패가 아니라 반영됨으로 돌려준다(F-20).

import { currentRevSheetLock, isRevSheetLockActive } from "@/lib/branch/rev-sheet-lock"
import { fiscalYearOfYm } from "@/lib/branch/fiscal"
import { getBusinessDateParts } from "@/lib/business-time"
import {
  applyBranchSalesLedgerDraft,
  applyBranchSalesLedgerDraftIfUnchanged,
  fetchBranchSalesLedgerDraftById,
  findActiveManualEditEntries,
  findActiveManualEditEntriesByRowIds,
  isBranchSalesLedgerDraftChangedError,
  isBranchSalesLedgerDraftsNotReadyError,
  isBranchSalesLedgerDuplicateActiveCorrectionError,
  isBranchSalesLedgerNonPositiveAmountError,
  reverseBranchSalesLedgerEntryByDraftId,
  updateBranchSalesLedgerDraft,
  type BranchSalesLedgerDraft,
} from "@/lib/repositories/branch-sales-ledger-drafts"
import {
  findLedgerEntryIdByDraftId,
  insertSheetWriteAttempts,
  isSheetWritesNotReadyError,
  latestSheetWritesByDraftIds,
  updateSheetWriteAttempt,
  type SheetWriteAttemptInsert,
  type SheetWriteRecord,
  type SheetWriteStatus,
} from "@/lib/repositories/branch-sales-ledger-sheet-writes"
import { insertBranchRevDealFromSheetRow, updateBranchRevDealFromSheetRow } from "@/lib/repositories/branch-deals"
import type { BranchPipelineRevenueRow } from "@/lib/branch/pipeline-rows"

import { currentSheetWriteMode, REV_WRITE_MAX_DRAFTS, REV_WRITE_TARGET, type SheetWriteMode } from "./config"
import { sheetWriteBlocksReverse } from "./ledger-rules"
import { parsedSheetRowById, pipelineRowForDeal } from "./mirror-row"
import { SHEET_WRITE_MESSAGES, type SheetWriteCode } from "./messages"
import { colToA1, isRevLayoutError, resolveRevLayout, type RevLayout } from "./layout"
import {
  attributeCellRequest,
  isAttributeEditDraft,
  parseAttributeMap,
  planAttributeWrites,
  sheetAttributesOf,
  writableAttributeCols,
  type AttributeKey,
} from "./attributes"
import { newRowContext, planNewRowInsert, verifyNewRow } from "./new-row"
import { isValidRowId } from "./row-id"
import {
  isOwnRow,
  liveCell,
  liveRowId,
  liveText,
  planDraftWrites,
  planHasClear,
  type DraftForWrite,
  type DraftPlan,
  type LiveGrid,
  type WriteDraftPlan,
} from "./plan"
import { buildUpdateCellsRequests } from "./requests"
import { clashingEntryDraftIds, draftsBlockedByRowCorrection, snapshotRowId } from "./row-correction"
import {
  assertWriteTarget,
  batchUpdateAndReadBack,
  classifyGoogleError,
  classifyGoogleWriteError,
  insertRowAndReadBack,
  readLiveGrid,
  readRowDropdowns,
  writeAttributesAndReadBack,
} from "./sheets-client"
import { restoreRequestsForShift, verifyWrites } from "./verify"

export interface ApplyItemResult {
  id: string
  ok: boolean
  status: number
  draft?: BranchSalesLedgerDraft
  error?: string
  sheet: { code: SheetWriteCode; message: string }
  /**
   * 시트에 반영된 뒤(written·already_written·no_change) 되읽은 그 행을 동기화 파서로 읽어 미러(branch_rev_deals)를 바꾼 결과 —
   * GET /api/admin/branch/pipeline 의 rows 한 행과 같은 모양(id 는 화면이 들고 있는 초안의 sourceDealId). 미러 갱신이
   * 실패했거나 행을 못 찾으면 없다(다음 동기화가 맞춘다). conflict 거절이면 지금 시트 값의 행이다.
   * sheetAttributes 는 그 행 A~L 속성 칸 글자(미러 칼럼에 없는 Remark·Scale·Branch 포함).
   */
  deal?: DirectDealRow
}

export type DirectDealRow = BranchPipelineRevenueRow & { sheetAttributes?: Partial<Record<AttributeKey, string>> }

export interface ApplyOptions {
  /**
   * T-D2: 이 이름(정규 매니저명)의 행만 시트에 쓴다 — 시트 Manager 칸(라이브)으로 본다. null·생략이면 제한 없음(관리자).
   * 다른 사람 행은 not_own_row(409).
   */
  ownerManager?: string | null
}

const NOT_CHECKED_MESSAGE = "체크 완료 초안만 적용할 수 있습니다."
const FALLBACK_APPLY_ERROR = "Failed to update sales ledger draft"
const TOO_MANY_MESSAGE = `한 번에 ${REV_WRITE_MAX_DRAFTS}건까지 시트에 반영할 수 있습니다 — 나눠서 다시 반영해 주세요.`
const AUDIT_FAILED_MESSAGE = "시트 쓰기 기록을 남기지 못해 반영하지 않았습니다 — 잠시 뒤 다시 반영해 주세요."
const ACTIVE_CORRECTION_CHECK_FAILED_MESSAGE = "장부 정정 확인에 실패해 반영하지 않았습니다 — 잠시 뒤 다시 반영해 주세요."
const LOG_LABEL = "[branch/sheet-writeback/apply]"
/**
 * "다른 요청이 방금 반영했다"로 보는 창(F-20). 일괄 반영(시트 읽기·쓰기·되돌리기 + DB, 라우트 maxDuration 60초)이 겹친
 * 경우만 덮으면 된다. 그보다 오래전에 반영된 초안(되돌린 뒤 다시 누른 것일 수 있다)은 지금처럼 체크 완료 아님으로 둔다.
 */
const CONCURRENT_APPLY_WINDOW_MS = 5 * 60_000

function sheet(code: SheetWriteCode) {
  return { code, message: SHEET_WRITE_MESSAGES[code] }
}

function errorText(e: unknown): string {
  if (e instanceof Error) return `${e.name}: ${e.message}`.slice(0, 500)
  return String(e).slice(0, 500)
}

/** 기존 라우트(translateWriteError)와 같은 상태·문구. */
function translateApplyError(e: unknown): { status: number; error: string } {
  if (isBranchSalesLedgerDraftsNotReadyError(e)) return { status: 503, error: (e as Error).message }
  if (isBranchSalesLedgerDuplicateActiveCorrectionError(e)) return { status: 409, error: (e as Error).message }
  if (isBranchSalesLedgerNonPositiveAmountError(e)) return { status: 400, error: (e as Error).message }
  return { status: 500, error: FALLBACK_APPLY_ERROR }
}

async function applyAppOnly(id: string, actor: string, code: SheetWriteCode): Promise<ApplyItemResult> {
  try {
    const draft = await applyBranchSalesLedgerDraft(id, actor)
    if (!draft) return { id, ok: false, status: 409, error: NOT_CHECKED_MESSAGE, sheet: sheet(code === "disabled" ? code : "not_applied") }
    return { id, ok: true, status: 200, draft, sheet: sheet(code) }
  } catch (e) {
    console.error(LOG_LABEL, id, e)
    return { id, ok: false, ...translateApplyError(e), sheet: sheet(code === "disabled" ? code : "not_applied") }
  }
}

export async function applyLedgerDraftsWithSheetWrite(
  ids: string[],
  actor: string,
  opts: ApplyOptions = {},
): Promise<{ mode: SheetWriteMode; results: ApplyItemResult[] }> {
  const mode = currentSheetWriteMode()
  if (mode === "off") {
    // 시트 고정 뒤에는 장부가 새 매출의 원본이다 — 행 겹침 검사·동시 반영 판정을 더한 꺼짐 갈래(시트 호출 0회는 같다).
    if (isRevSheetLockActive(currentRevSheetLock())) return { mode, results: await applyLockedAppOnly(ids, actor) }
    const results: ApplyItemResult[] = []
    for (const id of ids) results.push(await applyAppOnly(id, actor, "disabled"))
    return { mode, results }
  }
  return { mode, results: await applyWithSheetWrite(ids, actor, opts) }
}

/** 다른 반영 요청이 방금(CONCURRENT_APPLY_WINDOW_MS 안) 반영한 초안인가. */
function isFreshlyApplied(
  draft: BranchSalesLedgerDraft | null | undefined,
  nowMs: number = Date.now(),
): draft is BranchSalesLedgerDraft & { status: "applied" } {
  if (!draft || draft.status !== "applied" || !draft.appliedAt) return false
  const appliedAt = Date.parse(draft.appliedAt)
  return Number.isFinite(appliedAt) && nowMs - appliedAt <= CONCURRENT_APPLY_WINDOW_MS
}

/** 반영 RPC 가 null(체크 완료 아님)을 돌려준 뒤 다시 읽어, 동시에 들어온 다른 요청이 방금 반영했으면 그 초안. 아니면 null. */
async function concurrentlyAppliedDraft(id: string): Promise<BranchSalesLedgerDraft | null> {
  try {
    const draft = await fetchBranchSalesLedgerDraftById(id)
    return isFreshlyApplied(draft) ? draft : null
  } catch (e) {
    console.warn(LOG_LABEL, "반영 뒤 초안 다시 읽기 실패", id, e)
    return null
  }
}

/**
 * 같은 시트 행(Row ID)·월에 이미 활성 정정이 있는 초안(F-04, ./row-correction.ts). Row ID 가 있는 edit-row 만 본다 —
 * 없으면 조회도 하지 않는다. 시트에 쓴 정정은 세지 않는다(감사 표 조회 — 표가 없으면 시트에 쓴 적도 없다).
 * 조회 실패는 던진다(호출부가 fail closed).
 *
 * 활성 정정은 (Row ID, 월) 쌍으로 좁힌 전용 조회(findActiveManualEditEntriesByRowIds)로 읽는다 — 목록 상한 없이
 * 후보 쌍에 겹치는 항목만 가져온다.
 */
async function draftsWithActiveRowCorrection(drafts: BranchSalesLedgerDraft[]): Promise<Set<string>> {
  const candidates = drafts.filter((draft) => draft.kind === "edit-row" && snapshotRowId(draft.sourceSnapshot) != null)
  if (candidates.length === 0) return new Set()
  const entries = await findActiveManualEditEntriesByRowIds(
    candidates.map((draft) => ({ rowId: snapshotRowId(draft.sourceSnapshot)!, month: draft.month })),
  )
  const clashing = clashingEntryDraftIds(candidates, entries)
  const sheetWritten = new Set<string>()
  if (clashing.length > 0) {
    try {
      for (const [draftId, record] of await latestSheetWritesByDraftIds(clashing)) {
        if (sheetWriteBlocksReverse(record.status, record.code)) sheetWritten.add(draftId)
      }
    } catch (e) {
      if (!isSheetWritesNotReadyError(e)) throw e
    }
  }
  return draftsBlockedByRowCorrection(candidates, entries, sheetWritten)
}

/**
 * 시트 고정 뒤 꺼짐 갈래 — 반영은 지금처럼 RPC 하나(sheet: disabled)지만,
 *   1) 다른 요청이 방금 반영한 초안은 반영됨(ok)으로 돌려준다(F-20),
 *   2) 같은 시트 행·월에 활성 정정이 이미 있는 체크 완료 정정 초안은 반영하지 않는다(409 row_corrected, F-04).
 * 결과는 요청 ids 순서 그대로다(중복 id 도 지금처럼 두 번 — 두 번째는 1) 로 반영됨).
 */
async function applyLockedAppOnly(ids: string[], actor: string): Promise<ApplyItemResult[]> {
  const fetched = new Map<string, BranchSalesLedgerDraft | null>()
  const fetchFailed = new Map<string, ApplyItemResult>()
  for (const id of new Set(ids)) {
    try {
      fetched.set(id, await fetchBranchSalesLedgerDraftById(id))
    } catch (e) {
      console.error(LOG_LABEL, id, e)
      fetchFailed.set(id, { id, ok: false, ...translateApplyError(e), sheet: sheet("not_applied") })
    }
  }

  const checkedEdits = [...fetched.values()].filter(
    (draft): draft is BranchSalesLedgerDraft => draft != null && draft.status === "checked" && draft.kind === "edit-row",
  )
  let rowBlocked = new Set<string>()
  let checkFailure: { status: number; error: string } | null = null
  try {
    rowBlocked = await draftsWithActiveRowCorrection(checkedEdits)
  } catch (e) {
    console.error(LOG_LABEL, "시트 행 정정 확인 실패 — 반영하지 않음", e)
    checkFailure = isBranchSalesLedgerDraftsNotReadyError(e)
      ? { status: 503, error: (e as Error).message }
      : { status: 500, error: ACTIVE_CORRECTION_CHECK_FAILED_MESSAGE }
  }
  const checkedEditIds = new Set(checkedEdits.map((draft) => draft.id))

  const results: ApplyItemResult[] = []
  for (const id of ids) {
    const failed = fetchFailed.get(id)
    if (failed) {
      results.push(failed)
      continue
    }
    const draft = fetched.get(id)
    if (isFreshlyApplied(draft)) {
      results.push({ id, ok: true, status: 200, draft, sheet: sheet("disabled") })
      continue
    }
    if (checkFailure && checkedEditIds.has(id)) {
      results.push({ id, ok: false, ...checkFailure, sheet: sheet("not_applied") })
      continue
    }
    if (rowBlocked.has(id)) {
      results.push({ id, ok: false, status: 409, error: SHEET_WRITE_MESSAGES.row_corrected, sheet: sheet("row_corrected") })
      continue
    }
    const result = await applyAppOnly(id, actor, "disabled")
    if (!result.ok && result.status === 409 && result.error === NOT_CHECKED_MESSAGE) {
      const applied = await concurrentlyAppliedDraft(id)
      if (applied) {
        results.push({ id, ok: true, status: 200, draft: applied, sheet: sheet("disabled") })
        continue
      }
    }
    results.push(result)
  }
  return results
}

function toDraftForWrite(draft: BranchSalesLedgerDraft): DraftForWrite {
  return {
    id: draft.id,
    kind: draft.kind,
    month: draft.month,
    amount: draft.amount,
    currency: draft.currency,
    customer: draft.customer,
    manager: draft.manager,
    team: draft.team,
    sourceSnapshot: draft.sourceSnapshot ?? {},
    metadata: draft.metadata ?? {},
    updatedAt: draft.updatedAt,
  }
}

function attemptRow(
  draft: BranchSalesLedgerDraft,
  batchId: string,
  actor: string,
  status: SheetWriteStatus,
  code: SheetWriteCode,
  plan?: DraftPlan,
  error?: string | null,
): SheetWriteAttemptInsert {
  const located = plan && (plan.action === "write" || plan.action === "skip_write") ? plan : null
  return {
    draftId: draft.id,
    batchId,
    status,
    code,
    rowId: located?.rowId ?? null,
    sheetRow: located ? located.rowIndex + 1 : null,
    month: draft.month,
    cells: located?.cells ?? [],
    actor,
    error: error ?? null,
  }
}

/** 거절·실패 기록 — 표가 없으면 생략하고 경고만 남긴다(장부·시트는 이미 그대로라 응답을 바꾸지 않는다). */
async function recordBestEffort(rows: SheetWriteAttemptInsert[]): Promise<void> {
  if (rows.length === 0) return
  try {
    await insertSheetWriteAttempts(rows)
  } catch (e) {
    if (isSheetWritesNotReadyError(e)) console.warn(LOG_LABEL, "감사 표 없음 — 거절·실패 기록 생략", rows.length)
    else console.error(LOG_LABEL, "거절·실패 기록 실패", e)
  }
}

async function updateBestEffort(record: SheetWriteRecord | undefined, patch: Parameters<typeof updateSheetWriteAttempt>[1]) {
  if (!record) return
  try {
    await updateSheetWriteAttempt(record.id, patch)
  } catch (e) {
    console.error(LOG_LABEL, "감사 행 갱신 실패", record.id, e)
  }
}

type ProceedingPlan = Extract<DraftPlan, { action: "write" | "skip_write" | "noop" }>

/**
 * 같은 (딜, 월)에 활성 정정(manual-edit) 항목이 이미 있는 초안 — 장부 반영 RPC 가 유일성 인덱스(23505)로 실패할 것이
 * 확실하다. 자기 자신에게서 나온 항목은 세지 않는다. sourceDealId 가 없는 초안은 인덱스 대상이 아니다.
 */
async function draftsWithActiveCorrection(
  drafts: BranchSalesLedgerDraft[],
): Promise<{ blocked: Set<string>; supersede: Map<string, string[]> }> {
  const candidates = drafts.filter((draft) => Boolean(draft.sourceDealId))
  const supersede = new Map<string, string[]>()
  if (candidates.length === 0) return { blocked: new Set(), supersede }
  const entries = await findActiveManualEditEntries(
    candidates.map((draft) => ({ sourceDealId: draft.sourceDealId as string, month: draft.month })),
  )
  // 양방향 싱크(2026-12-04): 쓴 뒤 미러 행을 그 자리에서 바꾸므로(딜 id 유지) 같은 칸을 다시 고치면 앞 정정이 같은 (딜, 월)에
  // 남아 있다. 앞 정정이 시트에 쓴 것(값은 시트 칸에 있고 장부 항목은 감사 기록)이면 막지 않고, 장부 반영 직전에 그 항목을
  // "대체됨"으로 상쇄한다(supersede). 시트에 쓰지 않은 정정(꺼짐 때 장부에만 남은 값)은 지금처럼 막는다.
  const clashing = [...new Set(entries.map((entry) => entry.draftId).filter((id): id is string => Boolean(id)))]
  const sheetWritten = new Set<string>()
  if (clashing.length > 0) {
    try {
      for (const [draftId, record] of await latestSheetWritesByDraftIds(clashing)) {
        if (sheetWriteBlocksReverse(record.status, record.code) || record.code === "no_change") sheetWritten.add(draftId)
      }
    } catch (e) {
      if (!isSheetWritesNotReadyError(e)) throw e
    }
  }
  const blocked = new Set<string>()
  for (const draft of candidates) {
    const clashes = entries.filter(
      (entry) => entry.sourceDealId === draft.sourceDealId && entry.month === draft.month && entry.draftId !== draft.id,
    )
    if (clashes.length === 0) continue
    if (clashes.every((entry) => entry.draftId && sheetWritten.has(entry.draftId))) {
      supersede.set(draft.id, clashes.map((entry) => entry.draftId as string))
    } else {
      blocked.add(draft.id)
    }
  }
  return { blocked, supersede }
}

const SUPERSEDED_REASON_PREFIX = "시트 쓰기로 대체됨 — 새 초안 "

/** 앞 정정(시트에 쓴 것)을 상쇄한다 — 새 정정이 같은 (딜, 월)에 들어가기 직전. 실패는 던진다(장부 반영을 하지 않는다). */
async function supersedeSheetWrittenEntries(draftId: string, previousDraftIds: string[], actor: string): Promise<void> {
  for (const previous of previousDraftIds) {
    await reverseBranchSalesLedgerEntryByDraftId(previous, actor, `${SUPERSEDED_REASON_PREFIX}${draftId}`)
  }
}

/**
 * 쓰는 사이 행이 움직인 계획마다 되돌리기 한 번 — 계획마다 따로 판정해 되돌린 것("restored")과 못 되돌린 것
 * ("restore_not_found": 옮겨 온 행에 Row ID 가 없거나 원래 칸이 수식·글자, "restore_failed: …": 되돌리기 호출 실패)을
 * 나눈다. 되돌릴 수 있는 칸만 한 번의 batchUpdate 로 보낸다(재시도 없음).
 */
async function restoreShifted(
  before: LiveGrid,
  after: LiveGrid,
  shifted: WriteDraftPlan[],
  layout: RevLayout,
): Promise<Array<{ plan: WriteDraftPlan; note: string }>> {
  const perPlan = shifted.map((plan) => ({
    plan,
    requests: restoreRequestsForShift(before, after, [plan], REV_WRITE_TARGET.sheetId, layout),
  }))
  const restorable = perPlan.filter((item) => item.requests.length > 0)
  let failure: string | null = null
  if (restorable.length > 0) {
    try {
      await batchUpdateAndReadBack(
        REV_WRITE_TARGET.spreadsheetId,
        restorable.flatMap((item) => item.requests),
        layout,
        undefined,
        { allowClear: true, allowRed: true, tabTitle: before.title || undefined },
      )
    } catch (e) {
      failure = `restore_failed: ${errorText(e)}`
    }
  }
  return perPlan.map(({ plan, requests }) => ({
    plan,
    note: requests.length === 0 ? "restore_not_found" : failure ?? "restored",
  }))
}

async function applyWithSheetWrite(ids: string[], actor: string, opts: ApplyOptions): Promise<ApplyItemResult[]> {
  const unique = [...new Set(ids)]
  const inScope = unique.slice(0, REV_WRITE_MAX_DRAFTS)
  const results = new Map<string, ApplyItemResult>()
  for (const id of unique.slice(REV_WRITE_MAX_DRAFTS)) {
    results.set(id, { id, ok: false, status: 400, error: TOO_MANY_MESSAGE, sheet: sheet("not_applied") })
  }

  const editDrafts: BranchSalesLedgerDraft[] = []
  const newRowDrafts: BranchSalesLedgerDraft[] = []
  const attributeDrafts: BranchSalesLedgerDraft[] = []
  for (const id of inScope) {
    let draft: BranchSalesLedgerDraft | null
    try {
      draft = await fetchBranchSalesLedgerDraftById(id)
    } catch (e) {
      console.error(LOG_LABEL, id, e)
      results.set(id, { id, ok: false, ...translateApplyError(e), sheet: sheet("not_applied") })
      continue
    }
    // 동시에 들어온 다른 반영 요청이 방금 반영했다(F-20) — 실패가 아니라 반영됨이다. 시트에는 그 요청이 썼다.
    if (isFreshlyApplied(draft)) {
      const code: SheetWriteCode = draft.kind === "new-row" ? "new_row_app_only" : "already_written"
      results.set(id, { id, ok: true, status: 200, draft, sheet: sheet(code) })
      continue
    }
    // 감사 전용 초안(바로 저장의 칸 비우기·속성 칸 — 장부에 금액을 적지 않는다)은 체크 없이(draft) 시트에만 쓴다.
    if (!draft || (draft.status !== "checked" && !(draft.status === "draft" && isAuditOnlyDraft(draft)))) {
      results.set(id, { id, ok: false, status: 409, error: NOT_CHECKED_MESSAGE, sheet: sheet("not_applied") })
      continue
    }
    if (draft.kind === "new-row") {
      newRowDrafts.push(draft)
      continue
    }
    if (isAttributeEditDraft(draft.metadata)) {
      attributeDrafts.push(draft)
      continue
    }
    editDrafts.push(draft)
  }

  if (editDrafts.length > 0) {
    for (const result of await applyEditDrafts(editDrafts, actor, opts)) results.set(result.id, result)
  }
  // 새 행·속성 칸은 행 구조(끼우기)·다른 열을 건드리므로 주차 칸 배치와 따로, 한 건씩 보낸다.
  if (newRowDrafts.length > 0) {
    for (const result of await applyNewRowDrafts(newRowDrafts, actor, opts)) results.set(result.id, result)
  }
  if (attributeDrafts.length > 0) {
    for (const result of await applyAttributeDrafts(attributeDrafts, actor, opts)) results.set(result.id, result)
  }
  return ids.map((id) => results.get(id) as ApplyItemResult)
}

async function applyEditDrafts(drafts: BranchSalesLedgerDraft[], actor: string, opts: ApplyOptions): Promise<ApplyItemResult[]> {
  const batchId = globalThis.crypto.randomUUID()
  const byId = new Map(drafts.map((draft) => [draft.id, draft]))
  const results = new Map<string, ApplyItemResult>()
  const failAll = async (code: SheetWriteCode, status: number, logError: unknown) => {
    await recordBestEffort(drafts.map((draft) => attemptRow(draft, batchId, actor, code === "not_allowed" ? "refused" : "failed", code, undefined, errorText(logError))))
    return drafts.map((draft): ApplyItemResult => ({ id: draft.id, ok: false, status, error: SHEET_WRITE_MESSAGES[code], sheet: sheet(code) }))
  }

  // 대상 확인 — 상수와 env 가 다르면 읽지도 쓰지도 않는다.
  try {
    assertWriteTarget(REV_WRITE_TARGET.spreadsheetId)
  } catch (e) {
    console.error(LOG_LABEL, "쓰기 대상 불일치 — GOOGLE_BRANCH_DASHBOARD_SHEET_ID 확인", e)
    return failAll("not_allowed", 409, e)
  }

  let live: LiveGrid
  try {
    live = await readLiveGrid(REV_WRITE_TARGET.spreadsheetId)
  } catch (e) {
    // 읽기만 실패했으므로 쓴 것은 없다 — "결과 모름"은 "호출 실패(바뀐 것 없음)"로 낮춘다.
    const code = classifyGoogleError(e) === "sheet_permission" ? "sheet_permission" : "sheet_error"
    console.error(LOG_LABEL, "시트 다시 읽기 실패", e)
    return failAll(code, 502, e)
  }

  // 회계연도도 KST 업무일로 정한다(F-26) — UTC 로 정하면 4월 1일 0~9시(KST)에 월 머리가 한 해 어긋난다.
  const today = getBusinessDateParts().date
  const { plans, layout, layoutError } = planDraftWrites(live, drafts.map(toDraftForWrite), {
    today,
    refFy: fiscalYearOfYm(today),
    ownerManager: opts.ownerManager ?? null,
  })
  if (layoutError) console.error(LOG_LABEL, "시트 머리 구조 이상", layoutError)

  // 거절 — 기록은 최선, 응답은 409.
  const refused = plans.filter((plan): plan is Extract<DraftPlan, { action: "refuse" }> => plan.action === "refuse")
  await recordBestEffort(refused.map((plan) => attemptRow(byId.get(plan.draftId)!, batchId, actor, "refused", plan.code, plan)))
  for (const plan of refused) {
    results.set(plan.draftId, { id: plan.draftId, ok: false, status: 409, error: SHEET_WRITE_MESSAGES[plan.code], sheet: sheet(plan.code) })
  }
  // conflict(시트가 먼저 바뀜)이면 지금 시트 값으로 미러 행을 바꿔 돌려준다 — 화면이 새 값을 보이고 다시 입력을 기다린다.
  for (const plan of refused) {
    if (plan.code !== "conflict") continue
    const draft = byId.get(plan.draftId)!
    const rowId = snapshotRowId(draft.sourceSnapshot)
    if (!rowId) continue
    const deal = await refreshMirrorRow(live, rowId, draft.sourceDealId ?? null, today)
    if (deal) results.set(plan.draftId, { ...results.get(plan.draftId)!, deal })
  }

  let proceeding = plans.filter(
    (plan): plan is ProceedingPlan => plan.action === "write" || plan.action === "skip_write" || plan.action === "noop",
  )
  /** 장부 반영 직전에 상쇄할 앞 정정(시트에 쓴 것) — 초안 id → 앞 초안 id 들 */
  const supersedes = new Map<string, string[]>()

  // 같은 딜·월에 활성 정정이 이미 있으면 장부 반영은 유일성 제약(딜·월당 활성 정정 1건)에 걸린다 — 시트를 먼저 쓰고
  // 장부에서 실패하면 시트만 바뀐 채 남으므로, 시트에 쓰기 전에 멈춘다. 확인 자체가 실패하면 쓰지 않는다(fail closed).
  // 그보다 먼저 시트 행(Row ID)·월로 본다(F-04) — 딜 id 는 동기화마다 바뀌어 동기화 뒤의 재정정을 인덱스가 못 막는다.
  if (proceeding.length > 0) {
    let rowBlocked: Set<string>
    let blocked: Set<string>
    try {
      // 감사 전용 초안(칸 비우기 — 장부에 적지 않는다)은 장부 유일성 검사 대상이 아니다.
      const ledgerBound = proceeding.map((plan) => byId.get(plan.draftId)!).filter((draft) => !isAuditOnlyDraft(draft))
      rowBlocked = await draftsWithActiveRowCorrection(ledgerBound)
      const dealCheck = await draftsWithActiveCorrection(ledgerBound)
      blocked = dealCheck.blocked
      for (const [draftId, previous] of dealCheck.supersede) supersedes.set(draftId, previous)
    } catch (e) {
      console.error(LOG_LABEL, "활성 정정 확인 실패 — 시트에 쓰지 않음", e)
      const translated = isBranchSalesLedgerDraftsNotReadyError(e)
        ? { status: 503, error: (e as Error).message }
        : { status: 500, error: ACTIVE_CORRECTION_CHECK_FAILED_MESSAGE }
      await recordBestEffort(proceeding.map((plan) => attemptRow(byId.get(plan.draftId)!, batchId, actor, "failed", "not_applied", plan, errorText(e))))
      for (const plan of proceeding) {
        results.set(plan.draftId, { id: plan.draftId, ok: false, ...translated, sheet: sheet("not_applied") })
      }
      return drafts.map((draft) => results.get(draft.id) as ApplyItemResult)
    }
    const rowStopped = proceeding.filter((plan) => rowBlocked.has(plan.draftId))
    const stopped = proceeding.filter((plan) => !rowBlocked.has(plan.draftId) && blocked.has(plan.draftId))
    await recordBestEffort([
      ...rowStopped.map((plan) => attemptRow(byId.get(plan.draftId)!, batchId, actor, "refused", "row_corrected", plan)),
      ...stopped.map((plan) => attemptRow(byId.get(plan.draftId)!, batchId, actor, "refused", "active_correction", plan)),
    ])
    for (const plan of rowStopped) {
      results.set(plan.draftId, { id: plan.draftId, ok: false, status: 409, error: SHEET_WRITE_MESSAGES.row_corrected, sheet: sheet("row_corrected") })
    }
    for (const plan of stopped) {
      results.set(plan.draftId, { id: plan.draftId, ok: false, status: 409, error: SHEET_WRITE_MESSAGES.active_correction, sheet: sheet("active_correction") })
    }
    proceeding = proceeding.filter((plan) => !rowBlocked.has(plan.draftId) && !blocked.has(plan.draftId))
  }

  // 시트에 쓰기 전에 감사 행부터 — 못 남기면 아무것도 쓰지 않는다.
  const attempts = new Map<string, SheetWriteRecord>()
  if (proceeding.length > 0) {
    try {
      const inserted = await insertSheetWriteAttempts(
        proceeding.map((plan) =>
          attemptRow(byId.get(plan.draftId)!, batchId, actor, "sending", plan.action === "write" ? "written" : plan.code, plan),
        ),
      )
      for (const record of inserted) attempts.set(record.draftId, record)
      if (proceeding.some((plan) => !attempts.has(plan.draftId))) throw new Error("감사 행 일부가 돌아오지 않았습니다")
    } catch (e) {
      console.error(LOG_LABEL, "감사 행 기록 실패 — 시트에 쓰지 않음", e)
      for (const plan of proceeding) {
        results.set(plan.draftId, { id: plan.draftId, ok: false, status: 500, error: AUDIT_FAILED_MESSAGE, sheet: sheet("not_applied") })
      }
      return drafts.map((draft) => results.get(draft.id) as ApplyItemResult)
    }
  }

  const toApply: Array<{ draftId: string; code: "written" | "already_written" | "no_change" }> = []
  for (const plan of proceeding) {
    if (plan.action === "skip_write") toApply.push({ draftId: plan.draftId, code: "already_written" })
    if (plan.action === "noop") toApply.push({ draftId: plan.draftId, code: plan.code })
  }

  const writePlans = proceeding.filter((plan): plan is WriteDraftPlan => plan.action === "write")
  let afterGrid: LiveGrid | null = null
  if (writePlans.length > 0 && layout) {
    let after: LiveGrid | null = null
    try {
      const requests = buildUpdateCellsRequests(writePlans, REV_WRITE_TARGET.sheetId)
      // 칸 비우기(같은 달 옮기기)가 든 계획이 있을 때만 allowClear — 계획은 baseline 이 live 와 같을 때만 비우기를 만든다.
      after = await batchUpdateAndReadBack(REV_WRITE_TARGET.spreadsheetId, requests, layout, undefined, {
        tabTitle: live.title || undefined,
        allowClear: writePlans.some(planHasClear),
      })
    } catch (e) {
      // 쓰기 단계 분류는 classifyGoogleWriteError — 바로 앞 읽기가 성공했으니 403·보호 범위는 "시트 잠김"(sheet_locked, 409,
      // 다시 눌러도 같다). 시트 고정 스위치가 켜지면 이 갈래까지 오지 않는다(모드 off).
      const code: SheetWriteCode = e instanceof Error && e.message === "not_allowed" ? "not_allowed" : classifyGoogleWriteError(e)
      if (code === "sheet_locked") {
        console.error(LOG_LABEL, "시트가 쓰기를 거부(잠김) — BRANCH_REV_SHEET_LOCKED_AT 미설정·예정 상태에서 시트를 먼저 잠갔는지 확인")
      }
      console.error(LOG_LABEL, "시트 쓰기 실패", code, e)
      const status: SheetWriteStatus = code === "outcome_unknown" ? "unknown" : "failed"
      const httpStatus = code === "outcome_unknown" ? 202 : code === "sheet_error" ? 502 : 409
      for (const plan of writePlans) {
        await updateBestEffort(attempts.get(plan.draftId), { status, code, error: errorText(e) })
        results.set(plan.draftId, { id: plan.draftId, ok: false, status: httpStatus, error: SHEET_WRITE_MESSAGES[code], sheet: sheet(code) })
      }
    }

    if (after) {
      afterGrid = after
      const verified = verifyWrites(after, writePlans, layout)
      const shifted: WriteDraftPlan[] = []
      for (const [index, outcome] of verified.entries()) {
        const plan = writePlans[index]
        if (outcome.ok) {
          toApply.push({ draftId: plan.draftId, code: "written" })
          continue
        }
        if (outcome.code === "row_shifted") {
          shifted.push(plan)
          continue
        }
        if (outcome.code === "layout_changed") {
          // 쓰는 사이 열이 끼거나 빠졌다 — 옛 열 번호로 쓴 칸은 다른 칸에 들어갔고, Row ID 열도 어긋나 되돌릴 행을 고를 수
          // 없다. 되돌리기를 시도하지 않는다(또 다른 칸을 덮는다) — 감사 행 cells 로 사람이 복구한다.
          console.error(LOG_LABEL, "쓰는 사이 시트 머리 구조가 바뀜 — 되돌리지 않음", plan.draftId)
          await updateBestEffort(attempts.get(plan.draftId), { status: "failed", code: "row_shifted_unrestored", error: "layout_changed" })
          results.set(plan.draftId, {
            id: plan.draftId,
            ok: false,
            status: 409,
            error: SHEET_WRITE_MESSAGES.row_shifted_unrestored,
            sheet: sheet("row_shifted_unrestored"),
          })
          continue
        }
        console.error(LOG_LABEL, "쓴 값 확인 불일치", plan.draftId)
        await updateBestEffort(attempts.get(plan.draftId), { status: "failed", code: "verify_mismatch" })
        results.set(plan.draftId, { id: plan.draftId, ok: false, status: 502, error: SHEET_WRITE_MESSAGES.verify_mismatch, sheet: sheet("verify_mismatch") })
      }

      if (shifted.length > 0) {
        for (const outcome of await restoreShifted(live, after, shifted, layout)) {
          const { plan, note } = outcome
          const code: SheetWriteCode = note === "restored" ? "row_shifted" : "row_shifted_unrestored"
          console.error(LOG_LABEL, "쓰는 사이 행이 움직임", plan.draftId, note)
          await updateBestEffort(attempts.get(plan.draftId), { status: "failed", code, error: note })
          results.set(plan.draftId, { id: plan.draftId, ok: false, status: 409, error: SHEET_WRITE_MESSAGES[code], sheet: sheet(code) })
        }
      }
    }
  } else if (writePlans.length > 0) {
    // layout 없이 write 계획이 나올 수 없다 — 방어선.
    for (const plan of writePlans) {
      await updateBestEffort(attempts.get(plan.draftId), { status: "failed", code: "layout_changed" })
      results.set(plan.draftId, { id: plan.draftId, ok: false, status: 409, error: SHEET_WRITE_MESSAGES.layout_changed, sheet: sheet("layout_changed") })
    }
  }

  // 시트가 의도한 값을 가진 것만 장부에 반영한다 — 계획할 때 본 초안 그대로일 때만(updated_at 비교, 한 트랜잭션).
  for (const { draftId, code } of toApply) {
    const attempt = attempts.get(draftId)
    const writtenAt = new Date().toISOString()
    if (isAuditOnlyDraft(byId.get(draftId)!)) {
      results.set(draftId, await finishAuditOnly(byId.get(draftId)!, attempt, code, actor))
      continue
    }
    try {
      // 같은 (딜, 월)의 앞 정정이 시트에 쓴 것이면 먼저 "대체됨"으로 상쇄한다(장부 유일성 — 값은 이미 시트 칸에 있다).
      const previous = supersedes.get(draftId)
      if (previous?.length) await supersedeSheetWrittenEntries(draftId, previous, actor)
      const applied = await applyBranchSalesLedgerDraftIfUnchanged(draftId, actor, byId.get(draftId)!.updatedAt)
      if (!applied) {
        // 동시에 들어온 다른 반영 요청이 그사이 장부에 적었다(F-20) — 장부 기록 실패가 아니다. 시트는 이미 의도한 값이다.
        const concurrent = await concurrentlyAppliedDraft(draftId)
        if (concurrent) {
          let entryId: string | null = null
          try {
            entryId = await findLedgerEntryIdByDraftId(draftId)
          } catch (e) {
            console.warn(LOG_LABEL, "장부 항목 id 조회 실패(감사 행 entry_id 생략)", draftId, e)
          }
          await updateBestEffort(attempt, { status: "written", code: "already_written", writtenAt, entryId })
          results.set(draftId, { id: draftId, ok: true, status: 200, draft: concurrent, sheet: sheet("already_written") })
          continue
        }
        await updateBestEffort(attempt, { status: "written", code: "db_apply_failed", writtenAt, error: NOT_CHECKED_MESSAGE })
        results.set(draftId, { id: draftId, ok: false, status: 500, error: SHEET_WRITE_MESSAGES.db_apply_failed, sheet: sheet("db_apply_failed") })
        continue
      }
      let entryId: string | null = null
      try {
        entryId = await findLedgerEntryIdByDraftId(draftId)
      } catch (e) {
        console.warn(LOG_LABEL, "장부 항목 id 조회 실패(감사 행 entry_id 생략)", draftId, e)
      }
      await updateBestEffort(attempt, { status: "written", code, writtenAt, entryId })
      results.set(draftId, { id: draftId, ok: true, status: 200, draft: applied, sheet: sheet(code) })
    } catch (e) {
      if (isBranchSalesLedgerDraftChangedError(e)) {
        console.error(LOG_LABEL, "시트 쓰기 사이 초안이 바뀜 — 장부에 적지 않음", draftId)
        await updateBestEffort(attempt, { status: "written", code: "draft_changed", writtenAt, error: errorText(e) })
        results.set(draftId, { id: draftId, ok: false, status: 409, error: SHEET_WRITE_MESSAGES.draft_changed, sheet: sheet("draft_changed") })
        continue
      }
      console.error(LOG_LABEL, "시트 반영 뒤 장부 기록 실패", draftId, e)
      const translated = translateApplyError(e)
      await updateBestEffort(attempt, { status: "written", code: "db_apply_failed", writtenAt, error: errorText(e) })
      results.set(draftId, {
        id: draftId,
        ok: false,
        status: translated.status === 409 ? 409 : 500,
        error: translated.status === 409 ? translated.error : SHEET_WRITE_MESSAGES.db_apply_failed,
        sheet: sheet("db_apply_failed"),
      })
    }
  }

  // 미러 즉시 갱신(P1-7) — 시트에 반영된 행을 되읽은 그리드(쓴 것은 after, 이미 쓰였거나 바꿀 것 없으면 live)에서 동기화와
  // 같은 파서로 읽어 branch_rev_deals 그 행을 바꾼다. 실패는 경고만(시트·장부는 이미 맞다 — 다음 동기화가 맞춘다).
  const readBack = afterGrid ?? live
  for (const plan of proceeding) {
    const result = results.get(plan.draftId)
    if (!result?.ok) continue
    const draft = byId.get(plan.draftId)!
    const rowId = plan.action === "noop" ? snapshotRowId(draft.sourceSnapshot) : plan.rowId
    if (!rowId) continue
    const grid = plan.action === "write" ? readBack : live
    const deal = await refreshMirrorRow(grid, rowId, draft.sourceDealId ?? null, today)
    if (deal) results.set(plan.draftId, { ...result, deal })
  }

  return drafts.map((draft) => results.get(draft.id) as ApplyItemResult)
}

/**
 * 되읽은 그리드의 그 행(Row ID)을 동기화 파서(parsers/rev.ts parseRevWithStats)로 읽어 미러 한 행을 바꾸고, 파이프라인
 * 행 모양(GET /api/admin/branch/pipeline rows 한 행)으로 돌려준다. id 는 화면이 들고 있는 딜 id(초안 sourceDealId —
 * 액티브 임포트 모드면 branch_rev_lines.id)로 맞춘다. 못 하면 null.
 */
async function refreshMirrorRow(
  grid: LiveGrid,
  rowId: string,
  displayId: string | null,
  today: string,
  mode: "update" | "insert" = "update",
): Promise<DirectDealRow | null> {
  const parsedRow = parsedSheetRowById(grid, rowId, today)
  if (!parsedRow) return null
  try {
    const deal = mode === "insert"
      ? await insertBranchRevDealFromSheetRow(rowId, parsedRow)
      : await updateBranchRevDealFromSheetRow({ rowId, fallbackDealId: displayId }, parsedRow)
    if (!deal) return null
    return { ...pipelineRowForDeal(deal, displayId), sheetAttributes: sheetAttributesOf(grid, parsedRow.sheet_row - 1) }
  } catch (e) {
    console.warn(LOG_LABEL, "미러 행 갱신 실패 — 다음 동기화가 맞춘다", rowId, e)
    return null
  }
}

/** 감사 전용 초안 — 바로 저장의 칸 비우기(금액 0)·속성 칸. 장부(branch_sales_ledger_entries)에 금액을 적지 않는다. */
export function isAuditOnlyDraft(draft: Pick<BranchSalesLedgerDraft, "kind" | "amount" | "metadata">): boolean {
  return draft.kind === "edit-row" && (isAttributeEditDraft(draft.metadata) || draft.amount === 0)
}

/**
 * 감사 전용 초안 마무리 — 시트에 쓴 것은 감사 행(written)이 기록이고, 초안은 큐에 남지 않게 cancelled + metadata.directResult
 * 로 닫는다(금액 0 은 DB CHECK 상 checked·applied 가 될 수 없다). 초안 갱신 실패는 경고만 — 시트는 이미 맞다.
 */
async function finishAuditOnly(
  draft: BranchSalesLedgerDraft,
  attempt: SheetWriteRecord | undefined,
  code: "written" | "already_written" | "no_change",
  actor: string,
): Promise<ApplyItemResult> {
  await updateBestEffort(attempt, { status: "written", code, writtenAt: new Date().toISOString() })
  let closed: BranchSalesLedgerDraft = draft
  try {
    const updated = await updateBranchSalesLedgerDraft(
      draft.id,
      { status: "cancelled", metadata: { ...(draft.metadata ?? {}), directResult: code } },
      actor,
    )
    if (updated.outcome === "updated") closed = updated.draft
  } catch (e) {
    console.warn(LOG_LABEL, "감사 전용 초안 닫기 실패", draft.id, e)
  }
  return { id: draft.id, ok: true, status: 200, draft: closed, sheet: sheet(code) }
}

/** 장부 반영(new-row 항목) — 실패 분류는 주차 칸 경로와 같다. */
async function applyLedgerAfterSheet(
  draft: BranchSalesLedgerDraft,
  attempt: SheetWriteRecord | undefined,
  code: "written" | "already_written",
  actor: string,
): Promise<ApplyItemResult> {
  const writtenAt = new Date().toISOString()
  try {
    const applied = await applyBranchSalesLedgerDraftIfUnchanged(draft.id, actor, draft.updatedAt)
    if (!applied) {
      const concurrent = await concurrentlyAppliedDraft(draft.id)
      if (concurrent) {
        await updateBestEffort(attempt, { status: "written", code: "already_written", writtenAt })
        return { id: draft.id, ok: true, status: 200, draft: concurrent, sheet: sheet("already_written") }
      }
      await updateBestEffort(attempt, { status: "written", code: "db_apply_failed", writtenAt, error: NOT_CHECKED_MESSAGE })
      return { id: draft.id, ok: false, status: 500, error: SHEET_WRITE_MESSAGES.db_apply_failed, sheet: sheet("db_apply_failed") }
    }
    let entryId: string | null = null
    try {
      entryId = await findLedgerEntryIdByDraftId(draft.id)
    } catch (e) {
      console.warn(LOG_LABEL, "장부 항목 id 조회 실패(감사 행 entry_id 생략)", draft.id, e)
    }
    await updateBestEffort(attempt, { status: "written", code, writtenAt, entryId })
    return { id: draft.id, ok: true, status: 200, draft: applied, sheet: sheet(code) }
  } catch (e) {
    const changed = isBranchSalesLedgerDraftChangedError(e)
    console.error(LOG_LABEL, "시트 반영 뒤 장부 기록 실패", draft.id, e)
    const failCode: SheetWriteCode = changed ? "draft_changed" : "db_apply_failed"
    await updateBestEffort(attempt, { status: "written", code: failCode, writtenAt, error: errorText(e) })
    return { id: draft.id, ok: false, status: changed ? 409 : 500, error: SHEET_WRITE_MESSAGES[failCode], sheet: sheet(failCode) }
  }
}

function writeFailure(e: unknown): { code: SheetWriteCode; status: SheetWriteStatus; httpStatus: number } {
  const code: SheetWriteCode = e instanceof Error && e.message === "not_allowed" ? "not_allowed" : classifyGoogleWriteError(e)
  const status: SheetWriteStatus = code === "outcome_unknown" ? "unknown" : "failed"
  return { code, status, httpStatus: code === "outcome_unknown" ? 202 : code === "sheet_error" ? 502 : 409 }
}

type LiveRead = { ok: true; live: LiveGrid } | { ok: false; code: SheetWriteCode; error: unknown }

async function readLiveForWrite(): Promise<LiveRead> {
  try {
    assertWriteTarget(REV_WRITE_TARGET.spreadsheetId)
  } catch (e) {
    console.error(LOG_LABEL, "쓰기 대상 불일치 — GOOGLE_BRANCH_DASHBOARD_SHEET_ID 확인", e)
    return { ok: false, code: "not_allowed", error: e }
  }
  try {
    return { ok: true, live: await readLiveGrid(REV_WRITE_TARGET.spreadsheetId) }
  } catch (e) {
    console.error(LOG_LABEL, "시트 다시 읽기 실패", e)
    return { ok: false, code: classifyGoogleError(e) === "sheet_permission" ? "sheet_permission" : "sheet_error", error: e }
  }
}

function simpleAttempt(
  draft: BranchSalesLedgerDraft,
  batchId: string,
  actor: string,
  status: SheetWriteStatus,
  code: SheetWriteCode,
  located?: { rowId: string; rowIndex: number; cells: unknown[] },
  error?: string | null,
): SheetWriteAttemptInsert {
  return {
    draftId: draft.id,
    batchId,
    status,
    code,
    rowId: located?.rowId ?? null,
    sheetRow: located ? located.rowIndex + 1 : null,
    month: draft.month,
    cells: (located?.cells ?? []) as SheetWriteAttemptInsert["cells"],
    actor,
    error: error ?? null,
  }
}

async function insertSendingAttempt(row: SheetWriteAttemptInsert): Promise<SheetWriteRecord | null> {
  try {
    const [record] = await insertSheetWriteAttempts([row])
    return record ?? null
  } catch (e) {
    console.error(LOG_LABEL, "감사 행 기록 실패 — 시트에 쓰지 않음", e)
    return null
  }
}

function failRead(drafts: BranchSalesLedgerDraft[], read: Extract<LiveRead, { ok: false }>, batchId: string, actor: string): Promise<ApplyItemResult[]> {
  const status = read.code === "not_allowed" ? 409 : 502
  return recordBestEffort(
    drafts.map((draft) => simpleAttempt(draft, batchId, actor, read.code === "not_allowed" ? "refused" : "failed", read.code, undefined, errorText(read.error))),
  ).then(() => drafts.map((draft) => ({ id: draft.id, ok: false, status, error: SHEET_WRITE_MESSAGES[read.code], sheet: sheet(read.code) })))
}

/**
 * 새 고객 행 끼우기(P2-1) — 초안마다 한 번씩(쓰기·되읽기 1). 다음 초안은 되읽은 그리드를 기준으로 계획한다(행이 밀렸다).
 * 확인된 것만 장부(manual-new 항목 — 감사 기록)에 적고, 미러에 그 행을 넣는다.
 */
async function applyNewRowDrafts(drafts: BranchSalesLedgerDraft[], actor: string, opts: ApplyOptions): Promise<ApplyItemResult[]> {
  const batchId = globalThis.crypto.randomUUID()
  const read = await readLiveForWrite()
  if (!read.ok) return failRead(drafts, read, batchId, actor)
  let live = read.live
  const today = getBusinessDateParts().date
  const refFy = fiscalYearOfYm(today)
  const results: ApplyItemResult[] = []
  for (const draft of drafts) {
    const plan = planNewRowInsert(live, toDraftForWrite(draft), {
      today,
      refFy,
      ownerManager: opts.ownerManager ?? null,
      sheetId: REV_WRITE_TARGET.sheetId,
    })
    if (plan.action === "refuse") {
      await recordBestEffort([simpleAttempt(draft, batchId, actor, "refused", plan.code)])
      results.push({ id: draft.id, ok: false, status: 409, error: SHEET_WRITE_MESSAGES[plan.code], sheet: sheet(plan.code) })
      continue
    }
    const cells = plan.action === "insert" ? plan.cells : []
    const attempt = await insertSendingAttempt(
      simpleAttempt(draft, batchId, actor, "sending", plan.action === "insert" ? "written" : "already_written", {
        rowId: plan.rowId,
        rowIndex: plan.rowIndex,
        cells,
      }),
    )
    if (!attempt) {
      results.push({ id: draft.id, ok: false, status: 500, error: AUDIT_FAILED_MESSAGE, sheet: sheet("not_applied") })
      continue
    }
    let code: "written" | "already_written" = "already_written"
    if (plan.action === "insert") {
      const layout = resolveRevLayout(live.header, refFy)
      if (isRevLayoutError(layout)) {
        await updateBestEffort(attempt, { status: "failed", code: "layout_changed" })
        results.push({ id: draft.id, ok: false, status: 409, error: SHEET_WRITE_MESSAGES.layout_changed, sheet: sheet("layout_changed") })
        continue
      }
      let after: LiveGrid
      try {
        after = await insertRowAndReadBack(
          REV_WRITE_TARGET.spreadsheetId,
          plan.requests,
          newRowContext(live, layout, plan, REV_WRITE_TARGET.sheetId),
          undefined,
          { tabTitle: live.title || undefined },
        )
      } catch (e) {
        const failure = writeFailure(e)
        console.error(LOG_LABEL, "새 행 끼우기 실패", failure.code, e)
        await updateBestEffort(attempt, { status: failure.status, code: failure.code, error: errorText(e) })
        results.push({ id: draft.id, ok: false, status: failure.httpStatus, error: SHEET_WRITE_MESSAGES[failure.code], sheet: sheet(failure.code) })
        continue
      }
      live = after
      if (verifyNewRow(after, plan, layout) == null) {
        console.error(LOG_LABEL, "새 행 확인 불일치 — 행은 시트에 남아 있다(감사 행으로 사람 확인)", draft.id)
        await updateBestEffort(attempt, { status: "failed", code: "verify_mismatch" })
        results.push({ id: draft.id, ok: false, status: 502, error: SHEET_WRITE_MESSAGES.verify_mismatch, sheet: sheet("verify_mismatch") })
        continue
      }
      code = "written"
    }
    const result = await applyLedgerAfterSheet(draft, attempt, code, actor)
    if (!result.ok) {
      results.push(result)
      continue
    }
    const deal = await refreshMirrorRow(live, plan.rowId, null, today, "insert")
    results.push(deal ? { ...result, deal } : result)
  }
  return results
}

/** 행 찾기(속성 칸) — sheetBaseline.rowId 가 있으면 그것으로, 없으면 고객(A) 글자 + sourceSheetRow 로. 못 찾으면 거절 코드. */
function locateRowForAttributes(
  live: LiveGrid,
  draft: BranchSalesLedgerDraft,
  rowIdCol: number | null,
): { rowIndex: number } | { code: SheetWriteCode } {
  const rowId = snapshotRowId(draft.sourceSnapshot)
  const customer = draft.customer.trim()
  if (rowId && rowIdCol != null) {
    const matches: number[] = []
    for (let rowIndex = 2; rowIndex < live.rows.length; rowIndex += 1) {
      if (liveRowId(live, rowIndex, rowIdCol) === rowId) matches.push(rowIndex)
    }
    if (matches.length === 0) return { code: "row_not_found" }
    if (matches.length > 1) return { code: "row_id_duplicate" }
    if (liveText(liveCell(live, matches[0], 0)) !== customer) return { code: "identity_changed" }
    return { rowIndex: matches[0] }
  }
  const byCustomer: number[] = []
  for (let rowIndex = 2; rowIndex < live.rows.length; rowIndex += 1) {
    if (liveText(liveCell(live, rowIndex, 0)) === customer) byCustomer.push(rowIndex)
  }
  if (byCustomer.length === 1) return { rowIndex: byCustomer[0] }
  const hinted = draft.sourceSheetRow != null ? draft.sourceSheetRow - 1 : null
  if (hinted != null && byCustomer.includes(hinted)) return { rowIndex: hinted }
  return { code: byCustomer.length === 0 ? "row_not_found" : "row_id_duplicate" }
}

/** 속성 칸 쓰기(P2-2) — 초안마다 한 번씩. 감사 전용(장부에 금액 없음): 성공하면 초안을 cancelled + directResult 로 닫는다. */
async function applyAttributeDrafts(drafts: BranchSalesLedgerDraft[], actor: string, opts: ApplyOptions): Promise<ApplyItemResult[]> {
  const batchId = globalThis.crypto.randomUUID()
  const read = await readLiveForWrite()
  if (!read.ok) return failRead(drafts, read, batchId, actor)
  let live = read.live
  const today = getBusinessDateParts().date
  const results: ApplyItemResult[] = []
  for (const draft of drafts) {
    const refuse = async (code: SheetWriteCode) => {
      await recordBestEffort([simpleAttempt(draft, batchId, actor, "refused", code)])
      results.push({ id: draft.id, ok: false, status: 409, error: SHEET_WRITE_MESSAGES[code], sheet: sheet(code) })
    }
    if (live.sheetId !== REV_WRITE_TARGET.sheetId) {
      await refuse("not_allowed")
      continue
    }
    const layout = resolveRevLayout(live.header, fiscalYearOfYm(today))
    if (isRevLayoutError(layout)) {
      await refuse("layout_changed")
      continue
    }
    const attributes = parseAttributeMap(draft.metadata?.attributes)
    const rawBefore = draft.sourceSnapshot?.attributesBefore
    const before = rawBefore == null ? null : parseAttributeMap(rawBefore)
    if (!attributes || (rawBefore != null && !before)) {
      await refuse("attribute_not_writable")
      continue
    }
    const located = locateRowForAttributes(live, draft, layout.rowIdCol)
    if ("code" in located) {
      await refuse(located.code)
      continue
    }
    const { rowIndex } = located
    if (opts.ownerManager != null && !isOwnRow(live, rowIndex, opts.ownerManager)) {
      await refuse("not_own_row")
      continue
    }
    const dropdowns = live.title ? await readRowDropdowns(REV_WRITE_TARGET.spreadsheetId, live.title, rowIndex) : null
    const planned = planAttributeWrites(live, rowIndex, attributes, before, dropdowns, colToA1)
    if (!planned.ok) {
      await refuse(planned.code)
      continue
    }
    const rowId = layout.rowIdCol != null ? liveRowId(live, rowIndex, layout.rowIdCol) : null
    const cells = planned.writes.map((write) => ({
      a1: `${write.a1Col}${rowIndex + 1}`,
      row: rowIndex,
      col: write.col,
      key: write.key,
      before: write.before,
      after: write.after,
      validated: write.validated,
    }))
    const attempt = await insertSendingAttempt(
      simpleAttempt(draft, batchId, actor, "sending", planned.writes.length > 0 ? "written" : "no_change", rowId && isValidRowId(rowId) ? { rowId, rowIndex, cells } : undefined),
    )
    if (!attempt) {
      results.push({ id: draft.id, ok: false, status: 500, error: AUDIT_FAILED_MESSAGE, sheet: sheet("not_applied") })
      continue
    }
    if (planned.writes.length > 0) {
      let after: LiveGrid
      try {
        after = await writeAttributesAndReadBack(
          REV_WRITE_TARGET.spreadsheetId,
          planned.writes.map((write) => attributeCellRequest(REV_WRITE_TARGET.sheetId, rowIndex, write.col, write.after)),
          { sheetId: REV_WRITE_TARGET.sheetId, rowIndex, writableCols: writableAttributeCols(live.header) },
          undefined,
          { tabTitle: live.title || undefined },
        )
      } catch (e) {
        const failure = writeFailure(e)
        console.error(LOG_LABEL, "속성 칸 쓰기 실패", failure.code, e)
        await updateBestEffort(attempt, { status: failure.status, code: failure.code, error: errorText(e) })
        results.push({ id: draft.id, ok: false, status: failure.httpStatus, error: SHEET_WRITE_MESSAGES[failure.code], sheet: sheet(failure.code) })
        continue
      }
      const sameRow = !rowId || (layout.rowIdCol != null && liveRowId(after, rowIndex, layout.rowIdCol) === rowId)
      if (!sameRow || planned.writes.some((write) => liveText(liveCell(after, rowIndex, write.col)) !== write.after)) {
        await updateBestEffort(attempt, { status: "failed", code: "verify_mismatch" })
        results.push({ id: draft.id, ok: false, status: 502, error: SHEET_WRITE_MESSAGES.verify_mismatch, sheet: sheet("verify_mismatch") })
        continue
      }
      live = after
    }
    const result = await finishAuditOnly(draft, attempt, planned.writes.length > 0 ? "written" : "no_change", actor)
    const deal = rowId && isValidRowId(rowId) ? await refreshMirrorRow(live, rowId, draft.sourceDealId ?? null, today) : null
    results.push(deal ? { ...result, deal } : result)
  }
  return results
}
