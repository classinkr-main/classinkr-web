// 어드민 네비게이션 SSOT — 사이드바(AdminSidebar)와 커맨드 팔레트(AdminCommandPalette)가
// 공유하는 순수 데이터/타입 모듈. React 상태·브라우저 API를 쓰지 않으므로 "use client" 불필요.
import type { LucideIcon } from "lucide-react"
import {
  Activity,
  BarChart2,
  Bot,
  Building2,
  CalendarDays,
  Code2,
  FileText,
  Layers,
  LayoutDashboard,
  Magnet,
  Megaphone,
  MessageSquarePlus,
  PackageCheck,
  ReceiptText,
  Settings,
  Sparkles,
  Users,
} from "lucide-react"

import { ADMIN_AI_HREF, adminAiMode, isAdminAiPreviewEnabled } from "@/lib/admin-ai/preview"

/**
 * 운영 정본 역할은 SUPER_ADMIN / ADMIN / BRANCH 3종이다.
 * EDITOR / VIEWER / PARTNER는 기존 프로필·세션을 깨지 않기 위한 nav 호환 값이며,
 * 신규 권한 모델의 역할 단계로 취급하지 않는다.
 *
 * 이 타입은 이제 CS 콘솔 가로 메뉴(cs/CsConsoleNav)와 세션 role 정규화에만 쓰인다.
 * 사이드바 항목별 roles 필드는 2026-09-10 전면 공개 전환으로 제거됐다 — 항목을 역할로 거르지
 * 않는다(2026-11-20 전체/간소 사이드바도 기본 숨김일 뿐 거르지 않는다, admin-nav-access.ts).
 * 실제 데이터·동작 권한은 각 API의 관리자 가드와 capability 검사가 강제한다.
 */
export type AdminRole = "SUPER_ADMIN" | "ADMIN" | "EDITOR" | "VIEWER" | "BRANCH" | "PARTNER"
export type AdminNavSection = "home" | "sales" | "marketing" | "cs" | "system"

/**
 * 사이드바 범주 — 선언 순서 = 렌더 순서(홈 → 영업·고객 → 주문·매출 → 마케팅·분석 → 고객 지원 → 시스템).
 * (2026-11-09 사이드바 재배치 D안) 7개를 품던 "고객·매출"(customer)을 영업·고객(customer 키 유지)과
 * 주문·매출(revenue)로 나누고, CS 콘솔을 콘텐츠 밑에 두려고 고객 지원(support)을 따로 세웠다
 * (docs/active/admin-sidebar-reorder-fold-plan-2026-11-09.md).
 */
export type AdminNavCategory = "home" | "customer" | "revenue" | "growth" | "support" | "system"

export interface AdminNavItem {
  href: string
  label: string
  icon: LucideIcon
  section: AdminNavSection
  badge?: string
  /** 커맨드 팔레트 검색어 — 공백 구분, 한/영 병기 */
  keywords?: string
  /**
   * 접힘 자리에 들어갔을 때 묶이는 범주 — 사이드바는 접힌 탭을 범주마다 따로 접는다(2026-11-09).
   * 상시 항목에도 전부 지정한다 — 개인 설정으로 상시 항목도 접힘으로 내려갈 수 있고, 그때 범주가
   * 없으면 "system" 폴백에 걸려 엉뚱한 묶음에 박힌다(예: 하드웨어 재고).
   */
  category?: AdminNavCategory
  /** 아직 다듬는 중인 화면 — 사이드바에서 회색 톤 + 뱃지로 렌더한다. */
  maturity?: "wip"
}

export const ADMIN_NAV_CATEGORY_META: Record<AdminNavCategory, { label: string }> = {
  home: { label: "홈" },
  customer: { label: "영업·고객" },
  revenue: { label: "주문·매출" },
  growth: { label: "마케팅·분석" },
  support: { label: "고객 지원" },
  system: { label: "시스템" },
}

export const ADMIN_NAV_CATEGORIES = Object.keys(ADMIN_NAV_CATEGORY_META) as AdminNavCategory[]

// CS 콘솔 가로 메뉴(cs/CsConsoleNav)가 쓰는 롤 묶음. 사이드바는 더 이상 롤로 항목을 거르지
// 않지만(전면 공개), 콘솔 안쪽 가로 메뉴는 기존 가시성을 그대로 유지한다.
export const STAFF_ADMIN: AdminRole[]  = ["SUPER_ADMIN", "ADMIN"]
export const STAFF_EDITOR: AdminRole[] = ["SUPER_ADMIN", "ADMIN", "EDITOR"]

/**
 * 세션에 저장된 role 문자열(대소문자·레거시 소문자 혼재)을 AdminRole로 정규화한다.
 * AdminSidebar에 있던 것을 nav SSOT로 올린 것 — CS 콘솔 내비도 같은 정규화를 써야
 * 두 내비의 권한 필터가 갈리지 않는다. 로직 변경 없음.
 */
export function normalizeAdminRole(role: string): AdminRole {
  const normalized = role.trim()

  if (normalized === "admin" || normalized === "ADMIN") return "ADMIN"
  if (normalized === "branch" || normalized === "BRANCH") return "BRANCH"
  if (normalized === "partner" || normalized === "PARTNER") return "PARTNER"
  if (normalized === "SUPER_ADMIN") return "SUPER_ADMIN"
  if (normalized === "EDITOR") return "EDITOR"
  if (normalized === "VIEWER") return "VIEWER"

  return "ADMIN"
}

// AI 올인원 항목 — 시안 스위치가 켜졌을 때만 ADMIN_NAV 의 공통 업무 메뉴 뒤에 들어간다(아래 배열 주석).
// 실제 모드(서버 1단계)에서는 "시안" 배지를 달지 않는다 — 실제 자료로 답한다(검토 안전-4).
const ADMIN_AI_NAV_ITEM: AdminNavItem = { href: ADMIN_AI_HREF, label: "AI 올인원", icon: Sparkles, section: "home", ...(adminAiMode() === "live" ? {} : { badge: "시안" }), category: "home", maturity: "wip", keywords: "ai 올인원 갈매봇 챗봇 어시스턴트 오더 원격 오더 오더함 카탈로그 assistant order" }

// IA 재편(2026-07-04): 6섹션 → 4섹션 병합. "너무 세분화" 해소 — 비즈니스 분석(Analytics)은
// marketing으로, 매출 성과(KR Team·매출 장부)는 sales로 옮겨 잡탕이던 "분석" 섹션을 해체.
// 트래픽은 Analytics '방문자' 탭으로 흡수됐다 — /admin/traffic 은 그 탭으로 리다이렉트만 한다(2026-11-03).
// 섹션 부제(설명 줄)는 사이드바에서 미렌더 — 시각 밀도만 낮춘다(팔레트 그룹은 label만 사용).
// (이전 재편) 자료 퍼널=/lead-magnets 통일, 하드웨어=SCM 운영 콘솔이라 system, 챗봇→docs?tab=gaps 흡수.
// (2026-07-17) CS 탭 외부/내부 이원화 — "챗봇 운영·보강 큐" 겸직 항목을 "챗봇 운영"(/admin/chatbot,
// 외부 공개 운영 대시보드)과 "문서 보강 큐"(/admin/docs?tab=gaps, 챗봇+내부CS 공유 큐)로 재분리.
// (2026-07-27) CS 어드민 콘솔 IA 재구성 — cs 섹션 5 → 3항목. 아래 cs 블록 주석 참조.
// (2026-07-29 탭 재구성) 배열 순서 = 사이드바 상시 목록 순서다(resolveNavAccess가 선언 순서를 그대로 쓴다).
// 캘린더가 첫 화면이라 맨 앞으로 올렸다. section 필드는 팔레트 그룹 라벨용으로 그대로 둔다.
// 상시 후보에도 category를 붙인다 — 프리셋에 따라 이 항목들이 기타로 내려갈 수 있고,
// 그때 범주가 없으면 "시스템" 폴백에 걸려 하드웨어 재고가 시스템 그룹에 박힌다.
// (2026-08-18 CS 진입점 단일화 + 범주 정렬) cs 섹션 3항목 → CS 콘솔 1항목(아래 CS 콘솔 주석 참조).
// 같은 결정으로 상시 목록도 기타처럼 범주 소제목으로 묶어 렌더한다(resolveNavAccess의 primaryGroups).
// 선언 순서를 범주 연속 블록(고객·매출 → 마케팅·분석 → 시스템)으로 정리해 "범주 묶음 = 재정렬 없는
// 분할"을 유지한다 — CS 콘솔이 고객·매출 블록(하드웨어 재고 뒤)으로 옮겨 선언된 이유.
// section 필드는 계속 팔레트 그룹 라벨용이다.
// (2026-09-01 Overview 최상단 고정 — 사이드바 정렬 요청) Overview 전용 "home" 범주를 신설해
// ADMIN_NAV_CATEGORY_META 맨 앞에 두고 선언도 배열 맨 앞으로 옮겼다. groupNavByCategory가 범주
// 선언 순서로 그룹을 내보내므로 Overview의 그룹이 항상 첫 그룹으로 렌더된다.
// (2026-09-10 전면 공개) 항목별 roles 필드를 제거했다 — 이 배열은 누구에게도 걸러지지 않는다.
// (2026-11-20) 기본 배치는 계정에 따라 둘이다: 아래 설명은 전체 사이드바 계정의 것이고, 간소 계정은
// Overview·매출 장부·견적·문서·하드웨어 재고만 상시다(admin-nav-access.ts SIMPLE_NAV_PRIMARY_HREFS).
// (2026-11-09 사이드바 재배치 D안) 순서를 하루 동선(일정 → 문의·고객 → 견적·출고 → 매출 성과 → 마케팅
// → 고객 지원 → 시스템)으로 다시 놓고 범주를 업무 단위로 나눴다 — 홈 · 영업·고객(캘린더·CRM) ·
// 주문·매출(견적·문서·하드웨어 재고·KR Team·매출 장부) · 마케팅·분석 · 고객 지원(CS 콘솔) · 시스템.
// CS 콘솔은 운영자 요청으로 콘텐츠 바로 밑이다 — 그래서 마케팅·분석 블록 뒤의 고객 지원 범주로 선언한다.
// 상시는 DEFAULT_PRIMARY_HREFS(admin-nav-access.ts, 개수는 그 상수 위 주석이 정본)이고 소제목 없이 범주
// 사이 간격만 두고 그린다. 구분선 아래에서 전체 사이드바는 탭을 나열하고, 간소 사이드바는 범주별로 접는다.
// 근거·시안: docs/active/admin-sidebar-reorder-fold-plan-2026-11-09.md.
// **이 배열의 선언 순서를 바꾸면 상시 목록 순서와 접힘 묶음이 함께 흔들린다** — 상시 업무 메뉴 네 개 뒤에 나머지를 배치한다.
export const ADMIN_NAV: AdminNavItem[] = [
  { href: "/admin/overview", label: "Overview", icon: LayoutDashboard, section: "home", category: "home", keywords: "홈 대시보드 overview home" },
  { href: "/admin/branch/ledger", label: "매출 장부", icon: ReceiptText, section: "sales", badge: "MVP", category: "revenue", maturity: "wip", keywords: "매출 장부 ledger rev dsh kpi 수치 검수 sales 콕핏" },
  { href: "/admin/quotes", label: "견적·문서", icon: FileText, section: "sales", category: "revenue", keywords: "견적 계약 영수증 quote contract receipt" },
  { href: "/admin/hardware", label: "하드웨어 재고", icon: PackageCheck, section: "sales", category: "revenue", keywords: "하드웨어 재고 입고 출고 hardware inventory stock ops" },

  // (2026-09-29) AI 올인원 — 갈매봇 대화·오더함·AI 도구 바로가기·오더 카탈로그. 어느 화면에서나 뜨는
  // 갈매봇 위젯(components/admin/ai)의 전체 화면판이다. home 범주 블록 안, Overview 바로 아래.
  // 서버 오더 엔진이 붙기 전이라 시안(샘플 데이터)으로 동작한다 — maturity "wip".
  // (2026-10-19 통합 병합) 기획 D13 — 시안 스위치(NEXT_PUBLIC_ADMIN_AI_PREVIEW=1)가 꺼져 있으면(기본)
  // 이 항목은 배열에 없다(lib/admin-ai/preview.ts). 그때 전체는 17이다.
  ...(isAdminAiPreviewEnabled() ? [ADMIN_AI_NAV_ITEM] : []),

  // 영업·고객 — 하루의 첫 동선: 오늘 일정 → 들어온 문의·고객(CRM 배지).
  { href: "/admin/calendar", label: "캘린더", icon: CalendarDays, section: "sales", category: "customer", keywords: "캘린더 일정 calendar schedule 행사 이벤트 event 웨비나 공개 행사" },
  { href: "/admin/crm", label: "CRM", icon: Users, section: "sales", category: "customer", keywords: "crm 한국팀 매출 korea" },

  // KR Team은 장부와 같은 범주에서 접힘으로 둔다.
  { href: "/admin/branch", label: "KR Team", icon: Building2, section: "sales", category: "revenue", keywords: "지사 브랜치 branch kr team 매출 성과" },

  // 마케팅·분석 — 허브 → 캠페인 → 분석 → 콘텐츠 → 자료.
  // 메시지 발송 허브(이메일·문자·카카오, /admin/marketing)는 캠페인의 "메시지" 탭으로 흡수 — 라우트는 redirect 유지.
  // (2026-09-14) 라벨 "캠페인" → "마케팅": 허브가 한눈에·상세·데이터 3층의 마케팅 홈이 됐다. 라우트는 그대로(N3 보류).
  { href: "/admin/campaigns", label: "마케팅", icon: Megaphone, section: "marketing", category: "growth", keywords: "마케팅 marketing 한눈에 대시보드 dashboard 캠페인 이메일 campaign email 메시지 발송 문자 sms 카카오 kakao 알림톡 솔라피 solapi 광고비 리드 cpl 퍼널" },
  // 크로스채널 캠페인 관리 — 이메일·문자·행사·Meta 실행을 하나의 캠페인 개체로 묶고 롤업(D1).
  // (2026-10) 마케팅 프로젝트(D3, 캠페인을 묶는 상위 개체)가 이 화면의 "프로젝트" 탭으로 들어왔다 —
  // 예전 /admin/campaigns/projects 항목은 내렸고 그 주소는 ?view=projects 로 넘긴다(⌘K 는 허브 자식 명령).
  { href: "/admin/campaigns/manage", label: "캠페인 관리", icon: Layers, section: "marketing", category: "growth", keywords: "캠페인 관리 크로스채널 통합 롤업 연결 마케팅 프로젝트 묶음 예산 소진 campaign manage cross-channel rollup project budget" },
  // (2026-07-29 탭 재구성) 공개 행사(/admin/events)는 캘린더 항목으로 흡수됐다 —
  // 캘린더는 이미 source: "event"로 공개 행사를 그리고 있어 화면 병합이 아니라 nav 항목만 내린 것이다.
  // 방문자/트래픽은 이 항목의 '방문자' 탭(기본 탭)이다. /admin/traffic 은 리다이렉트만 남았다(2026-11-03).
  { href: "/admin/analytics", label: "Analytics", icon: BarChart2, section: "marketing", category: "growth", keywords: "analytics 분석 통계 방문자 트래픽 traffic 추적 pixel 계측 홈페이지 흐름" },
  { href: "/admin/blog", label: "콘텐츠", icon: FileText, section: "marketing", category: "growth", keywords: "블로그 콘텐츠 blog content" },
  { href: "/admin/lead-magnets", label: "자료 퍼널", icon: Magnet, section: "marketing", category: "growth", keywords: "자료 퍼널 리드마그넷 material funnel download lead magnet" },

  // 고객 지원 — CS 콘솔. 고객 지원 진입점 단일화(2026-08-18). 사이드바의 CS 항목은 이것 하나다.
  // 가이드 문서(/admin/docs)·내부 CS(/admin/cs-chatbot)는 콘솔 가로 메뉴
  // (components/admin/cs/CsConsoleNav.tsx)의 하위 메뉴로 이미 들어간 화면이라 최상위 nav에서
  // 내렸다 — 공개 행사·트래픽과 같은 "다른 화면의 하위 메뉴가 된 표면은 최상위에 중복 노출하지
  // 않는다" 원칙. 라우트·딥링크는 그대로 살아 있고, ⌘K는 이 항목의 자식 커맨드
  // (AdminCommandPalette의 PALETTE_CHILD_COMMANDS)로 두 화면을 계속 노출한다.
  // /admin/chatbot은 외부(고객)·내부(사내) 두 축을 잇는 콘솔의 첫 화면이라 진입점으로 삼는다.
  // (2026-11-09) 운영자 요청으로 상시 목록에서 콘텐츠 바로 밑에 온다 — 그 자리를 범주 연속 블록 안에서
  // 지키려고 영업·고객(customer)에서 고객 지원(support) 범주로 옮겼다. 시스템 관리면이 아니라
  // 일상 고객 지원 업무면이라는 판단(2026-08-18)은 그대로다.
  { href: "/admin/chatbot", label: "CS 콘솔", icon: Bot, section: "cs", category: "support", keywords: "cs 문의 cs 문의 탭 cs 문의 대시보드 cs 콘솔 고객 지원 챗봇 운영 지표 골든셋 품질 평가 알파 준비도 chatbot ops console 채널톡 상담 문의 채팅 channel talk chat inbox 보강 큐 미해결 gaps 질문 패턴 가이드 문서 docs guide faq 추천질문 카테고리 리디렉트 내부 cs 상담 도우미 대기열 본사 확인 운영 도구 internal support assistant" },

  // 운영·시스템 — Overview는 맨 위 "home" 범주로 옮겨졌다(2026-09-01, 배열 상단 주석 참조).
  // 회원 관리는 Settings "회원" 탭(?tab=members)으로 흡수됨 — /admin/users는 그 탭으로 redirect 스텁.
  // ⌘K 검색어(회원·사용자·권한)를 Settings 항목 keywords에 병합해 검색성 보존.
  { href: "/admin/settings", label: "설정", icon: Settings, section: "system", category: "system", keywords: "설정 settings 환경 회원 사용자 users 권한 계정" },
  { href: "/admin/requests", label: "요청", icon: MessageSquarePlus, section: "system", category: "system", keywords: "오류 버그 개선 문의 로그 캡처 테스트" },
  { href: "/admin/dev", label: "개발 도구", icon: Code2, section: "system", category: "system", keywords: "개발 dev 버그 패치노트" },
  // 운영 상태는 전원 기본 숨김(DEFAULT_HIDDEN_HREFS)이라 시스템 블록 맨 뒤에 둔다.
  { href: "/admin/ops", label: "운영 상태", icon: Activity, section: "system", category: "system", keywords: "ops health 상태 통합 크론 cron automation" },
]

// 섹션 부제(description)는 사이드바에서 미렌더 — 팔레트 그룹 라벨과 코드 문서용으로만 유지.
export const ADMIN_NAV_SECTION_META: Record<AdminNavSection, { label: string; description: string }> = {
  home: { label: "홈", description: "오늘 먼저 볼 운영 허브" },
  sales: { label: "영업·매출", description: "CRM·견적·하드웨어 재고·매출 성과·장부" },
  marketing: { label: "마케팅·분석", description: "캠페인·콘텐츠·리드·웹 분석" },
  cs: { label: "고객 지원", description: "CS 콘솔 — 외부(고객)·내부(사내) 축 가로 메뉴" },
  system: { label: "운영·시스템", description: "상태·설정·권한" },
}

/** 섹션 렌더 순서 — ADMIN_NAV_SECTION_META 선언 순서를 따른다. */
export const ADMIN_NAV_SECTIONS = Object.keys(ADMIN_NAV_SECTION_META) as AdminNavSection[]

export interface CrmChildNavItem {
  href: string
  label: string
  /** 커맨드 팔레트 검색어 */
  keywords?: string
  /** pathname prefix 기반 active 판별(순수 함수) */
  match: (pathname: string) => boolean
}

// CRM 진입 시 사이드바에서 펼치는 하위 섹션(= 기존 상단 탭의 이전). 활성 판별은 경로 prefix.
// CRM 핵심 탭 — 현황(후속조치+분석+시각화) · 고객(DB·360·연락입력·라벨링) · 기록(전체 로그) · 참석자 입력
// · 검수(매칭 인박스·매출시트 = 백오피스 표면의 상설 진입점, top-nav 재팽창 없이 하위탭으로만).
// 돈흐름(deals)은 어드민(딜보드·견적)과 겹쳐 최상위에서 내림 — 라우트는 보존, active는 현황 탭 귀속.
// (2026-09-25) 기록·입력함은 전원 기본 숨김이다(개인 설정으로 다시 표시) — 배열에서 빼지 않는다.
// 숨김 판정은 admin-nav-access.ts 의 resolveCrmSubnavAccess 가 하고, ⌘K 는 이 표를 거르지 않는다.
export const CRM_CHILD_NAV: CrmChildNavItem[] = [
  {
    href: "/admin/crm",
    label: "현황",
    keywords: "crm 현황 후속조치 인사이트 딜 매출",
    match: (p) =>
      p === "/admin/crm" ||
      p.startsWith("/admin/crm/insights") ||
      (p.startsWith("/admin/crm/deals") && !p.startsWith("/admin/crm/deals/rev-sheet")) ||
      p.startsWith("/admin/crm/revenue") ||
      (p.startsWith("/admin/crm/partners") && !p.startsWith("/admin/crm/partners/customers")),
  },
  {
    href: "/admin/crm/customers/unified",
    label: "고객DB",
    keywords: "고객 통합 거래처 unified customers db 360",
    match: (p) => p.startsWith("/admin/crm/customers") || p.startsWith("/admin/crm/partners/customers"),
  },
  {
    href: "/admin/crm/activity",
    label: "기록",
    keywords: "기록 활동 로그 activity log 히스토리",
    match: (p) => p.startsWith("/admin/crm/activity"),
  },
  {
    href: "/admin/crm/capture",
    label: "입력함",
    keywords: "입력함 참석자 입력 캡처 capture 행사 명함 붙여넣기",
    match: (p) => p.startsWith("/admin/crm/capture"),
  },
  // 검수·백오피스 — 매칭 인박스가 홈. 검수 표면(매칭/매출시트)의 상설 도달 경로(CRM-4).
  {
    href: "/admin/crm/matching",
    label: "검수",
    keywords: "검수 매칭 인박스 데이터 점검 matching 매출시트 rev sheet 백오피스",
    match: (p) =>
      p.startsWith("/admin/crm/matching") ||
      p.startsWith("/admin/crm/deals/rev-sheet"),
  },
]

/** CRM 고객DB 보조 탭 키 — CrmSubnav 보조 탭 줄의 활성 판정 키이기도 하다. */
export type CrmCustomersSubKey = "unified" | "leads" | "intake" | "accounts" | "segments" | "map" | "tags"

export interface CrmCustomersChildNavItem {
  key: CrmCustomersSubKey
  href: string
  label: string
  /** 커맨드 팔레트 검색어 — 공백 구분, 한/영 병기 */
  keywords?: string
}

// CRM 고객DB 보조 탭(2차 줄) 정본 — 순수 데이터만 둔다(아이콘은 CrmSubnav가 key로 붙인다).
// CrmSubnav 안에만 있던 표를 여기로 올린 이유(2026-09-25 CRM 하위 탭 숨김): 개인 숨김 키
// (nav_overrides 의 crm:<href>)를 검증하는 정규화(admin-nav-access.ts)는 API 라우트도 import 하는
// 순수 모듈이라 "use client" 컴포넌트의 표를 볼 수 없다. 편집기·모바일 헤더 라벨 테스트도 이 표를 본다.
// 배열 순서 = 보조 탭 표시 순서. 세그먼트(허브)는 원천 고객 뒤·지도 앞(CRM 탭 개편 목업 C).
// 통합(unified)의 href 는 1차 탭 "고객DB"(CRM_CHILD_NAV)와 같다 — 둘 다 숨길 수 없는 착지다.
export const CRM_CUSTOMERS_CHILD_NAV: CrmCustomersChildNavItem[] = [
  { key: "unified", href: "/admin/crm/customers/unified", label: "통합" },
  { key: "leads", href: "/admin/crm/customers/leads", label: "리드" },
  { key: "intake", href: "/admin/crm/customers/intake", label: "접수" },
  { key: "accounts", href: "/admin/crm/customers/accounts", label: "원천 고객" },
  {
    key: "segments",
    href: "/admin/crm/customers/segments",
    label: "세그먼트",
    keywords: "세그먼트 허브 저장 세그먼트 조건 빌더 자동 태그 segment segments saved filter",
  },
  { key: "map", href: "/admin/crm/customers/map", label: "지도" },
  { key: "tags", href: "/admin/crm/customers/tags", label: "태그" },
]
