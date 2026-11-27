import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  getPublicPageRequests,
  mergePublicPageRequestChunks,
  parsePublicPageRequests,
  refreshPublicPageRequests,
} from "@/lib/admin/public-page-requests"
import {
  parsePublicPageRequestSnapshot,
  publicPageRequestDates,
  summarizePublicPageRequests,
} from "@/lib/admin/public-page-request-snapshot"

const storage = vi.hoisted(() => ({ read: vi.fn(), save: vi.fn() }))
vi.mock("@/lib/repositories/public-page-request-snapshot", () => ({
  readPublicPageRequestSnapshot: storage.read,
  savePublicPageRequestSnapshot: storage.save,
}))

const now = new Date("2026-11-09T02:00:00.000Z")

describe("public page request metrics", () => {
  it("keeps KST day boundaries and fills empty days without converting requests into visitors", () => {
    const result = parsePublicPageRequests({
      data: [
        { timestamp: "2026-11-05T15:00:00.000Z", vercel_request_count_sum: 63 },
        { timestamp: "2026-11-08T15:00:00.000Z", vercel_request_count_sum: 45 },
      ],
      summary: [{ vercel_request_count_sum: 108 }],
    }, 7, now)
    expect(result.daily.slice(-4)).toEqual([
      { date: "2026-11-06", requests: 63 },
      { date: "2026-11-07", requests: 0 },
      { date: "2026-11-08", requests: 0 },
      { date: "2026-11-09", requests: 45 },
    ])
    expect(result.today).toBe(45)
    expect(result.total).toBe(108)
  })

  it("rejects incomplete or duplicated buckets instead of reporting them as zero", () => {
    expect(() => parsePublicPageRequests({
      data: [{ timestamp: "2026-11-05T15:00:00.000Z", vercel_request_count_sum: 5 }],
      summary: [{ vercel_request_count_sum: 6 }],
    }, 7, now)).toThrow("Incomplete")
    expect(() => parsePublicPageRequests({
      data: [
        { timestamp: "2026-11-05T15:00:00.000Z", vercel_request_count_sum: 0 },
        { timestamp: "2026-11-05T15:00:00.000Z", vercel_request_count_sum: 0 },
      ],
      summary: [{ vercel_request_count_sum: 0 }],
    }, 7, now)).toThrow("Unexpected")
  })

  it("rejects an unknown total rather than presenting an empty result as zero", () => {
    expect(() => parsePublicPageRequests({ data: [], summary: [] }, 7, now)).toThrow()
  })

  it("combines separate periods and rejects overlapping day buckets", () => {
    const first = { data: [{ timestamp: "2026-11-05T15:00:00.000Z", vercel_request_count_sum: 5 }], summary: [{ vercel_request_count_sum: 5 }] }
    const second = { data: [{ timestamp: "2026-11-08T15:00:00.000Z", vercel_request_count_sum: 8 }], summary: [{ vercel_request_count_sum: 8 }] }
    expect(mergePublicPageRequestChunks([first, second], 7, now).total).toBe(13)
    expect(() => mergePublicPageRequestChunks([first, first], 7, now)).toThrow("Unexpected")
  })
})

describe("hourly public page request snapshot", () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.stubEnv("VERCEL_TRAFFIC_TOKEN", "test-token")
    storage.read.mockResolvedValue(null)
    storage.save.mockResolvedValue(true)
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  function fixture(asOf: Date) {
    return summarizePublicPageRequests(
      publicPageRequestDates(30, asOf).map((date) => ({ date, requests: 10 })),
      asOf.toISOString()
    )
  }

  function mockObservability() {
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const { startTime, endTime } = JSON.parse(init.body as string)
      const timestamps: string[] = []
      for (let time = Date.parse(startTime); time < Date.parse(endTime); time += 86_400_000) {
        timestamps.push(new Date(time).toISOString())
      }
      return Response.json({
        data: timestamps.map((timestamp) => ({ timestamp, vercel_request_count_sum: 5 })),
        summary: [{ vercel_request_count_sum: timestamps.length * 5 }],
      })
    })
    vi.stubGlobal("fetch", fetchMock)
    return fetchMock
  }

  it("backfills 30 contiguous KST days in five bounded requests on the first run", async () => {
    const fetchMock = mockObservability()
    await expect(refreshPublicPageRequests(now)).resolves.toEqual({
      status: "updated",
      generatedAt: now.toISOString(),
    })
    expect(fetchMock).toHaveBeenCalledTimes(5)
    expect(storage.save).toHaveBeenCalledWith(expect.objectContaining({
      total: 150,
      today: 5,
      daily: publicPageRequestDates(30, now).map((date) => ({ date, requests: 5 })),
    }), false)
  })

  it("preserves historical days and fills a missed day across KST midnight", async () => {
    const fetchMock = mockObservability()
    const previous = fixture(new Date("2026-11-06T14:00:00.000Z"))
    storage.read.mockResolvedValue(previous)

    await refreshPublicPageRequests(now)

    expect(fetchMock).toHaveBeenCalledOnce()
    const request = JSON.parse(fetchMock.mock.calls[0][1].body as string)
    expect(request.startTime).toBe("2026-11-04T15:00:00.000Z")
    expect(storage.save).toHaveBeenCalledWith(expect.objectContaining({
      rangeDays: 30,
      total: 275,
      daily: [...previous.daily.slice(3, -2), ...publicPageRequestDates(5, now).map((date) => ({ date, requests: 5 }))],
    }), true)
  })

  it("leaves the last successful snapshot readable if a refresh fails", async () => {
    const previous = fixture(new Date("2026-11-09T01:00:00.000Z"))
    storage.read.mockResolvedValue(previous)
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 503 }))
    vi.stubGlobal("fetch", fetchMock)

    await expect(refreshPublicPageRequests(now)).rejects.toThrow("HTTP 503")
    expect(storage.save).not.toHaveBeenCalled()
    await expect(getPublicPageRequests(7)).resolves.toMatchObject({
      generatedAt: previous.generatedAt,
      total: 70,
      today: 10,
      daily: previous.daily.slice(-7),
    })
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it("skips a repeat run in the same hour and reads other ranges locally", async () => {
    const fetchMock = mockObservability()
    storage.read.mockResolvedValue(fixture(now))

    await expect(refreshPublicPageRequests(new Date(now.getTime() + 30_000))).resolves.toMatchObject({ status: "already_current" })
    await expect(getPublicPageRequests(14)).resolves.toMatchObject({ total: 140, rangeDays: 14 })
    await expect(getPublicPageRequests(90)).resolves.toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(storage.save).not.toHaveBeenCalled()
  })

  it("rejects malformed stored dates instead of displaying a partial snapshot", () => {
    const snapshot = fixture(now)
    snapshot.daily[0].date = snapshot.daily[1].date
    expect(parsePublicPageRequestSnapshot(snapshot.generatedAt, snapshot.daily)).toBeNull()
  })
})
