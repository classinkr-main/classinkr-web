// POST /api/admin/branch/sync/rev-if-changed — 장부 화면이 열 때 · focus 때 부른다(2026-12-04).
// 바뀌지 않았으면 DB 쓰기 없이 unchanged, 바뀌었으면 REV 만 동기화, 60초에 한 번, 고정 중엔 읽지 않는다.
import { NextRequest, NextResponse } from "next/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { BRANCH_SYNC_NONPROD_WRITE_FLAG } from "@/lib/branch/sync/write-guard"

const verifyAdmin = vi.fn()
const runAll = vi.fn()
const completeBranchSync = vi.fn(async (result: unknown) => result)
const listRecentSyncRunsFresh = vi.fn()
const getSheetModifiedTime = vi.fn()
const notifyBranchSyncImmediateFailures = vi.fn(async () => [])

vi.mock("server-only", () => ({}))
vi.mock("@/lib/admin-auth", () => ({ verifyAdmin, BRANCH_READ_ADMIN_API_ROLES: ["SUPER_ADMIN", "ADMIN", "BRANCH"] }))
vi.mock("@/lib/branch/sync/run-all", () => ({ runAll }))
vi.mock("@/lib/branch/sync/complete", () => ({ completeBranchSync }))
vi.mock("@/lib/branch/sync/failure-alert", () => ({ notifyBranchSyncImmediateFailures }))
vi.mock("@/lib/repositories/branch-sync", () => ({ listRecentSyncRunsFresh }))
vi.mock("@/lib/branch/google-sheets", () => ({ envSheetId: () => "dash-sheet", getSheetModifiedTime }))

const NOW = "2026-12-04T05:00:00Z"
const LAST_READ = { started_at: "2026-12-04T04:15:00Z", finished_at: "2026-12-04T04:15:09Z", status: "success", source: "all", error: null }

function request() {
  return new NextRequest("https://classin.kr/api/admin/branch/sync/rev-if-changed", { method: "POST" })
}

async function call() {
  const { POST } = await import("@/app/api/admin/branch/sync/rev-if-changed/route")
  const response = await POST(request())
  return { status: response.status, body: await response.json() }
}

describe("POST /api/admin/branch/sync/rev-if-changed", () => {
  beforeEach(() => {
    vi.stubEnv("VERCEL_ENV", "production")
    vi.stubEnv(BRANCH_SYNC_NONPROD_WRITE_FLAG, "")
    vi.stubEnv("BRANCH_REV_SHEET_LOCKED_AT", "")
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date(NOW))
    verifyAdmin.mockResolvedValue(undefined)
    listRecentSyncRunsFresh.mockResolvedValue([LAST_READ])
    vi.spyOn(console, "warn").mockImplementation(() => {})
  })
  afterEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    vi.useRealTimers()
  })

  it("인증 실패는 그대로 돌려주고 아무것도 보지 않는다 — 장부를 읽는 역할로 검사", async () => {
    verifyAdmin.mockResolvedValue(NextResponse.json({ error: "Forbidden" }, { status: 403 }))
    const { status } = await call()
    expect(status).toBe(403)
    expect(verifyAdmin).toHaveBeenCalledWith(expect.anything(), ["SUPER_ADMIN", "ADMIN", "BRANCH"])
    expect(listRecentSyncRunsFresh).not.toHaveBeenCalled()
    expect(runAll).not.toHaveBeenCalled()
  })

  it("시트가 그대로면 unchanged — 동기화 · 기록 없음", async () => {
    getSheetModifiedTime.mockResolvedValue("2026-12-04T04:00:00Z")
    const { status, body } = await call()
    expect(status).toBe(200)
    expect(body).toEqual({ ran: false, reason: "unchanged", sheetModifiedAt: "2026-12-04T04:00:00Z", lastSyncedAt: "2026-12-04T04:15:09Z" })
    expect(runAll).not.toHaveBeenCalled()
  })

  it("시트가 새로우면 REV 만 동기화 → synced", async () => {
    getSheetModifiedTime.mockResolvedValue("2026-12-04T04:50:00Z")
    runAll.mockResolvedValue({ ok: true, rev: 385, revOk: true, ranSources: ["rev"] })
    const { body } = await call()
    expect(runAll).toHaveBeenCalledWith({ trigger: "manual", sources: ["rev"] })
    expect(completeBranchSync).toHaveBeenCalledWith(expect.objectContaining({ revOk: true }), ["rev"])
    expect(body).toEqual({ ran: true, reason: "synced", sheetModifiedAt: "2026-12-04T04:50:00Z", lastSyncedAt: NOW.replace("Z", ".000Z") })
  })

  it("60초 안에 REV 를 읽은 런이 있으면 busy(실제 읽기는 1분에 한 번)", async () => {
    getSheetModifiedTime.mockResolvedValue("2026-12-04T04:59:50Z")
    listRecentSyncRunsFresh.mockResolvedValue([
      { started_at: "2026-12-04T04:59:20Z", finished_at: "2026-12-04T04:59:29Z", status: "success", source: "rev", error: null },
    ])
    const { body } = await call()
    expect(body).toMatchObject({ ran: false, reason: "busy", lastSyncedAt: "2026-12-04T04:59:29Z" })
    expect(runAll).not.toHaveBeenCalled()
  })

  it("다른 실행이 도는 중이면 busy", async () => {
    getSheetModifiedTime.mockResolvedValue("2026-12-04T04:50:00Z")
    listRecentSyncRunsFresh.mockResolvedValue([{ started_at: "2026-12-04T04:58:00Z", status: "running", source: "hw", error: null }, LAST_READ])
    const { body } = await call()
    expect(body.reason).toBe("busy")
    expect(runAll).not.toHaveBeenCalled()
  })

  it("runAll 이 잠금 충돌로 건너뛰면 busy", async () => {
    getSheetModifiedTime.mockResolvedValue("2026-12-04T04:50:00Z")
    runAll.mockResolvedValue({ ok: false, skipped: true, startedAt: "2026-12-04T04:59:59Z" })
    const { body } = await call()
    expect(body).toMatchObject({ ran: false, reason: "busy" })
  })

  it("시트 고정 중이면 locked — Drive 도 시트도 보지 않는다", async () => {
    vi.stubEnv("BRANCH_REV_SHEET_LOCKED_AT", "2026-12-01")
    const { body } = await call()
    expect(body).toEqual({ ran: false, reason: "locked", sheetModifiedAt: null, lastSyncedAt: "2026-12-04T04:15:09Z" })
    expect(getSheetModifiedTime).not.toHaveBeenCalled()
    expect(runAll).not.toHaveBeenCalled()
  })

  it("운영 밖 환경이면 locked + 사유", async () => {
    vi.stubEnv("VERCEL_ENV", "preview")
    const { body } = await call()
    expect(body.reason).toBe("locked")
    expect(typeof body.error).toBe("string")
    expect(runAll).not.toHaveBeenCalled()
  })

  it("실패하면 failed + error, 권한 오류는 바로 알림", async () => {
    getSheetModifiedTime.mockResolvedValue("2026-12-04T04:50:00Z")
    const error = "rev: The caller does not have permission"
    runAll.mockResolvedValue({ ok: false, error, rev: 0, revOk: false, ranSources: ["rev"] })
    const { body } = await call()
    expect(body).toEqual({ ran: true, reason: "failed", sheetModifiedAt: "2026-12-04T04:50:00Z", lastSyncedAt: "2026-12-04T04:15:09Z", error })
    expect(notifyBranchSyncImmediateFailures).toHaveBeenCalledWith(error, expect.objectContaining({ trigger: "manual" }))
  })

  it("Drive 조회가 실패하면 모름 → 읽는다", async () => {
    getSheetModifiedTime.mockRejectedValue(new Error("drive down"))
    runAll.mockResolvedValue({ ok: true, rev: 385, revOk: true, ranSources: ["rev"] })
    const { body } = await call()
    expect(body).toMatchObject({ ran: true, reason: "synced", sheetModifiedAt: null })
  })

  it("실행 기록 조회가 던지면 계약 모양의 500", async () => {
    listRecentSyncRunsFresh.mockRejectedValue(new Error("db down"))
    vi.spyOn(console, "error").mockImplementation(() => {})
    const { status, body } = await call()
    expect(status).toBe(500)
    expect(body).toMatchObject({ ran: false, reason: "failed", sheetModifiedAt: null, lastSyncedAt: null })
  })
})
