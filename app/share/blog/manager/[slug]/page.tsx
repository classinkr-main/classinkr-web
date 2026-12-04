import { notFound, redirect } from "next/navigation"
import { SharedBlogArticle } from "@/components/blog/SharedBlogArticle"
import { getActiveAdminPageAccess } from "@/lib/admin-auth"
import { resolveBlogRouteSlug } from "@/lib/blog-slug-route"
import { getManagerBlogPostBySlug } from "@/lib/repositories/blog"

export default async function ManagerBlogPage({ params }: { params: Promise<{ slug: string }> }) {
  const slug = resolveBlogRouteSlug((await params).slug)
  const access = await getActiveAdminPageAccess()
  if (access === "anonymous") redirect(`/admin/login?return=manager-blog&slug=${encodeURIComponent(slug)}`)
  if (access !== "allowed") notFound()

  const post = await getManagerBlogPostBySlug(slug)
  if (!post) notFound()
  return <SharedBlogArticle post={post} audience="매니저 전용" />
}
