import "server-only"
import { hasAdminApiRole, STAFF_ADMIN_API_ROLES, type VerifiedAdminContext } from "@/lib/admin-auth"
import { currentDataOwner } from "./data-owner"
import { normalizeBranchMemberName } from "@/lib/branch/member-names"
import { UNMAPPED_BRANCH_MEMBER } from "@/lib/branch/personal-scope"

/** 관리자(SUPER_ADMIN·ADMIN — 로컬 인증 우회 계정 포함)의 "내 담당" 기본값은 전체("")다. 그 밖은 자기 담당 행. */
export async function resolvePersonalBranchManager(admin: VerifiedAdminContext | null) {
  if (!admin) return UNMAPPED_BRANCH_MEMBER
  if (hasAdminApiRole(admin.role, STAFF_ADMIN_API_ROLES)) return ""
  const current = await currentDataOwner(admin)
  return normalizeBranchMemberName(current.owner?.displayName ?? current.owner?.ownerKey) ?? UNMAPPED_BRANCH_MEMBER
}

/** 호출 라우트의 역할 검사 후 사용한다. 자기 담당 토큰은 클라이언트 이름을 신뢰하지 않는다. */
export async function branchManagerFromRequest(url: URL, req: import("next/server").NextRequest) {
  const value = url.searchParams.get("manager")?.trim()
  // 시트 v2 는 담당을 한글 이름(문준혁)으로 적는다 — 행은 읽을 때 정규 이름(Junhyuk)으로 바뀌므로 요청 값도 같이 맞춘다.
  if (value !== "__me") return normalizeBranchMemberName(value) ?? undefined
  const { requireVerifiedAdminContext, BRANCH_READ_ADMIN_API_ROLES } = await import("@/lib/admin-auth")
  const { NextResponse } = await import("next/server")
  const admin = await requireVerifiedAdminContext(req, BRANCH_READ_ADMIN_API_ROLES)
  if (admin instanceof NextResponse) return UNMAPPED_BRANCH_MEMBER
  return (await resolvePersonalBranchManager(admin)) || undefined
}
