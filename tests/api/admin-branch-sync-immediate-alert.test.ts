// POST /api/admin/branch/sync — 수동 실패라도 권한 끊김 · 탭/범위 못 찾음은 바로 알린다(2026-12-04, 지문마다 하루 한 번).
import { NextRequest } from "next/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const verifyAdmin = vi.fn(async () => undefined)
const runAll = vi.fn()
const completeBranchSync = vi.fn(async (result: unknown) => ({ ...(result as object), outcome: "failed" }))
const notifyBranchSyncImmediateFailures = vi.fn(async () => [])

vi.mock("@/lib/admin-auth", () => ({ verifyAdmin }))
vi.mock("@/lib/branch/sync/run-all", () => ({ runAll }))
vi.mock("@/lib/branch/sync/complete", () => ({ completeBranchSync }))
vi.mock("@/lib/branch/sync/failure-alert", () => ({ notifyBranchSyncImmediateFailures }))

function request() {
  return new NextRequest("https://classin.kr/api/admin/branch/sync", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ sources: ["rev"] }),
  })
}

describe("POST /api/admin/branch/sync — 바로 알림", () => {
  beforeEach(() => {
    verifyAdmin.mockResolvedValue(undefined)
  })
  afterEach(() => {
    vi.clearAllMocks()
  })

  it("구조 오류(탭 이름 변경)면 trigger manual 로 바로 알림을 판정한다", async () => {
    const error = "rev: Unable to parse range: '2. REV'!A1:CZ1000"
    runAll.mockResolvedValue({ ok: false, error, revOk: false })
    const { POST } = await import("@/app/api/admin/branch/sync/route")

    const response = await POST(request())

    expect(response.status).toBe(500)
    expect(notifyBranchSyncImmediateFailures).toHaveBeenCalledWith(error, { trigger: "manual" })
  })

  it("일시 오류 · 성공 · 잠금 충돌은 판정하지 않는다", async () => {
    const { POST } = await import("@/app/api/admin/branch/sync/route")
    runAll.mockResolvedValueOnce({ ok: false, error: "rev: fetch failed", revOk: false })
    await POST(request())
    runAll.mockResolvedValueOnce({ ok: true, rev: 1, revOk: true })
    await POST(request())
    runAll.mockResolvedValueOnce({ ok: false, skipped: true })
    await POST(request())

    expect(notifyBranchSyncImmediateFailures).not.toHaveBeenCalled()
  })

  it("알림이 던져도 응답은 동기화 결과 그대로", async () => {
    runAll.mockResolvedValue({ ok: false, error: "rev: The caller does not have permission", revOk: false })
    notifyBranchSyncImmediateFailures.mockRejectedValueOnce(new Error("boom"))
    vi.spyOn(console, "error").mockImplementation(() => {})
    const { POST } = await import("@/app/api/admin/branch/sync/route")

    const response = await POST(request())

    expect(response.status).toBe(500)
    expect((await response.json()).error).toBe("rev: The caller does not have permission")
  })
})
