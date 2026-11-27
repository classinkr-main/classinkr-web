import AnalyticsClient from "./AnalyticsClient"
import { BRANCH_READ_ADMIN_API_ROLES, hasAdminApiRole } from "@/lib/admin-auth"
import { getVerifiedAdminContextForPage } from "@/lib/admin/page-auth"
import { getPublicPageRequests } from "@/lib/admin/public-page-requests"

export default async function AnalyticsPage() {
  const admin = await getVerifiedAdminContextForPage().catch(() => null)
  const initialPageRequests = admin && hasAdminApiRole(admin.role, BRANCH_READ_ADMIN_API_ROLES)
    ? await getPublicPageRequests(30)
    : null

  return <AnalyticsClient initialPageRequests={initialPageRequests} />
}
