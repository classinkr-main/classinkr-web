"use client"

// Overview "오늘 들어온 문의" — 두 보기(2026-11-30 시안 B·C 채택).
//
// 경로별(B, 기본): 위 칸은 홈페이지 폼 · 쇼룸 예약 · 도입 신청 — 사람이 직접 남긴 문의를 카드로 크게.
//                  광고 리드가 많은 날에도 묻히지 않도록 서버가 따로 싣는 directItems 를 쓴다.
//                  아래 칸은 광고 · 자료 · 기타 리드를 촘촘한 목록으로.
// 처리 상태별(C): 응대 전 · 연락 중 · 오늘 마감 세 칸 보드. 경로 칩으로 좁히고, 응대 전 카드는 대기 시간을 보인다.
// 고른 보기는 이 브라우저에만 기억한다(사람별 편의 설정).
//
// 정직 규칙("지금" 띠와 같다):
//  - 조회 실패를 0건으로 표시하지 않는다. 어드민 리드가 미측정이면 직접 문의를 "확인 필요"로 둔다
//    (직접 문의는 어드민 리드에서 온다). Compass 가 미측정이면 광고 쪽에 그렇다고 밝힌다.
//  - 응대 상태: 어드민 리드는 리드 보드 '응대 전' 술어, Compass 에만 있는 리드는 Compass 단계.
//  - 버튼은 리드를 여는 링크다. 누른다고 상태가 바뀌지 않는다.

import { useState, useSyncExternalStore, type ReactNode } from "react"
import Link from "next/link"
import { RotateCw } from "lucide-react"

import { Skeleton } from "@/components/admin/viz"
import type { LiveIntakeState } from "@/components/admin/overview/useLiveIntake"
import { compassLeadUrl } from "@/lib/compass/normalize"
import {
  INTAKE_RESPONSE_LABEL,
  INTAKE_SOURCE_KIND_DOT,
  INTAKE_SOURCE_KIND_LABEL,
  isDirectIntakeKind,
  type IntakeFeedItem,
  type IntakeFeedResult,
  type IntakeResponseState,
  type IntakeSourceKind,
} from "@/lib/marketing/intake-feed"

const LEADS_BOARD_HREF = "/admin/crm/customers/leads"
const LEADS_LIST_HREF = `${LEADS_BOARD_HREF}?sort=newest&unconfirmed=1`
const BORDER = "border-[rgba(0,0,0,0.08)]"
const COUNT = new Intl.NumberFormat("ko-KR")
const KST_HHMM = new Intl.DateTimeFormat("ko-KR", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Seoul" })
/** 경로별: 직접 문의 카드·광고 행을 처음에 몇 개 보일지 — 나머지는 "더 보기"로 펼친다. */
const DIRECT_INITIAL = 6
const LEAD_INITIAL = 8
/** 처리 상태별: 칸마다 처음에 보일 카드 수. */
const BOARD_COLUMN_INITIAL = 6
/** 응대 전 대기 시간 색 — 2시간 넘으면 주황, 24시간 넘으면 빨강(24h+ 미응답과 같은 경계). */
const WAIT_WARN_MINUTES = 120
const WAIT_DANGER_MINUTES = 24 * 60

/* ─── 보기 선택(이 브라우저에만) ─────────────────────────────── */

export type InquiryView = "lanes" | "board"

const VIEW_STORAGE_KEY = "admin:overview-inquiry-view"
const VIEW_CHANGE_EVENT = "admin:overview-inquiry-view-change"
/** 저장소가 막힌 환경(사생활 보호 창 등)에서도 이번 화면에서는 바뀌도록 메모리에 같이 둔다. */
let memoryView: InquiryView | null = null

function isInquiryView(value: unknown): value is InquiryView {
  return value === "lanes" || value === "board"
}

function readStoredView(): InquiryView | null {
  if (memoryView) return memoryView
  try {
    const value = window.localStorage.getItem(VIEW_STORAGE_KEY)
    return isInquiryView(value) ? value : null
  } catch {
    return null
  }
}

function storeView(view: InquiryView) {
  memoryView = view
  try {
    window.localStorage.setItem(VIEW_STORAGE_KEY, view)
  } catch {
    // 저장이 막히면 메모리 값만 남는다(이번 화면에서만 유지).
  }
  window.dispatchEvent(new Event(VIEW_CHANGE_EVENT))
}

function subscribeView(onChange: () => void) {
  window.addEventListener(VIEW_CHANGE_EVENT, onChange)
  window.addEventListener("storage", onChange)
  return () => {
    window.removeEventListener(VIEW_CHANGE_EVENT, onChange)
    window.removeEventListener("storage", onChange)
  }
}

function useInquiryView(defaultView: InquiryView): InquiryView {
  return useSyncExternalStore(subscribeView, () => readStoredView() ?? defaultView, () => defaultView)
}

/* ─── 공용 ───────────────────────────────────────────────────── */

function formatKst(iso: string | null | undefined) {
  if (!iso) return "—"
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? "—" : KST_HHMM.format(date)
}

function timeMs(iso: string | null | undefined) {
  const ms = iso ? new Date(iso).getTime() : NaN
  return Number.isFinite(ms) ? ms : null
}

/** 유입 뒤 지난 시간 — 기준 시각은 응답의 nowIso(서버 스냅숏)라 렌더마다 흔들리지 않는다. */
export function formatWait(fromIso: string, nowIso: string | null | undefined): { label: string; minutes: number } | null {
  const from = timeMs(fromIso)
  const now = timeMs(nowIso)
  if (from == null || now == null) return null
  const minutes = Math.max(0, Math.floor((now - from) / 60_000))
  if (minutes < 60) return { label: `${minutes}분`, minutes }
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  if (hours < 24) return { label: rest ? `${hours}시간 ${rest}분` : `${hours}시간`, minutes }
  return { label: `${Math.floor(hours / 24)}일 ${hours % 24}시간`, minutes }
}

function leadLinks(item: IntakeFeedItem) {
  const adminHref = item.adminLeadId ? `${LEADS_BOARD_HREF}?lead=${encodeURIComponent(item.adminLeadId)}` : null
  const compassHref = !adminHref && item.compassLeadId != null ? compassLeadUrl(item.compassLeadId) : null
  return { adminHref, compassHref }
}

function whoOf(item: IntakeFeedItem) {
  return item.name ?? item.org ?? "이름 미상"
}

function splitLanes(data: IntakeFeedResult) {
  // 배포 직후 브라우저에 남은 옛 응답(v4)에는 directItems·leadItems 가 없다 — 최근 피드에서 나눠 보여 준다.
  const direct = data.directItems ?? data.items.filter((item) => isDirectIntakeKind(item.sourceKind))
  const leads = data.leadItems ?? data.items.filter((item) => !isDirectIntakeKind(item.sourceKind))
  const bySource = data.todayBySource
  const directCount = bySource ? bySource.homepage + bySource.intake : direct.length
  const leadCount = bySource ? bySource.ad + bySource.resources + bySource.other : leads.length
  return { direct, leads, directCount, leadCount }
}

type Lanes = ReturnType<typeof splitLanes>

function countAwaiting(items: readonly IntakeFeedItem[]) {
  return items.filter((item) => item.response === "awaiting").length
}

function KindDot({ item }: { item: IntakeFeedItem }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full" style={{ background: INTAKE_SOURCE_KIND_DOT[item.sourceKind ?? "other"] }} />
      {INTAKE_SOURCE_KIND_LABEL[item.sourceKind ?? "other"]}
    </span>
  )
}

function ResponseLabel({ state }: { state: IntakeResponseState | null | undefined }) {
  if (!state) return <span className="text-[12px] text-[#615D59]">상태 확인 전</span>
  if (state === "awaiting") {
    return (
      <span className="inline-flex items-center gap-1.5 text-[12px] font-bold text-[#7A520F]">
        <span aria-hidden="true" className="h-2 w-2 rounded-full bg-[#A8741A]" />
        {INTAKE_RESPONSE_LABEL.awaiting}
      </span>
    )
  }
  return <span className="text-[12px] font-semibold text-[#615D59]">{INTAKE_RESPONSE_LABEL[state]}</span>
}

function Unavailable({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div role="status" className="flex flex-col items-start gap-2 py-4">
      <p className="text-[14px] font-bold text-[#8F2C2C]">확인 필요</p>
      <p className="text-[12px] leading-relaxed text-[#615D59]">{message} 0건으로 표시하지 않습니다.</p>
      <button
        type="button"
        onClick={onRetry}
        className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-[rgba(0,0,0,0.08)] bg-white px-3 text-[12px] font-semibold text-[#111110] hover:border-[#C8C8C4]"
      >
        <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
        다시 시도
      </button>
    </div>
  )
}

function SourceNotes({ data }: { data: IntakeFeedResult }) {
  if (!data.compassMeasured) {
    return (
      <p className="text-[12px] leading-relaxed text-[#615D59]">
        <span className="font-bold text-[#7A520F]">미집계 · Compass 연결 끊김</span> — 어드민 리드만 셌습니다. 광고 리드가 빠졌을 수 있습니다.
      </p>
    )
  }
  if (data.compassTruncated) {
    return (
      <p className="text-[12px] leading-relaxed text-[#615D59]">
        <span className="font-bold text-[#7A520F]">일부만 집계</span> — Compass 조회가 상한에 닿아 실제보다 적을 수 있습니다.
      </p>
    )
  }
  return null
}

function MoreButton({ expanded, hidden, onToggle }: { expanded: boolean; hidden: number; onToggle: () => void }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={expanded}
      className="inline-flex min-h-11 items-center text-[13px] font-semibold text-[#111110] hover:underline"
    >
      {expanded ? "접기" : `${COUNT.format(hidden)}건 더 보기`}
    </button>
  )
}

const PRIMARY_ACTION =
  "inline-flex min-h-11 items-center justify-center rounded-md bg-[#084734] px-3.5 text-[13px] font-semibold text-white hover:bg-[#065c41]"
const SECONDARY_ACTION =
  "inline-flex min-h-11 items-center justify-center rounded-md border border-[#E8E8E4] bg-white px-3.5 text-[13px] font-semibold text-[#111110] hover:border-[#C8C8C4]"
const TEXT_ACTION = "inline-flex items-center text-[13px] font-semibold text-[#084734] hover:underline"

/* ─── 경로별(B) ─────────────────────────────────────────────── */

function CardAction({ item }: { item: IntakeFeedItem }) {
  const { adminHref, compassHref } = leadLinks(item)
  const awaiting = item.response === "awaiting"
  const who = whoOf(item)
  if (adminHref) {
    return (
      <Link href={adminHref} aria-label={`${who} 리드 열기`} className={awaiting ? PRIMARY_ACTION : SECONDARY_ACTION}>
        {awaiting ? "응대 시작" : "리드 열기"}
      </Link>
    )
  }
  if (compassHref) {
    return (
      <a href={compassHref} target="_blank" rel="noreferrer" aria-label={`${who} Compass 에서 열기`} className={awaiting ? PRIMARY_ACTION : SECONDARY_ACTION}>
        Compass에서 열기
      </a>
    )
  }
  return null
}

function DirectCard({ item }: { item: IntakeFeedItem }) {
  const who = whoOf(item)
  const orgLine = [item.name ? item.org : null, item.region].filter((part): part is string => Boolean(part)).join(" · ")
  const via = [item.formLabel, item.adName].filter((part): part is string => Boolean(part)).join(" · ")
  const awaiting = item.response === "awaiting"
  return (
    <li className={`flex min-w-0 flex-col gap-2.5 rounded-xl border bg-white p-4 ${awaiting ? "border-[#ECD29C]" : BORDER}`}>
      <div className="flex items-center justify-between gap-2 text-[12px] text-[#31302E]">
        <KindDot item={item} />
        <span className="tabular-nums text-[#615D59]">
          <time dateTime={item.at}>{formatKst(item.at)}</time>
          {item.reinflow ? <span className="ml-1.5 font-bold text-[#7A520F]">재유입</span> : null}
        </span>
      </div>
      <div className="min-w-0">
        <p className="truncate text-[17px] font-bold text-[#111110]">{who}</p>
        {orgLine ? <p className="mt-0.5 truncate text-[13px] text-[#615D59]">{orgLine}</p> : null}
      </div>
      {via ? <p className="truncate text-[13px] text-[#31302E]">{via}</p> : null}
      <div className="mt-auto flex items-center justify-between gap-2 pt-1">
        <ResponseLabel state={item.response} />
        <CardAction item={item} />
      </div>
    </li>
  )
}

function RowLink({ item }: { item: IntakeFeedItem }) {
  const { adminHref, compassHref } = leadLinks(item)
  const who = whoOf(item)
  if (adminHref) {
    return (
      <Link href={adminHref} aria-label={`${who} 리드 열기`} className={`${TEXT_ACTION} justify-end`}>
        보기 →
      </Link>
    )
  }
  if (compassHref) {
    return (
      <a href={compassHref} target="_blank" rel="noreferrer" aria-label={`${who} Compass 에서 열기`} className={`${TEXT_ACTION} justify-end`}>
        Compass →
      </a>
    )
  }
  return <span />
}

function LeadRow({ item }: { item: IntakeFeedItem }) {
  const who = whoOf(item)
  const detail = item.name ? item.org : null
  const via = item.adName ?? item.formLabel
  return (
    <li className="grid grid-cols-[44px_minmax(0,1fr)_auto] items-center gap-3 border-t border-[rgba(0,0,0,0.06)] py-2.5 sm:grid-cols-[52px_minmax(0,1.1fr)_minmax(0,1fr)_84px_auto] sm:gap-4">
      <time dateTime={item.at} className="text-[12px] tabular-nums text-[#615D59] sm:text-[13px]">{formatKst(item.at)}</time>
      <span className="min-w-0">
        <span className="flex min-w-0 items-baseline gap-2">
          <span className="truncate text-[14px] font-semibold text-[#111110]">{who}</span>
          {detail ? <span className="truncate text-[13px] text-[#615D59]">{detail}</span> : null}
          {item.reinflow ? <span className="shrink-0 text-[12px] font-bold text-[#7A520F]">재유입</span> : null}
        </span>
        {/* 좁은 화면: 경로·상태를 이름 아래 한 줄로 */}
        <span className="mt-0.5 flex flex-wrap items-center gap-x-3 text-[12px] text-[#31302E] sm:hidden">
          <KindDot item={item} />
          <ResponseLabel state={item.response} />
        </span>
      </span>
      <span className="hidden min-w-0 truncate text-[13px] text-[#31302E] sm:block">
        <KindDot item={item} />
        {via ? <span className="text-[#615D59]"> · {via}</span> : null}
      </span>
      <span className="hidden sm:block">
        <ResponseLabel state={item.response} />
      </span>
      <RowLink item={item} />
    </li>
  )
}

function LaneHeading({ id, title, count, meta }: { id: string; title: string; count: number | null; meta: string }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
      <h3 id={id} className="text-[15px] font-bold text-[#111110]">
        {title}
        {count != null ? <span className="ml-1.5 font-semibold tabular-nums text-[#615D59]">{COUNT.format(count)}</span> : null}
      </h3>
      <p className="text-[12px] text-[#615D59]">{meta}</p>
    </div>
  )
}

function LanesView({ data, lanes, onRetry }: { data: IntakeFeedResult; lanes: Lanes; onRetry: () => void }) {
  const [showAllDirect, setShowAllDirect] = useState(false)
  const [showAllLeads, setShowAllLeads] = useState(false)
  const directShown = showAllDirect ? lanes.direct : lanes.direct.slice(0, DIRECT_INITIAL)
  const leadsShown = showAllLeads ? lanes.leads : lanes.leads.slice(0, LEAD_INITIAL)
  const directAwaiting = countAwaiting(lanes.direct)
  const leadAwaiting = countAwaiting(lanes.leads)

  const leadMeta = (() => {
    if (!data.todayBySource) return "광고 · 자료 · 기타"
    const parts = (["ad", "resources", "other"] as const)
      .filter((kind) => data.todayBySource[kind] > 0)
      .map((kind) => `${INTAKE_SOURCE_KIND_LABEL[kind]} ${COUNT.format(data.todayBySource[kind])}`)
    if (lanes.leads.length === lanes.leadCount && leadAwaiting > 0) parts.push(`응대 전 ${COUNT.format(leadAwaiting)}`)
    return parts.length ? parts.join(" · ") : "광고 · 자료 · 기타"
  })()

  return (
    <div className="grid gap-4">
      <section aria-labelledby="overview-direct-inquiries-heading" className={`rounded-2xl border ${BORDER} bg-white p-5 sm:p-6`}>
        <LaneHeading
          id="overview-direct-inquiries-heading"
          title="직접 문의"
          count={data.adminMeasured ? lanes.directCount : null}
          meta={`홈페이지 폼 · 쇼룸 예약 · 도입 신청${directAwaiting > 0 ? ` · 응대 전 ${COUNT.format(directAwaiting)}` : ""}`}
        />
        {!data.adminMeasured ? (
          <Unavailable message="홈페이지·쇼룸·도입 문의(어드민 리드)를 불러오지 못했습니다." onRetry={onRetry} />
        ) : lanes.direct.length === 0 ? (
          <p className={`mt-4 rounded-xl border border-dashed ${BORDER} px-4 py-6 text-center text-[13px] text-[#615D59]`}>
            오늘 들어온 홈페이지·쇼룸·도입 문의가 아직 없습니다.
          </p>
        ) : (
          <>
            <ul aria-label="직접 문의 목록" className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {directShown.map((item) => (
                <DirectCard key={item.key} item={item} />
              ))}
            </ul>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              {lanes.direct.length > DIRECT_INITIAL ? (
                <MoreButton expanded={showAllDirect} hidden={lanes.direct.length - DIRECT_INITIAL} onToggle={() => setShowAllDirect((value) => !value)} />
              ) : (
                <span />
              )}
              {lanes.directCount > lanes.direct.length ? (
                <Link href={LEADS_LIST_HREF} className="text-[12px] font-semibold text-[#084734] hover:underline">
                  오늘 {COUNT.format(lanes.directCount)}건 중 최근 {COUNT.format(lanes.direct.length)}건 · 리드 목록에서 모두 보기 →
                </Link>
              ) : null}
            </div>
          </>
        )}
      </section>

      <section aria-labelledby="overview-lead-inquiries-heading" className={`rounded-2xl border ${BORDER} bg-white p-5 sm:p-6`}>
        <LaneHeading id="overview-lead-inquiries-heading" title="광고 · 자료 리드" count={lanes.leadCount} meta={leadMeta} />
        <div className="mt-3 empty:hidden">
          <SourceNotes data={data} />
        </div>
        {lanes.leads.length === 0 ? (
          <p className="mt-3 text-[13px] text-[#615D59]">오늘 들어온 광고·자료 리드가 아직 없습니다.</p>
        ) : (
          <ul aria-label="광고·자료 리드 목록" className="mt-3">
            {leadsShown.map((item) => (
              <LeadRow key={item.key} item={item} />
            ))}
          </ul>
        )}
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          {lanes.leads.length > LEAD_INITIAL ? (
            <MoreButton expanded={showAllLeads} hidden={lanes.leads.length - LEAD_INITIAL} onToggle={() => setShowAllLeads((value) => !value)} />
          ) : (
            <span />
          )}
          {lanes.leadCount > lanes.leads.length ? (
            <Link href={LEADS_LIST_HREF} className="text-[12px] font-semibold text-[#084734] hover:underline">
              오늘 {COUNT.format(lanes.leadCount)}건 중 최근 {COUNT.format(lanes.leads.length)}건 · 모두 보기 →
            </Link>
          ) : null}
        </div>
      </section>
    </div>
  )
}

/* ─── 처리 상태별(C) ─────────────────────────────────────────── */

type BoardFilter = "all" | IntakeSourceKind

const BOARD_FILTERS: ReadonlyArray<{ key: BoardFilter; label: string }> = [
  { key: "all", label: "전체" },
  { key: "homepage", label: "홈페이지" },
  { key: "intake", label: "쇼룸·도입" },
  { key: "ad", label: "광고" },
  { key: "resources", label: "자료" },
  { key: "other", label: "기타" },
]

function filterCount(data: IntakeFeedResult, loaded: readonly IntakeFeedItem[], key: BoardFilter) {
  if (key === "all") return data.todayCount
  return data.todayBySource ? data.todayBySource[key] : loaded.filter((item) => (item.sourceKind ?? "other") === key).length
}

function BoardAction({ item }: { item: IntakeFeedItem }) {
  const { adminHref, compassHref } = leadLinks(item)
  const who = whoOf(item)
  if (adminHref) {
    return (
      <Link href={adminHref} aria-label={`${who} 리드 열기`} className={TEXT_ACTION}>
        {item.response === "awaiting" ? "응대 시작 →" : "리드 열기 →"}
      </Link>
    )
  }
  if (compassHref) {
    return (
      <a href={compassHref} target="_blank" rel="noreferrer" aria-label={`${who} Compass 에서 열기`} className={TEXT_ACTION}>
        Compass →
      </a>
    )
  }
  return null
}

function BoardCard({ item, nowIso }: { item: IntakeFeedItem; nowIso: string | null }) {
  const who = whoOf(item)
  const awaiting = item.response === "awaiting"
  const wait = awaiting ? formatWait(item.at, nowIso) : null
  const waitTone = !wait ? "" : wait.minutes >= WAIT_DANGER_MINUTES ? "text-[#B43E3E]" : wait.minutes >= WAIT_WARN_MINUTES ? "text-[#7A520F]" : "text-[#615D59]"
  const via = item.formLabel ?? item.adName
  const meta = [via, item.owner ?? "담당 없음", item.reinflow ? "재유입" : null].filter((part): part is string => Boolean(part)).join(" · ")
  return (
    <li className={`flex min-w-0 flex-col gap-1.5 rounded-[10px] border bg-white px-3.5 py-3 ${BORDER}`}>
      <div className="flex items-center justify-between gap-2 text-[12px] text-[#31302E]">
        <KindDot item={item} />
        {wait ? (
          <span className={`tabular-nums font-semibold ${waitTone}`}>{wait.label} 대기</span>
        ) : (
          <span className="tabular-nums text-[#615D59]">
            <time dateTime={item.at}>{formatKst(item.at)}</time> 유입
          </span>
        )}
      </div>
      <p className="min-w-0 truncate text-[15px] font-bold text-[#111110]">
        {who}
        {item.name && item.org ? <span className="ml-1.5 text-[13px] font-normal text-[#615D59]">{item.org}</span> : null}
      </p>
      <p className="truncate text-[12px] text-[#615D59]">{meta}</p>
      <div className="flex items-center justify-between gap-2">
        {awaiting ? <span /> : <ResponseLabel state={item.response} />}
        <BoardAction item={item} />
      </div>
    </li>
  )
}

function BoardColumn({
  id,
  title,
  titleTone,
  meta,
  items,
  extra,
  nowIso,
  empty,
}: {
  id: string
  title: string
  titleTone: string
  meta: string | null
  items: readonly IntakeFeedItem[]
  /** 같은 칸 아래에 따로 묶는 카드(응대 전 칸의 '그 밖에 연락 전'). */
  extra?: { title: string; items: readonly IntakeFeedItem[] }
  nowIso: string | null
  empty: string
}) {
  const [expanded, setExpanded] = useState(false)
  const all = [...items, ...(extra?.items ?? [])]
  const visible = expanded ? all : all.slice(0, BOARD_COLUMN_INITIAL)
  const visibleMain = visible.slice(0, Math.min(items.length, visible.length))
  const visibleExtra = visible.slice(visibleMain.length)
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-2.5 rounded-xl bg-[#FAFAF8] p-3">
      <div className="flex items-baseline justify-between gap-2 px-1">
        <h3 id={id} className={`text-[14px] font-bold ${titleTone}`}>
          {title} <span className="tabular-nums">{COUNT.format(items.length)}</span>
        </h3>
        {meta ? <span className="text-[11px] text-[#615D59]">{meta}</span> : null}
      </div>
      {all.length === 0 ? (
        <p className="px-1 py-6 text-center text-[12px] text-[#615D59]">{empty}</p>
      ) : (
        <>
          {visibleMain.length > 0 ? (
            <ul aria-label={`${title} 목록`} className="flex flex-col gap-2">
              {visibleMain.map((item) => (
                <BoardCard key={item.key} item={item} nowIso={nowIso} />
              ))}
            </ul>
          ) : null}
          {extra && visibleExtra.length > 0 ? (
            <>
              <p className="px-1 pt-1 text-[11px] font-semibold text-[#615D59]">
                {extra.title} {COUNT.format(extra.items.length)}
              </p>
              <ul aria-label={`${extra.title} 목록`} className="flex flex-col gap-2">
                {visibleExtra.map((item) => (
                  <BoardCard key={item.key} item={item} nowIso={nowIso} />
                ))}
              </ul>
            </>
          ) : null}
          {all.length > BOARD_COLUMN_INITIAL ? (
            <div className="px-1">
              <MoreButton expanded={expanded} hidden={all.length - BOARD_COLUMN_INITIAL} onToggle={() => setExpanded((value) => !value)} />
            </div>
          ) : null}
        </>
      )}
    </section>
  )
}

function BoardView({ data, lanes, onRetry }: { data: IntakeFeedResult; lanes: Lanes; onRetry: () => void }) {
  const [filter, setFilter] = useState<BoardFilter>("all")
  // 두 칸은 서버에서 겹치지 않게 나뉘지만, 키로 한 번 더 접어 같은 리드가 보드에 두 번 놓이지 않게 한다.
  const loaded = [...new Map([...lanes.direct, ...lanes.leads].map((item) => [item.key, item])).values()].sort(
    (a, b) => (timeMs(b.at) ?? 0) - (timeMs(a.at) ?? 0)
  )
  const items = filter === "all" ? loaded : loaded.filter((item) => (item.sourceKind ?? "other") === filter)
  const awaiting = items.filter((item) => item.response === "awaiting")
  const notYet = items.filter((item) => item.response === "new" || item.response == null)
  const contacted = items.filter((item) => item.response === "contacted")
  const done = items.filter((item) => item.response === "converted" || item.response === "closed")
  const unowned = awaiting.filter((item) => !item.owner).length
  const converted = done.filter((item) => item.response === "converted").length
  const partial = lanes.directCount > lanes.direct.length || lanes.leadCount > lanes.leads.length
  const nowIso = data.windows.nowIso
  const filters = BOARD_FILTERS.filter((entry) => entry.key !== "other" || filterCount(data, loaded, "other") > 0)

  return (
    <div className={`rounded-2xl border ${BORDER} bg-white p-5 sm:p-6`}>
      <div role="group" aria-label="유입 경로로 좁히기" className="flex flex-wrap gap-1.5">
        {filters.map((entry) => {
          const active = filter === entry.key
          return (
            <button
              key={entry.key}
              type="button"
              aria-pressed={active}
              onClick={() => setFilter(entry.key)}
              className={`inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3.5 text-[12px] font-semibold ${
                active ? "border-[#111110] bg-[#111110] text-white" : "border-[#E8E8E4] bg-white text-[#31302E] hover:border-[#C8C8C4]"
              }`}
            >
              {entry.key !== "all" ? (
                <span aria-hidden="true" className="h-2 w-2 rounded-full" style={{ background: INTAKE_SOURCE_KIND_DOT[entry.key] }} />
              ) : null}
              {entry.label} <span className="tabular-nums">{COUNT.format(filterCount(data, loaded, entry.key))}</span>
            </button>
          )
        })}
      </div>

      {!data.adminMeasured ? (
        <div className="mt-3">
          <Unavailable message="홈페이지·쇼룸·도입 문의(어드민 리드)를 불러오지 못해 보드에서 빠져 있습니다." onRetry={onRetry} />
        </div>
      ) : null}
      <div className="mt-3 empty:hidden">
        <SourceNotes data={data} />
      </div>

      <div className="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-3">
        <BoardColumn
          id="overview-board-awaiting-heading"
          title="응대 전"
          titleTone="text-[#7A520F]"
          meta={awaiting.length ? `담당 없음 ${COUNT.format(unowned)}` : null}
          items={awaiting}
          extra={notYet.length ? { title: "그 밖에 연락 전(응대 대상 아님·상태 확인 전)", items: notYet } : undefined}
          nowIso={nowIso}
          empty="응대를 기다리는 문의가 없습니다."
        />
        <BoardColumn
          id="overview-board-contacted-heading"
          title="연락 중"
          titleTone="text-[#111110]"
          meta={null}
          items={contacted}
          nowIso={nowIso}
          empty="연락 중인 문의가 없습니다."
        />
        <BoardColumn
          id="overview-board-done-heading"
          title="오늘 마감"
          titleTone="text-[#615D59]"
          meta={done.length ? `전환 ${COUNT.format(converted)} · 종료 ${COUNT.format(done.length - converted)}` : null}
          items={done}
          nowIso={nowIso}
          empty="오늘 전환·종료된 문의가 없습니다."
        />
      </div>

      {partial ? (
        <p className="mt-3 text-[12px] text-[#615D59]">
          오늘 {COUNT.format(data.todayCount)}건 중 최근 {COUNT.format(loaded.length)}건만 보드에 실었습니다 ·{" "}
          <Link href={LEADS_LIST_HREF} className="font-semibold text-[#084734] hover:underline">
            리드 목록에서 모두 보기 →
          </Link>
        </p>
      ) : null}
    </div>
  )
}

/* ─── 섹션 ───────────────────────────────────────────────────── */

function ViewSwitch({ value }: { value: InquiryView }) {
  const options: ReadonlyArray<{ key: InquiryView; label: string }> = [
    { key: "lanes", label: "경로별" },
    { key: "board", label: "처리 상태별" },
  ]
  return (
    <div role="group" aria-label="문의 보기 방식" className="inline-flex rounded-md border border-[#E8E8E4] bg-white p-0.5">
      {options.map((option) => {
        const active = value === option.key
        return (
          <button
            key={option.key}
            type="button"
            aria-pressed={active}
            onClick={() => storeView(option.key)}
            className={`inline-flex min-h-11 items-center rounded-[5px] px-3 text-[12px] font-semibold ${
              active ? "bg-[#111110] text-white" : "text-[#615D59] hover:text-[#111110]"
            }`}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}

function Frame({ children }: { children: ReactNode }) {
  return <div className={`rounded-2xl border ${BORDER} bg-white px-5 sm:px-6`}>{children}</div>
}

export function OverviewTodayInquiries({
  intake,
  className = "",
  defaultView = "lanes",
}: {
  intake: LiveIntakeState
  className?: string
  /** 저장된 선택이 없을 때의 보기 — 기본은 경로별(B). */
  defaultView?: InquiryView
}) {
  const view = useInquiryView(defaultView)
  const data = intake.data
  const measured = data ? data.adminMeasured || data.compassMeasured : false
  const asOf = data?.windows.nowIso ?? null
  const lanes = data && measured ? splitLanes(data) : null
  const partial = data ? !data.adminMeasured || !data.compassMeasured || data.compassTruncated : false

  return (
    <section aria-labelledby="overview-today-inquiries-heading" className={className}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 id="overview-today-inquiries-heading" className="text-xl font-bold tracking-[-0.025em] text-[#111110]">
            오늘 들어온 문의
            {data && measured ? (
              <span className="ml-2 font-semibold tabular-nums text-[#615D59]">
                {partial ? "최소 " : ""}
                {COUNT.format(data.todayCount)}
              </span>
            ) : null}
          </h2>
          <span className="text-xs text-[#615D59]">전사{asOf ? ` · ${formatKst(asOf)} 기준` : ""} · 1분마다 갱신</span>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <ViewSwitch value={view} />
          <Link href={LEADS_LIST_HREF} className="inline-flex items-center text-[13px] font-semibold text-[#084734] hover:underline">
            리드 목록 →
          </Link>
        </div>
      </div>

      {!data && !intake.error ? (
        <div className="grid gap-4" aria-busy="true">
          <div className={`rounded-2xl border ${BORDER} bg-white p-5 sm:p-6`}>
            <Skeleton className="h-5 w-40" />
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
              <Skeleton className="h-36 w-full" />
              <Skeleton className="h-36 w-full" />
              <Skeleton className="h-36 w-full" />
            </div>
          </div>
        </div>
      ) : !data || !lanes ? (
        <Frame>
          <Unavailable message="오늘 문의를 불러오지 못했습니다." onRetry={intake.retry} />
        </Frame>
      ) : view === "board" ? (
        <BoardView data={data} lanes={lanes} onRetry={intake.retry} />
      ) : (
        <LanesView data={data} lanes={lanes} onRetry={intake.retry} />
      )}

      {data && lanes ? (
        <p className="mt-3 text-[11px] leading-relaxed text-[#615D59]">
          어드민 리드 + Compass 리드 · 전화번호가 같으면 1건{data.overlapCount > 0 ? `(겹침 ${COUNT.format(data.overlapCount)}건)` : ""} · 상태는 어드민 리드면 리드 보드 기준, Compass 에만 있으면 Compass 단계
          {view === "board" ? " · 대기 시간은 유입 뒤 지난 시간(2시간 넘으면 주황, 24시간 넘으면 빨강)" : ""} · 버튼은 리드를 여는 링크입니다
        </p>
      ) : null}
    </section>
  )
}
