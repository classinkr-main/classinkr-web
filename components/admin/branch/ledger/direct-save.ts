// 바로 저장(T-D1 — 매출 장부 ↔ 시트 양방향 싱크 기획 2026-12-04 §1 · P1-3) 화면 쪽 순수 헬퍼. 렌더 없이 테스트한다.
//
// 값은 시트 칸 하나에만 있다. 칸 · 레일 편집은 POST /api/admin/branch/ledger-drafts/direct 한 번으로 시트에 바로 쓰고,
// 서버가 되읽은 미러 행(deal)을 돌려준다 — 화면은 그 행으로 바꿔 끼울 뿐 초안을 시트 위에 얹지 않는다(오버레이 없음).
//
// 서버 계약(서버 쓰기 경로 담당이 만든다 — 응답은 신뢰 경계를 넘어오므로 여기 parse 로만 읽는다):
//   본문 = 기존 초안 만들기 본문(lib/branch/ledger-draft-body.ts parseLedgerDraftCreateBody, sourceSnapshot.sheetBaseline 포함)
//   응답 = { ok, status, draft?, sheet: { code, message }, deal?, error?, queued? }
//    - queued: true + sheet.code 'disabled' → 시트 쓰기 꺼짐 — 초안이 예전 큐로 들어갔다(예전 흐름 그대로).
//    - 거절 코드는 SheetWriteCode(lib/branch/sheet-writeback/messages.ts) + 'confirmed_cell'(빨간 칸 잠금) + 남의 행(403).
//      sheet.message 를 그대로 보인다.
//    - 'conflict'(시트가 먼저 바뀜) → 응답 deal 이 있으면 그 새 시트 값으로 칸을 바꾸고 다시 입력하게 한다.

import type { BranchPipelineRow } from "../types"
import type { LedgerDraft } from "./shared"

export const DIRECT_SAVE_PATH = "/api/admin/branch/ledger-drafts/direct"

/** 바로 저장 클라이언트 마감 — 서버는 시트 읽기 + 쓰기 + 되읽기(각 8s) + DB. 반영(apply)과 같은 여유를 둔다. */
export const DIRECT_SAVE_CLIENT_TIMEOUT_MS = 65_000

/** 응답을 못 받았을 때(네트워크 · 마감) — 시트에 썼는지 모른다. 실패로 단정하지 않고 새로 읽게 한다. */
export const DIRECT_SAVE_NO_RESPONSE_MESSAGE = "응답을 받지 못했습니다 — 시트에 들어갔는지 모릅니다. 새로 읽어 확인한 뒤 다시 입력하세요"

/** 남의 행(403) 기본 문구 — 서버가 문구를 싣지 않았을 때만. */
export const DIRECT_SAVE_FORBIDDEN_MESSAGE = "내 담당 행만 고칠 수 있습니다 — 다른 담당자의 행은 시트에서 그 담당자가 고칩니다"

export interface DirectSaveResult {
  /** 시트에 썼고(또는 이미 같은 값) 미러 행을 받았다. */
  ok: boolean
  /** HTTP 상태(응답 본문의 status 가 있으면 그 값). 응답을 못 받았으면 0. */
  status: number
  /** sheet.code — 모르는 코드여도 문자열 그대로 싣는다(confirmed_cell 등 새 코드). 없으면 null. */
  code: string | null
  /** 사용자에게 보일 한 줄 — 서버 sheet.message 그대로(없으면 error → 기본 문구). */
  message: string
  /** 되읽은 미러 행. 성공 · conflict 일 때 서버가 싣는다. */
  deal: BranchPipelineRow | null
  /** 감사 기록용 초안(또는 queued 일 때 큐에 들어간 초안). */
  draft: LedgerDraft | null
  /** 시트 쓰기 꺼짐 — 초안이 예전 큐로 들어갔다(sheet.code 'disabled'). 화면은 예전 흐름(체크 큐에서 반영)으로 말한다. */
  queued: boolean
  /** 시트가 먼저 바뀌었다 — 새 시트 값을 보이고 다시 입력하게 한다. */
  conflict: boolean
  /** 응답을 못 받았다(네트워크 · 마감 · 깨진 본문의 5xx). */
  noResponse: boolean
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null
}

/** 미러 행 모양 확인 — 파이프라인 행과 같은 최소 필드(id · customer · revenue). 틀리면 null(그 행을 바꿔 끼우지 않는다). */
export function parseDirectSaveDeal(raw: unknown): BranchPipelineRow | null {
  if (!isRecord(raw)) return null
  if (typeof raw.id !== "string" || !raw.id) return null
  if (typeof raw.customer !== "string") return null
  if (typeof raw.revenue !== "number" || !Number.isFinite(raw.revenue)) return null
  return raw as unknown as BranchPipelineRow
}

function parseDraft(raw: unknown): LedgerDraft | null {
  if (!isRecord(raw)) return null
  return typeof raw.id === "string" && typeof raw.customer === "string" && typeof raw.month === "string"
    ? (raw as unknown as LedgerDraft)
    : null
}

/** 바로 저장 응답 → 화면 결과. httpStatus 는 Response.status. 본문이 깨졌으면 상태로만 판정한다. */
export function parseDirectSaveResponse(raw: unknown, httpStatus: number): DirectSaveResult {
  const body = isRecord(raw) ? raw : {}
  const sheet = isRecord(body.sheet) ? body.sheet : null
  const code = sheet ? text(sheet.code) : null
  const status = typeof body.status === "number" && Number.isFinite(body.status) ? body.status : httpStatus
  const queued = body.queued === true
  const deal = parseDirectSaveDeal(body.deal)
  const draft = parseDraft(body.draft)
  const ok = body.ok === true && httpStatus >= 200 && httpStatus < 300 && !queued
  // 5xx 인데 본문에 시트 결과가 없으면 서버가 어디까지 했는지 모른다 — 응답 없음과 같게 다룬다.
  const noResponse = !ok && !queued && httpStatus >= 500 && code == null
  const fallback = httpStatus === 403 ? DIRECT_SAVE_FORBIDDEN_MESSAGE : noResponse ? DIRECT_SAVE_NO_RESPONSE_MESSAGE : "시트에 저장하지 못했습니다"
  const message = (sheet ? text(sheet.message) : null) ?? text(body.error) ?? fallback
  return { ok, status, code, message, deal, draft, queued, conflict: code === "conflict", noResponse }
}

/** 네트워크 · 마감으로 응답을 못 받았을 때의 결과. */
export function directSaveNoResponse(): DirectSaveResult {
  return {
    ok: false,
    status: 0,
    code: null,
    message: DIRECT_SAVE_NO_RESPONSE_MESSAGE,
    deal: null,
    draft: null,
    queued: false,
    conflict: false,
    noResponse: true,
  }
}

// ── 칸별 상태(저장 중 · 저장됨 · 거절) ───────────────────────────────────────────

export type DirectCellPhase = "saving" | "saved" | "refused"

/** 칸 키(ledgerCellKey)마다 마지막 바로 저장의 상태. */
export interface DirectCellStatus {
  phase: DirectCellPhase
  /** 거절 · 응답 없음 문구(서버 sheet.message). 저장 중 · 저장됨이면 null. */
  message: string | null
  code: string | null
  /** 사용자가 친 금액(거절돼도 칸에 남겨 보인다). 월 칸이면 그 달 금액, 주차 칸이면 그 주차 금액. */
  attemptedAmount: number | null
  /** 상태가 바뀐 시각(ms) — '저장됨'은 잠시 뒤 지운다(DIRECT_SAVED_TTL_MS). */
  at: number
  /** 시트가 먼저 바뀌었다(conflict) — 칸은 새 시트 값을 보이고 다시 입력을 기다린다. */
  conflict?: boolean
}

/** '저장됨' 표시가 남는 시간. 거절은 다시 입력하거나 새로 읽을 때까지 남는다. */
export const DIRECT_SAVED_TTL_MS = 4_000

/** 저장 결과 → 칸 상태. queued(시트 쓰기 꺼짐)는 칸 상태를 남기지 않는다(null — 예전 흐름이 말한다). */
export function directCellStatusFrom(result: DirectSaveResult, attemptedAmount: number | null, at: number): DirectCellStatus | null {
  if (result.queued) return null
  if (result.ok) return { phase: "saved", message: null, code: result.code, attemptedAmount, at }
  return {
    phase: "refused",
    message: result.message,
    code: result.code,
    attemptedAmount,
    at,
    ...(result.conflict ? { conflict: true } : {}),
  }
}

/**
 * 바로 저장으로 받은 미러 행을 파이프라인 행 위에 바꿔 끼운다. 같은 id 의 행이 있으면, 받은 행의 데이터 시각(syncedAt)이
 * 목록의 것보다 늦거나 같을 때만 바꾼다 — 그 뒤 동기화로 다시 읽은 목록이 더 새것이면 목록이 이긴다(되돌아가지 않는다).
 * id 가 바뀌었으면(동기화가 딜 id 를 바꿈) 시트 행 번호 · Row ID 가 같은 행을 바꾼다. 없으면 입력 그대로(같은 참조).
 */
export function mergeSavedDeals<T extends BranchPipelineRow>(rows: readonly T[], saved: ReadonlyMap<string, BranchPipelineRow>): T[] {
  if (saved.size === 0) return rows as T[]
  const byRowId = new Map<string, BranchPipelineRow>()
  for (const deal of saved.values()) if (deal.rowId) byRowId.set(deal.rowId, deal)
  let changed = false
  const out = rows.map((row) => {
    const deal = saved.get(row.id) ?? (row.rowId ? byRowId.get(row.rowId) : undefined)
    if (!deal) return row
    if (row.syncedAt && deal.syncedAt && deal.syncedAt < row.syncedAt) return row
    changed = true
    return { ...row, ...deal, id: row.id } as T
  })
  return changed ? out : (rows as T[])
}

/** 바로 저장 입력의 표지 — metadata.saveMode. 감사 초안 · 장부 항목이 이 값을 들고 있으면 그 값은 이미 시트 칸에 있다. */
export const DIRECT_SAVE_MODE = "direct"

function isDirectSaved(metadata: Record<string, unknown> | null | undefined): boolean {
  return metadata?.saveMode === DIRECT_SAVE_MODE
}

/**
 * 장부 오버레이(buildLedgerOverlay)에 넣기 전에 바로 저장의 감사 기록을 뺀다(양방향 싱크 기획 P1-8 — "얹는 계산 끄기").
 * 바로 저장이 반영(applied)한 초안과 그 장부 항목은 값이 이미 시트 칸 → 미러 행에 있다. 오버레이에 또 얹으면 같은 금액을 두 번
 * 센다. 열린 초안(draft · checked — 시트 쓰기가 꺼져 큐로 들어간 것)은 그대로 둔다(예전 흐름). 뺄 것이 없으면 입력 그대로.
 */
export function excludeDirectSavedFromOverlay<
  E extends { draftId?: string; metadata?: Record<string, unknown> | null },
  D extends { id: string; status: string; metadata?: Record<string, unknown> | null },
>(entries: E[], drafts: D[]): { entries: E[]; drafts: D[] } {
  const appliedDirect = new Set(drafts.filter((draft) => draft.status === "applied" && isDirectSaved(draft.metadata)).map((draft) => draft.id))
  const keepEntry = (entry: E) => !isDirectSaved(entry.metadata) && !(entry.draftId && appliedDirect.has(entry.draftId))
  const keptEntries = entries.every(keepEntry) ? entries : entries.filter(keepEntry)
  const keptDrafts = appliedDirect.size === 0 ? drafts : drafts.filter((draft) => !appliedDirect.has(draft.id))
  return { entries: keptEntries, drafts: keptDrafts }
}

/** 거절 · 충돌 안내에 붙이는 두 동작의 글자. */
export const DIRECT_OPEN_IN_SHEET_LABEL = "시트에서 열기"
export const DIRECT_RELOAD_LABEL = "새로 읽기"

/** '시트 기준 HH:mm' — 마지막으로 시트를 읽은 시각(KST). 시각이 없거나 깨졌으면 null. */
export function sheetReadAtLabel(iso: string | null | undefined): string | null {
  if (!iso) return null
  const time = Date.parse(iso)
  if (Number.isNaN(time)) return null
  const parts = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(new Date(time))
  const hour = parts.find((part) => part.type === "hour")?.value ?? "00"
  const minute = parts.find((part) => part.type === "minute")?.value ?? "00"
  return `시트 기준 ${hour === "24" ? "00" : hour}:${minute}`
}
