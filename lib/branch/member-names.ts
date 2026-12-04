const MEMBER_NAME_ALIASES: Record<string, string> = {
  han: "Han",
  wangchan: "Wangchan",
  junhyuk: "Junhyuk",
  gyusung: "Gyusung",
  heesung: "Heesung",
  chanwoo: "Chanwoo",
  김민재: "Minjae",
  진소망: "Somang",
  황찬우: "Chanwoo",
  문준혁: "Junhyuk",
  정규성: "Gyusung",
  신희성: "Heesung",
  박한: "Han",
  이왕찬: "Wangchan",
  "new 2": "Minjae",
  minjae: "Minjae",
  somang: "Somang",
  // 황찬우 — 시트가 성(Hwang)으로 기재하지만 표기 정본은 이름(Chanwoo)이다(2026-07-27 확정).
  // 다른 멤버는 전부 이름 표기라 성 표기가 섞이면 같은 사람이 두 명으로 보인다.
  hwang: "Chanwoo",
}

export function normalizeBranchMemberName(value: string | null | undefined): string | null {
  const trimmed = value?.trim()
  if (!trimmed) return null
  return MEMBER_NAME_ALIASES[trimmed.toLowerCase()] ?? trimmed
}

/** 별칭 표가 아는 정규 이름(중복 없이, 표 순서). 시트 ↔ 장부 대조가 "별칭 표에 없는 이름"을 알릴 때 쓴다. */
export const BRANCH_MEMBER_CANONICAL_NAMES: readonly string[] = [...new Set(Object.values(MEMBER_NAME_ALIASES))]

const CANONICAL_NAMES_LOWER = new Set(BRANCH_MEMBER_CANONICAL_NAMES.map((name) => name.toLowerCase()))

/** 정규화한 이름이 별칭 표의 정규 이름 중 하나인가(대소문자 무시). 빈 이름은 false. */
export function isKnownBranchMember(name: string | null | undefined): boolean {
  const normalized = normalizeBranchMemberName(name)
  return normalized != null && CANONICAL_NAMES_LOWER.has(normalized.toLowerCase())
}

// 매니저 영문 정규명 → 한글 이름 별칭(전체명 + 이름만). 한글/영문 교차 검색용.
// 출처: data/team-calendars.json — 박한=Han · 문준혁=Junhyuk · 진소망=Somang · 이왕찬=Wangchan · 김민재=Minjae · 황찬우=Chanwoo.
const MEMBER_KOREAN_ALIASES: Record<string, string[]> = {
  Gyusung: ["정규성", "규성"],
  Heesung: ["신희성", "희성"],
  Han: ["박한", "한"],
  Junhyuk: ["문준혁", "준혁"],
  Somang: ["진소망", "소망"],
  Wangchan: ["이왕찬", "왕찬"],
  Minjae: ["김민재", "민재"],
  Chanwoo: ["황찬우", "찬우"],
}

// M14 — 한글 별칭 조회를 canonical의 대소문자와 무관하게 하기 위한 소문자 키 보조 인덱스.
// Han/Junhyuk/Wangchan/Chanwoo는 MEMBER_NAME_ALIASES에 항목이 없어 canonical이 저장 원문의
// 대소문자를 그대로 유지한다 — 매니저가 소문자 "wangchan"으로 저장되면 정규 대문자 키("Wangchan")
// 직접 조회가 빗나가 "이왕찬"/"왕찬" 한글 별칭이 매칭되지 않던 버그를 없앤다.
const MEMBER_KOREAN_ALIASES_BY_LOWER: Record<string, string[]> = Object.fromEntries(
  Object.entries(MEMBER_KOREAN_ALIASES).map(([canonical, aliases]) => [canonical.toLowerCase(), aliases]),
)

/**
 * 매니저명의 검색용 문자열 — 원문·영문 정규명·한글 별칭을 공백으로 이어 소문자로 반환한다.
 * 부분일치 검색(query.includes) 대상: "Wangchan"·"wangchan"·"WangChan"·"이왕찬"·"왕찬"이 모두 매칭된다.
 * 한글 별칭 조회는 canonical을 소문자로 정규화해 대소문자 저장 편차(예: "wangchan")에도 걸린다.
 */
export function branchMemberSearchHaystack(value: string | null | undefined): string {
  const raw = value?.trim() ?? ""
  if (!raw) return ""
  const canonical = normalizeBranchMemberName(raw) ?? raw
  const korean = MEMBER_KOREAN_ALIASES_BY_LOWER[canonical.toLowerCase()] ?? []
  return [raw, canonical, ...korean].join(" ").toLowerCase()
}

/** 계정·REV·Compass의 한국어/영문 표기를 동일 인물로 비교하는 기존 별칭이다. */
export function branchMemberOwnerAliases(value: string): string[] {
  const canonical = normalizeBranchMemberName(value) ?? value
  return [...new Set([value, canonical, ...(MEMBER_KOREAN_ALIASES_BY_LOWER[canonical.toLowerCase()] ?? [])])]
}

/** 위컴 카드에는 확인된 한국어 이름을 우선 표시한다. */
export function branchMemberDisplayName(value?: string | null): string {
  const name = normalizeBranchMemberName(value)
  if (!name) return "담당 미지정"
  return MEMBER_KOREAN_ALIASES_BY_LOWER[name.toLowerCase()]?.[0] ?? name
}
