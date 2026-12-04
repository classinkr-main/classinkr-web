import { NextResponse, type NextRequest } from "next/server"
import { getActiveAdminPageAccess, requireVerifiedAdminContext, STAFF_ADMIN_API_ROLES } from "@/lib/admin-auth"
import { isReviewUuid, parseNewDraftReview } from "@/lib/blog-draft-review"
import { addBlogDraftReview, listBlogDraftReviews, resolveBlogDraftReview } from "@/lib/repositories/blog-draft-reviews"

type Context = { params: Promise<{ id: string }> }

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } })
}

async function reviewRequest(req: NextRequest, context: Context) {
  const admin = await requireVerifiedAdminContext(req, STAFF_ADMIN_API_ROLES)
  if (admin instanceof NextResponse) return admin
  const { id } = await context.params
  if (!isReviewUuid(id)) return json({ error: "글을 찾을 수 없습니다." }, 404)
  const name = admin.name?.trim() || "관리자"
  try {
    if (admin.source !== "supabase" || await getActiveAdminPageAccess() !== "allowed") {
      return json({ error: "활성 관리자 계정으로 로그인해 주세요." }, 403)
    }
    if (req.method === "GET") {
      const reviews = await listBlogDraftReviews(id)
      return reviews ? json({ reviews }) : json({ error: "첨삭 가능한 초안을 찾을 수 없습니다." }, 404)
    }
    const payload = await req.json().catch(() => null)
    if (req.method === "POST") {
      const input = parseNewDraftReview(payload)
      if (!input) return json({ error: "선택한 구간과 첨삭 내용을 확인해 주세요." }, 400)
      return json({ review: await addBlogDraftReview(id, input, name, admin.userId) }, 201)
    }
    if (!isReviewUuid(payload?.id)) return json({ error: "첨삭을 선택해 주세요." }, 400)
    const review = await resolveBlogDraftReview(id, payload.id, name)
    return review ? json({ review }) : json({ error: "첨삭을 찾을 수 없습니다." }, 404)
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? error.code : null
    if (code === "BR002") return json({ error: "선택한 본문과 저장된 초안이 다릅니다. 초안을 저장하고 구간을 다시 선택해 주세요." }, 409)
    if (code === "BR001") return json({ error: "초안 또는 검토 중인 글에서 첨삭할 수 있습니다." }, 409)
    if (code === "23505") return json({ error: "첨삭이 이미 등록되었습니다. 목록을 새로고침해 주세요." }, 409)
    return json({ error: "첨삭을 불러오거나 저장할 수 없습니다. 잠시 후 다시 시도해 주세요." }, 503)
  }
}

export { reviewRequest as GET, reviewRequest as POST, reviewRequest as PATCH }
