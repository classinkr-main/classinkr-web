import type { LeadPayload } from "@/lib/lead-types"
import { collectNaverAdParams, NAVER_AD_PARAMS, type NaverAdAttribution } from "@/lib/naver-ad-params"

const ATTRIBUTION_STORAGE_KEY = "classinkr.leadAttribution.v1"

const ATTRIBUTION_PARAM_MAP = {
  utm_source: "utmSource",
  utm_medium: "utmMedium",
  utm_campaign: "utmCampaign",
  utm_term: "utmTerm",
  utm_content: "utmContent",
  gclid: "gclid",
  fbclid: "fbclid",
  msclkid: "msclkid",
  ttclid: "ttclid",
} as const

type AttributionField = typeof ATTRIBUTION_PARAM_MAP[keyof typeof ATTRIBUTION_PARAM_MAP]
export type LeadAttribution = Partial<
  Pick<LeadPayload, AttributionField | "landingPage" | "currentPage" | "referrer" | "naverAd">
>

// 최초 유입은 브라우저 메타로만 보존한다. 서버 제출 귀속과 섞거나 전송하지 않는다.
type StoredAttribution = LeadAttribution & { firstTouch?: LeadAttribution }

function safeReadStoredAttribution(): StoredAttribution {
  if (typeof window === "undefined") return {}

  try {
    const raw = window.localStorage.getItem(ATTRIBUTION_STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as StoredAttribution
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

function safeStoreAttribution(value: StoredAttribution) {
  if (typeof window === "undefined") return

  try {
    window.localStorage.setItem(ATTRIBUTION_STORAGE_KEY, JSON.stringify(value))
  } catch {
    // Attribution capture should never block the user experience.
  }
}

function trimAttributionValue(value: string | null | undefined) {
  const trimmed = value?.trim()
  return trimmed ? trimmed.slice(0, 500) : undefined
}

// URL 전체를 먼저 자르면 뒤의 캠페인 ID가 유실된다. 허용 귀속 파라미터를
// 우선순위대로 온전히 넣고, prefill/토큰/이메일/해시는 저장하지 않는다.
function attributionUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined
  try {
    const url = new URL(raw)
    if (!/^https?:$/.test(url.protocol)) return undefined
    const base = `${url.origin}${url.pathname}`
    if (base.length > 500) return base.slice(0, 500)
    const params = new URLSearchParams()
    const keys = ["gad_campaignid", "gclid", "gbraid", "wbraid", "fbclid", "msclkid", "ttclid",
      "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content",
      ...NAVER_AD_PARAMS]
    for (const key of new Set(keys)) {
      const value = url.searchParams.get(key)
      if (!value || /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(value)) continue
      const candidate = new URLSearchParams(params)
      candidate.set(key, value)
      if (`${base}?${candidate}`.length <= 500) params.set(key, value)
    }
    return `${base}${params.size ? `?${params}` : ""}`
  } catch { return undefined }
}

function cleanStoredUrls(value: LeadAttribution): LeadAttribution {
  return { ...value, landingPage: attributionUrl(value.landingPage),
    currentPage: attributionUrl(value.currentPage), referrer: attributionUrl(value.referrer) }
}

/**
 * 브라우저에서 귀속을 모은다(URL 파라미터 + localStorage 의 이전 방문 값).
 *
 * 서버 쪽 짝은 `lib/lead-attribution-payload.ts` 의 `sanitizeLeadAttribution` 하나다 —
 * `/api/lead` 를 거치지 않는 미러링 경로(도입신청·쇼룸 예약)는 폼이 이 결과를 본문에
 * 평평하게 한 번 펼쳐 보내고, 서버가 그 함수로 다시 좁혀 읽는다. 여기에 필드를 더하면
 * 그쪽 STRING_KEYS 도 같이 늘려야 한다(tests/crm/lead-attribution-payload.test.ts 가 왕복을 잠근다).
 */
export function collectLeadAttribution(): LeadAttribution {
  if (typeof window === "undefined") return {}

  const url = new URL(window.location.href)
  const { firstTouch, ...rawStored } = safeReadStoredAttribution()
  const stored = cleanStoredUrls(rawStored)
  const current: LeadAttribution = {}

  for (const [param, field] of Object.entries(ATTRIBUTION_PARAM_MAP)) {
    const value = trimAttributionValue(url.searchParams.get(param))
    if (value) current[field as AttributionField] = value
  }

  const naverAd: NaverAdAttribution | null =
    collectNaverAdParams((key) => url.searchParams.get(key))
  // 새 광고 신호가 있으면 필드별 병합 대신 한 유입 묶음을 교체한다.
  // braid/campaign ID만 오는 방문도 이전 광고의 UTM·클릭ID를 물려받으면 안 된다.
  const hasCurrentTouch = Object.keys(current).length > 0 || Boolean(naverAd) ||
    ["gbraid", "wbraid", "gad_campaignid"].some((key) => Boolean(url.searchParams.get(key)?.trim()))
  const href = attributionUrl(window.location.href)
  const next: LeadAttribution = hasCurrentTouch ? {
    ...current,
    ...(naverAd ? { naverAd } : {}),
    landingPage: href,
    currentPage: href,
    referrer: attributionUrl(document.referrer),
  } : {
    ...stored,
    landingPage: stored.landingPage ?? href,
    currentPage: href,
    referrer: stored.referrer ?? attributionUrl(document.referrer),
  }

  // 레거시 저장소의 첫 landing도 보존하되 신규 귀속의 landing으로 쓰지 않는다.
  safeStoreAttribution({
    ...next,
    firstTouch: cleanStoredUrls(firstTouch ?? (stored.landingPage ? stored : next)),
  })
  return next
}
