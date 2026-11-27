import { NextRequest, NextResponse } from "next/server"

import { CRM_STAFF_ADMIN_API_ROLES, requireVerifiedAdminContext } from "@/lib/admin-auth"
import { adminCachedJson } from "@/lib/admin-api-response"
import {
  CollectionReconcileInputError,
  getCollectionReconcile,
  linkCollectionReconcileAccount,
  unlinkCollectionReconcileAlias,
} from "@/lib/repositories/collection-reconcile"

// 수금 대조(REV 장부 ↔ NEO 业绩·回款) — 규칙은 lib/crm/collection-reconcile.ts 참조.
export async function GET(req: NextRequest) {
  const admin = await requireVerifiedAdminContext(req, CRM_STAFF_ADMIN_API_ROLES)
  if (admin instanceof NextResponse) return admin

  try {
    return adminCachedJson(await getCollectionReconcile())
  } catch (error) {
    console.error("[GET /api/admin/crm/reconcile/collections]", error)
    return NextResponse.json({ error: "수금 대조를 불러오지 못했습니다." }, { status: 500 })
  }
}

// 같은 고객 연결 확정·해제. body: { action: "link", revName, accountId, basis } | { action: "unlink", aliasId }
export async function POST(req: NextRequest) {
  const admin = await requireVerifiedAdminContext(req, CRM_STAFF_ADMIN_API_ROLES)
  if (admin instanceof NextResponse) return admin

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
  const text = (v: unknown) => (typeof v === "string" ? v.trim() : "")

  try {
    if (body?.action === "link") {
      const revName = text(body.revName)
      const accountId = text(body.accountId)
      if (!revName || !/^\d{6,20}$/.test(accountId)) {
        return NextResponse.json({ error: "장부 고객 이름과 NEO 계정 id가 필요합니다." }, { status: 400 })
      }
      const result = await linkCollectionReconcileAccount({
        revName,
        accountId,
        basis: body.basis === "name" ? "name" : "amount",
        actor: { userId: admin.userId ?? null, name: admin.name ?? null },
      })
      return NextResponse.json(result)
    }
    if (body?.action === "unlink") {
      const aliasId = text(body.aliasId)
      if (!/^[0-9a-f-]{36}$/i.test(aliasId)) return NextResponse.json({ error: "연결 id가 필요합니다." }, { status: 400 })
      await unlinkCollectionReconcileAlias(aliasId)
      return NextResponse.json({ ok: true })
    }
    return NextResponse.json({ error: "action 은 link 또는 unlink 입니다." }, { status: 400 })
  } catch (error) {
    if (error instanceof CollectionReconcileInputError) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }
    console.error("[POST /api/admin/crm/reconcile/collections]", error)
    return NextResponse.json({ error: "연결을 저장하지 못했습니다." }, { status: 500 })
  }
}
