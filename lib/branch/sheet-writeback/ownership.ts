// 누가 어느 매출 행을 고치나(양방향 싱크 T-D2, 2026-12-04) — 순수 모듈.
//
// 결정: 관리자(SUPER_ADMIN·ADMIN)는 전체 행. 그 밖의 장부 입력 역할(BRANCH·EDITOR — CRM_STAFF_ADMIN_API_ROLES)은 자기 행만
// (시트 Manager 칸 = 로그인 계정의 매니저 이름). 계정 → 매니저 이름은 기존 매핑(lib/admin/personal-branch.ts
// resolvePersonalBranchManager — 어드민 사용자 디렉터리의 CRM 담당 키 → lib/branch/member-names.ts 정규 이름)을 쓴다.
// 매핑이 없는 계정은 어느 행도 자기 행이 아니다(fail closed). "팀장"을 가리키는 역할·능력은 아직 없다 — 팀장은 ADMIN 역할로
// 전체 행을 고친다(새 능력이 생기면 ownerScopeForRole 한 곳만 고친다).

import { branchManagerMatches, UNMAPPED_BRANCH_MEMBER } from "@/lib/branch/personal-scope"

const ALL_ROWS_ROLES = new Set(["SUPER_ADMIN", "ADMIN"])

export type LedgerOwnerScope = "all" | "own"

/** 역할 → 고칠 수 있는 행 범위. 역할 글자는 대소문자를 가리지 않는다. */
export function ownerScopeForRole(role: string | null | undefined): LedgerOwnerScope {
  return ALL_ROWS_ROLES.has(String(role ?? "").trim().toUpperCase()) ? "all" : "own"
}

/** ownerManager(정규 매니저 이름) 가 그 행 담당(manager)과 같은 사람인가. 매핑 없는 계정·빈 담당은 false. */
export function isOwnManager(rowManager: string | null | undefined, ownerManager: string | null | undefined): boolean {
  if (!ownerManager || ownerManager === UNMAPPED_BRANCH_MEMBER) return false
  if (!rowManager || !rowManager.trim()) return false
  return branchManagerMatches(rowManager, ownerManager)
}
