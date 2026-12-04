// 시트 편집 알림(push) 본문 검사 · 판정 — 순수 모듈(server-only 없음, 단위 테스트 대상).
// 라우트: app/api/webhook/branch-sheet-edit/route.ts. 시트 쪽 스크립트: scripts/apps-script/branch-sheet-push.gs.
//
// 왜(2026-12-04 양방향 싱크 기획 P2-4 · 알림 기획 §2.4 Q4): 15분 크론만으로는 시트 수정이 길게 15분 늦게 보인다. 시트의
// 설치형 트리거가 '2. 매출' 수정마다 알려 주면 1~2분 안에 장부에 반영된다. 크론은 놓친 것을 채우는 용도로 남는다.

import { recentRevReadWithin, type ChangeDetectionRun } from "./change-detection"

/** '2. 매출' 탭 gid(v2 스프레드시트). 시트를 복사해 gid 가 바뀌면 env BRANCH_REV_SHEET_GID 로 덮는다. */
export const DEFAULT_REV_SHEET_GID = 957802439
/** 같은 REV 동기화를 이 간격 안에 두 번 돌리지 않는다. */
export const SHEET_PUSH_DEBOUNCE_MS = 60_000
/** 본문 상한 — 스크립트가 보내는 것은 수백 바이트다. */
export const SHEET_PUSH_MAX_BODY_BYTES = 4096

export interface SheetPushBody {
  spreadsheetId: string
  sheetId: number
  range?: string
  editedAt?: string
  user?: string
}

export type SheetPushParseResult = { ok: true; body: SheetPushBody } | { ok: false; error: string }

function optionalString(value: unknown, max: number): string | undefined | null {
  if (value === undefined || value === null || value === "") return undefined
  if (typeof value !== "string" || value.length > max) return null
  return value
}

/** JSON 본문 검사. 모르는 키는 버린다. user(편집자 이메일)는 받기만 하고 기록 · 로그에 남기지 않는다. */
export function parseSheetPushBody(raw: string): SheetPushParseResult {
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    return { ok: false, error: "invalid_json" }
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return { ok: false, error: "invalid_body" }
  const record = data as Record<string, unknown>
  const spreadsheetId = typeof record.spreadsheetId === "string" ? record.spreadsheetId.trim() : ""
  if (!spreadsheetId || spreadsheetId.length > 200) return { ok: false, error: "invalid_spreadsheet_id" }
  const rawSheetId = record.sheetId
  const sheetId = typeof rawSheetId === "number" ? rawSheetId : typeof rawSheetId === "string" && /^\d+$/.test(rawSheetId.trim()) ? Number(rawSheetId) : NaN
  if (!Number.isSafeInteger(sheetId) || sheetId < 0) return { ok: false, error: "invalid_sheet_id" }
  const range = optionalString(record.range, 100)
  const editedAt = optionalString(record.editedAt, 40)
  const user = optionalString(record.user, 200)
  if (range === null || editedAt === null || user === null) return { ok: false, error: "invalid_optional_field" }
  if (editedAt !== undefined && !Number.isFinite(Date.parse(editedAt))) return { ok: false, error: "invalid_edited_at" }
  return {
    ok: true,
    body: {
      spreadsheetId,
      sheetId,
      ...(range !== undefined ? { range } : {}),
      ...(editedAt !== undefined ? { editedAt } : {}),
      ...(user !== undefined ? { user } : {}),
    },
  }
}

/** env BRANCH_REV_SHEET_GID(숫자) 또는 기본값. */
export function revSheetGid(raw: string | undefined = process.env.BRANCH_REV_SHEET_GID): number {
  const value = raw?.trim()
  return value && /^\d+$/.test(value) ? Number(value) : DEFAULT_REV_SHEET_GID
}

export type SheetPushDecision =
  | { action: "ignore"; status: "ignored"; reason: "other_tab" }
  | { action: "skip"; status: "locked" }
  | { action: "skip"; status: "debounced"; lastRunStartedAt: string }
  | { action: "run"; status: "accepted" }

/**
 * 인증 · 본문 · 스프레드시트 검사를 지난 push 를 어떻게 할지. 순서: 다른 탭 → 무시, 시트 고정 → 읽지 않음,
 * REV 를 읽은 런이 60초 안에 시작 · 끝남(진행 중 포함) → debounced, 나머지 → REV 만 동기화.
 */
export function decideSheetPush(input: {
  body: SheetPushBody
  revGid: number
  lockActive: boolean
  runs: readonly ChangeDetectionRun[]
  now: Date
  debounceMs?: number
}): SheetPushDecision {
  if (input.body.sheetId !== input.revGid) return { action: "ignore", status: "ignored", reason: "other_tab" }
  if (input.lockActive) return { action: "skip", status: "locked" }
  const recent = recentRevReadWithin(input.runs, input.now, input.debounceMs ?? SHEET_PUSH_DEBOUNCE_MS)
  if (recent) return { action: "skip", status: "debounced", lastRunStartedAt: recent.started_at }
  return { action: "run", status: "accepted" }
}
