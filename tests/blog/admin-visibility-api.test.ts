import { NextRequest, NextResponse } from "next/server"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { GET, POST } from "@/app/api/admin/blog/route"
import { PUT } from "@/app/api/admin/blog/[id]/route"

const mocks = vi.hoisted(() => ({
  getActiveAdminPageAccess: vi.fn(), requireVerifiedAdminContext: vi.fn(), getAllPosts: vi.fn(),
  getTrashedPosts: vi.fn(), getAdminBlogOverviewSummary: vi.fn(), createPost: vi.fn(), updatePost: vi.fn(),
}))
vi.mock("@/lib/admin-auth", () => ({ ...mocks, hasAdminApiRole: (role: string) => ["SUPER_ADMIN", "ADMIN"].includes(role) }))
vi.mock("@/lib/repositories/blog", () => ({ ...mocks, isBlogSlugConflictError: () => false }))
vi.mock("@/lib/server/revalidate-blog", () => ({ revalidatePublicBlogSurfaces: vi.fn() }))

const base = "https://example.test/api/admin/blog"
const request = (method: string, body: unknown) => new NextRequest(base, { method, body: JSON.stringify(body) })

beforeEach(() => {
  vi.resetAllMocks()
  mocks.requireVerifiedAdminContext.mockResolvedValue({ source: "supabase", role: "ADMIN" })
  mocks.getActiveAdminPageAccess.mockResolvedValue("allowed")
  mocks.getAllPosts.mockResolvedValue([])
})

describe("블로그 어드민 공개 범위", () => {
  it("사전로딩과 개요는 관리자에게도 제한 글을 내려주지 않는다", async () => {
    await GET(new NextRequest(base))
    await GET(new NextRequest(base + "?scope=overview&includeRestricted=1"))
    expect(mocks.getAllPosts).toHaveBeenCalledExactlyOnceWith(false)
    expect(mocks.getAdminBlogOverviewSummary).toHaveBeenCalledExactlyOnceWith()
    expect(mocks.getActiveAdminPageAccess).not.toHaveBeenCalled()
  })

  it("직원의 명시적 요청만 현재 권한을 다시 확인하고 캐시 없이 제공한다", async () => {
    const req = new NextRequest(base + "?includeRestricted=1&trash=1")
    const allowed = await GET(req)
    expect(allowed.headers.get("cache-control")).toContain("no-store")
    expect(mocks.getTrashedPosts).toHaveBeenLastCalledWith(true)
    mocks.getActiveAdminPageAccess.mockResolvedValue("forbidden")
    await GET(req)
    expect(mocks.getTrashedPosts).toHaveBeenLastCalledWith(false)
  })

  it.each([["supabase", "BRANCH"], ["supabase", "EDITOR"], ["supabase", "VIEWER"], ["bypass", "SUPER_ADMIN"], ["legacy", "ADMIN"]])(
    "%s / %s 요청은 제한 글을 열거할 수 없다", async (source, role) => {
      mocks.requireVerifiedAdminContext.mockResolvedValue({ source, role })
      await GET(new NextRequest(base + "?includeRestricted=1"))
      expect(mocks.getAllPosts).toHaveBeenCalledExactlyOnceWith(false)
      expect(mocks.getActiveAdminPageAccess).not.toHaveBeenCalled()
    })

  it("권한이 없으면 데이터베이스에 접근하지 않는다", async () => {
    mocks.requireVerifiedAdminContext.mockResolvedValue(NextResponse.json({}, { status: 401 }))
    expect((await GET(new NextRequest(base))).status).toBe(401)
    expect(mocks.getAllPosts).not.toHaveBeenCalled()
  })

  it("편집 기준 시각을 전달하고 동시 수정은 409로 돌려준다", async () => {
    const expectedUpdatedAt = "2026-12-03T10:12:23.456789+00:00"
    const body = { title: "내 편집본", expectedUpdatedAt }
    mocks.updatePost.mockResolvedValue(null)
    const response = await PUT(request("PUT", body), { params: Promise.resolve({ id: "42" }) })
    expect(mocks.updatePost).toHaveBeenCalledWith(42, body, undefined, true, expectedUpdatedAt)
    expect(response.status).toBe(409)
    expect(await response.json()).toHaveProperty("code", "BLOG_VERSION_CONFLICT")
  })

  it("잘못된 버전은 거절하고 버전 없는 기존 목록 액션은 유지한다", async () => {
    const ctx = { params: Promise.resolve({ id: "42" }) }
    expect((await PUT(request("PUT", { expectedUpdatedAt: "tomorrow" }), ctx)).status).toBe(400)
    expect(mocks.updatePost).not.toHaveBeenCalled()
    mocks.updatePost.mockResolvedValue({ slug: "article" })
    expect((await PUT(request("PUT", { featured: true }), ctx)).status).toBe(200)
    expect(mocks.updatePost).toHaveBeenCalledWith(42, { featured: true }, undefined, true, undefined)
  })

  it("등록·수정에서 잘못된 공개 범위를 거절한다", async () => {
    const body = { title: "제목", excerpt: "요약", category: "제품", visibility: "typo" }
    expect((await POST(request("POST", body))).status).toBe(400)
    expect((await PUT(request("PUT", body), { params: Promise.resolve({ id: "42" }) })).status).toBe(400)
    expect(mocks.createPost).not.toHaveBeenCalled()
    expect(mocks.updatePost).not.toHaveBeenCalled()
  })
})
