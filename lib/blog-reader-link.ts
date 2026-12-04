import { getBlogPostPath } from "@/lib/blog-slug-route"
import type { BlogPost } from "@/lib/blog-types"

export const BLOG_AUDIENCES = {
  public: { label: "전체 공개", hint: "발행하면 블로그 목록과 검색에 표시됩니다." },
  unlisted: { label: "링크 공개", hint: "발행 후 전용 링크를 가진 사람은 로그인 없이 읽을 수 있습니다." },
  managers: { label: "매니저 전용", hint: "활성 관리자 계정(ADMIN 또는 SUPER_ADMIN)으로 로그인해야 읽을 수 있습니다." },
} as const

export function getManagerBlogReaderPath(slug: string) {
  return `/share/blog/manager/${encodeURIComponent(slug)}`
}

export function getBlogReaderPath(post: Pick<BlogPost, "slug" | "status" | "deletedAt" | "visibility" | "shareToken">) {
  if (post.status !== "published" || post.deletedAt || !post.slug) return null
  switch (post.visibility ?? "public") {
    case "public": return getBlogPostPath(post.slug)
    case "managers": return getManagerBlogReaderPath(post.slug)
    case "unlisted": return post.shareToken ? `/share/blog/${encodeURIComponent(post.shareToken)}` : null
    default: return null
  }
}
