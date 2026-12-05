// lib/marketing/intake-feed.ts
// "오늘 유입" 라이브 인테이크 — 어드민 public.leads 와 Compass 리드를 한 줄기로 합친다.
// 순수 모듈(서버 의존 없음) — 조회는 라우트가 하고 여기서는 창 계산·중복 접기·정렬만 한다.
//
// ── 정직 규칙 ────────────────────────────────────────────────
//  - 두 원천에 같은 사람이 있으면 1건이다. 접는 키는 전화 정규화 키(normalizePhoneKey) —
//    compass_leads_v 의 phone_key SQL 표현식과 같은 규칙이라 양쪽이 같은 값을 만든다.
//  - 전화가 없는 리드는 서로 접지 않는다(이름·학원 유사도로 합치면 다른 사람을 합칠 수 있다).
//  - 한 원천이 죽으면 그 원천만 미측정으로 표기한다. 남은 쪽 숫자를 "전체"라고 부르지 않는다.
//  - 어제 비교는 "어제 같은 시각까지" 창이다. 어제 하루 전체와 견주면 오전에는 항상 급감으로 보인다.
//  - 시각 축은 KST(lib/business-time.ts) 단일 기준.
//  - Compass 리드는 생성(created_at) 또는 최신 재유입(last_inflow_at)이 창 안이면 센다(2026-09-14 R2 F12 —
//    예전엔 last_inflow_at 만 봐서 Compass 신규가 빠지고 재유입만 셌다). 재유입은 표시로 구분한다.
//  - 어드민 리드도 같은 유입 축이다(2026-09-21) — 응대 대상 소스의 재문의는 새 행 대신 기존 행의 last_inflow_at 만
//    갱신하므로(lib/server/lead-capture.ts 재유입 병합) 생성 시각만 보면 재문의가 빠진다. 판정은
//    lib/crm/lead-reinflow.ts leadInflowInWindow(생성 시각보다 유의미하게 뒤인 last_inflow_at 만 재유입).
//  - Compass 인바운드 경로(채널톡·다이렉트·워크인·소개)는 세지 않는다 — Compass 대시보드 "오늘"이 마케팅 유입만
//    세는 규칙(mktLeadCond)과 같게(2026-09-14 후속 수정). 수동 등록된 워크인이 어드민 카드에만 +1 되던 불일치를 막는다.
//    어드민 public.leads 에는 이 규칙을 걸지 않는다(웹사이트 문의라 Compass 채널 어휘가 없다).

import { toBusinessStorageDateTime, getBusinessDateParts } from "@/lib/business-time"
import { compassInflowInWindow, type CompassInflowEvent } from "@/lib/compass/inflow-window"
import { isCompassMarketingChannel, normalizePhoneKey } from "@/lib/compass/normalize"
import { SOURCE_GROUP_DOT, getLeadSourceGroup, getMetaAdInfo, getSourceGroup, isTestLead } from "@/lib/crm/lead-attribution"
import { isLeadAwaitingResponse } from "@/lib/crm/lead-response-status"
import { leadInflowInWindow, type LeadInflowEvent } from "@/lib/crm/lead-reinflow"
import { shiftDays } from "@/lib/marketing/perf"
import type { LeadRecord } from "@/lib/repositories/leads"

/* ─── 창 계산 ────────────────────────────────────────────────── */

export interface IntakeWindows {
  /** KST 오늘(YYYY-MM-DD). */
  todayKst: string
  /** KST 어제(YYYY-MM-DD). */
  yesterdayKst: string
  /** 오늘 00:00 KST 의 절대 시각(ISO). */
  todayStartIso: string
  /** 지금(ISO) — 오늘 창의 끝점. */
  nowIso: string
  /** 어제 00:00 KST 의 절대 시각(ISO). */
  yesterdayStartIso: string
  /** 어제의 "같은 시각"(지금 − 24h) — 어제 창의 끝점. */
  yesterdaySameTimeIso: string
}

const DAY_MS = 86_400_000

/** KST 일자(YYYY-MM-DD)의 자정 절대 시각. business-time 의 저장 규약(+09:00 명시)을 그대로 쓴다. */
function kstDayStartIso(dayKst: string): string {
  return new Date(toBusinessStorageDateTime(`${dayKst}T00:00`)).toISOString()
}

export function resolveIntakeWindows(now: Date = new Date()): IntakeWindows {
  const { date: todayKst } = getBusinessDateParts(now)
  const yesterdayKst = shiftDays(todayKst, -1)
  return {
    todayKst,
    yesterdayKst,
    todayStartIso: kstDayStartIso(todayKst),
    nowIso: now.toISOString(),
    yesterdayStartIso: kstDayStartIso(yesterdayKst),
    yesterdaySameTimeIso: new Date(now.getTime() - DAY_MS).toISOString(),
  }
}

/* ─── 입력·출력 계약 ─────────────────────────────────────────── */

/** compass_leads_v 한 행의 구조적 최소 형태(브리지는 server-only 라 값 import 하지 않는다). */
export interface CompassIntakeLead {
  id: number
  academy: string | null
  name: string | null
  phone_key: string | null
  region: string | null
  meta_ad_id: string | null
  channel?: string | null
  platform?: string | null
  /** Compass 퍼널 단계(new·contact·consult·demo·quote·bd·won·lost) — 어드민 리드가 없는 항목의 응대 상태 근거. */
  stage?: string | null
  /** Compass 담당자 — 어드민 리드에 담당이 비어 있을 때만 채운다. */
  owner?: string | null
  /** 생성 시각 — Compass 는 신규 insert 때 last_inflow_at 을 비워 둔다. 신규 유입의 시각은 이것뿐이다. */
  created_at: string | null
  /** 최신 재유입 시각(재유입이 없으면 null). */
  last_inflow_at: string | null
}

export type IntakeOrigin = "admin" | "compass"

/**
 * 오늘 유입의 소스 분해 축 — Overview "지금" 띠의 "홈페이지 3 · 광고 3 · 쇼룸 1" 줄.
 * 어드민 리드는 유입 그룹(getLeadSourceGroup)에서 접고, Compass 에만 있는 리드는 마케팅 채널(광고)이다.
 * 두 원천이 접힌 항목은 어드민 쪽 그룹이 이긴다(웹사이트 폼 어휘가 더 구체적이다).
 */
export type IntakeSourceKind = "homepage" | "ad" | "intake" | "resources" | "other"

export const INTAKE_SOURCE_KIND_ORDER: readonly IntakeSourceKind[] = ["homepage", "ad", "intake", "resources", "other"]

export const INTAKE_SOURCE_KIND_LABEL: Record<IntakeSourceKind, string> = {
  homepage: "홈페이지",
  ad: "광고",
  intake: "쇼룸·도입 신청",
  resources: "자료",
  other: "기타",
}

/** 유입 경로 색점 — 리드 보드 SOURCE_GROUP_DOT 과 같은 값(홈페이지·메타·접수·자료실·수기·기타). */
export const INTAKE_SOURCE_KIND_DOT: Record<IntakeSourceKind, string> = {
  homepage: SOURCE_GROUP_DOT.homepage,
  ad: SOURCE_GROUP_DOT.meta,
  intake: SOURCE_GROUP_DOT.intake,
  resources: SOURCE_GROUP_DOT.resources,
  other: SOURCE_GROUP_DOT.manual_etc,
}

/**
 * 직접 문의 — 사람이 홈페이지 폼·쇼룸 예약·도입 신청으로 직접 남긴 문의. Overview "오늘 들어온 문의"는
 * 이 묶음을 위 칸에 따로 둔다(광고 리드가 많은 날에도 묻히지 않게 — 2026-11-27 시안 B).
 */
export const INTAKE_DIRECT_SOURCE_KINDS: ReadonlySet<IntakeSourceKind> = new Set<IntakeSourceKind>(["homepage", "intake"])

export function isDirectIntakeKind(kind: IntakeSourceKind | null | undefined): boolean {
  return INTAKE_DIRECT_SOURCE_KINDS.has(kind ?? "other")
}

/**
 * 응대 상태 — 어드민 리드는 리드 보드와 같은 술어(isLeadAwaitingResponse = 응대 대상 소스 + 신규)로
 * "응대 전"을 가르고 나머지는 리드 상태 그대로다. Compass 에만 있는 리드는 Compass 단계로 읽는다.
 */
export type IntakeResponseState = "awaiting" | "new" | "contacted" | "converted" | "closed"

export const INTAKE_RESPONSE_LABEL: Record<IntakeResponseState, string> = {
  awaiting: "응대 전",
  new: "신규",
  contacted: "연락 중",
  converted: "전환",
  closed: "종료",
}

function adminResponseState(lead: LeadRecord): IntakeResponseState | null {
  if (isLeadAwaitingResponse(lead)) return "awaiting"
  const status: string = lead.status
  return status === "new" || status === "contacted" || status === "converted" || status === "closed" ? status : null
}

export function compassResponseState(stage: string | null | undefined): IntakeResponseState | null {
  const value = stage?.trim().toLowerCase()
  if (!value) return null
  if (value === "new") return "awaiting"
  if (value === "won") return "converted"
  if (value === "lost") return "closed"
  return "contacted"
}

/** 어드민 리드 source → 남긴 곳(폼) 라벨. 표에 없는 source 는 null(유입 경로 라벨만 보인다). */
const INTAKE_FORM_LABEL: Record<string, string> = {
  demo_modal: "데모 신청",
  contact_page: "문의",
  showroom_booking: "쇼룸 예약",
  checkout_request: "도입 신청",
  newsletter: "뉴스레터",
  meta_lead_ads: "Meta 리드폼",
}

export function intakeFormLabelOfLead(lead: Pick<LeadRecord, "source">): string | null {
  const source = (lead.source ?? "").trim()
  const label = INTAKE_FORM_LABEL[source]
  if (label) return label
  return getSourceGroup(source) === "resources" ? "자료 신청" : null
}

export function intakeSourceKindOfLead(lead: LeadRecord): IntakeSourceKind {
  switch (getLeadSourceGroup(lead)) {
    case "homepage":
      return "homepage"
    case "meta":
      return "ad"
    case "intake":
      return "intake"
    case "resources":
      return "resources"
    default:
      return "other"
  }
}

export interface IntakeFeedItem {
  /**
   * 표시용 안정 키 — 기여한 원천의 레코드 id로만 만든다(`c:<compassId>` 또는 `a:<leadId>`).
   * 접기 키(전화 정규화 값)는 응답에 싣지 않는다 — 전화번호는 중복 판정에만 쓰고
   * 클라이언트 payload·DOM 속성으로 새어 나가게 두지 않는다(불필요한 PII 노출 금지).
   */
  key: string
  /** 유입 시각(ISO). 양쪽에 다 있으면 이른 쪽(최초 유입). */
  at: string
  name: string | null
  org: string | null
  region: string | null
  /** 유입 광고명 — 우리 UTM 우선, 없으면 Compass 광고 ID 매핑, 그래도 없으면 채널 라벨. */
  adName: string | null
  /** 어느 원천에서 왔는지. 2개면 두 원천이 같은 사람을 잡았다는 뜻. */
  origins: IntakeOrigin[]
  compassLeadId: number | null
  /** 기여한 첫 어드민 리드 id — 리드 보드 딥링크(`?lead=`)용. Compass 에만 있으면 null. */
  adminLeadId: string | null
  /** 소스 분해 축(IntakeSourceKind). */
  sourceKind: IntakeSourceKind
  /** 남긴 곳(폼) — 어드민 리드 source 라벨(데모 신청·문의·쇼룸 예약·도입 신청…). Compass 에만 있으면 null. 옛 캐시 응답에는 없다. */
  formLabel?: string | null
  /** 응대 상태 — 어드민 리드가 있으면 리드 보드 기준, 없으면 Compass 단계. 읽을 수 없으면 null. 옛 캐시 응답에는 없다. */
  response?: IntakeResponseState | null
  /** 담당자 — 어드민 리드 assigned_to, 비어 있으면 Compass 담당. 둘 다 없으면 null(담당 없음). 옛 캐시 응답에는 없다. */
  owner?: string | null
  /**
   * 재유입인가 — 이 창에서 "이미 있던 리드가 다시 들어왔다"(생성은 창 밖, 최신 재유입이 창 안).
   *  - Compass: 최신 재유입(last_inflow_at)이 창 안.
   *  - 어드민 public.leads: 재문의 병합이 갱신한 last_inflow_at 이 창 안(생성 시각보다 유의미하게 뒤일 때만).
   * 두 원천이 접힌 항목은 어느 한쪽이라도 재유입이면 true — 적어도 한 시스템이 이미 아는 사람이다.
   */
  reinflow: boolean
}

export interface IntakeFeedResult {
  /** 오늘 00:00 KST~지금, 중복 접은 뒤 건수(신규 + 재유입). */
  todayCount: number
  /**
   * todayCount 중 재유입(IntakeFeedItem.reinflow) 건수. 나머지가 신규다. 미측정 원천의 재유입은 여기에도
   * 합계에도 없다 — adminMeasured/compassMeasured 로 무엇이 빠졌는지 함께 밝힌다.
   */
  todayReinflowCount: number
  /** 어제 00:00 KST~같은 시각, 중복 접은 뒤 건수. */
  yesterdayCount: number
  /** 오늘 창(todayCount)의 소스별 건수 — 합이 todayCount 와 같다. */
  todayBySource: Record<IntakeSourceKind, number>
  /** todayCount − yesterdayCount. 두 원천이 모두 미측정이면 null. */
  delta: number | null
  /** 오늘 창에서 두 원천이 겹쳐 1건으로 접힌 수 — 합계가 단순 덧셈이 아닌 이유를 밝힌다. */
  overlapCount: number
  /** 최근순 피드(최대 maxItems). */
  items: IntakeFeedItem[]
  /** 오늘의 직접 문의(홈페이지·쇼룸·도입 신청) 최근순 — 전체 최근 피드에서 광고에 밀려 빠지지 않게 따로 싣는다. 옛 캐시 응답에는 없다. */
  directItems?: IntakeFeedItem[]
  /** 오늘의 광고·자료·기타 리드 최근순(최대 maxLeadItems). 옛 캐시 응답에는 없다. */
  leadItems?: IntakeFeedItem[]
  adminMeasured: boolean
  compassMeasured: boolean
  /**
   * Compass 조회가 행 상한에 닿았는지(브리지 truncated = count > 받은 행). 잘리면 오늘·어제 건수가 모두
   * 과소집계될 수 있다 — 건수와 어제 비교를 둘 다 믿으면 안 된다.
   */
  compassTruncated: boolean
  windows: IntakeWindows
}

interface Bucket {
  /** 접기 키(전화 정규화 값 포함) — 맵 내부 전용. 절대 응답에 싣지 않는다. */
  foldKey: string
  atMs: number
  at: string
  name: string | null
  org: string | null
  region: string | null
  adName: string | null
  origins: Set<IntakeOrigin>
  compassLeadId: number | null
  /** 표시 키 산출용 — 이 버킷에 기여한 첫 어드민 리드 id. */
  adminLeadId: string | null
  /** 먼저 기여한 원천의 소스 축 — 어드민 루프가 먼저 돌므로 접힌 항목은 어드민 쪽이 이긴다. */
  sourceKind: IntakeSourceKind | null
  /** 기여한 유입(어드민·Compass) 중 하나라도 재유입이면 true. */
  reinflow: boolean
  formLabel: string | null
  /** 먼저 기여한 원천의 응대 상태 — 어드민 루프가 먼저 돌므로 접힌 항목은 리드 보드 기준이 이긴다. */
  response: IntakeResponseState | null
  owner: string | null
}

function timeOf(value: string | null | undefined): number | null {
  if (!value) return null
  const ms = new Date(value).getTime()
  return Number.isNaN(ms) ? null : ms
}

function clean(value: string | null | undefined): string | null {
  const trimmed = value?.trim()
  return trimmed ? trimmed : null
}

/** 이미 잡힌 값을 덮어쓰지 않고, 비어 있을 때만 채운다(먼저 들어온 원천의 값이 이긴다). */
function fill(bucket: Bucket, field: "name" | "org" | "region" | "adName" | "owner", value: string | null) {
  if (bucket[field] == null && value != null) bucket[field] = value
}

function foldInto(map: Map<string, Bucket>, foldKey: string, atMs: number, at: string): Bucket {
  const existing = map.get(foldKey)
  if (existing) {
    // 최초 유입 시각을 남긴다 — 두 원천이 같은 사람을 다른 시각에 기록했을 때 늦은 쪽을 쓰면
    // "방금 들어온 리드"로 오독된다.
    if (atMs < existing.atMs) {
      existing.atMs = atMs
      existing.at = at
    }
    return existing
  }
  const created: Bucket = {
    foldKey,
    atMs,
    at,
    name: null,
    org: null,
    region: null,
    adName: null,
    origins: new Set<IntakeOrigin>(),
    compassLeadId: null,
    adminLeadId: null,
    sourceKind: null,
    reinflow: false,
    formLabel: null,
    response: null,
    owner: null,
  }
  map.set(foldKey, created)
  return created
}

/** 표시 키 — 레코드 id 기반. 어느 쪽도 없으면(있을 수 없지만) 접기 키 대신 시각으로 대체한다. */
function displayKey(bucket: Bucket): string {
  if (bucket.compassLeadId != null) return `c:${bucket.compassLeadId}`
  if (bucket.adminLeadId != null) return `a:${bucket.adminLeadId}`
  return `t:${bucket.atMs}`
}

export interface BuildIntakeFeedInput {
  /**
   * 어드민 리드 전량. null 이면 조회 실패(미측정) — 0 건과 구분한다.
   * last_inflow_at 이 실려 있어야 재문의(재유입)를 센다 — 없으면(컬럼 미적용 폴백) 생성 시각만으로 센다.
   */
  adminLeads: readonly LeadRecord[] | null
  /** Compass 리드(어제 00:00 이후 생성 또는 재유입). null 이면 브리지 다운(미측정). 인바운드 채널은 여기서 거른다. */
  compassLeads: readonly CompassIntakeLead[] | null
  windows: IntakeWindows
  /** Compass meta_ad_id → 광고명. 없으면 채널 라벨로 대체한다. */
  adNameById?: ReadonlyMap<string, string> | null
  /** 브리지 조회가 행 상한에 닿았는지 — 라우트가 판정해 넘긴다. */
  compassTruncated?: boolean
  maxItems?: number
  /** 직접 문의 목록 상한 — 하루치가 다 들어가도록 넉넉히 둔다. */
  maxDirectItems?: number
  /** 광고·자료·기타 목록 상한. */
  maxLeadItems?: number
}

/**
 * 두 원천의 오늘/어제 창을 각각 접어 건수와 최근 피드를 만든다.
 * 접기 키는 전화 정규화 키 하나뿐 — 없으면 원천별 고유 키라 절대 합쳐지지 않는다.
 */
export function buildIntakeFeed({
  adminLeads,
  compassLeads,
  windows,
  adNameById = null,
  compassTruncated = false,
  maxItems = 8,
  maxDirectItems = 24,
  maxLeadItems = 8,
}: BuildIntakeFeedInput): IntakeFeedResult {
  const todayFrom = timeOf(windows.todayStartIso) ?? 0
  const todayTo = timeOf(windows.nowIso) ?? Number.MAX_SAFE_INTEGER
  const yFrom = timeOf(windows.yesterdayStartIso) ?? 0
  const yTo = timeOf(windows.yesterdaySameTimeIso) ?? 0

  const today = new Map<string, Bucket>()
  const yesterday = new Map<string, Bucket>()

  for (const lead of adminLeads ?? []) {
    if (isTestLead(lead)) continue
    // 오늘·어제 창을 따로 판정한다(Compass 와 같은 규칙) — 재문의 병합은 행을 새로 만들지 않고
    // last_inflow_at 만 갱신하므로, 어제 생성되고 오늘 재문의한 리드는 어제엔 신규, 오늘엔 재유입으로 1건씩 잡힌다.
    // 두 창 모두 끝을 포함한다(오늘 = 00:00~지금, 어제 = 00:00~같은 시각).
    const perWindow: Array<[Map<string, Bucket>, LeadInflowEvent | null]> = [
      [today, leadInflowInWindow(lead, todayFrom, todayTo, { inclusiveEnd: true })],
      [yesterday, leadInflowInWindow(lead, yFrom, yTo, { inclusiveEnd: true })],
    ]
    for (const [map, event] of perWindow) {
      if (!event) continue
      const phoneKey = normalizePhoneKey(lead.phone)
      const key = phoneKey ? `p:${phoneKey}` : `a:${lead.id}`
      const bucket = foldInto(map, key, event.atMs, event.at)
      bucket.origins.add("admin")
      if (bucket.adminLeadId == null) bucket.adminLeadId = lead.id
      if (bucket.sourceKind == null) bucket.sourceKind = intakeSourceKindOfLead(lead)
      if (event.kind === "reinflow") bucket.reinflow = true
      if (bucket.formLabel == null) bucket.formLabel = intakeFormLabelOfLead(lead)
      if (bucket.response == null) bucket.response = adminResponseState(lead)
      fill(bucket, "name", clean(lead.name))
      fill(bucket, "org", clean(lead.org))
      fill(bucket, "owner", clean(lead.assigned_to))
      fill(bucket, "adName", clean(getMetaAdInfo(lead)?.ad ?? lead.source_detail))
    }
  }

  for (const lead of compassLeads ?? []) {
    // 인바운드·가져오기(NEO 스텁) Compass 리드는 마케팅 유입이 아니다 — Compass mktLeadCond 와 같은 규칙.
    // 같은 전화의 어드민 리드가 있으면 그 리드는 어드민 원천으로 그대로 센다(접기 상대만 없어진다).
    if (!isCompassMarketingChannel(lead.channel)) continue
    // 오늘·어제 창을 따로 판정한다 — 어제 생성되고 오늘 재유입한 리드는 어제엔 신규, 오늘엔 재유입으로
    // 양쪽에 1건씩 잡힌다(어드민 리드와 달리 한 행이 두 번 유입할 수 있다).
    const perWindow: Array<[Map<string, Bucket>, CompassInflowEvent | null]> = [
      [today, compassInflowInWindow(lead, todayFrom, todayTo)],
      [yesterday, compassInflowInWindow(lead, yFrom, yTo)],
    ]
    for (const [map, event] of perWindow) {
      if (!event) continue
      // 뷰의 phone_key 는 이미 정규화된 값이지만 한 번 더 통과시킨다 — 규칙이 어긋나면
      // 두 원천이 조용히 안 접히는 쪽으로 실패하므로(중복 노출), 여기서 같은 함수로 고정한다.
      const phoneKey = normalizePhoneKey(lead.phone_key)
      const key = phoneKey ? `p:${phoneKey}` : `c:${lead.id}`
      const bucket = foldInto(map, key, event.atMs, event.at)
      bucket.origins.add("compass")
      if (bucket.compassLeadId == null) bucket.compassLeadId = lead.id
      if (bucket.sourceKind == null) bucket.sourceKind = "ad"
      if (event.kind === "reinflow") bucket.reinflow = true
      if (bucket.response == null) bucket.response = compassResponseState(lead.stage)
      fill(bucket, "name", clean(lead.name))
      fill(bucket, "org", clean(lead.academy))
      fill(bucket, "region", clean(lead.region))
      fill(bucket, "owner", clean(lead.owner))
      const adName = lead.meta_ad_id ? adNameById?.get(lead.meta_ad_id) : undefined
      fill(bucket, "adName", clean(adName) ?? clean(lead.channel) ?? clean(lead.platform))
    }
  }

  const adminMeasured = adminLeads != null
  const compassMeasured = compassLeads != null
  const measured = adminMeasured || compassMeasured

  // 동시각 동률은 접기 키로 갈라 전순서를 만든다(내부 키라 응답에는 나가지 않는다).
  const sorted = [...today.values()].sort((a, b) => b.atMs - a.atMs || a.foldKey.localeCompare(b.foldKey))
  const toItem = (bucket: Bucket): IntakeFeedItem => ({
      key: displayKey(bucket),
      at: bucket.at,
      name: bucket.name,
      org: bucket.org,
      region: bucket.region,
      adName: bucket.adName,
      // 표시 순서를 고정한다(Set 삽입 순서에 화면이 흔들리지 않게).
      origins: (["admin", "compass"] as const).filter((origin) => bucket.origins.has(origin)),
      compassLeadId: bucket.compassLeadId,
      adminLeadId: bucket.adminLeadId,
      sourceKind: bucket.sourceKind ?? "other",
      formLabel: bucket.formLabel,
      response: bucket.response,
      owner: bucket.owner,
      reinflow: bucket.reinflow,
    })
  const items = sorted.slice(0, maxItems).map(toItem)
  const directItems = sorted.filter((bucket) => isDirectIntakeKind(bucket.sourceKind)).slice(0, maxDirectItems).map(toItem)
  const leadItems = sorted.filter((bucket) => !isDirectIntakeKind(bucket.sourceKind)).slice(0, maxLeadItems).map(toItem)

  let overlapCount = 0
  let todayReinflowCount = 0
  const todayBySource: Record<IntakeSourceKind, number> = { homepage: 0, ad: 0, intake: 0, resources: 0, other: 0 }
  for (const bucket of today.values()) {
    if (bucket.origins.size > 1) overlapCount += 1
    if (bucket.reinflow) todayReinflowCount += 1
    todayBySource[bucket.sourceKind ?? "other"] += 1
  }

  return {
    todayCount: today.size,
    todayReinflowCount,
    todayBySource,
    yesterdayCount: yesterday.size,
    // 양쪽 다 미측정이면 0−0=0 이 아니라 "비교 불가"다.
    delta: measured ? today.size - yesterday.size : null,
    overlapCount,
    items,
    directItems,
    leadItems,
    adminMeasured,
    compassMeasured,
    compassTruncated,
    windows,
  }
}
