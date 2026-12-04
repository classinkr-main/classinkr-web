import type { Node } from "@tiptap/pm/model"
import { TextSelection } from "@tiptap/pm/state"
import type { EditorView } from "@tiptap/pm/view"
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

export function reviewSelectionAtLine(view: EditorView): ReviewSelection | null {
  const { selection, doc } = view.state
  if (view.composing || !(selection instanceof TextSelection)) return null
  if (!selection.empty) return reviewSelectionInDocument(doc, selection.from, selection.to)

  const { $head } = selection
  if (!$head.parent.isTextblock || !$head.parent.textContent.trim()) return null
  const block = view.nodeDOM($head.before())
  if (!(block instanceof HTMLElement)) return null

  const bounds = block.getBoundingClientRect()
  const caret = view.coordsAtPos($head.pos)
  const top = (caret.top + caret.bottom) / 2
  const left = view.posAtCoords({ left: bounds.left + 1, top })
  const right = view.posAtCoords({ left: bounds.right - 1, top })
  if (!left || !right) return null

  const from = Math.max($head.start(), Math.min(left.pos, right.pos))
  const to = Math.min($head.end(), Math.max(left.pos, right.pos))
  if ($head.pos < from || $head.pos > to) return null
  return reviewSelectionInDocument(doc, from, to)
}
