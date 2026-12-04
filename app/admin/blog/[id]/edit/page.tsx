import { notFound } from "next/navigation"
import { canReadRestrictedEditorPosts } from "@/lib/admin/blog-editor-access"
import BlogPostEditor from "@/components/admin/BlogPostEditor"
import { getAllPosts, getPostById } from "@/lib/repositories/blog"

interface AdminBlogEditPageProps {
  params: Promise<{ id: string }>
  searchParams: Promise<{ reviews?: string }>
}

export default async function AdminBlogEditPage({
  params, searchParams,
}: AdminBlogEditPageProps) {
  const [{ id }, query] = await Promise.all([params, searchParams])
  const includeRestricted = await canReadRestrictedEditorPosts()
  const [post, posts] = await Promise.all([getPostById(id, includeRestricted), getAllPosts(includeRestricted)])

  if (!post) {
    notFound()
  }

  return <BlogPostEditor key={post._uuid ?? post.id} mode="edit" canReviewDrafts={includeRestricted} openReviews={query.reviews === "1"} initialPost={post} allPosts={posts.map(({ id, title, slug }) => ({ id, title, slug }))} />
}
