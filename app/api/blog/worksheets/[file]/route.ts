import { type NextRequest, NextResponse } from "next/server"

import { ANONYMOUS_ID_COOKIE, CONSENT_COOKIE, parseConsent } from "@/lib/consent/consent"
import { resolveLeadIdForAnonymousId } from "@/lib/identity/stitch"
import { createSupabaseAdminClient } from "@/lib/supabase/admin"
import { checkRateLimitDistributed, getClientIp } from "@/lib/server/rate-limit"

// 블로그 본문 양식 PDF 다운로드 카운터. 본문 링크 `/api/blog/worksheets/<sha32>.pdf?post=<slug>&form=<id>`
// → client_events(download_materials, source=blog_worksheet) 한 줄 + blog-images/worksheets/ 공개 파일로 302.
// 목적지는 파일 이름 형식으로만 고른다(임의 URL 로 보내지 않음). 기록 실패가 다운로드를 막지 않는다.

interface RouteContext {
  params: Promise<{ file: string }>
}

const FILE_RE = /^[0-9a-f]{32}\.pdf$/
const UTM_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"] as const

const shortParam = (value: string | null | undefined) => value?.trim().slice(0, 120) || null

export async function GET(req: NextRequest, { params }: RouteContext) {
  const { file } = await params
  if (!FILE_RE.test(file)) {
    return NextResponse.json({ error: "Not found" }, { status: 404 })
  }

  const sb = createSupabaseAdminClient()
  const target = sb.storage.from("blog-images").getPublicUrl(`worksheets/${file}`).data.publicUrl

  const { allowed } = await checkRateLimitDistributed(getClientIp(req), "blog-worksheet", {
    windowMs: 60_000,
    max: 30,
  })

  if (allowed) {
    try {
      // 네이버 → 홈페이지 글 → PDF 순서면 글 주소의 utm 이 Referer 에 남는다(같은 사이트 이동은 전체 URL 전송).
      let referer: URL | null = null
      try {
        referer = new URL(req.headers.get("referer") ?? "")
      } catch {
        referer = null
      }
      const sameSiteReferer = referer?.origin === req.nextUrl.origin ? referer : null

      // 익명 식별자는 분석 동의가 있을 때만 남긴다(/api/consent 가 동의 철회 시 cln_aid 를 지우지만 한 번 더 확인).
      const consent = parseConsent(req.cookies.get(CONSENT_COOKIE)?.value ?? null)
      const anonymousId = consent?.analytics
        ? shortParam(req.cookies.get(ANONYMOUS_ID_COOKIE)?.value)
        : null

      const params: Record<string, string> = { source: "blog_worksheet", asset_id: file }
      const postSlug = shortParam(req.nextUrl.searchParams.get("post"))
      const form = shortParam(req.nextUrl.searchParams.get("form"))
      if (postSlug) params.post_slug = postSlug
      if (form) params.form = form
      if (sameSiteReferer) params.page_path = sameSiteReferer.pathname.slice(0, 200)
      for (const key of UTM_KEYS) {
        const value = shortParam(sameSiteReferer?.searchParams.get(key))
        if (value) params[key] = value
      }

      const { error } = await sb.from("client_events").insert({
        event_name: "download_materials",
        page: params.page_path ?? null,
        params,
        referrer: sameSiteReferer ? `${sameSiteReferer.origin}${sameSiteReferer.pathname}` : null,
        user_agent: req.headers.get("user-agent")?.slice(0, 500) || null,
        anonymous_id: anonymousId,
        lead_id: anonymousId ? await resolveLeadIdForAnonymousId(anonymousId) : null,
      })
      if (error) console.warn("[blog/worksheets] client_events insert failed:", error.message)
    } catch (error) {
      console.warn("[blog/worksheets] tracking failed:", error)
    }
  }

  return NextResponse.redirect(target, 302)
}
