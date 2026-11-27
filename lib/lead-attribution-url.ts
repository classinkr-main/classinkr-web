import { NAVER_AD_PARAMS } from "@/lib/naver-ad-params"

const KEYS = new Set(["gad_campaignid", "gclid", "gbraid", "wbraid", "fbclid", "msclkid", "ttclid",
  "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", ...NAVER_AD_PARAMS])
const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i
/** Server mirror boundary: keep campaign context, never raw prefill/token queries or fragments.
 * Legacy relative path inputs remain relative. This does not classify or merge attribution touches.
 */
export function sanitizeLeadAttributionUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined
  const raw = value.trim()
  let base: string, search: string
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(raw)?.[1]?.toLowerCase()
  if (scheme || raw.startsWith("//")) {
    try {
      const url = new URL(raw.startsWith("//") ? `https:${raw}` : raw)
      if (url.protocol !== "https:" && url.protocol !== "http:") return undefined
      base = `${url.origin}${url.pathname}`
      search = url.search
    } catch { return undefined }
  } else {
    const path = raw.split("#", 1)[0]
    const index = path.indexOf("?")
    base = index < 0 ? path : path.slice(0, index)
    search = index < 0 ? "" : path.slice(index + 1)
  }
  if (!base) base = "/"
  if (base.length > 500) return base.slice(0, 500)
  const incoming = new URLSearchParams(search)
  const kept = new URLSearchParams()
  for (const key of KEYS) {
    const value = incoming.get(key)
    if (!value || EMAIL.test(value)) continue
    const candidate = new URLSearchParams(kept); candidate.set(key, value)
    if (`${base}?${candidate}`.length <= 500) kept.set(key, value)
  }
  return `${base}${kept.size ? `?${kept}` : ""}`
}
