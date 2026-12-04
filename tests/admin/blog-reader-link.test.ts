import { describe, expect, it } from "vitest"
import { getBlogReaderPath } from "@/lib/blog-reader-link"

const post = { slug: "교육-소식", status: "published" } as const

describe("admin blog reader links", () => {
  it("preserves the canonical URL of a legacy post", () => {
    expect(getBlogReaderPath(post)).toBe(`/blog/${encodeURIComponent(post.slug)}`)
  })
  it("opens a manager post through the authenticated reader", () => {
    expect(getBlogReaderPath({ ...post, visibility: "managers" })).toBe(`/share/blog/manager/${encodeURIComponent(post.slug)}`)
  })
  it("requires the server-issued link for unlisted posts", () => {
    expect(getBlogReaderPath({ ...post, visibility: "unlisted" })).toBeNull()
    expect(getBlogReaderPath({ ...post, visibility: "unlisted", shareToken: "abc" })).toBe("/share/blog/abc")
  })
  it("hides links to unpublished and deleted posts", () => {
    for (const status of ["draft", "review", "archived"] as const) {
      expect(getBlogReaderPath({ ...post, status })).toBeNull()
    }
    expect(getBlogReaderPath({ ...post, deletedAt: "2026-12-03" })).toBeNull()
  })
})
