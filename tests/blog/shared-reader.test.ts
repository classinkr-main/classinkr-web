import { renderToStaticMarkup } from "react-dom/server"
import { beforeEach, describe, expect, it, vi } from "vitest"
import SharedBlogPage from "@/app/share/blog/[token]/page"
import ManagerBlogPage from "@/app/share/blog/manager/[slug]/page"
import { dynamic, metadata } from "@/app/share/blog/layout"
import { getActiveAdminPageAccess } from "@/lib/admin-auth"
import { hidesPublicChrome, isTrackingExcludedPath } from "@/lib/tracking-paths"
import nextConfig from "@/next.config"

const db = vi.hoisted(() => ({
  verifiedUser: vi.fn(),
  profile: vi.fn(),
  filter: vi.fn(),
  getUnlistedBlogPostByToken: vi.fn(),
  getManagerBlogPostBySlug: vi.fn(),
}))
vi.mock("@/lib/repositories/blog", () => db)
vi.mock("@/lib/supabase/middleware", () => ({ verifySupabaseAuthUser: db.verifiedUser }))
vi.mock("@/lib/supabase/public-env", () => ({ hasSupabaseBrowserEnv: () => true }))
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: () => ({
    auth: {},
    from: (table: string) => {
      expect(table).toBe("admin_profiles")
      return { select: () => ({ eq: db.filter }) }
    },
  }),
}))

const slug = "매니저-공유"
const token = "b9629850-bea3-4471-90ec-ae33ffaec81b"
const managerPage = () => ManagerBlogPage({ params: Promise.resolve({ slug: encodeURIComponent(slug) }) })
const sharedPage = () => SharedBlogPage({ params: Promise.resolve({ token }) })
const article = { title: "수업 운영", contentMarkdown: "이것은 본문입니다.", benefitItems: [] }

beforeEach(() => {
  vi.resetAllMocks()
  db.verifiedUser.mockResolvedValue({ id: "user-id" })
  db.filter.mockReturnValue({ maybeSingle: db.profile })
  db.profile.mockResolvedValue({ data: { status: "ACTIVE", role: "ADMIN" } })
})

describe("공유 블로그 열람", () => {
  it("익명은 링크로 발행한 글만 읽고 회수한 링크는 404", async () => {
    db.getUnlistedBlogPostByToken.mockResolvedValueOnce(article).mockResolvedValueOnce(null)
    const html = renderToStaticMarkup(await sharedPage())
    expect(html).toContain("이것은 본문입니다.")
    expect(html).not.toContain(token)
    await expect(sharedPage()).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" })
    expect(db.getUnlistedBlogPostByToken).toHaveBeenCalledWith(token)
    expect(db.verifiedUser).not.toHaveBeenCalled()
    expect(db.getManagerBlogPostBySlug).not.toHaveBeenCalled()
  })

  it("로그인 전에는 글 존재 여부를 조회하지 않고 로그인으로 보낸다", async () => {
    db.verifiedUser.mockResolvedValue(null)
    await expect(managerPage()).rejects.toMatchObject({
      digest: expect.stringContaining(`/admin/login?return=manager-blog&slug=${encodeURIComponent(slug)}`),
    })
    expect(db.getManagerBlogPostBySlug).not.toHaveBeenCalled()
  })

  it.each(["ADMIN", "SUPER_ADMIN"])("활성 %s 계정으로 요청하면 원래 한글 슬러그로 조회한다", async (role) => {
    db.profile.mockResolvedValue({ data: { role, status: "ACTIVE" } })
    db.getManagerBlogPostBySlug.mockResolvedValue(article)
    expect(renderToStaticMarkup(await managerPage())).toContain("이것은 본문입니다.")
    expect(db.filter).toHaveBeenCalledWith("user_id", "user-id")
    expect(db.getManagerBlogPostBySlug).toHaveBeenCalledWith(slug)
    expect(db.getUnlistedBlogPostByToken).not.toHaveBeenCalled()
  })

  it.each([
    ["ADMIN", "INVITED"], ["SUPER_ADMIN", "SUSPENDED"], ["EDITOR", "ACTIVE"],
    ["VIEWER", "ACTIVE"], ["PARTNER", "ACTIVE"], ["BRANCH", "ACTIVE"],
  ])("%s / %s 계정은 매니저 글 데이터를 조회할 수 없다", async (role, status) => {
    db.profile.mockResolvedValue({ data: { role, status } })
    await expect(managerPage()).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" })
    expect(db.getManagerBlogPostBySlug).not.toHaveBeenCalled()
  })

  it("직원 프로필을 회수하거나 DB가 실패하면 이전 권한을 재사용하지 않는다", async () => {
    await expect(getActiveAdminPageAccess()).resolves.toBe("allowed")
    db.profile.mockResolvedValueOnce({ data: null, error: null })
    await expect(getActiveAdminPageAccess()).resolves.toBe("forbidden")
    db.profile.mockResolvedValueOnce({ data: null, error: { message: "timeout" } })
    await expect(managerPage()).rejects.toThrow("권한을 확인하지 못했습니다")
    expect(db.getManagerBlogPostBySlug).not.toHaveBeenCalled()
  })

  it("공유 문서에 검색·추적·캐시를 허용하지 않으며 리퍼러를 전달하지 않는다", async () => {
    expect(dynamic).toBe("force-dynamic")
    expect(metadata.robots).toMatchObject({ index: false, follow: false })
    expect(metadata.openGraph).toBeNull()
    expect(metadata.twitter).toBeNull()
    for (const path of [`/share/blog/${token}`, `/share/blog/manager/${slug}`]) {
      expect(hidesPublicChrome(path)).toBe(true)
      expect(isTrackingExcludedPath(path)).toBe(true)
    }
    const rules = await nextConfig.headers!()
    const headers = rules.find((rule) => rule.source === "/share/blog/:path*")?.headers
    expect(headers).toEqual(expect.arrayContaining([
      { key: "Referrer-Policy", value: "no-referrer" },
      { key: "Cache-Control", value: "private, no-store" },
      { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
    ]))
  })
})
