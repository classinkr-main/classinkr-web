"use client"

import dynamic from "next/dynamic"
import { useEffect, useState } from "react"
import {
  ArrowDownRight,
  ArrowUpRight,
  BarChart2,
  CheckCircle2,
  ChevronRight,
  FileText,
  Link2,
  Mail,
  Minus,
  Users,
} from "lucide-react"
import AdminTabs from "@/components/admin/AdminTabs"
import TrafficDashboard from "@/components/admin/traffic/TrafficDashboard"
import { StatTile } from "@/components/admin/viz"
import { adminFetchJson, adminFetchJsonCached } from "@/lib/admin-client"
import { useUrlState } from "@/lib/use-url-state"
import type { LeadRecord } from "@/lib/db"
import type { BlogPost } from "@/lib/blog-types"
import type { Subscriber } from "@/lib/marketing-types"
import {
  formatPublicPageRequestsCollectedAt,
  parsePublicPageRequestSnapshot,
  selectPublicPageRequestRange,
  type PublicPageRequests,
} from "@/lib/admin/public-page-request-snapshot"

type AnalyticsTab = "visitors" | "leads" | "sources" | "content"

// /api/admin/subscribers?scope=analytics 응답 행 — 이 화면은 구독자에서
// 추세(createdAt)·활성 수(status)·소스 롤업(source)만 계산하므로 그 세 필드만 받는다.
// 같은 조회의 투영이라 롤업 수치는 전체 응답과 동일하다.
type AnalyticsSubscriberRow = Pick<Subscriber, "createdAt" | "status" | "source">

// Analytics = 홈페이지 방문자 → 리드·소스·콘텐츠 분석. 트래픽은 nav에서 내려가 이 화면이 유일한 입구라
// '방문자' 탭이 방문자/트래픽의 유일한 화면이다 — /admin/traffic·⌘K '방문자·트래픽'도 이 탭으로 온다(2026-11-03).
// 행사 퍼널·이메일 캠페인 성과는 /admin/campaigns 에 단일화(근거: admin-ia-redesign-2026-06-29 §2-🟠4).
const ANALYTICS_TABS: Array<{ key: AnalyticsTab; label: string }> = [
  { key: "visitors", label: "방문자" },
  { key: "leads", label: "리드" },
  { key: "sources", label: "소스" },
  { key: "content", label: "콘텐츠" },
]

async function fetchJson<T>(url: string): Promise<T | null> {
  try {
    return await adminFetchJsonCached<T>(url, undefined, { ttlMs: 60_000 })
  } catch {
    return null
  }
}

function safeDate(value?: string) {
  if (!value) return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

function formatDateTime(value?: string) {
  const date = safeDate(value)
  if (!date) return "시간 정보 없음"
  return new Intl.DateTimeFormat("ko-KR", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date)
}

function shiftDays(date: Date, days: number) {
  const next = new Date(date)
  next.setDate(next.getDate() + days)
  return next
}

function startOfDay(date: Date) {
  const next = new Date(date)
  next.setHours(0, 0, 0, 0)
  return next
}

function getDayWindow(range: number) {
  const today = startOfDay(new Date())
  const start = shiftDays(today, -(range - 1))
  const previousStart = shiftDays(start, -range)
  return { today, start, previousStart }
}

function getLastNDays(n: number) {
  return Array.from({ length: n }, (_, i) => {
    const date = shiftDays(startOfDay(new Date()), -(n - 1 - i))
    return {
      key: date.toISOString().slice(0, 10),
      label: new Intl.DateTimeFormat("ko-KR", { month: "numeric", day: "numeric" })
        .format(date)
        .replace(". ", "/")
        .replace(".", ""),
    }
  })
}

function countInPeriod(values: string[], start: Date, endExclusive: Date) {
  return values.filter((value) => {
    const date = safeDate(value)
    return !!date && date >= start && date < endExclusive
  }).length
}

function getTrend(current: number, previous: number) {
  return current - previous
}

function trendTone(value: number) {
  if (value > 0) return "text-[#084734] bg-[#ECFDF5]"
  if (value < 0) return "text-[#B85C33] bg-[#FEF3EE]"
  return "text-[#1a1a1a]/40 bg-[#f0f0ec]"
}

function TrendBadge({ value }: { value: number }) {
  return (
    <span className={`inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[11px] font-medium ${trendTone(value)}`}>
      {value === 0 ? <Minus className="w-3 h-3" /> : value > 0 ? <ArrowUpRight className="w-3 h-3" /> : <ArrowDownRight className="w-3 h-3" />}
      {Math.abs(value)}
    </span>
  )
}

function Panel({
  title,
  description,
  action,
  children,
}: {
  title: string
  description?: string
  action?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <section className="overflow-hidden rounded-2xl border border-[#e8e8e4] bg-white">
      <div className="flex flex-col gap-3 border-b border-[#e8e8e4] px-4 py-4 sm:flex-row sm:items-start sm:justify-between sm:px-6">
        <div>
          <h2 className="text-[14px] font-semibold text-[#111110]">{title}</h2>
          {description && <p className="mt-0.5 text-[11px] text-[#1a1a1a]/40">{description}</p>}
        </div>
        {action}
      </div>
      <div className="p-4 sm:p-6">{children}</div>
    </section>
  )
}

function InsightCard({
  eyebrow,
  title,
  description,
  tone = "neutral",
}: {
  eyebrow: string
  title: string
  description: string
  tone?: "neutral" | "success" | "warning" | "danger" | "info"
}) {
  const toneClasses: Record<NonNullable<typeof tone>, string> = {
    neutral: "bg-[#fafaf8] border-[#e8e8e4]",
    success: "bg-[#ECFDF5]/70 border-[#BDEFD8]",
    warning: "bg-[#FBF1E0]/70 border-[#ECD29C]",
    danger: "bg-[#FEF3EE]/70 border-[#F6D5C5]",
    info: "bg-[#ECFDF5]/70 border-[#D1FAE5]",
  }

  return (
    <div className={`rounded-2xl border px-4 py-4 ${toneClasses[tone]}`}>
      <p className="text-[10px] font-medium uppercase tracking-[0.2em] text-[#1a1a1a]/35">{eyebrow}</p>
      <p className="mt-2 text-[14px] font-semibold tracking-[-0.01em] text-[#111110]">{title}</p>
      <p className="mt-1.5 text-[12px] leading-relaxed text-[#1a1a1a]/45">{description}</p>
    </div>
  )
}

function EmptyState({
  title,
  description,
  action,
}: {
  title: string
  description: string
  action?: React.ReactNode
}) {
  return (
    <div className="rounded-2xl border border-dashed border-[#e8e8e4] bg-[#fafaf8] px-5 py-12 text-center">
      <p className="text-[14px] font-medium text-[#111110]">{title}</p>
      <p className="mx-auto mt-1 max-w-md text-[12px] leading-relaxed text-[#1a1a1a]/40">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}

function TableEmpty({ message }: { message: string }) {
  return <p className="py-8 text-center text-[12px] text-[#1a1a1a]/30">{message}</p>
}

const SOURCE_LABEL: Record<string, string> = {
  demo_modal: "데모 신청",
  contact_page: "문의",
  newsletter: "뉴스레터",
  meta_lead_ads: "Meta 리드",
  manual: "수동 등록",
}

const STATUS_LABEL: Record<string, string> = {
  new: "신규",
  contacted: "연락중",
  converted: "전환",
  closed: "종료",
}

const BLOG_STATUS_LABEL: Record<string, string> = {
  draft: "초안",
  published: "공개",
  archived: "보관",
}

const BLOG_STATUS_COLOR: Record<string, string> = {
  draft: "bg-[#FBF1E0] text-[#7A520F]",
  published: "bg-[#ECFDF5] text-[#084734]",
  archived: "bg-[#f0f0ec] text-[#1a1a1a]/40",
}

const CHART_COLORS = ["#111110", "#084734", "#065c41", "#B85C33", "#84827a"]

function ChartSkeleton({ className = "h-[220px]" }: { className?: string }) {
  return <div className={`${className} rounded-xl bg-[#f0f0ec]`} />
}

const LeadTrendChart = dynamic(
  () => import("@/components/admin/analytics/AnalyticsCharts").then((m) => m.LeadTrendChart),
  { ssr: false, loading: () => <ChartSkeleton /> }
)
const DistributionPieChart = dynamic(
  () => import("@/components/admin/analytics/AnalyticsCharts").then((m) => m.DistributionPieChart),
  { ssr: false, loading: () => <ChartSkeleton className="h-[180px] w-[180px]" /> }
)
const SourceLeadBarChart = dynamic(
  () => import("@/components/admin/analytics/AnalyticsCharts").then((m) => m.SourceLeadBarChart),
  { ssr: false, loading: () => <ChartSkeleton className="h-[260px]" /> }
)
const CategoryBarChart = dynamic(
  () => import("@/components/admin/analytics/AnalyticsCharts").then((m) => m.CategoryBarChart),
  { ssr: false, loading: () => <ChartSkeleton className="h-[240px]" /> }
)

export default function AnalyticsClient({ initialPageRequests }: { initialPageRequests: PublicPageRequests | null }) {
  const [tabParam, setTabParam] = useUrlState("tab", "visitors")
  const [range, setRange] = useState<7 | 14 | 30>(30)
  const [loading, setLoading] = useState(true)
  // 실패한 데이터 축("리드·구독자" 등) — null이면 전부 정상 수신(2026-08-18, 실패≠빈상태).
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [leads, setLeads] = useState<LeadRecord[]>([])
  const [subscribers, setSubscribers] = useState<AnalyticsSubscriberRow[]>([])
  const [posts, setPosts] = useState<BlogPost[]>([])
  // 상단 방문자 타일 — 방문자 탭의 대시보드와 같은 URL이라 adminFetchJsonCached 가 요청을 합친다.
  const [visitorSummary, setVisitorSummary] = useState<{
    range: number
    totals: { visitors: number; homeVisitors: number } | null
  } | null>(null)
  const [refreshedPageRequests, setRefreshedPageRequests] = useState<PublicPageRequests | null>(null)
  const activeTab: AnalyticsTab = ANALYTICS_TABS.some((tab) => tab.key === tabParam)
    ? (tabParam as AnalyticsTab)
    : "visitors"

  useEffect(() => {
    let cancelled = false

    const load = async () => {
      setLoading(true)

      const [leadData, subscriberData, blogData] = await Promise.all([
        // Analytics는 리드의 source/status/timestamp만 소비 — 대시보드 스코프로 좁혀
        // select * 대신 필요한 컬럼만 받는다(과다 페치 제거, 응답 형태는 동일).
        fetchJson<{ leads: LeadRecord[] }>("/api/admin/leads?scope=dashboard"),
        // 구독자도 롤업에 쓰는 필드만 받는다(scope=analytics — 생성일·상태·소스).
        fetchJson<{ subscribers: AnalyticsSubscriberRow[] }>("/api/admin/subscribers?scope=analytics"),
        fetchJson<{ posts: BlogPost[] }>("/api/admin/blog"),
      ])

      if (cancelled) return

      setLeads(leadData?.leads ?? [])
      setSubscribers(subscriberData?.subscribers ?? [])
      setPosts(blogData?.posts ?? [])
      // fetchJson은 실패를 null로 돌려준다 — 그대로 두면 인증 만료·서버 오류가 "데이터 없음"
      // 빈 상태로 위장된다. 실패한 축을 배너로 알린다(2026-08-18, 실패≠빈상태).
      const failedSources = [
        leadData ? null : "리드",
        subscriberData ? null : "구독자",
        blogData ? null : "콘텐츠",
      ].filter((v): v is string => v !== null)
      setLoadError(failedSources.length > 0 ? failedSources.join("·") : null)
      setLoading(false)
    }

    load().finally(() => {
      if (!cancelled) setLoading(false)
    })

    return () => {
      cancelled = true
    }
  }, [reloadKey])

  useEffect(() => {
    let cancelled = false
    void fetchJson<{ visitorStats?: { totals: { visitors: number; homeVisitors: number } } }>(
      `/api/admin/traffic-summary?range=${range}`
    ).then((data) => {
      if (!cancelled) setVisitorSummary({ range, totals: data?.visitorStats?.totals ?? null })
    })
    return () => {
      cancelled = true
    }
  }, [range, reloadKey])
  useEffect(() => {
    let inFlight: AbortController | null = null
    async function refreshPageRequests() {
      if (document.visibilityState !== "visible" || inFlight) return
      const controller = new AbortController()
      inFlight = controller
      try {
        const data = await adminFetchJson<PublicPageRequests>("/api/admin/public-page-requests?range=30", {
          cache: "no-store",
          signal: controller.signal,
          adminTimeoutMs: 5_000,
        })
        const next = parsePublicPageRequestSnapshot(data?.generatedAt, data?.daily)
        if (next && !controller.signal.aborted) {
          setRefreshedPageRequests((current) => !current || next.generatedAt > current.generatedAt ? next : current)
        }
      } catch {
        // 마지막 성공 집계와 그 시각을 유지한다.
      } finally {
        inFlight = null
      }
    }

    if (!initialPageRequests) void refreshPageRequests()
    const timer = window.setInterval(refreshPageRequests, 5 * 60_000)
    document.addEventListener("visibilitychange", refreshPageRequests)
    return () => {
      inFlight?.abort()
      window.clearInterval(timer)
      document.removeEventListener("visibilitychange", refreshPageRequests)
    }
  }, [initialPageRequests])

  const visitorTotals = visitorSummary?.range === range ? visitorSummary.totals : null
  const pageRequestSnapshot = refreshedPageRequests && (
    !initialPageRequests || refreshedPageRequests.generatedAt > initialPageRequests.generatedAt
  ) ? refreshedPageRequests : initialPageRequests
  const publicPageRequests = pageRequestSnapshot ? selectPublicPageRequestRange(pageRequestSnapshot, range) : null

  const { today, start, previousStart } = getDayWindow(range)
  const nextDay = shiftDays(today, 1)

  const leadTimestamps = leads.map((lead) => lead.timestamp)
  const currentLeadCount = countInPeriod(leadTimestamps, start, nextDay)
  const previousLeadCount = countInPeriod(leadTimestamps, previousStart, start)
  const leadTrend = getTrend(currentLeadCount, previousLeadCount)

  const currentSubscriberCount = countInPeriod(
    subscribers.map((subscriber) => subscriber.createdAt),
    start,
    nextDay
  )
  const previousSubscriberCount = countInPeriod(
    subscribers.map((subscriber) => subscriber.createdAt),
    previousStart,
    start
  )
  const subscriberTrend = getTrend(currentSubscriberCount, previousSubscriberCount)

  const publishedPosts = posts.filter((post) => post.status === "published" && !post.deletedAt)
  const draftPosts = posts.filter((post) => post.status === "draft" && !post.deletedAt)
  const featuredPosts = posts.filter((post) => post.featured && !post.deletedAt)
  const activeSubscribers = subscribers.filter((subscriber) => subscriber.status === "active")
  const convertedLeads = leads.filter((lead) => lead.status === "converted")
  const newLeads = leads.filter((lead) => lead.status === "new").length
  const conversionRate = leads.length > 0 ? Math.round((convertedLeads.length / leads.length) * 100) : 0

  const daySeries = getLastNDays(range)
  const leadsByDay = daySeries.map((day) => ({
    label: day.label,
    count: leads.filter((lead) => lead.timestamp.slice(0, 10) === day.key).length,
  }))

  const statusData = Object.entries(
    leads.reduce<Record<string, number>>((acc, lead) => {
      acc[lead.status] = (acc[lead.status] ?? 0) + 1
      return acc
    }, {})
  ).map(([status, value]) => ({
    name: STATUS_LABEL[status] ?? status,
    value,
  }))

  const sourceRows = Array.from(
    new Set([
      ...leads.map((lead) => lead.source),
      ...subscribers.map((subscriber) => subscriber.source),
    ])
  )
    .map((source) => {
      const sourceLeads = leads.filter((lead) => lead.source === source)
      const sourceSubscribers = subscribers.filter((subscriber) => subscriber.source === source)
      const sourceConverted = sourceLeads.filter((lead) => lead.status === "converted").length
      return {
        source,
        label: SOURCE_LABEL[source] ?? source,
        leadCount: sourceLeads.length,
        convertedCount: sourceConverted,
        conversionRate: sourceLeads.length > 0 ? Math.round((sourceConverted / sourceLeads.length) * 100) : 0,
        subscriberCount: sourceSubscribers.length,
      }
    })
    .sort((a, b) => b.leadCount - a.leadCount || b.subscriberCount - a.subscriberCount)

  const dominantSource = sourceRows[0]

  const contentRows = [...posts]
    .filter((post) => !post.deletedAt)
    .sort((a, b) => {
      const aDate = safeDate(a.updatedAt ?? a.publishedAt ?? a.date)?.getTime() ?? 0
      const bDate = safeDate(b.updatedAt ?? b.publishedAt ?? b.date)?.getTime() ?? 0
      return bDate - aDate
    })
    .slice(0, 6)

  const categoryData = Object.entries(
    publishedPosts.reduce<Record<string, number>>((acc, post) => {
      acc[post.category] = (acc[post.category] ?? 0) + 1
      return acc
    }, {})
  )
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 6)

  const leadInsight =
    leads.length === 0
      ? "아직 리드 데이터가 없어 CRM과 Analytics가 모두 가벼운 상태입니다."
      : dominantSource
        ? `${SOURCE_LABEL[dominantSource.source] ?? dominantSource.source} 경로가 현재 가장 큰 유입원이며, 전체 전환율은 ${conversionRate}%입니다.`
        : `최근 ${range}일 리드는 ${currentLeadCount}건이며 전환 리드는 ${convertedLeads.length}건입니다.`

  return (
    <div className="px-4 pt-8 pb-16 sm:px-6 sm:pt-10 sm:pb-20 lg:px-8">
      <div className="mb-8 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <p className="mb-1 text-[11px] font-medium uppercase tracking-widest text-[#1a1a1a]/30">Admin</p>
          <h1 className="text-2xl font-bold tracking-[-0.02em] text-[#111110]">Analytics</h1>
          <p className="mt-2 max-w-2xl text-[13px] text-[#1a1a1a]/45">
            홈페이지 방문자부터 리드·소스·콘텐츠까지
          </p>
        </div>
        <div className="grid w-full grid-cols-3 gap-1 rounded-lg bg-[#f0f0ec] p-1 sm:w-auto sm:grid-cols-3">
          {([7, 14, 30] as const).map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={range === value}
              onClick={() => setRange(value)}
              className={`rounded-md px-2.5 py-2 text-[12px] font-medium transition-colors whitespace-nowrap sm:px-3 sm:py-1.5 ${
                range === value ? "bg-white text-[#111110] shadow-sm" : "text-[#1a1a1a]/50"
              }`}
            >
              {value}일
            </button>
          ))}
        </div>
      </div>

      {loadError && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#F2B8B8] bg-[#FCE9E9] px-3 py-2 text-[13px] text-[#B43E3E]">
          <span>{loadError} 데이터를 불러오지 못했습니다 — 아래 수치는 실제보다 적게 보일 수 있습니다.</span>
          <button
            type="button"
            onClick={() => setReloadKey((key) => key + 1)}
            className="rounded-md border border-[#F2B8B8] bg-white px-2 py-0.5 text-[12px] font-semibold text-[#B43E3E] transition-colors hover:bg-[#FCE9E9]"
          >
            다시 시도
          </button>
        </div>
      )}

      {/* 방문자 → 리드 → 전환 → 구독 순서. 공개 콘텐츠 수는 콘텐츠 탭 타일에 이미 있다. */}
      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile
          icon={<BarChart2 className="w-4 h-4" />}
          label="홈페이지 트래픽"
          value={publicPageRequests ? `${publicPageRequests.total.toLocaleString("ko-KR")}회` : "확인 필요"}
          hint={publicPageRequests ? (
            <>
              <span className="block">{range}일 페이지 요청 · 동의 방문 {visitorTotals?.visitors.toLocaleString("ko-KR") ?? "—"}명</span>
              <span className="block text-fg-muted">
                마지막 집계 <time dateTime={publicPageRequests.generatedAt}>{formatPublicPageRequestsCollectedAt(publicPageRequests.generatedAt)}</time>
              </span>
            </>
          ) : "저장된 페이지 요청 집계를 확인할 수 없습니다"}
        />
        <StatTile
          icon={<Users className="w-4 h-4" />}
          label="최근 리드"
          value={loading ? "..." : currentLeadCount}
          hint={`${range}일 기준`}
          trend={loading ? undefined : leadTrend}
        />
        <StatTile
          icon={<CheckCircle2 className="w-4 h-4" />}
          label="전환율"
          value={loading ? "..." : `${conversionRate}%`}
          hint={`전환 ${convertedLeads.length}건`}
        />
        <StatTile
          icon={<Mail className="w-4 h-4" />}
          label="활성 구독자"
          value={loading ? "..." : activeSubscribers.length}
          hint={`최근 ${range}일 +${currentSubscriberCount}`}
          trend={loading ? undefined : subscriberTrend}
        />
      </div>

      {/* Top source/Action/Conversion 인사이트 트리오는 리드 탭 "이번 기간 해석" 패널 1곳으로 통합(중복 렌더 제거). */}
      <AdminTabs
        className="mb-6"
        label="Analytics 보기"
        items={ANALYTICS_TABS.map((tab) => ({ value: tab.key, label: tab.label }))}
        value={activeTab}
        onValueChange={setTabParam}
      />

      {activeTab !== "visitors" && <div className="mb-6">
        <a
          href="/admin/campaigns"
          className="flex items-center justify-between gap-3 rounded-2xl border border-[#D1FAE5] bg-[#ECFDF5] px-4 py-3.5 transition-colors hover:bg-[#DCFCE9] sm:px-5"
        >
          <div className="flex items-center gap-3">
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white text-[#084734]">
              <Mail className="h-4 w-4" />
            </span>
            <div>
              <p className="text-[13px] font-semibold text-[#084734]">
                행사 리드 → 딜 퍼널과 이메일 발송 성과를 한 화면에 모았습니다.
              </p>
            </div>
          </div>
          <span className="flex shrink-0 items-center gap-1 text-[12px] font-medium text-[#084734]">
            캠페인 열기
            <ChevronRight className="h-3.5 w-3.5" />
          </span>
        </a>
      </div>}

      {activeTab === "visitors" && <TrafficDashboard range={range} publicPageRequests={publicPageRequests} />}

      {activeTab === "leads" && (
        <div className="space-y-6">
          <Panel
            title="이번 기간 해석"
            description="숫자만 보지 않고 이번 기간의 흐름을 한 줄로 해석합니다."
            action={
              <a href="/admin/crm" className="flex items-center gap-1 text-[12px] text-[#1a1a1a]/40 transition-colors hover:text-[#111110]">
                CRM 열기
                <ChevronRight className="w-3 h-3" />
              </a>
            }
          >
            <div className="grid gap-3 lg:grid-cols-[1.4fr_1fr]">
              <div className="rounded-2xl border border-[#e8e8e4] bg-[#fafaf8] px-4 py-4">
                <p className="text-[10px] font-medium uppercase tracking-[0.2em] text-[#1a1a1a]/35">SUMMARY</p>
                <p className="mt-2 text-[14px] font-semibold tracking-[-0.01em] text-[#111110]">{leadInsight}</p>
                <p className="mt-1.5 text-[12px] text-[#1a1a1a]/40">
                  지난 기간 대비 리드는 {leadTrend >= 0 ? "증가" : "감소"}했고, 현재 가장 큰 유입원은 {dominantSource?.label ?? "없음"}입니다.
                </p>
              </div>
              <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-1">
                <InsightCard
                  eyebrow="Top source"
                  title={dominantSource?.label ?? "유입원 없음"}
                  description={`리드 ${dominantSource?.leadCount ?? 0}건 · 전환율 ${dominantSource?.conversionRate ?? 0}%`}
                  tone={dominantSource ? "info" : "neutral"}
                />
                <InsightCard
                  eyebrow="Action needed"
                  title={newLeads > 0 ? "신규 리드 후속 필요" : "즉시 처리할 리드 없음"}
                  description={newLeads > 0 ? `CRM에 ${newLeads}건이 대기 중입니다.` : "지금은 운영 알림과 일정만 확인하면 됩니다."}
                  tone={newLeads > 0 ? "warning" : "neutral"}
                />
                <InsightCard
                  eyebrow="Conversion"
                  title={`${conversionRate}%`}
                  description={`전환 리드 ${convertedLeads.length}건`}
                  tone={conversionRate >= 20 ? "success" : conversionRate >= 10 ? "warning" : "neutral"}
                />
              </div>
            </div>
          </Panel>

          <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1.6fr_1fr]">
            <Panel title="일별 리드 추이" description={`최근 ${range}일 기준 신규 리드 흐름입니다.`}>
              {loading ? (
                <div className="h-[220px] rounded-xl bg-[#f0f0ec]" />
              ) : leads.length === 0 ? (
                <EmptyState
                  title="아직 리드 데이터가 없습니다."
                  description="데모 신청이나 문의가 들어오면 이 그래프가 자동으로 채워집니다."
                  action={
                    <a
                      href="/admin/crm"
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#111110] px-3 py-2 text-[12px] font-medium text-white"
                    >
                      CRM 열기
                      <ChevronRight className="w-3 h-3" />
                    </a>
                  }
                />
              ) : (
                <LeadTrendChart data={leadsByDay} range={range} />
              )}
            </Panel>

            <Panel
              title="상태 분포"
              description={`전체 리드 ${leads.length}건 기준`}
              action={<TrendBadge value={leadTrend} />}
            >
              {loading ? (
                <div className="h-[220px] rounded-xl bg-[#f0f0ec]" />
              ) : statusData.length === 0 ? (
                <TableEmpty message="상태 분포를 계산할 리드가 없습니다." />
              ) : (
                <div className="flex items-center gap-6">
                  <DistributionPieChart data={statusData} colors={CHART_COLORS} />
                  <ul className="flex-1 space-y-2">
                    {statusData.map((item, index) => (
                      <li key={item.name} className="flex items-center gap-2 text-[12px]">
                        <span className="h-2.5 w-2.5 rounded-full" style={{ background: CHART_COLORS[index % CHART_COLORS.length] }} />
                        <span className="text-[#1a1a1a]/60">{item.name}</span>
                        <span className="ml-auto font-semibold text-[#111110]">{item.value}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </Panel>
          </div>

          <Panel
            title="소스별 리드 품질"
            description="유입량과 전환율을 같이 봅니다."
            action={<span className="text-[12px] text-[#1a1a1a]/40">전환율이 높은 소스를 먼저 관리하세요</span>}
          >
            {loading ? (
              <div className="h-[220px] rounded-xl bg-[#f0f0ec]" />
            ) : sourceRows.length === 0 ? (
              <TableEmpty message="소스별 리드 품질을 계산할 데이터가 없습니다." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[620px] text-[13px]">
                  <thead>
                    <tr className="border-b border-[#e8e8e4] bg-[#fafaf8]">
                      {["소스", "리드", "전환", "전환율", "구독자"].map((header) => (
                        <th key={header} className="px-4 py-3 text-left font-medium text-[#1a1a1a]/40">
                          {header}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {sourceRows.map((row) => (
                      <tr key={row.source} className="border-b border-[#e8e8e4] last:border-0">
                        <td className="px-4 py-3 font-medium text-[#111110]">{row.label}</td>
                        <td className="px-4 py-3">{row.leadCount}</td>
                        <td className="px-4 py-3">{row.convertedCount}</td>
                        <td className="px-4 py-3">
                          <span className="rounded-md bg-[#ECFDF5] px-2 py-0.5 text-[11px] font-medium text-[#084734]">
                            {row.conversionRate}%
                          </span>
                        </td>
                        <td className="px-4 py-3 text-[#1a1a1a]/55">{row.subscriberCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </div>
      )}

      {activeTab === "sources" && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1.4fr_1fr]">
            <Panel
              title="소스별 리드 규모"
              description="어느 유입 경로가 가장 큰지 빠르게 확인합니다."
              action={<TrendBadge value={dominantSource?.leadCount ?? 0} />}
            >
              {loading ? (
                <div className="h-[260px] rounded-xl bg-[#f0f0ec]" />
              ) : sourceRows.length === 0 ? (
                <TableEmpty message="아직 유입 소스를 비교할 데이터가 없습니다." />
              ) : (
                <SourceLeadBarChart data={sourceRows} />
              )}
            </Panel>

            <Panel title="핵심 포인트" description="이번 기간에 가장 먼저 볼 만한 해석입니다.">
              <div className="space-y-3">
                <div className="rounded-2xl border border-[#e8e8e4] bg-[#fafaf8] px-4 py-4">
                  <p className="text-[12px] font-medium text-[#111110]">가장 큰 유입원</p>
                  <p className="mt-1 text-[18px] font-bold tracking-[-0.02em] text-[#111110]">{dominantSource?.label ?? "없음"}</p>
                  <p className="mt-1 text-[12px] text-[#1a1a1a]/40">
                    리드 {dominantSource?.leadCount ?? 0}건 · 전환율 {dominantSource?.conversionRate ?? 0}%
                  </p>
                </div>
                <div className="rounded-2xl border border-[#e8e8e4] bg-[#fafaf8] px-4 py-4">
                  <p className="text-[12px] font-medium text-[#111110]">구독자 전환</p>
                  <p className="mt-1 text-[18px] font-bold tracking-[-0.02em] text-[#111110]">{activeSubscribers.length}명</p>
                  <p className="mt-1 text-[12px] text-[#1a1a1a]/40">현재 활성 구독자 기준입니다.</p>
                </div>
              </div>
            </Panel>
          </div>

          <Panel
            title="소스별 상세 비교"
            description="유입량, 전환, 구독자 축적을 표로 비교합니다."
            action={<span className="text-[12px] text-[#1a1a1a]/40">소스 품질은 전환율과 구독자 축적을 같이 봅니다</span>}
          >
            {sourceRows.length === 0 ? (
              <TableEmpty message="비교할 소스 데이터가 없습니다." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[700px] text-[13px]">
                  <thead>
                    <tr className="border-b border-[#e8e8e4] bg-[#fafaf8]">
                      {["소스", "리드 수", "전환 리드", "전환율", "구독자 수", "운영 해석"].map((header) => (
                        <th key={header} className="px-4 py-3 text-left font-medium text-[#1a1a1a]/40">
                          {header}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {sourceRows.map((row) => (
                      <tr key={row.source} className="border-b border-[#e8e8e4] last:border-0">
                        <td className="px-4 py-3 font-medium text-[#111110]">{row.label}</td>
                        <td className="px-4 py-3">{row.leadCount}</td>
                        <td className="px-4 py-3">{row.convertedCount}</td>
                        <td className="px-4 py-3">{row.conversionRate}%</td>
                        <td className="px-4 py-3">{row.subscriberCount}</td>
                        <td className="px-4 py-3 text-[#1a1a1a]/45">
                          {row.leadCount === 0
                            ? "아직 데이터 없음"
                            : row.conversionRate >= 30
                              ? "전환 품질이 높은 편"
                              : row.conversionRate >= 10
                                ? "유입은 있으나 후속 관리 여지 있음"
                                : "유입 대비 전환이 낮아 후속 점검 필요"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </div>
      )}

      {activeTab === "content" && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <StatTile icon={<FileText className="w-4 h-4" />} label="공개 글" value={publishedPosts.length} />
            <StatTile icon={<FileText className="w-4 h-4" />} label="초안" value={draftPosts.length} />
            <StatTile icon={<CheckCircle2 className="w-4 h-4" />} label="추천 글" value={featuredPosts.length} />
            <StatTile icon={<Link2 className="w-4 h-4" />} label="CTA 포함 글" value={posts.filter((post) => post.cta?.buttonHref).length} />
          </div>

          <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1.1fr_1.2fr]">
            <Panel
              title="카테고리 분포"
              description="공개된 콘텐츠가 어떤 주제에 몰려 있는지 봅니다."
              action={<span className="text-[12px] text-[#1a1a1a]/40">상위 카테고리부터 구조를 점검하세요</span>}
            >
              {loading ? (
                <div className="h-[240px] rounded-xl bg-[#f0f0ec]" />
              ) : categoryData.length === 0 ? (
                <TableEmpty message="분석할 공개 콘텐츠가 없습니다." />
              ) : (
                <CategoryBarChart data={categoryData} />
              )}
            </Panel>

            <Panel
              title="최근 업데이트 콘텐츠"
              description="최근 수정하거나 발행한 글을 우선적으로 확인합니다."
              action={
                <a href="/admin/blog" className="flex items-center gap-1 text-[12px] text-[#1a1a1a]/40 transition-colors hover:text-[#111110]">
                  콘텐츠 열기
                  <ChevronRight className="w-3 h-3" />
                </a>
              }
            >
              {contentRows.length === 0 ? (
                <EmptyState
                  title="콘텐츠가 아직 없습니다."
                  description="첫 글을 작성하면 상태와 CTA 구성이 여기서 함께 보입니다."
                  action={
                    <a
                      href="/admin/blog"
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#111110] px-3 py-2 text-[12px] font-medium text-white"
                    >
                      콘텐츠 관리
                      <ChevronRight className="w-3 h-3" />
                    </a>
                  }
                />
              ) : (
                <div className="space-y-3">
                  {contentRows.map((post) => (
                    <a
                      key={post.id}
                      href="/admin/blog"
                      className="flex items-start gap-3 rounded-xl border border-[#e8e8e4] px-4 py-3 transition-all hover:border-[#c8c8c4] hover:bg-[#fafaf8]"
                    >
                      <div className="mt-0.5 flex h-9 w-9 items-center justify-center rounded-xl bg-[#f0f0ec] text-[#1a1a1a]/50">
                        <FileText className="w-4 h-4" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <p className="truncate text-[13px] font-semibold text-[#111110]">{post.title}</p>
                          <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${BLOG_STATUS_COLOR[post.status] ?? "bg-[#f0f0ec] text-[#1a1a1a]/50"}`}>
                            {BLOG_STATUS_LABEL[post.status] ?? post.status}
                          </span>
                        </div>
                        <p className="mt-1 text-[12px] text-[#1a1a1a]/40">
                          {post.category} · CTA {post.cta?.buttonLabel || "미설정"} · {formatDateTime(post.updatedAt ?? post.publishedAt ?? post.date)}
                        </p>
                      </div>
                    </a>
                  ))}
                </div>
              )}
            </Panel>
          </div>

          {/* 정적 조언 패널("콘텐츠 전환 준비 상태")은 제거 — CTA 클릭 실측치는 traffic event-counts(click_cta)에 있으므로
              크로스링크로 대체한다. 콘텐츠 단위 실데이터 위젯화(event-counts 소비)는 후속 범위. */}
          <a
            href="/admin/analytics?tab=visitors"
            className="flex items-center justify-between gap-3 rounded-2xl border border-[#e8e8e4] bg-[#fafaf8] px-4 py-3.5 transition-colors hover:bg-[#f0f0ec] sm:px-5"
          >
            <div className="flex items-center gap-3">
              <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white text-[#1a1a1a]/55">
                <BarChart2 className="h-4 w-4" />
              </span>
              <div>
                <p className="text-[13px] font-semibold text-[#111110]">블로그 CTA 클릭 실측은 방문자 탭에서 봅니다</p>
                <p className="mt-0.5 text-[12px] text-[#1a1a1a]/45">
                  CTA 클릭(click_cta)·다운로드 이벤트 집계가 방문자 탭 하단에 있습니다. 글 단위 기여 분석은 후속으로 연결합니다.
                </p>
              </div>
            </div>
            <span className="flex shrink-0 items-center gap-1 text-[12px] font-medium text-[#1a1a1a]/55">
              트래픽 열기
              <ChevronRight className="h-3.5 w-3.5" />
            </span>
          </a>
        </div>
      )}
    </div>
  )
}
