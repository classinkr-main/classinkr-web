import { NextRequest, NextResponse } from "next/server"
import { revalidatePublicBlogSurfaces } from "@/lib/server/revalidate-blog"
import { isBlogPostVisibility } from "@/lib/blog-types"
import {
  createPost,
  getAdminBlogOverviewSummary,
  getAllPosts,
  getTrashedPosts,
  isBlogSlugConflictError,
} from "@/lib/repositories/blog"
import { getActiveAdminPageAccess, hasAdminApiRole, requireVerifiedAdminContext } from "@/lib/admin-auth"
import { adminCachedJson } from "@/lib/admin-api-response"
import { validatePublicMarkdownContent } from "@/lib/admin/public-content-validation"

export async function GET(req: NextRequest) {
  const admin = await requireVerifiedAdminContext(req)
  if (admin instanceof NextResponse) return admin

  try {
    const trash = req.nextUrl.searchParams.get("trash") === "1"
    const scope = req.nextUrl.searchParams.get("scope")
    if (!trash && scope === "overview") {
      return adminCachedJson({ overview: await getAdminBlogOverviewSummary() })
    }
    const includeRestricted = req.nextUrl.searchParams.get("includeRestricted") === "1"
      && admin.source === "supabase" && hasAdminApiRole(admin.role)
      && await getActiveAdminPageAccess() === "allowed"
    const posts = trash ? await getTrashedPosts(includeRestricted) : await getAllPosts(includeRestricted)
    if (includeRestricted) {
      return NextResponse.json({ posts }, { headers: { "Cache-Control": "private, no-store" } })
    }
    return adminCachedJson({ posts })
  } catch {
    return NextResponse.json({ error: "Failed to read posts" }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  const admin = await requireVerifiedAdminContext(req)
  if (admin instanceof NextResponse) return admin

  try {
    const body = await req.json()
    if (body.visibility !== undefined && !isBlogPostVisibility(body.visibility)) {
      return NextResponse.json({ error: "공개 범위가 올바르지 않습니다." }, { status: 400 })
    }

    if (body.visibility && body.visibility !== "public" &&
        (admin.source !== "supabase" || await getActiveAdminPageAccess() !== "allowed")) {
      return NextResponse.json({ error: "관리자 계정으로 로그인해 주세요." }, { status: 403 })
    }

    if (!body.title || !body.excerpt || !body.category) {
      return NextResponse.json(
        { error: "title, excerpt, category are required" },
        { status: 400 }
      )
    }

    const contentError = validatePublicMarkdownContent(body.contentMarkdown)
    if (contentError) {
      return NextResponse.json({ error: contentError }, { status: 400 })
    }

    const post = await createPost(body)
    // 발행 상태면 블로그 페이지 캐시를 즉시 무효화
    if (post.status === "published") {
      revalidatePublicBlogSurfaces(post.slug)
    }
    return NextResponse.json({ post }, { status: 201 })
  } catch (error) {
    const isConflict = isBlogSlugConflictError(error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to create post" },
      { status: isConflict ? 409 : 500 }
    )
  }
}
