// 변경 감지(2026-12-04, 15분 크론) — 마지막 "실제 읽기" 기준 · 실패 뒤엔 늘 읽기 · 고정 뒤 dsh 런은 REV 기준이 아님.
import { describe, expect, it } from "vitest"

import {
  CHANGE_DETECTION_MAX_SKIP_AGE_MS,
  decideSheetChange,
  partReadState,
  recentRevReadWithin,
  type ChangeDetectionRun,
} from "@/lib/branch/sync/change-detection"
import { computeSyncFailureStreak, syncRunCoversSource } from "@/lib/branch/sync/failure-streak"

const run = (started_at: string, source: string, status = "success", error: string | null = null): ChangeDetectionRun => ({
  started_at,
  finished_at: status === "running" ? null : new Date(Date.parse(started_at) + 9_000).toISOString(),
  source,
  status,
  error,
})

const NOW = new Date("2026-12-04T05:00:00Z") // 14:00 KST

describe("partReadState", () => {
  it("unchanged 런은 기준이 아니다 — 마지막 실제 읽기(all · rev)의 시작 시각", () => {
    const runs = [
      run("2026-12-04T04:45:00Z", "unchanged"),
      run("2026-12-04T04:30:00Z", "unchanged"),
      run("2026-12-04T04:15:00Z", "all"),
    ]
    expect(partReadState(runs, "rev")).toEqual({
      lastSuccessStartedAt: "2026-12-04T04:15:00Z",
      lastSuccessFinishedAt: "2026-12-04T04:15:09.000Z",
      lastAttemptFailed: false,
    })
  })

  it("고정 뒤 dsh · dsh+hw 런은 REV 기준이 될 수 없다(고정을 풀면 첫 런이 REV 를 읽는다)", () => {
    const runs = [run("2026-12-04T04:45:00Z", "dsh+hw"), run("2026-12-01T04:00:00Z", "all")]
    expect(partReadState(runs, "rev").lastSuccessStartedAt).toBe("2026-12-01T04:00:00Z")
    expect(partReadState(runs, "dsh").lastSuccessStartedAt).toBe("2026-12-04T04:45:00Z")
    expect(partReadState(runs, "hw").lastSuccessStartedAt).toBe("2026-12-04T04:45:00Z")
    expect(partReadState([run("2026-12-04T04:45:00Z", "dsh")], "rev").lastSuccessStartedAt).toBeNull()
  })

  it("가장 최근 실제 읽기가 실패했으면 lastAttemptFailed — 다른 원천만 실패한 런은 이 부분의 성공", () => {
    const runs = [
      run("2026-12-04T04:45:00Z", "all", "failed", "hw: 503"),
      run("2026-12-04T04:30:00Z", "all", "failed", "rev: Unable to parse range: '2. REV'!A1:CZ1000"),
      run("2026-12-04T04:15:00Z", "all"),
    ]
    expect(partReadState(runs, "rev")).toMatchObject({ lastSuccessStartedAt: "2026-12-04T04:45:00Z", lastAttemptFailed: false })
    expect(partReadState(runs, "hw")).toMatchObject({ lastSuccessStartedAt: "2026-12-04T04:30:00Z", lastAttemptFailed: true })
    const revDown = [run("2026-12-04T04:45:00Z", "rev", "failed", "rev: The caller does not have permission"), run("2026-12-04T04:15:00Z", "all")]
    expect(partReadState(revDown, "rev")).toMatchObject({ lastSuccessStartedAt: "2026-12-04T04:15:00Z", lastAttemptFailed: true })
  })

  it("접두사 없는 실패는 모든 부분의 실패 · running 행은 건너뛴다", () => {
    const runs = [
      run("2026-12-04T04:50:00Z", "all", "running"),
      run("2026-12-04T04:45:00Z", "all", "failed", "fetch failed"),
      run("2026-12-04T04:15:00Z", "all"),
    ]
    expect(partReadState(runs, "rev").lastAttemptFailed).toBe(true)
    expect(partReadState(runs, "hw").lastAttemptFailed).toBe(true)
  })

  it("dsh 부분은 'rev: [DSH·KPI]' 와 'dsh:' 실패를 자기 실패로 읽는다", () => {
    expect(partReadState([run("2026-12-04T04:45:00Z", "dsh+hw", "failed", "rev: [DSH·KPI] boom")], "dsh").lastAttemptFailed).toBe(true)
    expect(partReadState([run("2026-12-04T04:45:00Z", "all", "failed", "dsh: boom")], "dsh").lastAttemptFailed).toBe(true)
    expect(partReadState([run("2026-12-04T04:45:00Z", "all", "failed", "dsh: boom")], "rev").lastAttemptFailed).toBe(false)
  })
})

describe("decideSheetChange", () => {
  const state = { lastSuccessStartedAt: "2026-12-04T04:15:00Z", lastSuccessFinishedAt: "2026-12-04T04:15:09Z", lastAttemptFailed: false }

  it("modifiedTime 이 기준보다 1분 이상 이르면 건너뛴다", () => {
    expect(decideSheetChange({ state, modifiedAt: "2026-12-04T04:10:00Z", now: NOW })).toEqual({ changed: false, reason: "unchanged" })
  })

  it("기준 뒤(또는 시계 차이 1분 안)의 수정은 읽는다", () => {
    expect(decideSheetChange({ state, modifiedAt: "2026-12-04T04:20:00Z", now: NOW }).reason).toBe("modified")
    expect(decideSheetChange({ state, modifiedAt: "2026-12-04T04:14:30Z", now: NOW }).reason).toBe("modified")
  })

  it("모르면 · 기준이 없으면 · 마지막이 실패면 · 너무 오래됐으면 읽는다", () => {
    expect(decideSheetChange({ state, modifiedAt: null, now: NOW }).reason).toBe("modified_unknown")
    expect(decideSheetChange({ state: { ...state, lastSuccessStartedAt: null }, modifiedAt: "2026-12-04T04:10:00Z", now: NOW }).reason).toBe("no_baseline")
    expect(decideSheetChange({ state: { ...state, lastAttemptFailed: true }, modifiedAt: "2026-12-04T04:10:00Z", now: NOW }).reason).toBe("last_failed")
    const later = new Date(Date.parse(state.lastSuccessStartedAt) + CHANGE_DETECTION_MAX_SKIP_AGE_MS + 60_000)
    expect(decideSheetChange({ state, modifiedAt: "2026-12-04T04:10:00Z", now: later }).reason).toBe("max_age")
  })
})

describe("recentRevReadWithin", () => {
  it("REV 를 읽은 런(진행 중 · 실패 포함)이 60초 안에 시작 · 끝났나", () => {
    expect(recentRevReadWithin([run("2026-12-04T04:59:30Z", "all", "running")], NOW, 60_000)).not.toBeNull()
    expect(recentRevReadWithin([run("2026-12-04T04:58:55Z", "rev", "failed", "rev: x")], NOW, 60_000)).not.toBeNull() // 끝난 시각 04:59:04
    expect(recentRevReadWithin([run("2026-12-04T04:59:30Z", "unchanged")], NOW, 60_000)).toBeNull()
    expect(recentRevReadWithin([run("2026-12-04T04:59:30Z", "hw")], NOW, 60_000)).toBeNull()
    expect(recentRevReadWithin([run("2026-12-04T04:57:00Z", "all")], NOW, 60_000)).toBeNull()
  })
})

describe("연속 실패 판정은 unchanged 를 성공으로 본다", () => {
  it("syncRunCoversSource · computeSyncFailureStreak", () => {
    expect(syncRunCoversSource({ source: "unchanged" }, "rev")).toBe(true)
    expect(syncRunCoversSource({ source: "unchanged" }, "hw")).toBe(true)
    const streak = computeSyncFailureStreak(
      [
        { started_at: "2026-12-04T04:45:00Z", status: "success", error: null, source: "unchanged", trigger: "cron" },
        { started_at: "2026-12-04T04:30:00Z", status: "failed", error: "rev: boom", source: "all", trigger: "cron" },
      ],
      "rev",
    )
    expect(streak).toMatchObject({ failedRuns: 0, lastSuccessAt: "2026-12-04T04:45:00Z" })
  })
})
