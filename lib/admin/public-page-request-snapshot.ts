export const PUBLIC_PAGE_REQUEST_SNAPSHOT_DAYS = 30

export type PublicPageRequestRange = 7 | 14 | 30

export interface PublicPageRequests {
  rangeDays: number
  timezone: "Asia/Seoul"
  generatedAt: string
  total: number
  today: number
  daily: Array<{ date: string; requests: number }>
}

const DAY_MS = 86_400_000
const KST_OFFSET_MS = 9 * 3_600_000

export function publicPageRequestDateKey(time: number) {
  return new Date(time + KST_OFFSET_MS).toISOString().slice(0, 10)
}

export function publicPageRequestDates(days: number, asOf: Date) {
  const midnightKst = Date.parse(`${publicPageRequestDateKey(asOf.getTime())}T00:00:00+09:00`)
  return Array.from({ length: days }, (_, index) =>
    publicPageRequestDateKey(midnightKst - (days - 1 - index) * DAY_MS)
  )
}

export function summarizePublicPageRequests(daily: PublicPageRequests["daily"], generatedAt: string): PublicPageRequests {
  return {
    rangeDays: daily.length,
    timezone: "Asia/Seoul",
    generatedAt,
    total: daily.reduce((sum, day) => sum + day.requests, 0),
    today: daily.at(-1)?.requests ?? 0,
    daily,
  }
}

export function parsePublicPageRequestSnapshot(generatedAt: unknown, daily: unknown): PublicPageRequests | null {
  if (typeof generatedAt !== "string" || !Array.isArray(daily) || daily.length !== PUBLIC_PAGE_REQUEST_SNAPSHOT_DAYS) return null
  const asOf = new Date(generatedAt)
  if (!Number.isFinite(asOf.getTime())) return null

  const dates = publicPageRequestDates(PUBLIC_PAGE_REQUEST_SNAPSHOT_DAYS, asOf)
  const parsed: PublicPageRequests["daily"] = []
  for (const [index, date] of dates.entries()) {
    const day = daily[index]
    if (!day || day.date !== date || !Number.isSafeInteger(day.requests) || day.requests < 0) return null
    parsed.push({ date, requests: day.requests })
  }

  const snapshot = summarizePublicPageRequests(parsed, asOf.toISOString())
  return Number.isSafeInteger(snapshot.total) ? snapshot : null
}

export function selectPublicPageRequestRange(snapshot: PublicPageRequests, range: PublicPageRequestRange) {
  return snapshot.rangeDays === range
    ? snapshot
    : summarizePublicPageRequests(snapshot.daily.slice(-range), snapshot.generatedAt)
}

const collectedAtFormatter = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul",
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
})

export function formatPublicPageRequestsCollectedAt(generatedAt: string) {
  return collectedAtFormatter.format(new Date(generatedAt)) + " KST"
}
