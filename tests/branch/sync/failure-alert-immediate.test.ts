// 2026-12-04 — 권한 끊김 · 탭/범위 못 찾음은 첫 실패에 바로(크론 · 수동 · push), 지문마다 KST 하루 한 번.
import { afterEach, describe, expect, it, vi } from "vitest"

const emitNotificationEvent = vi.fn()
const existingSourceIds = new Set<string>()
const eqCalls: Array<[string, unknown]> = []

vi.mock("server-only", () => ({}))
vi.mock("@/lib/repositories/branch-sync", () => ({ listRecentSyncRunsFresh: vi.fn() }))
vi.mock("@/lib/notifications/emit-event", () => ({ emitNotificationEvent }))
vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: () => {
    const filters: Record<string, unknown> = {}
    const chain = {
      select: () => chain,
      eq: (column: string, value: unknown) => {
        filters[column] = value
        eqCalls.push([column, value])
        return chain
      },
      limit: async () => ({ data: existingSourceIds.has(String(filters.source_id)) ? [{ id: "e1" }] : [], error: null }),
    }
    return { from: () => chain }
  },
}))

import { hasImmediateSyncFailure, selectImmediateSyncFailures } from "@/lib/branch/sync/failure-streak"

const PERMISSION = "rev: '2. REV'!A1:CZ1000 failed after retries: Error: The caller does not have permission"
const DSH_TAB = "rev: [DSH·KPI] Unable to parse range: '1. DSH'!A1:W300"
const NOW = new Date("2026-12-04T02:54:00Z") // 11:54 KST

describe("selectImmediateSyncFailures — 순수", () => {
  it("권한 · 구조만 고르고 부분(rev · dsh · hw)과 지문을 붙인다", () => {
    expect(selectImmediateSyncFailures(`${PERMISSION} | hw: 503 Service Unavailable`)).toEqual([
      { part: "rev", failureClass: "permission", fingerprint: "rev:permission", error: PERMISSION },
    ])
    expect(selectImmediateSyncFailures(DSH_TAB).map((failure) => failure.fingerprint)).toEqual(["dsh:structure"])
    expect(selectImmediateSyncFailures("hw: Unable to parse range: '입고'!A1:Z").map((failure) => failure.fingerprint)).toEqual(["hw:structure"])
    expect(selectImmediateSyncFailures("rev: gid 957802439 탭을 찾을 수 없습니다").map((failure) => failure.fingerprint)).toEqual(["rev:structure"])
  })

  it("일시 오류 · 0행 가드는 고르지 않는다(연속 실패 규칙 그대로)", () => {
    expect(hasImmediateSyncFailure("rev: fetch failed | hw: 503 Service Unavailable")).toBe(false)
    expect(hasImmediateSyncFailure("rev: REV 시트 읽기 이상 — 파싱된 행이 0개입니다")).toBe(false)
    expect(hasImmediateSyncFailure(undefined)).toBe(false)
  })
})

describe("notifyBranchSyncImmediateFailures", () => {
  afterEach(() => {
    vi.clearAllMocks()
    existingSourceIds.clear()
    eqCalls.length = 0
  })

  it("수동 실패도 첫 실패에 운영방 + 벨로 보낸다 — source_id 는 '<지문>:<KST 날짜>'", async () => {
    emitNotificationEvent.mockResolvedValue({ deliveryResults: [{ channel: "wecom_webhook", status: "sent" }] })
    const { notifyBranchSyncImmediateFailures, IMMEDIATE_FAILURE_EVENT_TYPE } = await import("@/lib/branch/sync/failure-alert")

    const outcomes = await notifyBranchSyncImmediateFailures(`${PERMISSION} | ${DSH_TAB}`, { trigger: "manual", now: NOW })

    expect(outcomes).toEqual([
      { fingerprint: "rev:permission", deduped: false, delivered: true },
      { fingerprint: "dsh:structure", deduped: false, delivered: true },
    ])
    expect(emitNotificationEvent).toHaveBeenCalledTimes(2)
    expect(emitNotificationEvent).toHaveBeenCalledWith(expect.objectContaining({
      eventType: IMMEDIATE_FAILURE_EVENT_TYPE,
      severity: "warning",
      channels: ["wecom_webhook"],
      source: "branch_sync",
      sourceId: "rev:permission:2026-12-04",
      routeUrl: "/admin/branch/ledger",
    }))
    const first = emitNotificationEvent.mock.calls[0][0] as { title: string; message: string }
    expect(first.title).toContain("권한 끊김")
    expect(first.message).toContain("수동 동기화에서 처음 실패했습니다.")
    expect(eqCalls).toContainEqual(["event_type", IMMEDIATE_FAILURE_EVENT_TYPE])
  })

  it("오늘 이미 보낸 지문은 다시 보내지 않는다(15분 크론이 계속 실패해도 하루 한 번)", async () => {
    existingSourceIds.add("rev:permission:2026-12-04")
    const { notifyBranchSyncImmediateFailures } = await import("@/lib/branch/sync/failure-alert")

    const outcomes = await notifyBranchSyncImmediateFailures(PERMISSION, { trigger: "cron", now: NOW })

    expect(outcomes).toEqual([{ fingerprint: "rev:permission", deduped: true, delivered: false }])
    expect(emitNotificationEvent).not.toHaveBeenCalled()
  })

  it("다음 KST 날짜에는 다시 보낸다", async () => {
    existingSourceIds.add("rev:permission:2026-12-04")
    emitNotificationEvent.mockResolvedValue({ deliveryResults: [] })
    const { notifyBranchSyncImmediateFailures } = await import("@/lib/branch/sync/failure-alert")

    const outcomes = await notifyBranchSyncImmediateFailures(PERMISSION, { trigger: "cron", now: new Date("2026-12-04T15:05:00Z") })

    expect(outcomes).toEqual([{ fingerprint: "rev:permission", deduped: false, delivered: false }])
    expect(emitNotificationEvent).toHaveBeenCalledWith(expect.objectContaining({ sourceId: "rev:permission:2026-12-05" }))
  })

  it("알림 경로 오류는 던지지 않는다", async () => {
    emitNotificationEvent.mockRejectedValue(new Error("settings down"))
    vi.spyOn(console, "error").mockImplementation(() => {})
    const { notifyBranchSyncImmediateFailures } = await import("@/lib/branch/sync/failure-alert")

    await expect(notifyBranchSyncImmediateFailures(PERMISSION, { trigger: "push", now: NOW })).resolves.toEqual([
      { fingerprint: "rev:permission", deduped: false, delivered: false },
    ])
  })

  it("고를 실패가 없으면 DB 도 보지 않는다", async () => {
    const { notifyBranchSyncImmediateFailures } = await import("@/lib/branch/sync/failure-alert")
    await expect(notifyBranchSyncImmediateFailures("hw: 503", { trigger: "cron", now: NOW })).resolves.toEqual([])
    expect(eqCalls).toHaveLength(0)
  })
})
