// 시트 동기화 크론 일정(F-47 · 2026-12-04 15분 주기) — vercel.json 과 상수 · 화면 문구가 같은가.
import { readFileSync } from "node:fs"
import { join } from "node:path"

import { describe, expect, it } from "vitest"

import {
  BRANCH_SYNC_CRON_PATH,
  BRANCH_SYNC_CRON_SCHEDULE_UTC,
  BRANCH_SYNC_KST_HOURS,
  BRANCH_SYNC_KST_MINUTES,
  BRANCH_SYNC_RUN_HISTORY_WINDOW,
  BRANCH_SYNC_RUNS_PER_DAY,
  formatBranchSyncSchedule,
  kstTimesOfDailyCron,
} from "@/lib/branch/sync/schedule"

describe("크론 일정", () => {
  it("vercel.json 의 sync-branch 항목은 하나이고 상수와 같다 — KST 09:00~22:45 15분마다", () => {
    const vercel = JSON.parse(readFileSync(join(process.cwd(), "vercel.json"), "utf8")) as {
      crons: Array<{ path: string; schedule: string }>
    }
    const entries = vercel.crons.filter((cron) => cron.path === BRANCH_SYNC_CRON_PATH)
    expect(entries).toHaveLength(1)
    expect(entries[0].schedule).toBe(BRANCH_SYNC_CRON_SCHEDULE_UTC)
    expect(kstTimesOfDailyCron(entries[0].schedule)).toEqual({ minutes: [...BRANCH_SYNC_KST_MINUTES], hours: [...BRANCH_SYNC_KST_HOURS] })
    expect(BRANCH_SYNC_KST_HOURS[0]).toBe(9)
    expect(BRANCH_SYNC_KST_HOURS[BRANCH_SYNC_KST_HOURS.length - 1]).toBe(22)
    expect(BRANCH_SYNC_KST_MINUTES).toEqual([0, 15, 30, 45])
  })

  it("하루 56번 — 경로당 288회 상한 아래, 주말 포함(요일 조건 없음)", () => {
    expect(BRANCH_SYNC_RUNS_PER_DAY).toBe(56)
    expect(BRANCH_SYNC_RUNS_PER_DAY).toBeLessThanOrEqual(288)
    expect(BRANCH_SYNC_CRON_SCHEDULE_UTC.split(" ").slice(2)).toEqual(["*", "*", "*"])
  })

  it("화면 문구", () => {
    expect(formatBranchSyncSchedule()).toBe("매일 09:00~22:45(KST) 15분마다")
    expect(formatBranchSyncSchedule({ minutes: [0], hours: [9, 13, 17] })).toBe("매일 09·13·17시(KST)")
    expect(formatBranchSyncSchedule({ minutes: [30], hours: [9, 13] })).toBe("매일 09:30·13:30(KST)")
    expect(formatBranchSyncSchedule({ minutes: [0, 30], hours: [9, 10] })).toBe("매일 09:00~10:30(KST) 30분마다")
  })

  it("식 풀이 — 목록 · 범위 · 간격", () => {
    expect(kstTimesOfDailyCron("0 0,4,8 * * *")).toEqual({ minutes: [0], hours: [9, 13, 17] })
    expect(kstTimesOfDailyCron("0 15,23 * * *")).toEqual({ minutes: [0], hours: [0, 8] })
    expect(kstTimesOfDailyCron("*/15 0-13 * * *")).toEqual({ minutes: [0, 15, 30, 45], hours: [9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22] })
    expect(kstTimesOfDailyCron("5/20 1 * * *")).toEqual({ minutes: [5, 25, 45], hours: [10] })
  })

  it("매일이 아니거나 못 읽는 식은 다루지 않는다", () => {
    expect(kstTimesOfDailyCron("0 0 * * 1-5")).toBeNull()
    expect(kstTimesOfDailyCron("0 0 1 * *")).toBeNull()
    expect(kstTimesOfDailyCron("61 0 * * *")).toBeNull()
    expect(kstTimesOfDailyCron("0 5-2 * * *")).toBeNull()
    expect(kstTimesOfDailyCron("0 0 * *")).toBeNull()
  })
})

describe("실행 기록 창(BRANCH_SYNC_RUN_HISTORY_WINDOW)", () => {
  it("크론 하루치로 10일 이상을 덮는다 — 60행(하루 남짓)이면 'N일째 실패'가 2일에서 멈췄다", () => {
    expect(BRANCH_SYNC_RUN_HISTORY_WINDOW).toBeGreaterThanOrEqual(BRANCH_SYNC_RUNS_PER_DAY * 10)
  })

  it("실패 알림 · 동기화 건강 띠 · 장부 요약이 같은 창을 쓴다(소스 스캔)", () => {
    const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8")
    expect(read("lib/branch/sync/failure-alert.ts")).toContain("const RECENT_RUN_WINDOW = BRANCH_SYNC_RUN_HISTORY_WINDOW")
    expect(read("lib/admin/sync-health-server.ts")).toContain("export const SYNC_HEALTH_RUN_WINDOW = BRANCH_SYNC_RUN_HISTORY_WINDOW")
    expect(read("lib/branch/summary-payload.ts")).toContain("getRecentSyncRuns(BRANCH_SYNC_RUN_HISTORY_WINDOW)")
  })
})
