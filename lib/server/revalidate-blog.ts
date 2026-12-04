import "server-only"
import { revalidatePath } from "next/cache"
import { getBlogPostRevalidatePath } from "@/lib/blog-slug-route"

export function revalidatePublicBlogSurfaces(slug?: string) {
  revalidatePath("/blog")
  revalidatePath("/blog/rss.xml")
  revalidatePath("/sitemap.xml")
  revalidatePath("/updates")
  revalidatePath("/about")
  // 다른 글의 추천 카드와 변경 전 슬러그에도 제목·요약이 캐시될 수 있다.
  revalidatePath("/blog/[slug]", "page")
  revalidatePath("/api/og/blog/[slug]", "page")
  if (slug) revalidatePath(getBlogPostRevalidatePath(slug))
}
