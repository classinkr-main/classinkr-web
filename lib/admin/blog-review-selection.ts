import type { Node } from "@tiptap/pm/model"
import type { ReviewSelection } from "@/lib/blog-draft-review"

export function reviewSelectionInDocument(doc: Node, from: number, to: number): ReviewSelection | null {
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || from >= to ||
      to > doc.content.size || to - from > 1500) return null
  const start = doc.resolve(from)
  const end = doc.resolve(to)
  if (!start.sameParent(end) || !start.parent.isTextblock) return null
  // An inline atom/break occupies a position but has no replaceable text.
  const quote = doc.textBetween(from, to)
  return quote.trim() && quote.length === to - from ? { from_pos: from, to_pos: to, quote } : null
}
