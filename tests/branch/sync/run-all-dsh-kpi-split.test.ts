// 2026-12-04 — syncRev 가 REV 와 DSH·KPI 를 따로 실패시킨다(sync-rev.ts). runAll 은 DSH·KPI 결과를 dshOk·dsh 로 싣고,
// DSH·KPI 실패는 "rev: [DSH·KPI] …" 오류로 옮기며(연속 실패 키 "rev:" 유지) syncRev 가 경고 · REV 오류에 이은 사본은 뗀다.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const syncRev = vi.hoisted(() => vi.fn())
const syncHw = vi.fn()
const recaptureActiveRevImport = vi.fn()
const startSyncRun = vi.fn(async () => "run-1")
const finishSyncRun = vi.fn(async () => undefined)
const findActiveSyncRun = vi.fn(async (): Promise<{ id: string; started_at: string } | null> => null)

vi.mock("server-only", () => ({}))
vi.mock("@/lib/branch/sync/sync-rev", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/branch/sync/sync-rev")>()), syncRev }))
vi.mock("@/lib/branch/sync/sync-hw", () => ({ syncHw }))
vi.mock("@/lib/repositories/sales-ledger-rev-import", () => ({ recaptureActiveRevImport }))
vi.mock("@/lib/repositories/branch-sync", () => ({ startSyncRun, finishSyncRun, findActiveSyncRun }))

import { dshKpiFailureWarning, RevSyncError } from "@/lib/branch/sync/sync-rev"
import { selectImmediateSyncFailures } from "@/lib/branch/sync/failure-streak"

const HW = { inbound: 1, outbound: 2, stock: 3, sales: 4 }
const TAB_MISSING = "시트 구조 변경 — 대시보드 탭을 찾지 못했습니다: gid 628270056(BRANCH_DSH_SHEET_GID) 없음"

describe("runAll — DSH·KPI 따로 실패", () => {
  beforeEach(() => {
    vi.stubEnv("VERCEL_ENV", "production")
    vi.stubEnv("BRANCH_REV_SHEET_LOCKED_AT", "")
    syncHw.mockResolvedValue(HW)
    recaptureActiveRevImport.mockResolvedValue({ status: "captured" })
  })
  afterEach(() => {
    vi.clearAllMocks()
    vi.unstubAllEnvs()
  })

  it("둘 다 성공 — dshOk · dsh 행 수를 싣고 rows_affected 에 더한다", async () => {
    syncRev.mockResolvedValue({ rows: 385, warning: "REV 경고", dshKpiOk: true, dshKpiRows: 40 })
    const { runAll } = await import("@/lib/branch/sync/run-all")

    const result = await runAll({ trigger: "cron" })

    expect(result).toMatchObject({ ok: true, revOk: true, dshOk: true, dsh: 40, warnings: ["REV 경고"] })
    expect(finishSyncRun).toHaveBeenCalledWith("run-1", { status: "success", rows_affected: 385 + 40 + 10 })
  })

  it("REV 성공 · DSH·KPI 실패 — REV 는 반영(재캡처), 오류는 'rev: [DSH·KPI] …', 경고 맨 앞 사본은 뗀다", async () => {
    syncRev.mockResolvedValue({
      rows: 385,
      warning: `${dshKpiFailureWarning(TAB_MISSING)} / REV 범위 경고`,
      dshKpiOk: false,
      dshKpiError: TAB_MISSING,
    })
    const { runAll } = await import("@/lib/branch/sync/run-all")

    const result = await runAll({ trigger: "cron" })

    expect(recaptureActiveRevImport).toHaveBeenCalledTimes(1)
    expect(result).toMatchObject({ ok: false, revOk: true, dshOk: false, hw: HW, warnings: ["REV 범위 경고"] })
    expect(result.error).toBe(`rev: [DSH·KPI] ${TAB_MISSING}`)
    expect(finishSyncRun).toHaveBeenCalledWith("run-1", expect.objectContaining({ status: "failed", error: `rev: [DSH·KPI] ${TAB_MISSING}` }))
    // 첫 실패 바로 알림은 대시보드 탭 구조 변경으로 고른다.
    expect(selectImmediateSyncFailures(result.error).map((failure) => failure.fingerprint)).toEqual(["dsh:structure"])
  })

  it("경고가 DSH·KPI 실패 사본뿐이면 경고 없음", async () => {
    syncRev.mockResolvedValue({ rows: 385, warning: dshKpiFailureWarning("boom"), dshKpiOk: false, dshKpiError: "boom" })
    const { runAll } = await import("@/lib/branch/sync/run-all")

    const result = await runAll({ trigger: "cron" })

    expect(result.warnings).toBeUndefined()
    expect(result.error).toBe("rev: [DSH·KPI] boom")
  })

  it("REV 실패 · DSH·KPI 성공(RevSyncError) — DSH 는 반영됨으로 싣는다(partial)", async () => {
    syncRev.mockRejectedValue(new RevSyncError("Unable to parse range: '2. REV'!A1:CZ1000", { ok: true, rows: 40, warnings: ["DSH 칸 경고"] }))
    const { runAll } = await import("@/lib/branch/sync/run-all")
    const { resolveSyncOutcome } = await import("@/lib/admin/sync-outcome")

    const result = await runAll({ trigger: "cron" })

    expect(recaptureActiveRevImport).not.toHaveBeenCalled()
    expect(result).toMatchObject({ ok: false, revOk: false, dshOk: true, dsh: 40, warnings: ["DSH 칸 경고"] })
    expect(result.error).toBe("rev: Unable to parse range: '2. REV'!A1:CZ1000")
    expect(selectImmediateSyncFailures(result.error).map((failure) => failure.fingerprint)).toEqual(["rev:structure"])
    expect(resolveSyncOutcome(result)).toBe("partial")
  })

  it("둘 다 실패(RevSyncError) — REV 오류 끝의 DSH 사본을 떼고 두 오류로 나눈다", async () => {
    const dshError = "The caller does not have permission"
    syncRev.mockRejectedValue(new RevSyncError(`REV 0행 / ${dshKpiFailureWarning(dshError)}`, { ok: false, error: dshError }))
    const { runAll } = await import("@/lib/branch/sync/run-all")

    const result = await runAll({ trigger: "cron" })

    expect(result).toMatchObject({ revOk: false, dshOk: false })
    expect(result.error).toBe(`rev: REV 0행 | rev: [DSH·KPI] ${dshError}`)
    expect(selectImmediateSyncFailures(result.error).map((failure) => failure.fingerprint)).toEqual(["dsh:permission"])
  })

  it("RevSyncError 가 아닌 오류는 예전처럼 'rev: …'", async () => {
    syncRev.mockRejectedValue(new Error("fetch failed"))
    const { runAll } = await import("@/lib/branch/sync/run-all")

    const result = await runAll({ trigger: "cron" })

    expect(result.error).toBe("rev: fetch failed")
    expect(result.dshOk).toBeUndefined()
  })
})

describe("isStructureError — sheet-tabs.ts BranchSheetTabMissingError", () => {
  it("'시트 구조 변경' 문구를 구조 변경으로 고른다", () => {
    expect(selectImmediateSyncFailures(`rev: ${TAB_MISSING}`).map((failure) => failure.fingerprint)).toEqual(["rev:structure"])
    expect(selectImmediateSyncFailures(`hw: ${TAB_MISSING}`).map((failure) => failure.fingerprint)).toEqual(["hw:structure"])
  })
})
