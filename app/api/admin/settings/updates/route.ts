import { NextRequest, NextResponse } from "next/server"

import { STAFF_ADMIN_API_ROLES, verifyAdmin } from "@/lib/admin-auth"
import { SITE_RELEASE_NOTES } from "@/lib/admin/settings-release-notes"
import type { SettingsUpdatesResponse } from "@/lib/admin/settings-updates"
import { getAllPatchNotes } from "@/lib/repositories/patch-notes"

export async function GET(request: NextRequest) {
  const denied = await verifyAdmin(request, STAFF_ADMIN_API_ROLES)
  if (denied) return denied

  const publishedNotes = await getAllPatchNotes({ status: "published" }).catch((error) => {
    console.error("[settings/updates] 게시된 제품 업데이트 조회 실패", error)
    return null
  })
  const response: SettingsUpdatesResponse = {
    entries: [
      ...SITE_RELEASE_NOTES,
      ...(publishedNotes ?? []).map(({ id, version, title, date, changes }) => ({ id, version, title, date, changes, area: "product" as const })),
    ].sort((a, b) => b.date.localeCompare(a.date)),
    productUnavailable: publishedNotes === null,
  }

  return NextResponse.json(response, { headers: { "Cache-Control": "private, no-store" } })
}
