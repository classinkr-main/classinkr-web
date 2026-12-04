// POST /api/webhook/branch-sheet-edit — 시트 설치형 트리거가 '2. 매출' 수정 뒤 부른다(2026-12-04, P2-4).
// 토큰(timing-safe) · 스프레드시트 일치 · 다른 탭 무시 · 고정 중 읽지 않음 · 60초 디바운스 · 응답 뒤 REV 만 동기화.
import { NextRequest } from "next/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { BRANCH_SYNC_NONPROD_WRITE_FLAG } from "@/lib/branch/sync/write-guard"
import { parseSheetPushBody, revSheetGid } from "@/lib/branch/sync/sheet-push"

const runAll = vi.fn()
const completeBranchSync = vi.fn(async (result: unknown) => result)
const listRecentSyncRunsFresh = vi.fn()
const notifyBranchSyncImmediateFailures = vi.fn(async () => [])
const afterTasks: Array<() => Promise<unknown>> = []

vi.mock("server-only", () => ({}))
vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>()
  return { ...actual, after: (task: () => Promise<unknown>) => afterTasks.push(task) }
})
vi.mock("@/lib/branch/sync/run-all", () => ({ runAll }))
vi.mock("@/lib/branch/sync/complete", () => ({ completeBranchSync }))
vi.mock("@/lib/branch/sync/failure-alert", () => ({ notifyBranchSyncImmediateFailures }))
vi.mock("@/lib/repositories/branch-sync", () => ({ listRecentSyncRunsFresh }))

const TOKEN = "push-token-0123456789abcdef"
const SHEET = "sheet-abc"
const NOW = "2026-12-04T05:00:00Z"
const REV_GID = 957802439

function request(body: unknown, authorization: string | null = `Bearer ${TOKEN}`) {
  return new NextRequest("https://classin.kr/api/webhook/branch-sheet-edit", {
    method: "POST",
    headers: { "content-type": "application/json", ...(authorization ? { authorization } : {}) },
    body: typeof body === "string" ? body : JSON.stringify(body),
  })
}

const edit = (extra: Record<string, unknown> = {}) => ({ spreadsheetId: SHEET, sheetId: REV_GID, range: "BM512", editedAt: NOW, user: "manager@example.com", ...extra })

async function post(body: unknown, authorization?: string | null) {
  const { POST } = await import("@/app/api/webhook/branch-sheet-edit/route")
  const response = await POST(request(body, authorization))
  return { status: response.status, body: await response.json() }
}

describe("POST /api/webhook/branch-sheet-edit", () => {
  beforeEach(() => {
    vi.resetModules()
    afterTasks.length = 0
    vi.stubEnv("BRANCH_SHEET_PUSH_TOKEN", TOKEN)
    vi.stubEnv("GOOGLE_BRANCH_DASHBOARD_SHEET_ID", SHEET)
    vi.stubEnv("BRANCH_REV_SHEET_GID", "")
    vi.stubEnv("BRANCH_REV_SHEET_LOCKED_AT", "")
    vi.stubEnv("VERCEL_ENV", "production")
    vi.stubEnv(BRANCH_SYNC_NONPROD_WRITE_FLAG, "")
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date(NOW))
    listRecentSyncRunsFresh.mockResolvedValue([
      { started_at: "2026-12-04T04:45:00Z", finished_at: "2026-12-04T04:45:01Z", status: "success", source: "unchanged", error: null },
    ])
    runAll.mockResolvedValue({ ok: true, rev: 385, revOk: true, ranSources: ["rev"] })
  })
  afterEach(() => {
    vi.clearAllMocks()
    vi.unstubAllEnvs()
    vi.useRealTimers()
  })

  it("토큰 env 가 없으면 503 — 아무것도 보지 않는다", async () => {
    vi.stubEnv("BRANCH_SHEET_PUSH_TOKEN", "")
    expect((await post(edit())).status).toBe(503)
    expect(listRecentSyncRunsFresh).not.toHaveBeenCalled()
  })

  it("스프레드시트 env 가 없어도 503", async () => {
    vi.stubEnv("GOOGLE_BRANCH_DASHBOARD_SHEET_ID", "")
    expect((await post(edit())).status).toBe(503)
  })

  it("토큰이 틀리거나 없으면 401", async () => {
    expect((await post(edit(), "Bearer wrong")).status).toBe(401)
    expect((await post(edit(), `Bearer ${TOKEN}x`)).status).toBe(401)
    expect((await post(edit(), null)).status).toBe(401)
    expect(runAll).not.toHaveBeenCalled()
  })

  it("본문 · 스프레드시트가 틀리면 400", async () => {
    expect(await post("not json")).toEqual({ status: 400, body: { error: "invalid_json" } })
    expect((await post({ spreadsheetId: SHEET })).body).toEqual({ error: "invalid_sheet_id" })
    expect((await post(edit({ spreadsheetId: "other-sheet" }))).body).toEqual({ error: "unknown_spreadsheet" })
  })

  it("'2. 매출' 이 아닌 탭은 무시(202 ignored) — DB 도 안 본다", async () => {
    const { status, body } = await post(edit({ sheetId: 628270056 }))
    expect(status).toBe(202)
    expect(body).toEqual({ status: "ignored" })
    expect(listRecentSyncRunsFresh).not.toHaveBeenCalled()
  })

  it("정상 — 202 accepted, 응답 뒤에 REV 만 동기화(trigger push)", async () => {
    const { status, body } = await post(edit())
    expect(status).toBe(202)
    expect(body).toEqual({ status: "accepted" })
    expect(runAll).not.toHaveBeenCalled()
    expect(afterTasks).toHaveLength(1)
    await afterTasks[0]()
    expect(runAll).toHaveBeenCalledWith({ trigger: "push", sources: ["rev"] })
    expect(completeBranchSync).toHaveBeenCalledWith(expect.objectContaining({ revOk: true }), ["rev"])
  })

  it("gid 는 숫자 문자열도 받고 env 로 덮을 수 있다", async () => {
    vi.stubEnv("BRANCH_REV_SHEET_GID", "123")
    expect((await post(edit({ sheetId: "123" }))).body).toEqual({ status: "accepted" })
  })

  it("REV 를 읽은 런이 60초 안이면 debounced(진행 중 포함)", async () => {
    listRecentSyncRunsFresh.mockResolvedValue([{ started_at: "2026-12-04T04:59:30Z", status: "running", source: "all", error: null }])
    expect(await post(edit())).toEqual({ status: 202, body: { status: "debounced" } })
    expect(afterTasks).toHaveLength(0)
  })

  it("같은 인스턴스에 60초 안에 두 번 오면 두 번째는 DB 를 보기 전에 debounced", async () => {
    const { POST } = await import("@/app/api/webhook/branch-sheet-edit/route")
    expect((await (await POST(request(edit()))).json()).status).toBe("accepted")
    vi.setSystemTime(new Date("2026-12-04T05:00:30Z"))
    expect((await (await POST(request(edit()))).json()).status).toBe("debounced")
    expect(listRecentSyncRunsFresh).toHaveBeenCalledTimes(1)
  })

  it("시트 고정 중이면 202 locked — REV 를 읽지 않는다", async () => {
    vi.stubEnv("BRANCH_REV_SHEET_LOCKED_AT", "2026-12-01")
    expect(await post(edit())).toEqual({ status: 202, body: { status: "locked" } })
    expect(listRecentSyncRunsFresh).not.toHaveBeenCalled()
    expect(afterTasks).toHaveLength(0)
  })

  it("운영 밖 환경이면 202 skipped", async () => {
    vi.stubEnv("VERCEL_ENV", "preview")
    const { status, body } = await post(edit())
    expect(status).toBe(202)
    expect(body.status).toBe("skipped")
    expect(afterTasks).toHaveLength(0)
  })

  it("응답 뒤 동기화가 권한 오류로 실패하면 바로 알림(trigger push), 던지지 않는다", async () => {
    const error = "rev: The caller does not have permission"
    runAll.mockResolvedValue({ ok: false, error, revOk: false, ranSources: ["rev"] })
    await post(edit())
    await expect(afterTasks[0]()).resolves.toBeUndefined()
    expect(notifyBranchSyncImmediateFailures).toHaveBeenCalledWith(error, { trigger: "push" })
  })
})

describe("parseSheetPushBody · revSheetGid — 순수", () => {
  it("선택 칸 검사 · 모르는 키 버림", () => {
    expect(parseSheetPushBody(JSON.stringify({ spreadsheetId: " s ", sheetId: 1, extra: true }))).toEqual({ ok: true, body: { spreadsheetId: "s", sheetId: 1 } })
    expect(parseSheetPushBody(JSON.stringify({ spreadsheetId: "s", sheetId: -1 }))).toEqual({ ok: false, error: "invalid_sheet_id" })
    expect(parseSheetPushBody(JSON.stringify({ spreadsheetId: "s", sheetId: 1, editedAt: "yesterday" }))).toEqual({ ok: false, error: "invalid_edited_at" })
    expect(parseSheetPushBody(JSON.stringify({ spreadsheetId: "s", sheetId: 1, range: 5 }))).toEqual({ ok: false, error: "invalid_optional_field" })
    expect(parseSheetPushBody("[]")).toEqual({ ok: false, error: "invalid_body" })
  })

  it("gid 기본값 957802439, 숫자가 아닌 env 는 무시", () => {
    expect(revSheetGid(undefined)).toBe(957802439)
    expect(revSheetGid("abc")).toBe(957802439)
    expect(revSheetGid(" 42 ")).toBe(42)
  })
})
