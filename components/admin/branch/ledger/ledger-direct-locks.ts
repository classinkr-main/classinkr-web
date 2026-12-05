// 바로 저장(T-D1) 때의 칸 잠금 — 양방향 싱크 기획 2026-12-04 §0 사용자 결정 · §8 T-D2 · T-D3 · T-D4. 순수 함수.
//
//  - 지난 달 이전은 앱에서 고치지 않는다(이번 달의 지난 주는 고친다). 시트 가이드 "지난 달은 팀장에게 먼저".
//  - 매니저는 자기 행(Manager 칸)만 — 화면이 로그인한 담당자를 알고 관리자가 아닐 때만 미리 잠근다. 모르면 서버 403 에 맡긴다.
//  - 빨간(확정) 칸은 앱에서 잠근다 — 시트에서 ✓ 체크를 풀고 고친다. 값이 있는 빨간 주차 칸만(빈 칸 · 파랑 · 검정은 연다).
//
// 잠금 재료는 행에 싣는다(directLocks). 워크벤치가 바로 저장이 켜졌을 때만 붙이므로, 꺼짐이면 지금 잠금 규칙 그대로다
// (matrixCellLockKind 가 이 값을 먼저 본다 — 매트릭스 · 건별 시트 · 기관별 보기가 한 판정을 쓴다).

import { branchManagerMatches, UNMAPPED_BRANCH_MEMBER } from "@/lib/branch/personal-scope"
import type { LedgerRevenueRow } from "./shared"

export interface RowDirectLocks {
  /** 이번 KST 영업월('YYYY-MM') — 이보다 이른 달은 잠근다. */
  currentMonth: string
  /** 다른 담당자의 행 — 행 전체 잠금. */
  otherManager: boolean
  /** 빨간(확정) 칸 잠금을 켠다(서버 sheetWrite.lockedConfirmedCells). */
  redCells: boolean
}

/** 바로 저장 잠금이 붙은 행 — LedgerRevenueRow(lib/branch/ledger-overlay.ts) 위에 화면만 쓰는 선택 필드. */
export type DirectLockableRow = LedgerRevenueRow & { directLocks?: RowDirectLocks }

export interface LedgerEditPolicy {
  currentMonth: string
  /** 로그인한 담당자 이름. 관리자이거나 모르면 null — 남의 행 잠금을 걸지 않는다(서버 403 이 막는다). */
  ownManager: string | null
  redCells: boolean
}

/** 화면 정보로 정책을 만든다 — 관리자(ADMIN · SUPER_ADMIN)거나 담당자 연결이 없으면 남의 행 잠금 없음. */
export function ledgerEditPolicy(input: {
  currentMonth: string
  defaultManager: string | null | undefined
  isAdmin: boolean
  lockedConfirmedCells: boolean
}): LedgerEditPolicy {
  const manager = input.defaultManager?.trim() ?? ""
  const known = !input.isAdmin && manager !== "" && manager !== UNMAPPED_BRANCH_MEMBER
  return { currentMonth: input.currentMonth, ownManager: known ? manager : null, redCells: input.lockedConfirmedCells }
}

/** 행의 잠금 재료. 담당이 빈 행은 남의 행으로 보지 않는다(서버가 판정). */
export function rowDirectLocks(row: Pick<LedgerRevenueRow, "manager">, policy: LedgerEditPolicy): RowDirectLocks {
  const otherManager = policy.ownManager != null && Boolean(row.manager?.trim()) && !branchManagerMatches(row.manager, policy.ownManager)
  return { currentMonth: policy.currentMonth, otherManager, redCells: policy.redCells }
}

/** 행마다 잠금 재료를 붙인 사본. 정책이 없으면(바로 저장 꺼짐) 입력 그대로(같은 참조). */
export function attachDirectLocks<T extends LedgerRevenueRow>(rows: readonly T[], policy: LedgerEditPolicy | null): T[] {
  if (!policy) return rows as T[]
  return rows.map((row) => ({ ...row, directLocks: rowDirectLocks(row, policy) }))
}

export function directLocksOf(row: LedgerRevenueRow): RowDirectLocks | null {
  return (row as DirectLockableRow).directLocks ?? null
}

export type DirectMonthLock = "other-manager" | "past-month"

/** 그 달 전체(빈 칸 포함) 잠금 까닭 — 남의 행 · 지난 달. 바로 저장이 아니면 null. */
export function directMonthLock(row: LedgerRevenueRow, month: string): DirectMonthLock | null {
  const locks = directLocksOf(row)
  if (!locks) return null
  if (locks.otherManager) return "other-manager"
  if (month < locks.currentMonth) return "past-month"
  return null
}

/**
 * 그 달의 빨간(확정) 주차 칸 — 값이 있고 시트 글자색이 빨강(weeklyColors 'r')인 칸. 아직 시작하지 않은 주의 빨강도 시트에서
 * ✓ 로 체크된 확정이라 잠근다. 바로 저장 · 빨간 칸 잠금이 아니면 전부 false.
 */
export function redWeekMask(row: LedgerRevenueRow, month: string): boolean[] {
  const locks = directLocksOf(row)
  const out = [false, false, false, false, false]
  if (!locks?.redCells) return out
  const marks = row.weeklyColors?.[month] ?? ""
  const weeks = row.weeklyPayments?.[month]
  for (let index = 0; index < 5; index += 1) {
    const value = Number(weeks?.[index] ?? 0)
    out[index] = marks[index] === "r" && Number.isFinite(value) && value !== 0
  }
  return out
}

/** 그 달에 빨간 주차 칸이 하나라도 있나 — 있으면 월 칸(주차를 모르는 한 덩어리 입력)은 잠근다. */
export function monthHasRedWeek(row: LedgerRevenueRow, month: string): boolean {
  return redWeekMask(row, month).some(Boolean)
}

/** 잠금 까닭 → 툴팁 한 줄(무엇 때문에 · 어디서 고치나). */
export const DIRECT_LOCK_MESSAGES = {
  "other-manager": "다른 담당자의 행이라 고칠 수 없습니다 — 그 담당자가 고치거나 시트에서 고칩니다",
  "past-month": "지난 달 이전은 앱에서 고치지 않습니다 — 팀장에게 먼저 알리고 시트에서 고칩니다",
  red: "빨간(확정) 칸이라 잠금 — 시트에서 ✓ 체크를 풀고 고칩니다",
} as const

export type DirectLockReason = keyof typeof DIRECT_LOCK_MESSAGES
