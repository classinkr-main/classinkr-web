// /api/admin/branch/alerts/checks — 장부 알림 탭의 매니저 확인(체크). DB 호출 없음 — 저장소는 목이다.
import { NextRequest, NextResponse } from "next/server"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"

const repo = vi.hoisted(() => ({
  listAlertChecks: vi.fn(),
  upsertAlertChecks: vi.fn(),
  deleteAlertChecks: vi.fn(),
}))
const auth = vi.hoisted(() => ({ verifyAdmin: vi.fn(), requireVerifiedAdminContext: vi.fn() }))

vi.mock("server-only", () => ({}))
vi.mock("@/lib/admin-auth", () => ({
  BRANCH_READ_ADMIN_API_ROLES: ["SUPER_ADMIN", "ADMIN", "BRANCH", "EDITOR", "VIEWER"],
  verifyAdmin: auth.verifyAdmin,
  requireVerifiedAdminContext: auth.requireVerifiedAdminContext,
  toAdminActorSnapshot: (admin: { name?: string; userId?: string }) => ({
    actor_user_id: admin.userId ?? null,
    actor_display_name: admin.name ?? "Unknown admin",
    actor_role: "BRANCH",
  }),
}))
const personal = vi.hoisted(() => ({ resolvePersonalBranchManager: vi.fn() }))
vi.mock("@/lib/admin/personal-branch", () => personal)
vi.mock("@/lib/repositories/branch-ledger-alert-checks", () => {
  class AlertChecksNotReadyError extends Error {}
  return { ...repo, AlertChecksNotReadyError }
})

import { GET, POST } from "@/app/api/admin/branch/alerts/checks/route"
import { AlertChecksNotReadyError } from "@/lib/repositories/branch-ledger-alert-checks"

beforeAll(() => {
  personal.resolvePersonalBranchManager.mockResolvedValue("__unmapped_current_user__")
})

const URL_ = "https://classin.kr/api/admin/branch/alerts/checks"
const post = (body: unknown) =>
  new NextRequest(URL_, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body), headers: { "content-type": "application/json" } })

afterEach(() => {
  vi.clearAllMocks()
  // 기본: 담당과 연결되지 않은 계정(ADMIN 이면 전체). 테스트마다 필요하면 덮는다.
  personal.resolvePersonalBranchManager.mockResolvedValue("__unmapped_current_user__")
})

describe("GET /api/admin/branch/alerts/checks", () => {
  it("읽기 역할로 검사하고 확인 기록을 싣는다(캐시 없음)", async () => {
    auth.requireVerifiedAdminContext.mockResolvedValue({ role: "ADMIN", name: "예시B", capabilities: [], source: "supabase" })
    personal.resolvePersonalBranchManager.mockResolvedValue("__unmapped_current_user__")
    repo.listAlertChecks.mockResolvedValue([{ alertKey: "crm|a|2026-11", fingerprint: "f", manager: null, checkedBy: "예시A", checkedAt: "2026-12-05T05:00:00Z" }])
    const res = await GET(new NextRequest(URL_))
    expect(auth.requireVerifiedAdminContext.mock.calls[0][1]).toContain("BRANCH")
    expect(res.headers.get("cache-control")).toBe("no-store")
    expect(await res.json()).toMatchObject({ available: true, checks: [{ alertKey: "crm|a|2026-11" }] })
  })

  it("매니저에게는 자기 담당 확인 기록만", async () => {
    auth.requireVerifiedAdminContext.mockResolvedValue({ role: "BRANCH", name: "진소망", capabilities: [], source: "supabase" })
    personal.resolvePersonalBranchManager.mockResolvedValue("Somang")
    repo.listAlertChecks.mockResolvedValue([
      { alertKey: "a", status: "fixed", fingerprint: "f", manager: "Somang", checkedBy: "진소망", checkedAt: "2026-12-05T05:00:00Z" },
      { alertKey: "b", status: "fixed", fingerprint: "f", manager: "Han", checkedBy: "박한", checkedAt: "2026-12-05T05:00:00Z" },
    ])
    const body = await (await GET(new NextRequest(URL_))).json()
    expect(body.checks.map((row: { alertKey: string }) => row.alertKey)).toEqual(["a"])
  })

  it("표가 아직 없으면 200 + available:false", async () => {
    auth.requireVerifiedAdminContext.mockResolvedValue({ role: "ADMIN", name: "예시B", capabilities: [], source: "supabase" })
    personal.resolvePersonalBranchManager.mockResolvedValue("__unmapped_current_user__")
    repo.listAlertChecks.mockRejectedValue(new AlertChecksNotReadyError())
    const res = await GET(new NextRequest(URL_))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ available: false, checks: [] })
  })
})

describe("POST /api/admin/branch/alerts/checks", () => {
  it("남의 담당 알림은 확인할 수 없다 — 403, 저장 안 함", async () => {
    auth.requireVerifiedAdminContext.mockResolvedValue({ role: "BRANCH", name: "진소망", capabilities: [], source: "supabase" })
    personal.resolvePersonalBranchManager.mockResolvedValue("Somang")
    const res = await POST(post({ check: [{ alertKey: "k", status: "fixed", fingerprint: "f", manager: "Han" }] }))
    expect(res.status).toBe(403)
    expect(repo.upsertAlertChecks).not.toHaveBeenCalled()
  })

  it("남의 확인은 풀 수 없다 — 403", async () => {
    auth.requireVerifiedAdminContext.mockResolvedValue({ role: "BRANCH", name: "진소망", capabilities: [], source: "supabase" })
    personal.resolvePersonalBranchManager.mockResolvedValue("Somang")
    repo.listAlertChecks.mockResolvedValue([{ alertKey: "b", status: "fixed", fingerprint: "f", manager: "Han", checkedBy: "박한", checkedAt: "x" }])
    const res = await POST(post({ uncheck: ["b"] }))
    expect(res.status).toBe(403)
    expect(repo.deleteAlertChecks).not.toHaveBeenCalled()
  })

  it("인증이 막으면 그대로 — 저장하지 않는다", async () => {
    auth.requireVerifiedAdminContext.mockResolvedValue(NextResponse.json({ error: "Forbidden" }, { status: 403 }))
    const res = await POST(post({ check: [{ alertKey: "k", status: "fixed", fingerprint: "f" }] }))
    expect(res.status).toBe(403)
    expect(repo.upsertAlertChecks).not.toHaveBeenCalled()
  })

  it("매니저(BRANCH)도 쓰기 역할 — 확인한 사람 이름을 남긴다", async () => {
    auth.requireVerifiedAdminContext.mockResolvedValue({ role: "BRANCH", name: "예시A", userId: "u1", capabilities: [], source: "supabase" })
    personal.resolvePersonalBranchManager.mockResolvedValue("예시A")
    repo.listAlertChecks.mockResolvedValue([])
    const res = await POST(post({ check: [{ alertKey: "week|r1::2026-11::w3", status: "hq_requested", fingerprint: "amount:1500", manager: "예시A" }] }))
    expect(res.status).toBe(200)
    expect(auth.requireVerifiedAdminContext.mock.calls[0][1]).toEqual(["SUPER_ADMIN", "ADMIN", "BRANCH"])
    expect(repo.upsertAlertChecks).toHaveBeenCalledWith(
      [{ alertKey: "week|r1::2026-11::w3", status: "hq_requested", fingerprint: "amount:1500", manager: "예시A" }],
      { name: "예시A", userId: "u1" },
    )
    expect(repo.deleteAlertChecks).toHaveBeenCalledWith([])
  })

  it("확인 풀기는 uncheck 키 목록", async () => {
    auth.requireVerifiedAdminContext.mockResolvedValue({ role: "ADMIN", name: "예시B", capabilities: [], source: "supabase" })
    repo.listAlertChecks.mockResolvedValue([])
    await POST(post({ uncheck: ["crm|a|2026-11"] }))
    expect(repo.deleteAlertChecks).toHaveBeenCalledWith(["crm|a|2026-11"])
  })

  it("모양이 틀리면 400 — 빈 요청 · 잘못된 JSON · 너무 많은 항목", async () => {
    auth.requireVerifiedAdminContext.mockResolvedValue({ role: "ADMIN", name: "예시B", capabilities: [], source: "supabase" })
    expect((await POST(post({}))).status).toBe(400)
    expect((await POST(post("{bad"))).status).toBe(400)
    expect((await POST(post({ check: [{ alertKey: 1, status: "fixed", fingerprint: "f" }] }))).status).toBe(400)
    // 결과는 셋 중 하나만 — 빠지거나 다른 값이면 400
    expect((await POST(post({ check: [{ alertKey: "k", fingerprint: "f" }] }))).status).toBe(400)
    expect((await POST(post({ check: [{ alertKey: "k", status: "done", fingerprint: "f" }] }))).status).toBe(400)
    expect((await POST(post({ uncheck: Array.from({ length: 201 }, (_, i) => `k${i}`) }))).status).toBe(400)
    expect(repo.upsertAlertChecks).not.toHaveBeenCalled()
  })

  it("표가 아직 없으면 200 + available:false(화면이 브라우저 저장으로 버틴다)", async () => {
    auth.requireVerifiedAdminContext.mockResolvedValue({ role: "ADMIN", name: "예시B", capabilities: [], source: "supabase" })
    repo.upsertAlertChecks.mockRejectedValue(new AlertChecksNotReadyError())
    const res = await POST(post({ check: [{ alertKey: "k", status: "fixed", fingerprint: "f" }] }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ available: false, checks: [] })
  })
})
