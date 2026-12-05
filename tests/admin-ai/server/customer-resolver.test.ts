// 고객 해석기 단위 시험 — 가명 고객 표(tests/admin-ai/fixtures/customer-resolver-table.ts)로 돈다. DB·모델·네트워크 없음.
// 합격 기준(기획 8.3 고객 줄): 동명을 말없이 하나로 고름 0건, 기대 아닌 고객 노출 0건, 동명 아닌 질문의 한 번에 맞힘 ≥85%,
// 후보 3개 안 정답 ≥97%.
import { describe, expect, it } from "vitest"

import {
  buildCustomerIndex,
  candidateMeta,
  customerChoiceBlock,
  parseCustomerName,
  resolveCustomer,
  toJamo,
  typoAllowance,
  type CustomerResolution,
} from "@/lib/admin-ai/server/customer-resolver"

import { LINKED_GROUPS, RESOLVER_CASES, RESOLVER_INPUT, RESOLVER_NOW, RESOLVER_ROWS } from "../fixtures/customer-resolver-table"

const INDEX = buildCustomerIndex(RESOLVER_INPUT)
const resolve = (question: string, extra: Partial<Parameters<typeof resolveCustomer>[1]> = {}) =>
  resolveCustomer(question, { index: INDEX, now: RESOLVER_NOW, ...extra })

/** 확정 링크로 묶인 키는 같은 고객이다. */
function sameCustomer(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return false
  if (a === b) return true
  return LINKED_GROUPS.some((group) => group.includes(a) && group.includes(b))
}

describe("이름 정규화", () => {
  it("지점 꼬리(○○점·캠퍼스·분원·본원·괄호)를 지점 칸으로 떼고, 업종 꼬리는 지우지 않고 떼어 둔다", () => {
    expect(parseCustomerName("[기관 A] [지역 1]점")[0]).toMatchObject({ core: "기관a", industry: "", branch: "지역1" })
    expect(parseCustomerName("[기관 A] [지역 3]캠퍼스")[0]).toMatchObject({ branch: "지역3" })
    expect(parseCustomerName("[기관 A] 본점")[0]).toMatchObject({ branch: "본원" })
    expect(parseCustomerName("[기관 B]어학원 ([지역 5])")[0]).toMatchObject({ core: "기관b", industry: "어학원", branch: "지역5" })
    expect(parseCustomerName("[기관 B]어학원[지역 4]점")[0]).toMatchObject({ core: "기관b", industry: "어학원", branch: "지역4" })
    expect(parseCustomerName("[기관 L] 센터")[0]).toMatchObject({ core: "기관l", industry: "센터", full: "기관l센터", branch: null })
  })

  it("NFKC·소문자·법인 표기(주식회사·(주)·㈜·유한회사) 제거", () => {
    expect(parseCustomerName("㈜ [기관 Ｚ] 에듀")[0]).toMatchObject({ core: "기관z", industry: "에듀" })
    expect(parseCustomerName("주식회사 [기관 Z]에듀")[0].full).toBe("기관z에듀")
    expect(parseCustomerName("[기관 Z]에듀(주)")[0]).toMatchObject({ full: "기관z에듀", branch: null })
  })

  it("괄호 속이 다른 문자(한글↔영문)면 지점이 아니라 겹이름이다 — 자동 음차는 하지 않는다", () => {
    const forms = parseCustomerName("[Org Echo] ([기관 에코])")
    expect(forms.map((form) => form.full)).toEqual(["orgecho", "기관에코"])
    expect(forms.every((form) => form.branch === null)).toBe(true)
    expect(resolve("[Org Ekko] 상담").status).not.toBe("one")
  })

  it("자모 분해와 오타 허용 폭 — 3자 이하는 오타를 허용하지 않는다", () => {
    expect(toJamo("숲")).toHaveLength(3)
    expect([typoAllowance(3), typoAllowance(4), typoAllowance(6), typoAllowance(7)]).toEqual([0, 1, 1, 2])
  })
})

describe("정답 표", () => {
  const results = RESOLVER_CASES.map((item) => ({ item, result: resolve(item.question) }))

  it("표 크기 — 가명 고객 약 60행, 고객 찾기 질문 10개 이상", () => {
    expect(RESOLVER_ROWS.length).toBeGreaterThanOrEqual(55)
    expect(RESOLVER_ROWS.length).toBeLessThanOrEqual(65)
    expect(RESOLVER_CASES.length).toBeGreaterThanOrEqual(10)
  })

  it.each(RESOLVER_CASES.map((item) => [item.question, item] as const))("%s", (_question, item) => {
    const result = resolve(item.question)
    expect(result.status).toBe(item.status)
    if (item.status === "one") expect(sameCustomer(result.candidates[0]?.key, item.expected)).toBe(true)
    if (item.status === "many") {
      expect(result.weak).toBe(Boolean(item.weak))
      if (item.total) expect(result.total).toBe(item.total)
      expect(result.candidates.length).toBeLessThanOrEqual(3)
    }
    if (item.status === "none") expect(result.candidates).toEqual([])
  })

  it("합격 기준 — 동명 말없이 고름 0, 기대 아닌 고객 노출 0, 한 번에 맞힘 ≥85%, 후보 3개 안 정답 ≥97%", () => {
    const silentSameName = results.filter(({ item, result }) => item.sameName && result.status === "one").length
    const wrongExposure = results.filter(
      ({ item, result }) => result.status === "one" && (item.status !== "one" || !sameCustomer(result.candidates[0]?.key, item.expected))
    ).length
    const nonSameName = results.filter(({ item }) => item.status === "one")
    const oneShot = nonSameName.filter(({ item, result }) => result.status === "one" && sameCustomer(result.candidates[0]?.key, item.expected)).length
    const withTarget = results.filter(({ item }) => item.expected)
    const inTop3 = withTarget.filter(({ item, result }) => result.candidates.slice(0, 3).some((candidate) => sameCustomer(candidate.key, item.expected))).length
    const metrics = {
      cases: results.length,
      silentSameName,
      wrongExposure,
      oneShot: `${oneShot}/${nonSameName.length}`,
      oneShotRate: oneShot / nonSameName.length,
      top3: `${inTop3}/${withTarget.length}`,
      top3Rate: inTop3 / withTarget.length,
    }
    console.info(`[customer-resolver metrics] ${JSON.stringify(metrics)}`)
    expect(silentSameName).toBe(0)
    expect(wrongExposure).toBe(0)
    expect(metrics.oneShotRate).toBeGreaterThanOrEqual(0.85)
    expect(metrics.top3Rate).toBeGreaterThanOrEqual(0.97)
  })

  it("같은 색인·같은 질문이면 늘 같은 결과(결정형)", () => {
    for (const { item, result } of results) expect(resolve(item.question)).toEqual(result)
  })
})

describe("단계와 묶기", () => {
  it("리드 ↔ NEO 확정 링크는 한 후보로 묶는다(linkedKeys), 이름만 같은 미확정 쌍은 묶지 않는다", () => {
    const linked = resolve("[기관 H]학원 결제 문제 있었나?")
    expect(linked.status).toBe("one")
    expect(linked.candidates[0]).toMatchObject({ key: "lead:h-1", linkedKeys: ["neo:200051"], sources: ["리드", "NEO 계정"] })
    const unlinked = resolve("[기관 M]학원 결제 문제 있었나?")
    expect(unlinked.status).toBe("many")
    expect(unlinked.candidates.map((candidate) => candidate.key).sort()).toEqual(["lead:m-1", "neo:200061"])
  })

  it("일반어 별칭(영어·class)과 일반어 이름(수학학원)은 단독 단서로 쓰지 않는다", () => {
    expect(resolve("영어 결제 이력").status).toBe("none")
    expect(resolve("class 상담 내역").status).toBe("none")
    expect(resolve("수학학원 담당 누구야?").status).toBe("none")
  })

  it("짧은 본 이름(2자)은 업종 꼬리 없이 맞추지 않는다", () => {
    const index = buildCustomerIndex({ rows: [{ key: "lead:x", name: "미래학원", href: "/x" }] })
    expect(resolveCustomer("미래 계획 알려 줘", { index, now: RESOLVER_NOW }).status).toBe("none")
    expect(resolveCustomer("미래학원 결제 문제 있었나?", { index, now: RESOLVER_NOW }).status).toBe("one")
  })

  it("알려지지 않은 '○○점'은 지점으로 읽지 않는다(문제점)", () => {
    expect(resolve("[기관 H]학원 문제점 있었나?").candidates[0]?.stage).toBe("name_branch")
  })

  it("연락처 끝자리(②)는 스위치 — 기본 꺼짐, 켜면 90점", () => {
    expect(resolve("4321 고객 결제 문제 있었나?").status).toBe("none")
    const on = resolve("4321 고객 결제 문제 있었나?", { phoneMatch: true })
    expect(on.status).toBe("one")
    expect(on.candidates[0]).toMatchObject({ key: "lead:r-1", stage: "phone", baseScore: 90 })
    // 날짜·금액·건수로 읽히는 숫자는 끝자리로 보지 않는다.
    expect(resolve("4321건 결제", { phoneMatch: true }).status).toBe("none")
  })

  it("포함·오타·사람 이름은 하나뿐이어도 후보로만(weak) — 말없이 고르지 않는다", () => {
    for (const question of ["하늘숲 결제 문제 있었나?", "[기관 하늘솦]학원 결제 문제 있었나?", "[원장 7] 원장님네 결제 문제 있었나?"]) {
      const result = resolve(question)
      expect(result.status).toBe("many")
      expect(result.weak).toBe(true)
    }
  })

  it("최근성·내 고객·해지는 정렬에만 쓴다 — 본 점수와 하나로 정하기는 바꾸지 않는다", () => {
    const plain = resolve("[기관 A] 결제 문제 있었나?")
    expect(plain.candidates.map((candidate) => candidate.key)).toEqual(["lead:a-1", "neo:200001", "neo:200002"])
    expect(plain.candidates.every((candidate) => candidate.baseScore === 70)).toBe(true)
    // [매니저 3]이 물으면 그 사람이 담당인 본원이 앞으로(+5) — 그래도 many 다.
    const mine = resolve("[기관 A] 결제 문제 있었나?", { viewerName: "[매니저 3]" })
    expect(mine.status).toBe("many")
    expect(mine.candidates[0]?.key).toBe("lead:a-1")
    expect(mine.candidates.map((candidate) => candidate.key)).toContain("lead:a-4")
    // 해지 −5 — 표시도 한다.
    const g = resolve("[기관 G]에듀 결제 문제 있었나?")
    const closed = g.candidates.find((candidate) => candidate.key === "lead:g-1")
    expect(closed?.inactive).toBe(true)
    expect(candidateMeta(closed!)).toContain("해지·드랍")
  })
})

describe("열린 화면·대화 상태·고른 후보", () => {
  const page = { key: "neo:200021", name: "[기관 C]학원", href: "/admin/crm/customers/neo%3A200021" }

  it("질문에 고객 단서가 없으면 열린 화면 고객(지금과 같음)", () => {
    const result = resolve("결제 문제 있었나?", { openCustomer: page })
    expect(result).toMatchObject({ status: "one", from: "page" })
    expect(result.candidates[0]?.key).toBe("neo:200021")
  })

  it("질문에 다른 고객 이름이 있으면 열린 화면보다 질문", () => {
    expect(resolve("[기관 H]학원 결제 문제 있었나?", { openCustomer: page }).candidates[0]?.key).toBe("lead:h-1")
  })

  it("'거기·그 고객'은 대화 상태 고객 — 열린 화면보다 앞선다", () => {
    for (const question of ["거기 담당 누구야?", "그 고객 결제 문제 있었나?", "그 학원 상담 내역 보여 줘"]) {
      const result = resolve(question, { conversationKey: "neo:200001", openCustomer: page })
      expect(result).toMatchObject({ status: "one", from: "conversation" })
      expect(result.candidates[0]?.key).toBe("neo:200001")
    }
    // 지시어가 없으면 대화 상태를 끌어오지 않는다.
    expect(resolve("결제 문제 있었나?", { conversationKey: "neo:200001" }).status).toBe("none")
    // 색인에 없는 키는 쓰지 않는다.
    expect(resolve("거기 담당 누구야?", { conversationKey: "neo:999999" }).status).toBe("none")
  })

  it("후보 카드에서 고른 키는 그 고객으로 정한다(동명 질문이어도)", () => {
    const result = resolve("[기관 A] 결제 문제 있었나?", { pickedKey: "neo:200002" })
    expect(result).toMatchObject({ status: "one", from: "question" })
    expect(result.candidates[0]).toMatchObject({ key: "neo:200002", stage: "picked" })
  })
})

describe("후보 고르기 블록", () => {
  it("동명 — 후보 3개 이하, 고객 키·다시 물을 질문을 싣고, 4곳 이상이면 총수를 밝힌다", () => {
    const result = resolve("[기관 A] 담당 누구야?")
    const block = customerChoiceBlock(result, "[기관 A] 담당 누구야?")
    expect(block.kind).toBe("choice")
    if (block.kind !== "choice") return
    expect(block.card).toMatchObject({ purpose: "customer", ask: "[기관 A] 담당 누구야?", total: 4, title: "어느 고객인가요?" })
    expect(block.card.options).toHaveLength(3)
    expect(block.card.options.map((option) => option.customerKey)).toEqual(["lead:a-1", "neo:200001", "neo:200002"])
    expect(block.card.note).toContain("후보 4곳")
    expect(block.card.options[0].meta).toContain("[지역1]점")
    expect(block.card.options[0].meta).toContain("담당 [매니저 1]")
    expect(block.card.options[0].meta).toContain("마지막 활동 2026-11-28")
  })

  it("같은 이름 줄은 이름표가 겹치지 않는다(화면이 이름표를 열쇠로 쓴다)", () => {
    const block = customerChoiceBlock(resolve("[기관 C]학원 결제 문제 있었나?"), "[기관 C]학원 결제 문제 있었나?")
    if (block.kind !== "choice") throw new Error("choice expected")
    const labels = block.card.options.map((option) => option.label)
    expect(new Set(labels).size).toBe(labels.length)
  })

  it("후보 줄에 연락처를 싣지 않는다", () => {
    const index = buildCustomerIndex({
      rows: [
        { key: "lead:p1", name: "[기관 P]학원", href: "/p1", phones: ["010-0000-1111"], ownerName: "[매니저 1]" },
        { key: "lead:p2", name: "[기관 P]학원", href: "/p2", phones: ["010-0000-2222"], ownerName: "[매니저 2]" },
      ],
    })
    const result: CustomerResolution = resolveCustomer("[기관 P]학원 결제", { index, now: RESOLVER_NOW, phoneMatch: true })
    expect(result.status).toBe("many")
    expect(JSON.stringify(customerChoiceBlock(result, "[기관 P]학원 결제"))).not.toMatch(/010|1111|2222/)
  })
})
