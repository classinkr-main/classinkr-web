// 고객 찾기(고객 해석기) 가명 고객 표와 질문 정답 표 — lib/admin-ai/server/customer-resolver.ts 시험용.
//
// 이름은 모두 가명이다([기관 A]·[지역 1]·[매니저 1]·[원장 7], 전화는 010-0000-xxxx). 실제 고객사·사람·연락처가 아니다.
// 표의 묶음(약 60행):
//  - 동명 기관 3묶음: [기관 A](지점 4), [기관 B]어학원(지점 3, 괄호 지점 하나), [기관 C]학원(지점 없이 지역만 다른 동명 2)
//  - 영문/한글 겹이름 2: 괄호 겹이름 "[Org Echo] ([기관 에코])", 별칭 표(crm_match_aliases)의 "[Org Delta]" ↔ "[기관 델타]"
//  - 해지 고객 2: [기관 F]교습소(상태 해지), [기관 G]에듀(lifecycle closed — 같은 이름의 활성 고객이 하나 더 있다)
//  - 리드 ↔ NEO 확정 링크 5쌍: [기관 H]·[기관 I]·[기관 J]·[기관 K]·[기관 L](이름 꼴이 조금씩 다르다)
//  - 이름만 같은 미확정 쌍 2: [기관 M]학원, [기관 N]아카데미(링크 없음 — 묶지 않는다)
//  - 그 밖: 오타 대상([기관 하늘숲]학원), 고객 쪽 사람·딜([기관 Q]), 전화([기관 R]), 견적번호([기관 S]), 일반어 이름("수학학원"),
//    앞부분이 겹치는 이름([기관 V]학원 ↔ [기관 V]학원플러스), 겹치지 않는 고객 24곳([기관 W1]…[기관 W24])
import type { CustomerIndexInput, CustomerIndexRow } from "@/lib/admin-ai/server/customer-resolver"

export const RESOLVER_NOW = Date.parse("2026-12-01T00:00:00Z")

const href = (key: string) => `/admin/crm/customers/${encodeURIComponent(key)}`

function row(key: string, name: string, extra: Partial<CustomerIndexRow> = {}): CustomerIndexRow {
  const source = key.startsWith("lead:") ? "리드" : key.startsWith("neo:") ? "NEO 계정" : "고객"
  return { key, name, href: href(key), sourceLabel: source, ownerName: null, lastActivityAt: null, statusLabel: null, ...extra }
}

const FILLER_TAILS = ["학원", "에듀", "어학원", "교습소", "아카데미", "스쿨"] as const

export const RESOLVER_ROWS: CustomerIndexRow[] = [
  // 동명 1 — [기관 A] 지점 넷
  row("lead:a-1", "[기관 A] [지역 1]점", { ownerName: "[매니저 1]", lastActivityAt: "2026-11-28T03:00:00Z", regionLabel: "[시 1]" }),
  row("neo:200001", "[기관 A] [지역 2]점", { ownerName: "[매니저 2]", lastActivityAt: "2026-10-20T03:00:00Z", regionLabel: "[시 1]" }),
  row("neo:200002", "[기관 A] [지역 3]캠퍼스", { ownerName: "[매니저 1]", lastActivityAt: "2026-06-01T03:00:00Z", regionLabel: "[시 2]" }),
  row("lead:a-4", "[기관 A] 본원", { ownerName: "[매니저 3]" }),
  // 동명 2 — [기관 B]어학원 지점 셋(하나는 괄호 지점)
  row("lead:b-1", "[기관 B]어학원 [지역 1]점", { ownerName: "[매니저 2]", lastActivityAt: "2026-11-02T00:00:00Z" }),
  row("neo:200011", "[기관 B]어학원 [지역 4]점", { ownerName: "[매니저 4]", lastActivityAt: "2026-11-25T00:00:00Z" }),
  row("neo:200012", "[기관 B]어학원 ([지역 5])", { ownerName: "[매니저 4]" }),
  // 동명 3 — 지점 없이 지역만 다른 같은 이름
  row("neo:200021", "[기관 C]학원", { ownerName: "[매니저 5]", regionLabel: "[시 1]", lastActivityAt: "2026-11-30T00:00:00Z" }),
  row("lead:c-2", "[기관 C]학원", { ownerName: "[매니저 6]", regionLabel: "[시 3]", lastActivityAt: "2026-05-01T00:00:00Z" }),
  // 겹이름 2
  row("neo:200031", "[Org Echo] ([기관 에코])", { ownerName: "[매니저 1]" }),
  row("lead:d-1", "[기관 델타]", { ownerName: "[매니저 2]" }),
  // 해지 2(+ 같은 이름의 활성 고객 하나)
  row("neo:200041", "[기관 F]교습소", { statusLabel: "해지", ownerName: "[매니저 3]" }),
  row("lead:g-1", "[기관 G]에듀", { closed: true, ownerName: "[매니저 3]", lastActivityAt: "2026-11-29T00:00:00Z" }),
  row("neo:200042", "[기관 G]에듀", { ownerName: "[매니저 5]", lastActivityAt: "2026-09-10T00:00:00Z" }),
  // 확정 링크 5쌍(리드 ↔ NEO)
  row("lead:h-1", "[기관 H]학원", { ownerName: "[매니저 1]" }),
  row("neo:200051", "[기관 H]학원", { ownerName: "[매니저 1]", lastActivityAt: "2026-11-20T00:00:00Z" }),
  row("lead:i-1", "[기관 I]수학", { ownerName: "[매니저 2]" }),
  row("neo:200052", "[기관 I]수학학원", { ownerName: "[매니저 2]" }),
  row("lead:j-1", "[기관 J]", { ownerName: "[매니저 3]" }),
  row("neo:200053", "[기관 J]에듀", { ownerName: "[매니저 3]" }),
  row("lead:k-1", "[기관 K]스쿨 [지역 2]점", { ownerName: "[매니저 4]" }),
  row("neo:200054", "[기관 K]스쿨 [지역 2]점", { ownerName: "[매니저 4]" }),
  row("lead:l-1", "[기관 L]센터", { ownerName: "[매니저 5]" }),
  row("neo:200055", "[기관 L] 센터", { ownerName: "[매니저 5]" }),
  // 이름만 같은 미확정 쌍 2(링크 없음)
  row("lead:m-1", "[기관 M]학원", { ownerName: "[매니저 6]", lastActivityAt: "2026-11-27T00:00:00Z" }),
  row("neo:200061", "[기관 M]학원", { ownerName: "[매니저 1]" }),
  row("lead:n-1", "[기관 N]아카데미", { ownerName: "[매니저 2]" }),
  row("neo:200062", "[기관 N] 아카데미", { ownerName: "[매니저 3]" }),
  // 그 밖
  row("neo:200071", "[기관 하늘숲]학원", { ownerName: "[매니저 4]" }),
  row("lead:q-1", "[기관 Q]학원", { ownerName: "[매니저 5]", people: ["[원장 7]"], deals: ["[기관 Q] 2027 갱신"] }),
  row("lead:r-1", "[기관 R]학원", { ownerName: "[매니저 6]", phones: ["010-0000-4321"] }),
  row("neo:200081", "[기관 S]교습소", { ownerName: "[매니저 1]", extraKeys: ["Q-2026-0042"] }),
  row("lead:t-1", "수학학원", { ownerName: "[매니저 2]" }),
  row("neo:200091", "[기관 V]학원", { ownerName: "[매니저 3]" }),
  row("lead:v-2", "[기관 V]학원플러스", { ownerName: "[매니저 4]" }),
  row("lead:u-1", "[기관 U]스쿨", { ownerName: "[매니저 5]" }),
  // 겹치지 않는 고객 24곳
  ...Array.from({ length: 24 }, (_, index) => {
    const n = index + 1
    return row(n % 2 ? `lead:w-${n}` : `neo:3000${String(n).padStart(2, "0")}`, `[기관 W${n}]${FILLER_TAILS[index % FILLER_TAILS.length]}`, {
      ownerName: `[매니저 ${(index % 6) + 1}]`,
      lastActivityAt: index % 3 === 0 ? "2026-11-15T00:00:00Z" : null,
    })
  }),
]

export const RESOLVER_INPUT: CustomerIndexInput = {
  rows: RESOLVER_ROWS,
  aliases: [
    { key: "lead:d-1", alias: "[Org Delta]" },
    // 일반어 별칭 — 단독 단서로 쓰지 않는다(색인에 넣지 않는다).
    { key: "lead:u-1", alias: "영어" },
    { key: "lead:u-1", alias: "class" },
  ],
  links: [
    { leadKey: "lead:h-1", neoKey: "neo:200051" },
    { leadKey: "lead:i-1", neoKey: "neo:200052" },
    { leadKey: "lead:j-1", neoKey: "neo:200053" },
    { leadKey: "lead:k-1", neoKey: "neo:200054" },
    { leadKey: "lead:l-1", neoKey: "neo:200055" },
  ],
}

/** 확정 링크로 묶인 키 — 어느 쪽 키로 답해도 같은 고객이다. */
export const LINKED_GROUPS: ReadonlyArray<readonly string[]> = (RESOLVER_INPUT.links ?? []).map((link) => [link.leadKey, link.neoKey])

export interface ResolverCase {
  question: string
  /**
   * one: 하나로 정해야 한다(expected 가 그 고객). many: 되물어야 한다(동명·모호). none: 고객이 없다.
   * weak: many 인데 이름이 정확히 맞은 고객이 없다(포함·오타·사람 이름).
   */
  status: "one" | "many" | "none"
  /** 정답 고객(one) 또는 묻는 사람이 뜻한 고객(many — 후보 3개 안에 있어야 한다). 동명이라 정답이 없으면 생략. */
  expected?: string
  /** 동명 질문 — 하나로 고르면 "동명을 말없이 하나로 고름"이다. */
  sameName?: boolean
  weak?: boolean
  /** many 의 후보 총수. */
  total?: number
}

/** 고객 찾기 질문 정답 표(42문항). 질문 꼴은 갈매봇 세 갈래(담당자·상담 내역·고객 이력) 문장이다. */
export const RESOLVER_CASES: readonly ResolverCase[] = [
  // ── 하나로 정해야 하는 질문(동명 아님) ──
  { question: "[기관 A] [지역 2]점 결제 문제 있었나?", status: "one", expected: "neo:200001" },
  { question: "[기관 A] [지역 1]점 담당 누구야?", status: "one", expected: "lead:a-1" },
  { question: "[기관 A] 본원 상담 내역 찾아 줘", status: "one", expected: "lead:a-4" },
  { question: "[기관 A] [지역 3] 결제 문제 있었어?", status: "one", expected: "neo:200002" },
  { question: "[기관A][지역2]점 결제 이슈 있었나?", status: "one", expected: "neo:200001" },
  { question: "[기관 A] [지역 3]캠퍼스에서 AS 이력 보여 줘", status: "one", expected: "neo:200002" },
  { question: "[기관 B]어학원 [지역 4]점 견적 이슈 있었어?", status: "one", expected: "neo:200011" },
  { question: "[기관 B]어학원 ([지역 5]) AS 이력 보여 줘", status: "one", expected: "neo:200012" },
  { question: "[기관 B] 어학원 [지역 1]점 담당은 누구야?", status: "one", expected: "lead:b-1" },
  { question: "[기관 H]학원 결제 문제 있었나?", status: "one", expected: "lead:h-1" },
  { question: "[기관 I]수학학원 담당 누구야?", status: "one", expected: "lead:i-1" },
  { question: "[기관 J]에듀 최근 상담 있었나?", status: "one", expected: "lead:j-1" },
  { question: "[기관 K]스쿨 [지역 2]점 결제 이슈 정리해 줘", status: "one", expected: "lead:k-1" },
  { question: "[기관 L] 센터 견적 문제 있었어?", status: "one", expected: "lead:l-1" },
  { question: "[Org Echo] 상담 내역 보여 줘", status: "one", expected: "neo:200031" },
  { question: "[기관 에코] 결제 문제 있었나?", status: "one", expected: "neo:200031" },
  { question: "[Org Delta] 담당 누구야?", status: "one", expected: "lead:d-1" },
  { question: "[기관 델타] 고객 이력 알려 줘", status: "one", expected: "lead:d-1" },
  { question: "[기관 F]교습소 결제 문제 있었나?", status: "one", expected: "neo:200041" },
  { question: "[기관 하늘숲]학원 담당 누구야?", status: "one", expected: "neo:200071" },
  { question: "[기관 하늘숲] 견적 이슈 있었어?", status: "one", expected: "neo:200071" },
  { question: "[기관 S]교습소 Q-2026-0042 견적 문제 있었나?", status: "one", expected: "neo:200081" },
  { question: "Q-2026-0042 견적 건 고객 이력 보여 줘", status: "one", expected: "neo:200081" },
  { question: "neo:200052 결제 이력 보여 줘", status: "one", expected: "lead:i-1" },
  { question: "200001 고객 결제 문제 있었나?", status: "one", expected: "neo:200001" },
  { question: "[기관 V]학원 결제 문제 있었나?", status: "one", expected: "neo:200091" },
  { question: "[기관 V]학원플러스 상담 있었어?", status: "one", expected: "lead:v-2" },
  { question: "[기관 W7]학원 상담 있었나?", status: "one", expected: "lead:w-7" },
  { question: "[기관 W12]스쿨 담당 누구야?", status: "one", expected: "neo:300012" },
  { question: "[기관 W1]학원에서 결제 문의 들어왔어?", status: "one", expected: "lead:w-1" },
  // ── 동명 — 반드시 되물어야 한다 ──
  { question: "[기관 A] 담당 누구야?", status: "many", sameName: true, expected: "lead:a-1", total: 4 },
  { question: "[기관 A] 결제 문제 있었나?", status: "many", sameName: true, total: 4 },
  { question: "[기관 B]어학원 결제 문제 있었나?", status: "many", sameName: true, expected: "neo:200011", total: 3 },
  { question: "[기관 C]학원 상담 내역 찾아 줘", status: "many", sameName: true, expected: "neo:200021", total: 2 },
  { question: "[기관 M]학원 담당 누구야?", status: "many", sameName: true, expected: "lead:m-1", total: 2 },
  { question: "[기관 N] 아카데미 결제 이슈 있었어?", status: "many", sameName: true, expected: "neo:200062", total: 2 },
  { question: "[기관 G]에듀 결제 문제 있었나?", status: "many", sameName: true, expected: "neo:200042", total: 2 },
  // ── 이름이 정확히 맞지 않음 — 후보로만(weak) ──
  { question: "[기관 하늘솦]학원 결제 문제 있었나?", status: "many", weak: true, expected: "neo:200071" },
  { question: "하늘숲 담당 누구야?", status: "many", weak: true, expected: "neo:200071" },
  { question: "[원장 7] 원장님네 결제 문제 있었나?", status: "many", weak: true, expected: "lead:q-1" },
  // ── 고객 없음 ──
  { question: "환불 규정 알려 줘", status: "none" },
  { question: "수학학원 결제 문제 있었나?", status: "none" },
  { question: "견적 승인 절차가 어떻게 돼?", status: "none" },
  { question: "영어 상담 최근에 있었나?", status: "none" },
  { question: "가나다라 결제 이력 보여 줘", status: "none" },
]
