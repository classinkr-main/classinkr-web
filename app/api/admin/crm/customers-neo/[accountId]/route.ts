import { NextRequest, NextResponse } from "next/server"

import { CRM_STAFF_ADMIN_API_ROLES, STAFF_ADMIN_API_ROLES, requireVerifiedAdminContext } from "@/lib/admin-auth"
import { getNeoCrmCustomerDetail } from "@/lib/admin-crm-customers-neo"

import { readCompassNeoSupplements } from "@/lib/compass/neo-supplement"

type RouteContext = {
  params: Promise<{ accountId: string }>
}

export async function GET(req: NextRequest, context: RouteContext) {
  const admin = await requireVerifiedAdminContext(req, CRM_STAFF_ADMIN_API_ROLES)
  if (admin instanceof NextResponse) return admin

  const { accountId } = await context.params
  if (!accountId?.trim() || !/^\d+$/.test(accountId.trim())) {
    return NextResponse.json({ error: "Invalid account id" }, { status: 400 })
  }

  try {
    const detail = await getNeoCrmCustomerDetail(accountId.trim())
    // Do not extend cross-CRM visibility to branch/editor roles without an object-scope contract.
    const compassSupplement = STAFF_ADMIN_API_ROLES.some((role) => role === admin.role) && detail.ok && detail.account
      ? (await readCompassNeoSupplements([accountId.trim()]))[0] ?? null
      : null
    return NextResponse.json({ ...detail, compassSupplement }, { status: detail.ok ? 200 : detail.account === null ? 404 : 500 })
  } catch (error) {
    console.error("[GET /api/admin/crm/customers-neo/[accountId]]", error)
    return NextResponse.json({ error: "Failed to load Neo CRM customer detail" }, { status: 500 })
  }
}
