import "server-only"
import { createSupabaseAdminClient } from "@/lib/supabase/admin"
import type { BlogDraftReview, NewDraftReview } from "@/lib/blog-draft-review"

const fields = "id,author_name,comment,suggestion,quote,from_pos,to_pos,source_hash,created_at,resolved_at,resolved_by"

export async function listBlogDraftReviews(postId: string) {
  const { data, error } = await createSupabaseAdminClient().from("blog_posts")
    .select(`id,blog_draft_reviews(${fields})`).eq("id", postId).is("deleted_at", null)
    .in("status", ["DRAFT", "IN_REVIEW"])
    .order("created_at", { referencedTable: "blog_draft_reviews", ascending: false }).maybeSingle()
  if (error) throw error
  return data ? data.blog_draft_reviews as BlogDraftReview[] : null
}

export async function addBlogDraftReview(postId: string, review: NewDraftReview, name: string, userId?: string) {
  const client = createSupabaseAdminClient()
  const { anchor, comment, suggestion, id } = review
  const { data, error } = await client.from("blog_draft_reviews").insert({
    id, post_id: postId, comment, suggestion, author_name: name, author_user_id: userId ?? null,
    quote: anchor?.quote ?? "", from_pos: anchor?.from_pos ?? null,
    to_pos: anchor?.to_pos ?? null, source_hash: anchor?.source_hash ?? null,
  }).select(fields).single()
  if (!error) return data as BlogDraftReview
  if (error.code === "23505") {
    // An earlier identical request may already have committed before its response reached the reviewer.
    const { data: existing, error: lookupError } = await client.from("blog_draft_reviews")
      .select(`${fields},author_user_id,blog_posts!inner(status,deleted_at)`)
      .eq("post_id", postId).eq("id", id).is("blog_posts.deleted_at", null)
      .in("blog_posts.status", ["DRAFT", "IN_REVIEW"]).maybeSingle()
    if (lookupError) throw lookupError
    if (existing && existing.author_user_id === (userId ?? null) && existing.author_name === name &&
        existing.comment === comment && existing.suggestion === suggestion && existing.quote === (anchor?.quote ?? "") &&
        existing.from_pos === (anchor?.from_pos ?? null) && existing.to_pos === (anchor?.to_pos ?? null) &&
        existing.source_hash === (anchor?.source_hash ?? null)) {
      const { author_user_id, blog_posts, ...note } = existing
      void author_user_id
      void blog_posts
      return note as BlogDraftReview
    }
  }
  throw error
}

export async function resolveBlogDraftReview(postId: string, id: string, name: string) {
  const { data, error } = await createSupabaseAdminClient().from("blog_draft_reviews")
    .update({ resolved_at: new Date().toISOString(), resolved_by: name })
    .eq("post_id", postId).eq("id", id).select(fields).maybeSingle()
  if (error) throw error
  return data as BlogDraftReview | null
}
