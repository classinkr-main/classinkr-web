import { existsSync } from "node:fs"
import { join } from "node:path"
import { NextRequest, NextResponse } from "next/server"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { GET as getSiteLinks } from "@/app/api/admin/settings/site-links/route"
import { GET as getUpdates } from "@/app/api/admin/settings/updates/route"
import { GET as getLanding } from "@/app/l/[slug]/route"
import { SITE_LINK_GROUPS, filterSiteLinkGroups, formatSiteLinkGroupForCopy } from "@/lib/admin/site-link-catalog"
import { LANDING_PAGES } from "@/lib/landing-pages"
import { toAbsoluteUrl } from "@/lib/seo"

const sources = vi.hoisted(() => ({
  verifyAdmin: vi.fn(),
  listPublicEvents: vi.fn(),
  getPublishedLeadMagnets: vi.fn(),
  getAllPatchNotes: vi.fn(),
}))

vi.mock("@/lib/admin-auth", () => ({ STAFF_ADMIN_API_ROLES: ["ADMIN", "SUPER_ADMIN"], verifyAdmin: sources.verifyAdmin }))
vi.mock("@/lib/repositories/public-events", () => ({ listPublicEvents: sources.listPublicEvents }))
vi.mock("@/lib/repositories/lead-magnets", () => ({ getPublishedLeadMagnets: sources.getPublishedLeadMagnets }))
vi.mock("@/lib/repositories/patch-notes", () => ({ getAllPatchNotes: sources.getAllPatchNotes }))

describe("manager settings destinations", () => {
  it("uses the same canonical landing destinations for route aliases and the copy list", async () => {
    const listedPaths = SITE_LINK_GROUPS.flatMap((group) => group.links).map((link) => link.path)
    expect(new Set(listedPaths).size).toBe(listedPaths.length)
    expect(listedPaths.filter((path) => path.startsWith("/l/")).sort()).toEqual(
      LANDING_PAGES.map((page) => `/l/${page.slug}`).sort()
    )
    for (const { slug } of LANDING_PAGES) {
      expect(existsSync(join(process.cwd(), "public", "l", slug, "index.html"))).toBe(true)
    }

    const match = filterSiteLinkGroups(SITE_LINK_GROUPS, "campaigns", "학원 LANDING-BIGS")
    expect(match.map((group) => group.links.map((link) => link.path))).toEqual([["/l/enterprise"]])
    expect(formatSiteLinkGroupForCopy(match[0])).toContain(toAbsoluteUrl("/l/enterprise"))
    expect(filterSiteLinkGroups(SITE_LINK_GROUPS, "", "/l/landing-bigs?utm_source=meta")).toEqual(match)
    const response = await getLanding(new NextRequest("https://classin.co.kr/l/landing-bigs?utm_source=meta"), {
      params: Promise.resolve({ slug: "landing-bigs" }),
    })
    expect(response.status).toBe(308)
    expect(response.headers.get("location")).toBe("https://classin.co.kr/l/enterprise?utm_source=meta")
  })
})

describe("shared settings reads", () => {
  beforeEach(() => {
    vi.resetAllMocks()
    sources.verifyAdmin.mockResolvedValue(null)
    sources.listPublicEvents.mockResolvedValue([])
    sources.getPublishedLeadMagnets.mockResolvedValue([])
    sources.getAllPatchNotes.mockResolvedValue([])
  })

  it("checks manager access before reading product logs or public pages", async () => {
    sources.verifyAdmin.mockImplementation(async () => NextResponse.json({}, { status: 403 }))
    const [links, updates] = await Promise.all([
      getSiteLinks(new NextRequest("http://localhost/api/admin/settings/site-links")),
      getUpdates(new NextRequest("http://localhost/api/admin/settings/updates")),
    ])
    expect([links.status, updates.status]).toEqual([403, 403])
    expect(sources.verifyAdmin).toHaveBeenCalledWith(expect.any(NextRequest), ["ADMIN", "SUPER_ADMIN"])
    expect(sources.listPublicEvents).not.toHaveBeenCalled()
    expect(sources.getPublishedLeadMagnets).not.toHaveBeenCalled()
    expect(sources.getAllPatchNotes).not.toHaveBeenCalled()
  })

  it("includes only published events with canonical slugs and preserves them if the resources query fails", async () => {
    const event = {
      title: "공개 설명회", slug: "서울-설명회", startsAt: "2026-12-03T02:00:00Z",
      category: "오프라인 행사", status: "예정", publicationStatus: "published",
    }
    sources.listPublicEvents.mockResolvedValue([event, { ...event, slug: "draft", publicationStatus: "draft" }, { ...event, slug: null }])
    sources.getPublishedLeadMagnets.mockRejectedValue(new Error("자료 연결 실패"))
    const log = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      const response = await getSiteLinks(new NextRequest("http://localhost/api/admin/settings/site-links"))
      expect(response.headers.get("cache-control")).toBe("private, no-store")
      expect(await response.json()).toEqual({
        links: { events: [{ label: "공개 설명회", path: `/events/${encodeURIComponent(event.slug)}`, description: "2026.12.03 · 오프라인 행사", badge: "예정" }] },
        unavailable: ["resources"],
      })
    } finally {
      log.mockRestore()
    }
  })

  it("merges posted product updates with site release notes in date order", async () => {
    sources.getAllPatchNotes.mockResolvedValue([{ id: "product-1", version: "6.0.9", title: "제품 업데이트", date: "2026-09-21", changes: [] }])
    const response = await getUpdates(new NextRequest("http://localhost/api/admin/settings/updates"))
    const body = await response.json()
    expect(sources.getAllPatchNotes).toHaveBeenCalledWith({ status: "published" })
    expect(body.productUnavailable).toBe(false)
    expect(body.entries).toEqual(expect.arrayContaining([
      expect.objectContaining({ area: "site" }),
      expect.objectContaining({ id: "product-1", version: "6.0.9", area: "product" }),
    ]))
    const dates = body.entries.map((entry: { date: string }) => entry.date)
    expect(dates).toEqual([...dates].sort().reverse())
  })

  it("keeps home updates readable during a product log outage", async () => {
    sources.getAllPatchNotes.mockRejectedValue(new Error("제품 로그 연결 실패"))
    const log = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      const response = await getUpdates(new NextRequest("http://localhost/api/admin/settings/updates"))
      const body = await response.json()
      expect(response.headers.get("cache-control")).toBe("private, no-store")
      expect(body.productUnavailable).toBe(true)
      expect(body.entries).not.toHaveLength(0)
      expect(body.entries.every((entry: { area: string }) => entry.area === "site")).toBe(true)
    } finally {
      log.mockRestore()
    }
  })
})
