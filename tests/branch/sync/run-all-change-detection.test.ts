// runAll onlyIfChanged(2026-12-04 15분 크론) — 바뀐 시트만 읽고, 전부 그대로면 실행 기록 "unchanged" · 캐시 만료 없음.
// 시트 · Drive · DB 는 전부 목이다(실제 Google · Supabase 호출 없음).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { BRANCH_SYNC_NONPROD_WRITE_FLAG } from "@/lib/branch/sync/write-guard"

const syncRev = vi.fn()
const syncDshKpi = vi.fn()
const syncHw = vi.fn()
const recaptureActiveRevImport = vi.fn()
const startSyncRun = vi.fn(async () => "run-1")
const finishSyncRun = vi.fn(async () => undefined)
const findActiveSyncRun = vi.fn(async (): Promise<{ id: string; started_at: string } | null> => null)
const listRecentSyncRunsFresh = vi.fn()
const getSheetModifiedTime = vi.fn()
const expireSyncCacheTags = vi.fn()
const runBranchRevLinkMaintenance = vi.fn()

vi.mock("server-only", () => ({}))
vi.mock("@/lib/branch/sync/sync-rev", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/branch/sync/sync-rev")>()), syncRev, syncDshKpi }))
vi.mock("@/lib/branch/sync/sync-hw", () => ({ syncHw }))
vi.mock("@/lib/repositories/sales-ledger-rev-import", () => ({ recaptureActiveRevImport }))
vi.mock("@/lib/repositories/branch-sync", () => ({ startSyncRun, finishSyncRun, findActiveSyncRun, listRecentSyncRunsFresh }))
vi.mock("@/lib/branch/google-sheets", () => ({
  envSheetId: (kind: string) => (kind === "dashboard" ? "dash-sheet" : "hw-sheet"),
  getSheetModifiedTime,
}))
vi.mock("@/lib/server/sync-cache-tags", () => ({ expireSyncCacheTags }))
vi.mock("@/lib/repositories/crm-source-links", () => ({ runBranchRevLinkMaintenance }))

const HW = { inbound: 1, outbound: 2, stock: 3, sales: 4 }
const NOW = "2026-12-04T05:00:00Z"
const LAST_READ = "2026-12-04T04:15:00Z"

function modified(dash: string | null | Error, hw: string | null | Error) {
  getSheetModifiedTime.mockImplementation(async (id: string) => {
    const value = id === "dash-sheet" ? dash : hw
    if (value instanceof Error) throw value
    return value
  })
}

function stub(lockedAt = "") {
  vi.stubEnv("VERCEL_ENV", "production")
  vi.stubEnv(BRANCH_SYNC_NONPROD_WRITE_FLAG, "")
  vi.stubEnv("BRANCH_REV_SHEET_LOCKED_AT", lockedAt)
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date(NOW))
}

describe("runAll — onlyIfChanged", () => {
  beforeEach(() => {
    syncRev.mockResolvedValue({ rows: 385 })
    syncDshKpi.mockResolvedValue({ rows: 40 })
    syncHw.mockResolvedValue(HW)
    recaptureActiveRevImport.mockResolvedValue({ status: "captured" })
    listRecentSyncRunsFresh.mockResolvedValue([
      { started_at: "2026-12-04T05:00:00Z", status: "running", source: "all", error: null }, // 방금 잡은 이 런
      { started_at: "2026-12-04T04:45:00Z", status: "success", source: "unchanged", error: null },
      { started_at: LAST_READ, finished_at: "2026-12-04T04:15:09Z", status: "success", source: "all", error: null },
    ])
    vi.spyOn(console, "warn").mockImplementation(() => {})
  })
  afterEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    vi.useRealTimers()
  })

  it("두 시트 모두 그대로 — 시트 읽기 0, 기록 unchanged(success), 캐시 만료 없음", async () => {
    stub()
    modified("2026-12-04T04:00:00Z", "2026-11-30T00:00:00Z")
    const { runAll } = await import("@/lib/branch/sync/run-all")
    const { completeBranchSync } = await import("@/lib/branch/sync/complete")

    const result = await runAll({ trigger: "cron", onlyIfChanged: true })

    expect(syncRev).not.toHaveBeenCalled()
    expect(syncHw).not.toHaveBeenCalled()
    expect(recaptureActiveRevImport).not.toHaveBeenCalled()
    expect(startSyncRun).toHaveBeenCalledWith("all", "cron", expect.anything())
    expect(finishSyncRun).toHaveBeenCalledWith("run-1", { status: "success", rows_affected: 0, source: "unchanged" })
    expect(result).toMatchObject({
      ok: true,
      unchanged: true,
      ranSources: [],
      unchangedSources: ["rev", "hw"],
      sheetModifiedAt: { dashboard: "2026-12-04T04:00:00Z", hardware: "2026-11-30T00:00:00Z" },
      changeDecisions: { rev: "unchanged", hw: "unchanged" },
    })

    const completed = await completeBranchSync(result)
    expect(expireSyncCacheTags).not.toHaveBeenCalled()
    expect(runBranchRevLinkMaintenance).not.toHaveBeenCalled()
    expect(completed.outcome).toBe("done")
  })

  it("매출 시트만 바뀜 — REV 만 읽고 기록은 rev 로 고쳐 쓴다(HW 는 건너뜀)", async () => {
    stub()
    modified("2026-12-04T04:40:00Z", "2026-11-30T00:00:00Z")
    const { runAll } = await import("@/lib/branch/sync/run-all")

    const result = await runAll({ trigger: "cron", onlyIfChanged: true })

    expect(syncRev).toHaveBeenCalledTimes(1)
    expect(syncHw).not.toHaveBeenCalled()
    expect(finishSyncRun).toHaveBeenCalledWith("run-1", { status: "success", rows_affected: 385, source: "rev" })
    expect(result).toMatchObject({ ok: true, revOk: true, ranSources: ["rev"], unchangedSources: ["hw"] })
    expect(result.unchanged).toBeUndefined()
  })

  it("Drive 조회 실패는 '모름' — 그 시트는 읽는다", async () => {
    stub()
    modified(new Error("drive down"), "2026-11-30T00:00:00Z")
    const { runAll } = await import("@/lib/branch/sync/run-all")

    const result = await runAll({ trigger: "cron", onlyIfChanged: true })

    expect(syncRev).toHaveBeenCalledTimes(1)
    expect(result.changeDecisions).toEqual({ rev: "modified_unknown", hw: "unchanged" })
    expect(result.sheetModifiedAt).toEqual({ dashboard: null, hardware: "2026-11-30T00:00:00Z" })
  })

  it("실행 기록 조회가 실패하면 전부 읽는다(지금 동작)", async () => {
    stub()
    modified("2026-12-04T04:00:00Z", "2026-11-30T00:00:00Z")
    listRecentSyncRunsFresh.mockRejectedValue(new Error("db down"))
    const { runAll } = await import("@/lib/branch/sync/run-all")

    const result = await runAll({ trigger: "cron", onlyIfChanged: true })

    expect(syncRev).toHaveBeenCalledTimes(1)
    expect(syncHw).toHaveBeenCalledTimes(1)
    expect(finishSyncRun).toHaveBeenCalledWith("run-1", { status: "success", rows_affected: 385 + 10 })
    expect(result.ranSources).toEqual(["rev", "hw"])
  })

  it("시트 고정 중 — REV 는 읽지 않고 dsh 기준(dsh+hw 런 포함)으로 비교한다", async () => {
    stub("2026-12-01")
    modified("2026-12-04T04:40:00Z", "2026-11-30T00:00:00Z")
    listRecentSyncRunsFresh.mockResolvedValue([
      { started_at: LAST_READ, status: "success", source: "dsh+hw", error: null },
    ])
    const { runAll } = await import("@/lib/branch/sync/run-all")

    const result = await runAll({ trigger: "cron", onlyIfChanged: true })

    expect(syncRev).not.toHaveBeenCalled()
    expect(syncDshKpi).toHaveBeenCalledTimes(1)
    expect(syncHw).not.toHaveBeenCalled()
    expect(startSyncRun).toHaveBeenCalledWith("dsh+hw", "cron", expect.anything())
    expect(finishSyncRun).toHaveBeenCalledWith("run-1", { status: "success", rows_affected: 40, source: "dsh" })
    expect(result).toMatchObject({ ranSources: ["dsh"], unchangedSources: ["hw"], revSheetLock: { lockedAt: "2026-12-01", reread: false } })
  })

  it("onlyIfChanged 없이(수동 버튼)는 Drive 를 보지 않고 늘 읽는다", async () => {
    stub()
    const { runAll } = await import("@/lib/branch/sync/run-all")

    await runAll({ trigger: "manual", sources: ["rev"] })

    expect(getSheetModifiedTime).not.toHaveBeenCalled()
    expect(listRecentSyncRunsFresh).not.toHaveBeenCalled()
    expect(syncRev).toHaveBeenCalledTimes(1)
  })

  it("다른 실행이 도는 중이면 Drive 도 보지 않고 끝난다(겹침 방지)", async () => {
    stub()
    findActiveSyncRun.mockResolvedValueOnce({ id: "other", started_at: "2026-12-04T04:59:00Z" })
    const { runAll } = await import("@/lib/branch/sync/run-all")

    const result = await runAll({ trigger: "cron", onlyIfChanged: true })

    expect(result).toEqual({ ok: false, skipped: true, startedAt: "2026-12-04T04:59:00Z" })
    expect(getSheetModifiedTime).not.toHaveBeenCalled()
    expect(startSyncRun).not.toHaveBeenCalled()
  })
})
