import { NextRequest, NextResponse } from "next/server"

import { STAFF_ADMIN_API_ROLES, verifyAdmin } from "@/lib/admin-auth"
import type { LiveSiteLinksResponse } from "@/lib/admin/site-link-catalog"
import { formatDate } from "@/lib/format"
import { getPublishedLeadMagnets } from "@/lib/repositories/lead-magnets"
import { listPublicEvents } from "@/lib/repositories/public-events"

export async function GET(request: NextRequest) {
  const denied = await verifyAdmin(request, STAFF_ADMIN_API_ROLES)
  if (denied) return denied

  const [events, resources] = await Promise.allSettled([listPublicEvents(), getPublishedLeadMagnets()])
  const response: LiveSiteLinksResponse = { links: {}, unavailable: [] }

  if (events.status === "fulfilled") {
    response.links.events = events.value.flatMap((event) => {
      if (event.publicationStatus !== "published" || !event.slug) return []
      return {
        label: event.title,
        path: `/events/${encodeURIComponent(event.slug)}`,
        description: [formatDate(event.startsAt), event.category, event.location].filter(Boolean).join(" · "),
        badge: event.status,
      }
    })
  } else {
    console.error("[settings/site-links] 공개 행사 목록 조회 실패", events.reason)
    response.unavailable.push("events")
  }

  if (resources.status === "fulfilled") {
    response.links.resources = resources.value.map((resource) => ({
      label: resource.title,
      path: `/resources/${encodeURIComponent(resource.slug)}`,
      description: resource.summary,
    }))
  } else {
    console.error("[settings/site-links] 공개 자료 목록 조회 실패", resources.reason)
    response.unavailable.push("resources")
  }

  return NextResponse.json(response, { headers: { "Cache-Control": "private, no-store" } })
}
