import { INTRO_CASES, INTRO_CASES_PATH, INTRO_PATH, getIntroCasePath } from "@/lib/introduction/content"
import { LANDING_PAGES } from "@/lib/landing-pages"
import { toAbsoluteUrl } from "@/lib/seo"

export type SiteLinkItem = {
  label: string
  path: string
  description: string
  badge?: string
  keywords?: readonly string[]
}

export type SiteLinkGroup = {
  id: string
  title: string
  description: string
  links: SiteLinkItem[]
}

export const SITE_LINK_GROUPS: SiteLinkGroup[] = [
  {
    id: "home",
    title: "핵심 랜딩",
    description: "상담, 캠페인, 운영 채널에서 가장 자주 공유하는 진입점입니다.",
    links: [
      {
        label: "메인 랜딩",
        path: "/",
        description: "공개 홈페이지 첫 화면",
        badge: "홈",
      },
      {
        label: "회사 소개",
        path: "/about",
        description: "브랜드와 회사 소개 페이지",
      },
      {
        label: "도입 문의",
        path: "/contact",
        description: "상담 문의와 리드 수집 페이지",
      },
      { label: "쇼룸 방문 예약", path: "/showroom", description: "클래스인 제품 체험 및 방문 신청" },
    ],
  },
  {
    id: "campaigns",
    title: "캠페인 랜딩",
    description: "학원 유형에 맞춰 제품과 운영 방식을 소개하는 고객 공유용 페이지입니다.",
    links: LANDING_PAGES.filter((page) => !page.archived).map((page) => ({
      label: page.label,
      path: `/l/${page.slug}`,
      description: page.description,
      keywords: page.aliases.map((alias) => toAbsoluteUrl(`/l/${alias}`)),
    })),
  },
  // 서비스 소개서 랜딩(2026-11-06). 대표 1개 + 상황별 전달 자료 2개 + 문서형 원문 + 사례.
  {
    id: "introduction",
    title: "서비스 소개서",
    description: "상담 전·후 고객에게 보내는 소개 랜딩입니다. 대표 랜딩 외에 상황에 맞는 전달용 랜딩을 고릅니다.",
    links: [
      {
        label: "서비스 소개서",
        path: INTRO_PATH,
        description: "클래스인·클래스인 X·수업 영상·사례를 한 장에 담은 대표 랜딩",
        badge: "대표",
      },
      {
        label: "문제→해결 스토리",
        path: `${INTRO_PATH}/story`,
        description: "'수업 준비 도구가 너무 많다'에서 시작하는 설득형 — 처음 검토하는 원장님께",
        badge: "전달용",
      },
      {
        label: "현장 사례 중심",
        path: `${INTRO_PATH}/proof`,
        description: "실제 교실 사진·사례 17곳으로 보여 주는 신뢰형 — 사례를 묻는 고객께",
        badge: "전달용",
      },
      {
        label: "소개서 전체(문서형)",
        path: `${INTRO_PATH}/full`,
        description: "Notion 원문 전체 — 도입 배경·타사 비교표·하드웨어 스펙 토글 포함",
        badge: "원문",
      },
      {
        label: "고객 사례 목록",
        path: INTRO_CASES_PATH,
        description: `스마트 교실 구성 사례 ${INTRO_CASES.length}곳 — 공교육·사교육·기타교육 필터`,
      },
    ],
  },
  // 사례 목록은 lib/introduction/content.ts 의 INTRO_CASES 에서 만든다 — 사례를 더하면 여기도 따라온다.
  {
    id: "cases",
    title: "서비스 소개서 · 고객 사례",
    description: "사례를 묻는 고객에게 바로 보내기 좋은 기관별 사례 주소입니다.",
    links: INTRO_CASES.map((item) => ({
      label: item.name,
      path: getIntroCasePath(item.slug),
      description: item.summary.replace(/\*\*(.+?)\*\*/g, "$1"),
      badge: `${item.sector} · ${item.country}`,
    })),
  },
  {
    id: "pricing",
    title: "가격·도입",
    description: "견적 안내와 결제 전환에 연결되는 주소입니다.",
    links: [
      {
        label: "가격 안내",
        path: "/pricing",
        description: "플랜과 가격 구조 안내",
      },
      {
        label: "가격 시뮬레이션",
        path: "/pricing/simulator",
        description: "기관 규모별 예상 비용 계산",
        badge: "계산기",
      },
      {
        label: "가격 시뮬레이션(KRW)",
        path: "/pricing/simulator/krw",
        description: "1 CNY=200원, 1 USD=1,500원 기준 원화 환산",
        badge: "KRW",
      },
      {
        label: "체크아웃",
        path: "/checkout",
        description: "소프트웨어 플랜 결제 페이지",
      },
    ],
  },
  {
    id: "products",
    title: "제품·자료",
    description: "제품 소개와 자료 탐색에 쓰는 고정 경로입니다.",
    links: [
      {
        label: "제품 소개",
        path: "/product",
        description: "Classin Home 제품 전체 소개",
      },
      {
        label: "소프트웨어",
        path: "/product/sw",
        description: "SW 기능과 운영 흐름 소개",
      },
      {
        label: "하드웨어",
        path: "/product/hw",
        description: "HW 구성과 설치 안내",
      },
      { label: "수업 녹화", path: "/product/recording", description: "자동 녹화와 다시보기 안내" },
      { label: "AI 강의 평가", path: "/product/ai-report", description: "수업 녹화 기반 AI 강의 평가와 리포트 소개" },
      { label: "앱 다운로드", path: "/download", description: "PC 및 모바일 클래스인 앱 설치" },
      {
        label: "자료실",
        path: "/resources",
        description: "다운로드 및 운영 자료",
      },
      {
        label: "문서",
        path: "/docs",
        description: "카테고리형 가이드 문서",
      },
      {
        label: "문서 검색",
        path: "/docs/search",
        description: "문서 검색 화면",
      },
    ],
  },
  {
    id: "guides",
    title: "문서 카테고리",
    description: "상담/지원 답변에서 바로 연결하기 좋은 문서 섹션입니다.",
    links: [
      { label: "첫 주 사용 가이드", path: "/docs/first-week", description: "처음 도입한 기관의 계정·수업 준비 순서" },
      {
        label: "도입 시작",
        path: "/docs/start",
        description: "도입 전 FAQ와 시작 가이드",
      },
      {
        label: "소프트웨어 문서",
        path: "/docs/software",
        description: "소프트웨어 운영 가이드",
      },
      {
        label: "관리자 문서",
        path: "/docs/admin",
        description: "관리자 콘솔과 운영 표준",
      },
      {
        label: "교사용 문서",
        path: "/docs/teacher",
        description: "수업 개설과 강의 운영 가이드",
      },
      {
        label: "학생용 문서",
        path: "/docs/student",
        description: "학생 참여와 학습 흐름 안내",
      },
      {
        label: "하드웨어 문서",
        path: "/docs/hardware",
        description: "하드웨어 설치와 운영 안내",
      },
      {
        label: "스마트보드 문서",
        path: "/docs/board",
        description: "전자칠판 사용과 문제 해결",
      },
    ],
  },
  {
    id: "content",
    title: "콘텐츠·소식",
    description: "블로그, 이벤트, 업데이트 공유용 링크입니다.",
    links: [
      {
        label: "블로그",
        path: "/blog",
        description: "콘텐츠 목록",
      },
      {
        label: "이벤트",
        path: "/events",
        description: "진행/종료 이벤트 목록",
      },
      {
        label: "업데이트",
        path: "/updates",
        description: "제품과 운영 변경 사항",
      },
      {
        label: "FAQ",
        path: "/faq",
        description: "자주 묻는 질문",
      },
    ],
  },
  {
    id: "policies",
    title: "운영·정책",
    description: "정책과 데이터 삭제 요청처럼 안내 문구에 자주 들어가는 주소입니다.",
    links: [
      {
        label: "개인정보 처리방침",
        path: "/privacy",
        description: "개인정보 처리방침",
      },
      {
        label: "이용약관",
        path: "/terms",
        description: "서비스 이용약관",
      },
      {
        label: "데이터 삭제 요청",
        path: "/data-deletion",
        description: "사용자 데이터 삭제 요청 안내",
      },
    ],
  },
  {
    id: "archived-campaigns",
    title: "지난 캠페인",
    description: "종료된 캠페인의 안내 페이지입니다.",
    links: LANDING_PAGES.filter((page) => page.archived).map((page) => ({
      label: page.label,
      path: `/l/${page.slug}`,
      description: page.description,
      keywords: page.aliases.map((alias) => toAbsoluteUrl(`/l/${alias}`)),
      badge: "종료",
    })),
  },
]

export const LIVE_SITE_LINK_GROUPS = [
  { id: "events", title: "공개 행사", description: "행사에서 게시한 신청·상세 페이지입니다." },
  { id: "resources", title: "다운로드 자료", description: "자료실에 게시된 자료 신청 페이지입니다." },
] as const

export type LiveSiteLinkGroupId = typeof LIVE_SITE_LINK_GROUPS[number]["id"]

export interface LiveSiteLinksResponse {
  links: Partial<Record<LiveSiteLinkGroupId, SiteLinkItem[]>>
  unavailable: LiveSiteLinkGroupId[]
}

export function listSearchTerms(query: string) {
  return query.normalize("NFKC").trim().toLowerCase().split(/\s+/).filter(Boolean)
}

export function filterSiteLinkGroups(groups: SiteLinkGroup[], groupId: string, query: string) {
  const terms = listSearchTerms(query).map((term) => (
    /^(?:https?:\/\/|\/)/.test(term) ? term.split(/[?#]/, 1)[0].replace(/\/$/, "") || "/" : term
  ))
  return groups.filter((group) => !groupId || group.id === groupId).map((group) => ({
    ...group,
    links: group.links.filter((link) => {
      const text = [group.title, link.label, link.description, link.badge, ...(link.keywords ?? []), toAbsoluteUrl(link.path)]
        .join(" ").normalize("NFKC").toLowerCase()
      return terms.every((term) => text.includes(term))
    }),
  })).filter((group) => group.links.length > 0)
}

export function formatSiteLinkGroupForCopy(group: SiteLinkGroup) {
  return [`[${group.title}]`, ...group.links.map((link) => `${link.label}: ${toAbsoluteUrl(link.path)}`)].join("\n")
}
