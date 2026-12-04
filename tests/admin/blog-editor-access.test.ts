import { beforeEach, describe, expect, it, vi } from "vitest"
import { canReadRestrictedEditorPosts } from "@/lib/admin/blog-editor-access"

const auth = vi.hoisted(() => ({ role: vi.fn(), shell: vi.fn(), bypass: vi.fn() }))
vi.mock("@/lib/admin-auth", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/admin-auth")>(),
  getActiveAdminPageRole: auth.role,
  resolveAdminShellSession: auth.shell,
}))
vi.mock("@/lib/admin-env", () => ({ isAdminAuthBypassEnabled: auth.bypass }))

beforeEach(() => {
  vi.resetAllMocks()
  auth.bypass.mockReturnValue(false)
})

describe("블로그 편집기 서버 데이터 범위", () => {
  it.each(["ADMIN", "SUPER_ADMIN"])("활성 %s 계정에 제한된 글을 제공한다", async (role) => {
    auth.role.mockResolvedValue(role)
    await expect(canReadRestrictedEditorPosts()).resolves.toBe(true)
  })

  it.each(["EDITOR", "VIEWER", "BRANCH"])("활성 %s는 기존 열람 범위만 받는다", async (role) => {
    auth.role.mockResolvedValue(role)
    await expect(canReadRestrictedEditorPosts()).resolves.toBe(false)
  })

  it("권한 회수 시 셸의 캐시된 관리자 권한을 재사용하지 않는다", async () => {
    auth.role.mockResolvedValue("forbidden")
    auth.shell.mockResolvedValue({ source: "supabase", role: "SUPER_ADMIN" })
    await expect(canReadRestrictedEditorPosts()).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" })
    expect(auth.shell).not.toHaveBeenCalled()
  })

  it("익명 요청을 로그인으로 보내며 로그인 우회 개발 모드는 제한 글을 읽지 못한다", async () => {
    auth.role.mockResolvedValue("anonymous")
    auth.shell.mockResolvedValue(null)
    await expect(canReadRestrictedEditorPosts()).rejects.toMatchObject({ digest: expect.stringContaining("/admin/login") })
    auth.bypass.mockReturnValue(true)
    await expect(canReadRestrictedEditorPosts()).resolves.toBe(false)
  })
})
