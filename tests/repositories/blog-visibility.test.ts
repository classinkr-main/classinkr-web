import { createClient } from "@supabase/supabase-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  createPost, getAllPosts, getManagerBlogPostBySlug, getPublishedPostBySlug, getPublishedPosts,
  getPublishedPostsForStaticSitemap, getRecentPublishedPosts,
  getUnlistedBlogPostByToken, updatePost,
} from "@/lib/repositories/blog"

const clients = vi.hoisted(() => ({ admin: vi.fn(), public: vi.fn() }))
vi.mock("@/lib/supabase/admin", () => ({ createSupabaseAdminClient: clients.admin }))
vi.mock("@/lib/supabase/public-read", () => ({ createSupabasePublicReadClient: clients.public }))

const token = "3c0c1770-7fdd-4d13-bfda-8036c4aaef29"
const row = { id: crypto.randomUUID(), title: "글", slug: "article", status: "PUBLISHED" }
const requests: Array<{ url: URL; body: Record<string, unknown> | null }> = []
let respond: (url: URL, method?: string) => unknown

beforeEach(() => {
  vi.resetAllMocks()
  requests.length = 0
  respond = () => []
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    requests.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null })
    return Response.json(respond(url, init?.method))
  }
  const client = createClient("https://database.invalid", "test-key", {
    auth: { persistSession: false, autoRefreshToken: false }, global: { fetch },
  })
  clients.admin.mockReturnValue(client)
  clients.public.mockReturnValue(client)
})

describe("블로그 공개 범위 조회", () => {
  it("목록·최근 카드·사이트맵·상세는 모두 익명 RLS를 거친다", async () => {
    await Promise.all([getPublishedPosts(), getRecentPublishedPosts(), getPublishedPostsForStaticSitemap(),
      getPublishedPostBySlug("article")])
    expect(clients.public).toHaveBeenCalledTimes(4)
    expect(clients.admin).not.toHaveBeenCalled()
    for (const { url } of requests) {
      expect(url.pathname).toBe("/rest/v1/blog_posts")
      expect(url.searchParams.get("status")).toMatch(/PUBLISHED/)
      expect(url.searchParams.get("deleted_at")).toBe("is.null")
      expect(url.searchParams.get("or")).toMatch(/published_at.lte/)
    }
  })

  it("공유 키와 매니저 슬러그는 정확한 공개 범위·발행 상태·일정으로만 조회한다", async () => {
    expect(await getUnlistedBlogPostByToken("article")).toBeNull()
    expect(clients.admin).not.toHaveBeenCalled()
    respond = () => [{ ...row, visibility: "unlisted", share_token: token }]
    expect(await getUnlistedBlogPostByToken(token)).toMatchObject({ slug: row.slug })
    expect(await getManagerBlogPostBySlug(row.slug)).toBeNull()
    expect(requests.every(r => r.url.pathname === "/rest/v1/blog_post_records")).toBe(true)
    const [unlisted, managers] = requests.map(r => r.url.searchParams)
    expect(unlisted.get("share_token")).toBe(`eq.${token}`)
    expect(unlisted.get("visibility")).toBe("eq.unlisted")
    expect(managers.get("slug")).toBe(`eq.${row.slug}`)
    expect(managers.get("visibility")).toBe("eq.managers")
    for (const filter of [unlisted, managers]) {
      expect(filter.get("status")).toContain("PUBLISHED")
      expect(filter.get("deleted_at")).toBe("is.null")
      expect(filter.get("or")).toContain("published_at.lte")
    }
  })

  it("권한 없는 어드민 목록에서는 토큰을 선택하거나 제한 글을 반환하지 않는다", async () => {
    respond = () => [row, { ...row, slug: "secret", visibility: "unlisted", share_token: token }]
    const list = await getAllPosts()
    const adminList = await getAllPosts(true)
    expect(list.map(post => post.slug)).toEqual(["article"])
    expect(JSON.stringify(list)).not.toContain(token)
    expect(requests[0].url.searchParams.get("select")).not.toContain("share_token")
    expect(requests[0].url.searchParams.get("visibility")).toBe("eq.public")
    expect(requests.map(r => r.url.pathname)).toEqual(["/rest/v1/blog_posts", "/rest/v1/blog_post_records"])
    expect(adminList[1].shareToken).toBe(token)
  })

  it("같은 버전의 두 편집기 중 첫 저장만 반영한다", async () => {
    const firstVersion = "2026-12-03T10:12:23.456789+00:00"
    let version = firstVersion
    respond = (url, method) => {
      expect(method).toBe("PATCH")
      expect(url.searchParams.get("deleted_at")).toBe("is.null")
      if (url.searchParams.get("updated_at") !== `eq.${version}`) return []
      version = "2026-12-03T10:12:23.456790+00:00"
      return [{ ...row, updated_at: version }]
    }
    expect((await updatePost(0, { title: "먼저 저장" }, row.id, true, firstVersion))?.updatedAt).toBe(version)
    expect(await updatePost(0, { title: "과거 편집본" }, row.id, true, firstVersion)).toBeNull()
  })

  it("등록·수정은 입력 토큰을 버리고 제한된 글에 대한 쓰기를 원자적으로 필터링한다", async () => {
    respond = (_url, method) => method === "POST" ? row : method === "PATCH" ? [row] : []
    const supplied = { visibility: "unlisted" as const, shareToken: token, share_token: token }
    await createPost(supplied)
    await updatePost(0, { title: "수정", ...supplied }, row.id)
    const writes = requests.filter(r => r.body)
    expect(writes).toHaveLength(2)
    for (const write of writes) {
      expect(write.body).toHaveProperty("visibility", "unlisted")
      expect(write.body).not.toHaveProperty("share_token")
      expect(write.body).not.toHaveProperty("shareToken")
    }
    expect(writes[1].url.searchParams.get("visibility")).toBe("eq.public")
  })
})
