import { canReadRestrictedEditorPosts } from "@/lib/admin/blog-editor-access"
import BlogPostEditor from "@/components/admin/BlogPostEditor"
import { getAllPosts } from "@/lib/repositories/blog"

export default async function AdminBlogNewPage() {
  const includeRestricted = await canReadRestrictedEditorPosts()
  const posts = await getAllPosts(includeRestricted)

  return <BlogPostEditor mode="create" canReviewDrafts={includeRestricted} allPosts={posts.map(({ id, title, slug }) => ({ id, title, slug }))} />
}
