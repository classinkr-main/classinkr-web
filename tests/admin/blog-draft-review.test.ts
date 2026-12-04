import { describe, expect, it, vi } from "vitest"
import { Schema } from "@tiptap/pm/model"
import { EditorState } from "@tiptap/pm/state"
import { applyDraftReviewSuggestion, parseNewDraftReview, reviewSourceHash } from "@/lib/blog-draft-review"
import { reviewSelectionInDocument } from "@/lib/admin/blog-review-selection"

const id = "12345678-1234-1234-1234-123456789012"
const schema = new Schema({ nodes: {
  doc: { content: "paragraph+" }, paragraph: { content: "inline*", group: "block" },
  text: { group: "inline" }, image: { group: "inline", inline: true, atom: true },
} })
const paragraph = (...nodes: ReturnType<typeof schema.text>[]) => schema.node("paragraph", null, nodes)

describe("blog draft review anchors", () => {
  it("replaces only the selected occurrence, treating the review as plain text", async () => {
    const markdown = "반복 반복"
    const doc = schema.node("doc", null, [paragraph(schema.text(markdown))])
    const anchor = reviewSelectionInDocument(doc, 4, 6)!
    const review = { ...anchor, source_hash: await reviewSourceHash(markdown), suggestion: "<수정>" }
    let state = EditorState.create({ doc })
    expect(await applyDraftReviewSuggestion(review, () => markdown, (range, text) => {
      if (reviewSelectionInDocument(state.doc, range.from_pos, range.to_pos)?.quote !== range.quote) return false
      state = state.apply(state.tr.insertText(text, range.from_pos, range.to_pos))
      return true
    })).toBe(true)
    expect(state.doc.textContent).toBe("반복 <수정>")
  })

  it("rejects changed source even when the same quote still exists at the same offset", async () => {
    const review = { from_pos: 1, to_pos: 3, quote: "문구", suggestion: "수정", source_hash: await reviewSourceHash("문구 1") }
    const replace = vi.fn()
    expect(await applyDraftReviewSuggestion(review, () => "문구 2", replace)).toBe(false)
    const duringDigest = vi.fn().mockReturnValueOnce("문구 1").mockReturnValue("문구 2")
    expect(await applyDraftReviewSuggestion(review, duringDigest, replace)).toBe(false)
    expect(replace).not.toHaveBeenCalled()
  })

  it("rejects cross-paragraph selections, inline images, and invalid positions", () => {
    const doc = schema.node("doc", null, [
      paragraph(schema.text("첫"), schema.node("image"), schema.text("끝")), paragraph(schema.text("다음")),
    ])
    expect(reviewSelectionInDocument(doc, 1, 4)).toBeNull()
    expect(reviewSelectionInDocument(doc, 3, 7)).toBeNull()
    expect(reviewSelectionInDocument(doc, 7, 99)).toBeNull()
    expect(reviewSelectionInDocument(doc, 1, 1)).toBeNull()
  })

  it("accepts general notes and validates bounded, single-line replacements", async () => {
    const plain = { id, anchor: null, comment: " 검토 ", suggestion: "" }
    expect(parseNewDraftReview(plain)).toEqual({ ...plain, comment: "검토" })
    expect(parseNewDraftReview({ ...plain, suggestion: "수정" })).toBeNull()
    expect(parseNewDraftReview({ ...plain, comment: " " })).toBeNull()
    const anchor = { quote: "문구", from_pos: 1, to_pos: 3, source_hash: await reviewSourceHash("문구") }
    expect(parseNewDraftReview({ ...plain, anchor, comment: "", suggestion: "문장" })).toBeTruthy()
    expect(parseNewDraftReview({ ...plain, anchor: { ...anchor, to_pos: 500 } })).toBeNull()
    expect(parseNewDraftReview({ ...plain, anchor, suggestion: "한\n줄" })).toBeNull()
  })
})
