export const LANDING_PAGES = [
  {
    slug: "omo1",
    label: "OMO 랜딩",
    description: "온·오프라인을 연결하는 클래스인 교육 운영 방식",
    aliases: [],
    archived: false,
  },
  {
    slug: "enterprise",
    label: "다지점 학원",
    description: "본사 기준으로 수업과 지점 운영을 관리하는 학원",
    aliases: ["bigs", "landing_bigs", "landing-bigs"],
    archived: false,
  },
  {
    slug: "managed",
    label: "관리형 학원",
    description: "수업 이후의 학습 과정까지 관리하는 학원",
    aliases: ["medium", "landing_medium", "landing-medium"],
    archived: false,
  },
  {
    slug: "online",
    label: "온라인 학원",
    description: "온라인 수업과 수업 전후 운영을 연결하는 학원",
    aliases: ["landing_online", "landing-online"],
    archived: false,
  },
  {
    slug: "kids",
    label: "유아·초등 학원",
    description: "유아·초등 수업 기록과 학부모 공유가 필요한 학원",
    aliases: ["landing_kids", "landing-kids"],
    archived: false,
  },
  {
    slug: "meets-july",
    label: "Classin Meets 전주·광주",
    description: "2026년 7월에 열린 학원장 설명회 원본 페이지",
    aliases: ["meets", "meets7", "meets_july", "0730-31", "0730_31", "landing_meets", "landing-meets"],
    archived: true,
  },
] as const

export function resolveLandingSlug(slug: string) {
  return LANDING_PAGES.find((page) => page.slug === slug || page.aliases.some((alias) => alias === slug))?.slug
}
