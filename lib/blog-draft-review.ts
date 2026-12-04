export interface ReviewSelection {
  from_pos: number
  to_pos: number
  quote: string
}

export interface ReviewAnchor extends ReviewSelection {
  source_hash: string
}

export interface NewDraftReview {
  id: string
  comment: string
  suggestion: string
  anchor: ReviewAnchor | null
}

export interface BlogDraftReview {
  id: string
  author_name: string
  comment: string
  suggestion: string
  quote: string
  from_pos: number | null
  to_pos: number | null
  source_hash: string | null
  created_at: string
  resolved_at: string | null
  resolved_by: string | null
}

export function isReviewUuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)
}

export async function reviewSourceHash(markdown: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(markdown))
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("")
}

/** Check the whole source, including any editor changes while the browser computes the digest. */
export async function applyDraftReviewSuggestion(
  review: Pick<BlogDraftReview, "from_pos" | "to_pos" | "quote" | "source_hash" | "suggestion">,
  getMarkdown: () => string,
  replace: (anchor: ReviewSelection, text: string) => boolean
) {
  if (review.from_pos === null || review.to_pos === null || !review.source_hash || !review.suggestion) return false
  const initial = getMarkdown()
  if (await reviewSourceHash(initial) !== review.source_hash || getMarkdown() !== initial) return false
  return replace({ from_pos: review.from_pos, to_pos: review.to_pos, quote: review.quote }, review.suggestion)
}

export function parseNewDraftReview(value: unknown): NewDraftReview | null {
  if (!value || typeof value !== "object") return null
  const { id, comment, suggestion, anchor } = value as Partial<NewDraftReview>
  if (!isReviewUuid(id) || typeof comment !== "string" || comment.length > 2000 ||
      typeof suggestion !== "string" || suggestion.length > 1500 || /[\r\n]/.test(suggestion) ||
      (!comment.trim() && !suggestion.trim())) return null
  if (anchor === null && !suggestion) return { id, comment: comment.trim(), suggestion, anchor: null }
  if (!anchor || !Number.isInteger(anchor.from_pos) || !Number.isInteger(anchor.to_pos) ||
      anchor.from_pos < 1 || anchor.to_pos > 2147483647 ||
      typeof anchor.quote !== "string" || !anchor.quote.trim() || anchor.quote.length > 1500 ||
      anchor.to_pos - anchor.from_pos !== anchor.quote.length ||
      typeof anchor.source_hash !== "string" || !/^[0-9a-f]{64}$/.test(anchor.source_hash)) return null
  return { id, comment: comment.trim(), suggestion, anchor }
}
