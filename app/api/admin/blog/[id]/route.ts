import { NextRequest, NextResponse } from "next/server"
import { revalidatePublicBlogSurfaces } from "@/lib/server/revalidate-blog"
import { isBlogPostVisibility } from "@/lib/blog-types"
import {
  isBlogSlugConflictError,
  permanentDeletePost,
  restorePost,
  trashPost,
  updatePost,
} from "@/lib/repositories/blog"
import { getActiveAdminPageAccess, requireVerifiedAdminContext } from "@/lib/admin-auth"
import { validatePublicMarkdownContent } from "@/lib/admin/public-content-validation"

// id 파라미터는 UUID 또는 레거시 numericId 모두 허용
function parsePostId(id: string): { uuid?: string; numId?: number } {
  if (id.includes("-")) return { uuid: id }
  const n = parseInt(id, 10)
  return isNaN(n) ? {} : { numId: n }
}

export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const admin = await requireVerifiedAdminContext(req)
  if (admin instanceof NextResponse) return admin

  try {
    const includeRestricted = admin.source === "supabase" && await getActiveAdminPageAccess() === "allowed"
    const { id } = await params
    const { uuid, numId } = parsePostId(id)
    if (!uuid && numId === undefined) {
      return NextResponse.json({ error: "Invalid id" }, { status: 400 })
    }

    const body = await req.json()
    if (body.visibility !== undefined && !isBlogPostVisibility(body.visibility)) {
      return NextResponse.json({ error: "공개 범위가 올바르지 않습니다." }, { status: 400 })
    }

    if (body.visibility && body.visibility !== "public" && !includeRestricted) {
      return NextResponse.json({ error: "관리자 계정으로 로그인해 주세요." }, { status: 403 })
    }

    // Restore from trash
    if (body.restore === true) {
      const post = await restorePost(numId ?? 0, uuid, includeRestricted)
      if (!post) return NextResponse.json({ error: "Post not found" }, { status: 404 })
      revalidatePublicBlogSurfaces(post.slug)
      return NextResponse.json({ post })
    }

    const contentError = validatePublicMarkdownContent(body.contentMarkdown)
    if (contentError) {
      return NextResponse.json({ error: contentError }, { status: 400 })
    }

    const { expectedUpdatedAt } = body
    if (expectedUpdatedAt !== undefined && (
      typeof expectedUpdatedAt !== "string" || expectedUpdatedAt.length > 40 ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(expectedUpdatedAt) ||
      !Number.isFinite(Date.parse(expectedUpdatedAt))
    )) {
      return NextResponse.json({ error: "편집 기준 시각이 올바르지 않습니다." }, { status: 400 })
    }
    const post = await updatePost(numId ?? 0, body, uuid, includeRestricted, expectedUpdatedAt)
    if (!post && expectedUpdatedAt !== undefined) {
      return NextResponse.json({
        code: "BLOG_VERSION_CONFLICT",
        error: "글이 변경되었거나 더 이상 편집할 수 없어 저장하지 못했습니다.",
      }, { status: 409 })
    }
    if (!post) return NextResponse.json({ error: "Post not found" }, { status: 404 })
    // 발행/비공개 전환 또는 콘텐츠 변경 시 블로그 캐시 무효화
    revalidatePublicBlogSurfaces(post.slug)
    return NextResponse.json({ post })
  } catch (error) {
    const isConflict = isBlogSlugConflictError(error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to update post" },
      { status: isConflict ? 409 : 500 }
    )
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const admin = await requireVerifiedAdminContext(req)
  if (admin instanceof NextResponse) return admin

  try {
    const includeRestricted = admin.source === "supabase" && await getActiveAdminPageAccess() === "allowed"
    const { id } = await params
    const { uuid, numId } = parsePostId(id)
    if (!uuid && numId === undefined) {
      return NextResponse.json({ error: "Invalid id" }, { status: 400 })
    }

    const permanent = req.nextUrl.searchParams.get("permanent") === "true"
    const ok = permanent
      ? await permanentDeletePost(numId ?? 0, uuid, includeRestricted)
      : await trashPost(numId ?? 0, uuid, includeRestricted)

    if (!ok) return NextResponse.json({ error: "Post not found" }, { status: 404 })
    revalidatePublicBlogSurfaces()
    return NextResponse.json({ ok: true })
  } catch {
    return NextResponse.json({ error: "Failed to delete post" }, { status: 500 })
  }
}
