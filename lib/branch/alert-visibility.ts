// 장부 "알림" 탭을 누가 어디까지 보나(2026-12-05 사용자 지시) — 순수 모듈(클라이언트 겸용).
//   매니저: 자기 것만 · 팀장: 자기 + 팀원 · 지사장(김정무) · 관리자(SUPER_ADMIN, 담당과 연결 안 된 ADMIN): 전체.
//   박한(Han) → 이왕찬(Wangchan) · 김민재(Minjae) / 정규성(Gyusung) → 문준혁(Junhyuk) · 진소망(Somang) · 황찬우(Chanwoo).
// 이름은 lib/branch/member-names.ts 정규 이름(시트 Manager 칸과 같은 표기)으로 비교한다.
// 서버(GET /api/admin/branch/alerts · 확인 API)가 이 판정으로 CRM 차이를 걸러 보내고, 화면은 같은 판정으로 주차 알림 · 칩을 거른다.
// 팀 구성이 바뀌면 이 표 하나만 고친다.

import { normalizeBranchMemberName } from "./member-names"

/** 팀장(정규 이름) → 팀원(정규 이름) */
export const ALERT_TEAM_MEMBERS: Readonly<Record<string, readonly string[]>> = {
  Han: ["Wangchan", "Minjae"],
  Gyusung: ["Junhyuk", "Somang", "Chanwoo"],
}

/** 전체를 보는 사람(역할과 상관없이) — 지사장 김정무. 운영 계정 이름은 "Jungmoo Kim"이라 이름 조각으로 본다. */
const VIEW_ALL_NAME_RE = /김정무|정무|jung\s*moo|jeong\s*mu/i

/**
 * 역할로 정하지 않고 사람으로 정한다 — 운영 DB 확인(2026-12-05): 매니저 계정(박한 · 이왕찬 · 김민재 · 정규성 · 진소망 · 황찬우)이
 * 모두 ADMIN 역할이다. 그래서 ADMIN 이어도 장부 담당과 연결된 계정은 그 사람 범위만 본다.
 * 전체를 보는 경우: SUPER_ADMIN · 지사장(김정무) · 담당과 연결되지 않은 ADMIN(운영 관리자 계정).
 */
const VIEW_ALL_ROLES: ReadonlySet<string> = new Set(["SUPER_ADMIN"])
const UNMAPPED_VIEW_ALL_ROLES: ReadonlySet<string> = new Set(["ADMIN"])

export type AlertVisibility =
  | { kind: "all" }
  /** managers = 본인 + 팀원(정규 이름). 빈 배열이면 계정이 담당과 연결되지 않아 아무것도 안 보인다. */
  | { kind: "managers"; self: string | null; managers: string[] }

export function alertVisibilityFor({ role, manager }: { role: string | null | undefined; manager: string | null | undefined }): AlertVisibility {
  const upperRole = role?.trim().toUpperCase() ?? ""
  if (VIEW_ALL_ROLES.has(upperRole)) return { kind: "all" }
  const self = normalizeBranchMemberName(manager)
  if (!self || self.startsWith("__")) {
    return UNMAPPED_VIEW_ALL_ROLES.has(upperRole) ? { kind: "all" } : { kind: "managers", self: null, managers: [] }
  }
  if (VIEW_ALL_NAME_RE.test(self)) return { kind: "all" }
  return { kind: "managers", self, managers: [self, ...(ALERT_TEAM_MEMBERS[self] ?? [])] }
}

/** 이 담당의 알림을 볼 수 있나 — 담당이 빈(미배정) 알림은 전체를 보는 사람만. */
export function canSeeAlertManager(visibility: AlertVisibility, manager: string | null | undefined): boolean {
  if (visibility.kind === "all") return true
  const name = normalizeBranchMemberName(manager)?.toLowerCase()
  if (!name) return false
  return visibility.managers.some((member) => member.toLowerCase() === name)
}

/** 한 사람만 보는가(매니저) — 화면을 한 칸으로 넓게 쓴다. */
export function isSingleManagerVisibility(visibility: AlertVisibility): boolean {
  return visibility.kind === "managers" && visibility.managers.length <= 1
}
