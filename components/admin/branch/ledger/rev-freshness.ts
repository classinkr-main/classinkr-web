// 시트 → 장부 신선도(양방향 싱크 기획 2026-12-04 P0-4) — 장부 화면을 열 때 · 창으로 돌아올 때 시트가 미러보다 새로우면
// REV 만 바로 다시 읽는다. 서버(POST /api/admin/branch/sync/rev-if-changed)가 Drive modifiedTime 을 보고 정한다.
// 화면은 60초에 한 번까지만 묻는다(창 포커스가 잦아도 시트 API 를 두드리지 않게). 순수 헬퍼 — 렌더 없이 테스트한다.

export const REV_IF_CHANGED_PATH = "/api/admin/branch/sync/rev-if-changed"

/** 화면에서 묻는 최소 간격 — 마운트 · 포커스가 겹쳐도 60초에 한 번. */
export const REV_FRESHNESS_MIN_INTERVAL_MS = 60_000

export type RevIfChangedReason = "unchanged" | "synced" | "locked" | "busy" | "failed"

export interface RevIfChangedResult {
  ran: boolean
  reason: RevIfChangedReason
  /** 시트 파일이 마지막으로 바뀐 시각(Drive). 모르면 null. */
  sheetModifiedAt: string | null
  /** 미러가 마지막으로 시트를 읽은 시각. 모르면 null. */
  lastSyncedAt: string | null
  error: string | null
}

const REASONS: readonly RevIfChangedReason[] = ["unchanged", "synced", "locked", "busy", "failed"]

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
}

function iso(value: unknown): string | null {
  return typeof value === "string" && value.trim() && !Number.isNaN(Date.parse(value)) ? value.trim() : null
}

/** 신뢰 경계를 넘어온 응답 — 모양이 틀리면 null(아무것도 하지 않는다). */
export function parseRevIfChanged(raw: unknown): RevIfChangedResult | null {
  if (!isRecord(raw)) return null
  const reason = typeof raw.reason === "string" && (REASONS as readonly string[]).includes(raw.reason) ? (raw.reason as RevIfChangedReason) : null
  if (!reason) return null
  return {
    ran: raw.ran === true,
    reason,
    sheetModifiedAt: iso(raw.sheetModifiedAt),
    lastSyncedAt: iso(raw.lastSyncedAt),
    error: typeof raw.error === "string" && raw.error.trim() ? raw.error.trim() : null,
  }
}

/** 지금 물어도 되나 — 직전 요청이 나가 있거나 60초가 안 지났으면 false. */
export function shouldCheckRevFreshness(lastCheckedAt: number | null, now: number, inFlight: boolean): boolean {
  if (inFlight) return false
  return lastCheckedAt == null || now - lastCheckedAt >= REV_FRESHNESS_MIN_INTERVAL_MS
}

/** 결과가 "장부 데이터를 다시 읽어라"인가 — 서버가 실제로 다시 읽었을 때만(ran && synced). */
export function revFreshnessNeedsRefetch(result: RevIfChangedResult | null): boolean {
  return Boolean(result?.ran && result.reason === "synced")
}

/** 늦은 쪽 시각(둘 중 하나가 없으면 있는 쪽). '시트 기준 HH:mm'의 기준 — 목록 GET 의 시각과 신선도 응답 중 새것. */
export function laterIso(a: string | null | undefined, b: string | null | undefined): string | null {
  if (!a) return b ?? null
  if (!b) return a
  return Date.parse(b) > Date.parse(a) ? b : a
}
