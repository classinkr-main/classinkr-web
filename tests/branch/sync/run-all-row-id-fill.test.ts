// P1-2(2026-12-04) — REV 동기화가 성공한 뒤, 시트 쓰기 모드가 켜져 있을 때만 빈 Row ID 칸을 채운다.
// 결과는 경고로만 싣고 동기화 성공을 바꾸지 않는다(fillMissingRevRowIds 는 던지지 않는다 — 결과 status 로 돌려준다).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const syncRev = vi.fn()
const syncHw = vi.fn()
const recaptureActiveRevImport = vi.fn(async () => ({ status: "noop" }))
const startSyncRun = vi.fn(async () => "run-1")
const finishSyncRun = vi.fn(async () => undefined)
const findActiveSyncRun = vi.fn(async (): Promise<{ id: string; started_at: string } | null> => null)
const fillMissingRevRowIds = vi.fn()
const currentSheetWriteMode = vi.fn(() => "on")

vi.mock("server-only", () => ({}))
vi.mock("@/lib/branch/sync/sync-rev", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/branch/sync/sync-rev")>()), syncRev }))
vi.mock("@/lib/branch/sync/sync-hw", () => ({ syncHw }))
vi.mock("@/lib/repositories/sales-ledger-rev-import", () => ({ recaptureActiveRevImport }))
vi.mock("@/lib/repositories/branch-sync", () => ({ startSyncRun, finishSyncRun, findActiveSyncRun }))
vi.mock("@/lib/branch/sheet-writeback/row-id-fill-service", () => ({ fillMissingRevRowIds }))
vi.mock("@/lib/branch/sheet-writeback/config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/branch/sheet-writeback/config")>()),
  currentSheetWriteMode,
}))

const HW = { inbound: 1, outbound: 2, stock: 3, sales: 4 }

describe("runAll — 빈 Row ID 채우기(P1-2)", () => {
  beforeEach(() => {
    vi.stubEnv("VERCEL_ENV", "production")
    syncRev.mockResolvedValue({ rows: 385, dshKpiOk: true, dshKpiRows: 10 })
    syncHw.mockResolvedValue(HW)
    currentSheetWriteMode.mockReturnValue("on")
  })
  afterEach(() => {
    vi.clearAllMocks()
    vi.unstubAllEnvs()
  })

  it("REV 읽기가 성공하고 쓰기 모드가 켜져 있으면 채우고, 결과를 경고 한 줄로 싣는다(동기화는 성공)", async () => {
    fillMissingRevRowIds.mockResolvedValue({ status: "filled", filled: 3, deferred: 2, sheetRows: [12, 40, 41], mismatchedRows: [] })
    const { runAll } = await import("@/lib/branch/sync/run-all")

    const result = await runAll({ trigger: "cron", sources: ["rev"] })

    expect(fillMissingRevRowIds).toHaveBeenCalledTimes(1)
    expect(result.ok).toBe(true)
    expect(result.rowIdFill).toEqual(expect.objectContaining({ status: "filled", filled: 3 }))
    const warning = result.warnings?.find((w) => w.startsWith("Row ID 채우기"))
    expect(warning).toContain("3행")
    expect(warning).toContain("12, 40, 41")
    expect(warning).toContain("2행은 다음 동기화")
    expect(finishSyncRun).toHaveBeenCalledWith("run-1", expect.objectContaining({ status: "success" }))
  })

  it("채우기 실패도 동기화 실패가 아니다 — 경고만(코드 · 단계)", async () => {
    fillMissingRevRowIds.mockResolvedValue({ status: "failed", stage: "write", code: "sheet_permission" })
    const { runAll } = await import("@/lib/branch/sync/run-all")

    const result = await runAll({ trigger: "manual", sources: ["rev"] })

    expect(result.ok).toBe(true)
    expect(result.warnings?.some((w) => w.includes("Row ID 채우기 실패") && w.includes("sheet_permission"))).toBe(true)
    expect(finishSyncRun).toHaveBeenCalledWith("run-1", expect.objectContaining({ status: "success" }))
  })

  it("Row ID 열이 없으면 건너뜀을 경고로, 채울 행이 없으면(none) 경고 없음", async () => {
    const { runAll } = await import("@/lib/branch/sync/run-all")

    fillMissingRevRowIds.mockResolvedValueOnce({ status: "skipped", reason: "no_row_id_column" })
    const skipped = await runAll({ trigger: "cron", sources: ["rev"] })
    expect(skipped.warnings?.some((w) => w.includes("Row ID 열이 없어"))).toBe(true)

    fillMissingRevRowIds.mockResolvedValueOnce({ status: "none" })
    const none = await runAll({ trigger: "cron", sources: ["rev"] })
    expect(none.rowIdFill).toEqual({ status: "none" })
    expect(none.warnings?.some((w) => w.startsWith("Row ID")) ?? false).toBe(false)
  })

  it("만일 던져도(계약 위반) 동기화 성공은 유지하고 실패 경고로 바꾼다", async () => {
    fillMissingRevRowIds.mockRejectedValue(new Error("boom"))
    const { runAll } = await import("@/lib/branch/sync/run-all")

    const result = await runAll({ trigger: "cron", sources: ["rev"] })

    expect(result.ok).toBe(true)
    expect(result.rowIdFill).toEqual({ status: "failed", stage: "write", code: "sheet_error" })
  })

  it("쓰기 모드가 꺼져 있으면 부르지 않는다(시트 호출 0)", async () => {
    currentSheetWriteMode.mockReturnValue("off")
    const { runAll } = await import("@/lib/branch/sync/run-all")

    const result = await runAll({ trigger: "cron", sources: ["rev"] })

    expect(fillMissingRevRowIds).not.toHaveBeenCalled()
    expect(result.ok).toBe(true)
    expect(result.rowIdFill).toBeUndefined()
  })

  it("REV 읽기가 실패하면 부르지 않는다", async () => {
    syncRev.mockRejectedValue(new Error("The caller does not have permission"))
    const { runAll } = await import("@/lib/branch/sync/run-all")

    const result = await runAll({ trigger: "cron", sources: ["rev"] })

    expect(fillMissingRevRowIds).not.toHaveBeenCalled()
    expect(result.ok).toBe(false)
    expect(result.rowIdFill).toBeUndefined()
  })

  it("REV 를 돌리지 않은 런(HW 만)은 부르지 않는다", async () => {
    const { runAll } = await import("@/lib/branch/sync/run-all")

    await runAll({ trigger: "cron", sources: ["hw"] })

    expect(fillMissingRevRowIds).not.toHaveBeenCalled()
  })
})
