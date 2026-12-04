import { notFound, redirect } from "next/navigation"
import { BRANCH_READ_ADMIN_API_ROLES, getActiveAdminPageRole, hasAdminApiRole, resolveAdminShellSession } from "@/lib/admin-auth"
import { isAdminAuthBypassEnabled } from "@/lib/admin-env"

/** Restricted posts require a current staff profile. Other editors keep their existing read scope. */
export async function canReadRestrictedEditorPosts() {
  if (isAdminAuthBypassEnabled()) return false
  const role = await getActiveAdminPageRole()
  if (role === "anonymous") {
    const session = await resolveAdminShellSession()
    if (session?.source !== "legacy") redirect("/admin/login")
    if (!hasAdminApiRole(session.role, BRANCH_READ_ADMIN_API_ROLES)) notFound()
    return false
  }
  if (!hasAdminApiRole(role, BRANCH_READ_ADMIN_API_ROLES)) notFound()
  return hasAdminApiRole(role)
}
