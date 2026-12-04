import { notFound } from "next/navigation"
import { SharedBlogArticle } from "@/components/blog/SharedBlogArticle"
import { getUnlistedBlogPostByToken } from "@/lib/repositories/blog"

export default async function SharedBlogPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const post = await getUnlistedBlogPostByToken(token)
  if (!post) notFound()
  return <SharedBlogArticle post={post} audience="링크 공개" />
}
