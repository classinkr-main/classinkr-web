import { beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest, NextResponse } from "next/server"
import { GET, PATCH, POST } from "@/app/api/admin/blog/[id]/reviews/route"
import { getActiveAdminPageAccess, requireVerifiedAdminContext, STAFF_ADMIN_API_ROLES } from "@/lib/admin-auth"
import { addBlogDraftReview, listBlogDraftReviews, resolveBlogDraftReview } from "@/lib/repositories/blog-draft-reviews"

vi.mock("@/lib/admin-auth", () => ({
  STAFF_ADMIN_API_ROLES: ["SUPER_ADMIN", "ADMIN"], requireVerifiedAdminContext: vi.fn(), getActiveAdminPageAccess: vi.fn(),
}))
vi.mock("@/lib/repositories/blog-draft-reviews", () => ({
  addBlogDraftReview: vi.fn(), listBlogDraftReviews: vi.fn(), resolveBlogDraftReview: vi.fn(),
}))

const postId = "12345678-1234-1234-1234-123456789012"
const noteId = "12345678-1234-1234-1234-123456789013"
const userId = "12345678-1234-1234-1234-123456789014"
const context = { params: Promise.resolve({ id: postId }) }
const note = { id: noteId, anchor: null, comment: "이 부분을 다시 확인해 주세요.", suggestion: "" }
const req = (method: string, body?: unknown) => new NextRequest(`http://localhost/api/admin/blog/${postId}/reviews`, {
  method, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
})

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(requireVerifiedAdminContext).mockResolvedValue({ role: "ADMIN", name: "검토자", userId, source: "supabase", capabilities: [] })
  vi.mocked(getActiveAdminPageAccess).mockResolvedValue("allowed")
})

describe("draft-only private review routes", () => {
  it.each([[GET, "GET"], [POST, "POST"], [PATCH, "PATCH"]] as const)("guards every operation", async (handler, method) => {
    vi.mocked(requireVerifiedAdminContext).mockResolvedValue(NextResponse.json({}, { status: 403 }))
    const request = req(method)
    expect((await handler(request, context)).status).toBe(403)
    expect(requireVerifiedAdminContext).toHaveBeenCalledWith(request, STAFF_ADMIN_API_ROLES)
    expect(listBlogDraftReviews).not.toHaveBeenCalled()
    expect(addBlogDraftReview).not.toHaveBeenCalled()
    expect(resolveBlogDraftReview).not.toHaveBeenCalled()
  })

  it("rejects legacy and revoked staff before accessing stored quotes", async () => {
    vi.mocked(requireVerifiedAdminContext).mockResolvedValueOnce({ role: "ADMIN", source: "legacy", capabilities: [] })
    expect((await GET(req("GET"), context)).status).toBe(403)
    vi.mocked(getActiveAdminPageAccess).mockResolvedValueOnce("forbidden")
    expect((await GET(req("GET"), context)).status).toBe(403)
    expect(listBlogDraftReviews).not.toHaveBeenCalled()
  })

  it("uses private, uncached reads, distinguishes inaccessible drafts from outages", async () => {
    vi.mocked(listBlogDraftReviews).mockResolvedValueOnce([]).mockResolvedValueOnce(null).mockRejectedValueOnce({ code: "08006" })
    const response = await GET(req("GET"), context)
    expect(response.headers.get("Cache-Control")).toContain("no-store")
    expect(await response.json()).toEqual({ reviews: [] })
    expect((await GET(req("GET"), context)).status).toBe(404)
    expect((await GET(req("GET"), context)).status).toBe(503)
  })

  it("uses the verified identity and enclosing post when creating and closing a note", async () => {
    expect((await POST(req("POST", { ...note, author_user_id: noteId, post_id: noteId }), context)).status).toBe(201)
    expect(addBlogDraftReview).toHaveBeenCalledWith(postId, note, "검토자", userId)
    vi.mocked(resolveBlogDraftReview).mockResolvedValueOnce(null)
    expect((await PATCH(req("PATCH", { id: noteId, post_id: noteId }), context)).status).toBe(404)
    expect(resolveBlogDraftReview).toHaveBeenCalledWith(postId, noteId, "검토자")
  })

  it("rejects malformed payloads, stale source, and posts published concurrently", async () => {
    expect((await POST(req("POST", { ...note, comment: "" }), context)).status).toBe(400)
    vi.mocked(addBlogDraftReview).mockRejectedValueOnce({ code: "BR002" }).mockRejectedValueOnce({ code: "BR001" })
    expect((await POST(req("POST", note), context)).status).toBe(409)
    expect((await POST(req("POST", note), context)).status).toBe(409)
  })
})
