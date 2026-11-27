import { afterEach, describe, expect, it, vi } from "vitest"
import { collectLeadAttribution } from "@/lib/marketing-attribution"
import { sanitizeLeadAttribution } from "@/lib/lead-attribution-payload"

import { buildAdBoard } from "@/lib/marketing/ad-board"
import type { LeadRecord } from "@/lib/repositories/leads"

const key = "classinkr.leadAttribution.v1"
function browser() {
  const storage = new Map<string, string>()
  const location = { href: "https://classin.co.kr/" }
  vi.stubGlobal("window", { location, localStorage: {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => storage.set(k, v),
  } })
  vi.stubGlobal("document", { referrer: "" })
  return { storage, location }
}
afterEach(() => vi.unstubAllGlobals())

describe("atomic last attributable touch", () => {
  it("keeps first landing separately and clears old creative and campaign ID on a new YouTube touch", () => {
    const { location, storage } = browser()
    location.href = "https://classin.co.kr/?utm_source=google&utm_campaign=old&utm_content=old-ad&gclid=old-click&gad_campaignid=111"
    const first = collectLeadAttribution()
    location.href = "https://classin.co.kr/contact?utm_source=youtube&utm_campaign=new&gclid=new-click&gad_campaignid=222"
    const next = collectLeadAttribution()
    expect(next).toMatchObject({ utmSource: "youtube", utmCampaign: "new", gclid: "new-click" })
    expect(next.utmContent).toBeUndefined()
    expect(next).not.toHaveProperty("firstTouch")
    expect(JSON.parse(storage.get(key)!).firstTouch).toEqual(JSON.parse(JSON.stringify(first)))
    expect(sanitizeLeadAttribution(next)).toEqual(JSON.parse(JSON.stringify(next)))
    const board = buildAdBoard({ since: "2026-11-01", until: "2026-11-13", meta: [], google: [],
      plan: ["111", "222"].map((id) => ({ account: "395" as const, key: null, name: id,
        type: "동영상", campaignId: id, status: "running" as const, start: null, end: null,
        dailyBudget: null, note: null })),
      leads: [{ id: "synthetic", source: "contact_page", status: "new", timestamp: "2026-11-13T00:00:00Z",
        landing_page: next.landingPage, utm_campaign: next.utmCampaign, gclid: next.gclid } as LeadRecord],
    })
    expect(board.google.campaigns.find((c) => c.id === "222")?.dbLeads).toBe(1)
    expect(board.google.campaigns.find((c) => c.id === "111")?.dbLeads).toBe(0)
  })
  it("preserves latest campaign on untagged internal navigation and direct revisit", () => {
    const { location } = browser()
    location.href = "https://classin.co.kr/?utm_source=youtube&utm_campaign=current"
    const first = collectLeadAttribution()
    location.href = "https://classin.co.kr/contact"
    expect(collectLeadAttribution()).toEqual({ ...first, currentPage: location.href })
    expect(collectLeadAttribution()).toEqual({ ...first, currentPage: location.href })
  })
  it.each(["gclid=new", "wbraid=new", "gbraid=new", "gad_campaignid=222", "utm_source=youtube", "n_ad=new"])("does not inherit old campaign fields for partial signal %s", (query) => {
    const { location } = browser()
    location.href = "https://classin.co.kr/?utm_source=meta&utm_campaign=old&fbclid=old&n_ad=old"
    collectLeadAttribution()
    location.href = `https://classin.co.kr/contact?${query}`
    const next = collectLeadAttribution()
    expect(next.utmCampaign).toBeUndefined()
    expect(next.fbclid).toBeUndefined()
    expect(new URL(next.landingPage!).searchParams.toString()).toBe(new URL(location.href).searchParams.toString())
    expect(next.naverAd?.n_ad).not.toBe("old")
  })
  it("preserves legacy first landing without using it as the new campaign landing", () => {
    const { location, storage } = browser()
    storage.set(key, JSON.stringify({ landingPage: "https://classin.co.kr/?gad_campaignid=111", utmCampaign: "old" }))
    location.href = "https://classin.co.kr/?utm_campaign=new"
    expect(collectLeadAttribution().landingPage).toBe(location.href)
    expect(JSON.parse(storage.get(key)!).firstTouch.landingPage).toContain("111")
  })
  it("works without persistent storage", () => {
    browser()
    vi.stubGlobal("window", { location: { href: "https://classin.co.kr/?utm_source=youtube" }, localStorage: {
      getItem: () => { throw new Error("disabled") }, setItem: () => { throw new Error("disabled") },
    } })
    expect(collectLeadAttribution().utmSource).toBe("youtube")
  })
})
