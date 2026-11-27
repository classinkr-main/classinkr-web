import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { runInNewContext } from "node:vm"
import { afterEach, describe, expect, it, vi } from "vitest"
import { collectLeadAttribution } from "@/lib/marketing-attribution"
import { gadCampaignIdOf } from "@/lib/marketing/ad-board"

const key = "classinkr.leadAttribution.v1"
const script = readFileSync(resolve("public/l/attribution.js"), "utf8")
function browser() {
  const values = new Map<string, string>()
  const location = { href: "https://classin.co.kr/", get search() { return new URL(this.href).search } }
  const window = { location, localStorage: {
    getItem: (k: string) => values.get(k) ?? null,
    setItem: (k: string, v: string) => values.set(k, v),
  } }
  const document = { referrer: "" }
  vi.stubGlobal("window", window)
  vi.stubGlobal("document", document)
  return { values, location, runStatic: () => runInNewContext(script, { window, document, URLSearchParams, URL }) }
}
afterEach(() => vi.unstubAllGlobals())

describe("React and static landing shared attribution storage", () => {
  it("React A → static B → untagged contact keeps B and preserves first A separately", () => {
    const { location, values, runStatic } = browser()
    location.href = "https://classin.co.kr/?utm_source=google&utm_campaign=A&utm_content=old&gclid=old&gad_campaignid=111"
    collectLeadAttribution()
    location.href = "https://classin.co.kr/l/enterprise?utm_source=youtube&utm_campaign=B&gclid=new&gad_campaignid=222"
    runStatic()
    location.href = "https://classin.co.kr/contact"
    const next = collectLeadAttribution()
    expect(next.utmCampaign).toBe("B")
    expect(next.utmContent).toBeUndefined()
    expect(next.gclid).toBe("new")
    expect(gadCampaignIdOf(next.landingPage)).toBe("222")
    expect(next).not.toHaveProperty("firstTouch")
    expect(JSON.parse(values.get(key)!).firstTouch.utmCampaign).toBe("A")
  })
  it("static A → React B → untagged static → contact does not resurrect A", () => {
    const { location, values, runStatic } = browser()
    location.href = "https://classin.co.kr/l/enterprise?utm_source=google&utm_campaign=A&fbclid=old"
    runStatic()
    location.href = "https://classin.co.kr/?utm_source=youtube&utm_campaign=B"
    collectLeadAttribution()
    location.href = "https://classin.co.kr/l/enterprise"
    runStatic()
    location.href = "https://classin.co.kr/contact"
    expect(collectLeadAttribution()).toMatchObject({ utmCampaign: "B", utmSource: "youtube" })
    expect(collectLeadAttribution().fbclid).toBeUndefined()
    const saved = JSON.parse(values.get(key)!)
    expect(saved.firstTouch.utmCampaign).toBe("A")
    expect(saved.firstTouch).not.toHaveProperty("firstTouch")
  })
  it.each(["gclid=new", "wbraid=new", "gbraid=new", "gad_campaignid=222", "utm_source=youtube", "n_ad=new"])("static partial touch %s clears prior campaign", (query) => {
    const { location, runStatic } = browser()
    location.href = "https://classin.co.kr/?utm_source=meta&utm_campaign=A&fbclid=old&n_ad=old"
    collectLeadAttribution()
    location.href = `https://classin.co.kr/l/enterprise?${query}`
    runStatic()
    location.href = "https://classin.co.kr/contact"
    const next = collectLeadAttribution()
    expect(next.utmCampaign).toBeUndefined()
    expect(next.fbclid).toBeUndefined()
    expect(next.naverAd?.n_ad).not.toBe("old")
  })
  it("preserves legacy first landing and handles repeated untagged static visits without nesting", () => {
    const { location, values, runStatic } = browser()
    values.set(key, JSON.stringify({ landingPage: "https://classin.co.kr/first", currentPage: "https://classin.co.kr/original" }))
    location.href = "https://classin.co.kr/l/enterprise"
    runStatic(); runStatic()
    expect(JSON.parse(values.get(key)!).firstTouch).toEqual({ landingPage: "https://classin.co.kr/first", currentPage: "https://classin.co.kr/original" })
  })
  it.each(["react", "static"])("%s minimizes stored URLs and preserves late campaign ID without truncating parameters", (writer) => {
    const { location, values, runStatic } = browser()
    location.href = `https://classin.co.kr/contact?prefill=synthetic-private&token=secret&utm_content=${"x".repeat(600)}&gad_campaignid=222&ttclid=click#private`
    if (writer === "react") collectLeadAttribution(); else runStatic()
    const saved = JSON.parse(values.get(key)!)
    for (const url of [saved.landingPage, saved.currentPage, saved.firstTouch.landingPage]) {
      expect(url).not.toContain("prefill")
      expect(url).not.toContain("token")
      expect(url).not.toContain("#")
      expect(url.length).toBeLessThanOrEqual(500)
      expect(gadCampaignIdOf(url)).toBe("222")
      expect(new URL(url).searchParams.get("ttclid")).toBe("click")
      expect(new URL(url).searchParams.has("utm_content")).toBe(false)
    }
  })
  it("cleans legacy browser-only first-touch URLs on next read/write", () => {
    const { values } = browser()
    values.set(key, JSON.stringify({ landingPage: "https://classin.co.kr/contact?prefill=private",
      firstTouch: { landingPage: "https://classin.co.kr/contact?token=private" } }))
    collectLeadAttribution()
    expect(JSON.parse(values.get(key)!).firstTouch.landingPage).toBe("https://classin.co.kr/contact")
  })

})
