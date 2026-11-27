import "server-only"

import {
  PUBLIC_PAGE_REQUEST_SNAPSHOT_DAYS,
  parsePublicPageRequestSnapshot,
  publicPageRequestDateKey,
  publicPageRequestDates,
  selectPublicPageRequestRange,
  summarizePublicPageRequests,
  type PublicPageRequests,
} from "@/lib/admin/public-page-request-snapshot"
import {
  readPublicPageRequestSnapshot,
  savePublicPageRequestSnapshot,
} from "@/lib/repositories/public-page-request-snapshot"
import type { VisitorStatsRangeDays } from "@/lib/admin-visitor-stats"

const TEAM_ID = "team_W39YZVJ5OewACs3sFThsXOEv"
const PROJECT_ID = "prj_iZkSESk178bnLeCUF5MAfu1dPAvs"
const DAY_MS = 86_400_000

// HTML 응답만 센다. 클라이언트 탐색, 브라우저 캐시, 미확인 봇 등으로 사람 수와 다르다.
// 토큰과 원본 요청/IP/URL은 응답·로그·브라우저에 내보내지 않는다.
export const PUBLIC_PAGE_REQUEST_FILTER = [
  "request_hostname eq 'classin.co.kr'",
  "request_method eq 'GET'",
  "is_prefetch_request eq ''",
  "bot_verified eq ''",
  "startswith(content_type, 'text/html')",
  "not startswith(request_path, '/admin')",
  "not startswith(request_path, '/api/')",
  "not startswith(request_path, '/_next/')",
  "not startswith(request_path, '/share')",
  "not startswith(request_path, '/account')",
  "not startswith(request_path, '/auth')",
  "not startswith(request_path, '/login')",
  "not startswith(request_path, '/signup')",
  "not startswith(request_path, '/forgot-password')",
  "not startswith(request_path, '/unsubscribe')",
  "not startswith(request_path, '/receipt')",
  "http_status ge 200",
  "http_status lt 400",
].join(" and ")

type ObservabilityResponse = {
  data?: unknown
  summary?: unknown
}

export function mergePublicPageRequestChunks(
  results: ObservabilityResponse[],
  rangeDays: number,
  now: Date
): PublicPageRequests {
  const rows = results.flatMap((result) => result.data as unknown[])
  const total = results.reduce((sum, result) => sum + ((result.summary as Array<Record<string, number>>)[0].vercel_request_count_sum), 0)
  return parsePublicPageRequests({ data: rows, summary: [{ vercel_request_count_sum: total }] }, rangeDays, now)
}

export function parsePublicPageRequests(
  response: ObservabilityResponse,
  rangeDays: number,
  now: Date
): PublicPageRequests {
  if (!Array.isArray(response.data) || !Array.isArray(response.summary) || response.summary.length !== 1) {
    throw new Error("Invalid request metrics response")
  }
  const total = (response.summary[0] as Record<string, unknown>)?.vercel_request_count_sum
  if (typeof total !== "number" || !Number.isSafeInteger(total) || total < 0) {
    throw new Error("Invalid request metrics total")
  }
  const byDate = new Map(publicPageRequestDates(rangeDays, now).map((date) => [date, 0]))
  const seenDates = new Set<string>()
  for (const item of response.data) {
    if (!item || typeof item !== "object") throw new Error("Invalid request metrics row")
    const row = item as Record<string, unknown>
    const timestamp = typeof row.timestamp === "string" ? Date.parse(row.timestamp) : NaN
    const value = row.vercel_request_count_sum
    if (!Number.isFinite(timestamp) || typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
      throw new Error("Invalid request metrics row")
    }
    const date = publicPageRequestDateKey(timestamp)
    if (!byDate.has(date) || seenDates.has(date)) throw new Error("Unexpected request metrics bucket")
    seenDates.add(date)
    byDate.set(date, value)
  }
  const daily = Array.from(byDate, ([date, requests]) => ({ date, requests }))
  const stats = summarizePublicPageRequests(daily, now.toISOString())
  if (stats.total !== total) {
    throw new Error("Incomplete request metrics response")
  }
  return stats
}

async function fetchPublicPageRequests(rangeDays: number, now: Date): Promise<PublicPageRequests> {
  const token = process.env.VERCEL_TRAFFIC_TOKEN
  if (!token) throw new Error("Request metrics token is missing")
  const [firstDate] = publicPageRequestDates(rangeDays, now)
  const start = Date.parse(`${firstDate}T00:00:00+09:00`)
  // 긴 단일 조회는 Vercel 자체 25초 제한에 걸린다. KST 경계에서 7일씩 나눠 병렬 조회한다.
  const chunks = Array.from({ length: Math.ceil(rangeDays / 7) }, (_, index) => {
    const from = start + index * 7 * DAY_MS
    const to = Math.min(from + 7 * DAY_MS, now.getTime())
    return { from, to }
  })
  const results = await Promise.all(chunks.map(async ({ from, to }) => {
    const response = await fetch(`https://api.vercel.com/v2/observability/query?teamId=${TEAM_ID}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        metric: "vercel.request.count",
        scope: { type: "project", ownerId: TEAM_ID, projectIds: [PROJECT_ID] },
        aggregation: "sum",
        granularity: { days: 1 },
        bucketTimezone: "Asia/Seoul",
        startTime: new Date(from).toISOString(),
        endTime: new Date(to).toISOString(),
        filter: PUBLIC_PAGE_REQUEST_FILTER,
        limit: 7,
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(32_000),
    })
    if (!response.ok) throw new Error(`Request metrics HTTP ${response.status}`)
    const payload = await response.json() as ObservabilityResponse
    // 각 부분의 합계와 기간도 검증한다. 누락·중복된 부분을 합쳐 완전한 30일로 표시하지 않는다.
    const part = parsePublicPageRequests(payload, rangeDays, now)
    if (part.daily.some((day) => {
      const timestamp = Date.parse(`${day.date}T00:00:00+09:00`)
      return day.requests > 0 && (timestamp < from || timestamp >= to)
    })) throw new Error("Unexpected request metrics interval")
    return payload
  }))
  return mergePublicPageRequestChunks(results, rangeDays, now)
}

export async function getPublicPageRequests(range: VisitorStatsRangeDays): Promise<PublicPageRequests | null> {
  if (range === 90) return null

  try {
    const snapshot = await readPublicPageRequestSnapshot()
    return snapshot ? selectPublicPageRequestRange(snapshot, range) : null
  } catch (error) {
    console.error("[public-page-requests] Read unavailable:", error instanceof Error ? error.message : "Error")
    return null
  }
}

export async function refreshPublicPageRequests(now = new Date()) {
  const previous = await readPublicPageRequestSnapshot()
  const hourMs = 3_600_000
  if (previous && Math.floor(Date.parse(previous.generatedAt) / hourMs) >= Math.floor(now.getTime() / hourMs)) {
    return { status: "already_current", generatedAt: previous.generatedAt } as const
  }

  const dates = publicPageRequestDates(PUBLIC_PAGE_REQUEST_SNAPSHOT_DAYS, now)
  const previousEnd = dates.indexOf(previous?.daily.at(-1)?.date ?? "")
  // 지난 성공 집계일과 그 전날부터 다시 조회한다. 중단 동안 비었던 날짜도 함께 채운다.
  const refreshDays = previousEnd < 0 ? dates.length : Math.min(dates.length, dates.length - previousEnd + 1)
  const recent = await fetchPublicPageRequests(refreshDays, now)
  const older = previous?.daily.filter((day) => day.date >= dates[0] && day.date < recent.daily[0].date) ?? []
  const snapshot = parsePublicPageRequestSnapshot(recent.generatedAt, [...older, ...recent.daily])
  if (!snapshot) throw new Error("Traffic snapshot refresh is incomplete")

  const saved = await savePublicPageRequestSnapshot(snapshot, previous !== null)
  return saved
    ? { status: "updated", generatedAt: snapshot.generatedAt } as const
    : { status: "superseded" } as const
}
