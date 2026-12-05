// 고객 해석기 × 세 갈래(담당자·상담 내역·고객 이력) 회귀 — 조율기(runTurn)를 거쳐 돈다. 가명 고객 표, DB·모델·네트워크 없음.
// 지켜야 할 것: 동명이면 첫 고객을 말없이 고르지 않고 후보 고르기 블록, 정해진 고객 말고 다른 고객의 자료(담당·상담·기록)가 답에 없음,
// 고른 고객 키는 대화 상태(customer 이벤트 → recentKey)로 다음 질문의 "거기"가 된다.
import { describe, expect, it, vi } from "vitest"

import { findConsultations, type ConsultationDeps, type ConsultationRecord } from "@/lib/admin-ai/server/consultations"
import { findCustomerHistory, type CustomerHistoryDeps } from "@/lib/admin-ai/server/customer-history"
import { buildCustomerIndex, resolveCustomer } from "@/lib/admin-ai/server/customer-resolver"
import { collectTurn, runTurn, type OrchestratorDeps, type TurnInput } from "@/lib/admin-ai/server/orchestrator"
import type { AdminAiStreamEvent } from "@/lib/admin-ai/stream-protocol"
import type { AdminAiPageContext, AiBlock } from "@/lib/admin-ai/types"
import { resolveContact, type CustomerRef, type ResolveContactDeps } from "@/lib/internal-cs-chat/contact"

import { RESOLVER_INPUT, RESOLVER_NOW, RESOLVER_ROWS } from "../fixtures/customer-resolver-table"
import { fakeDeps, STAFF_ACTOR } from "./fakes"

const INDEX = buildCustomerIndex(RESOLVER_INPUT)
const ROW = new Map(RESOLVER_ROWS.map((row) => [row.key, row]))

/** 상담 기록 — 고객마다 한 건, 요지에 고객 키 표식을 넣어 어느 고객 것인지 답에서 알아본다. */
function consultation(key: string, overrides: Partial<ConsultationRecord> = {}): ConsultationRecord {
  const row = ROW.get(key)!
  return {
    id: `c-${key}`,
    source: "channel_talk",
    at: "2026-11-25T01:00:00.000Z",
    org: row.name,
    person: null,
    leadId: key.startsWith("lead:") ? key.slice(5) : null,
    subject: `결제 오류 문의 표식-${key}`,
    tags: [],
    status: "opened",
    ...overrides,
  }
}

const CONSULTATION_RECORDS: ConsultationRecord[] = [
  ...["lead:a-1", "neo:200001", "neo:200002", "lead:a-4", "neo:200021", "lead:c-2", "lead:h-1", "neo:200071"].map((key) => consultation(key)),
]

function harness(overrides: Partial<OrchestratorDeps> = {}) {
  const evidenceCalls: string[] = []
  const contactFind = vi.fn(async () => [] as CustomerRef[])
  const contactDeps: ResolveContactDeps = {
    findCustomersInText: contactFind,
    loadCustomerEvidence: async (customer) => {
      evidenceCalls.push(customer.key)
      return {
        ownerName: ROW.get(customer.key)?.ownerName ?? null,
        ownerSource: "리드 담당",
        deals: { total: 0, open: 0, ownerNames: [] },
        orders: 0,
        collections: 0,
        issues: [],
        activityTotal: 0,
        lastContactAt: null,
        lastContactActor: null,
        generatedAt: "2026-12-01T00:00:00Z",
        warnings: [],
      }
    },
    listStaff: async () => [],
    krContacts: [],
  }
  const consultationFind = vi.fn(async () => [] as CustomerRef[])
  const consultationDeps: ConsultationDeps = {
    channelTalk: async (limit) => ({ records: CONSULTATION_RECORDS, limit }),
    findCustomersInText: consultationFind,
  }
  const profileCalls: string[] = []
  const historyFind = vi.fn(async () => [] as CustomerRef[])
  const historyDeps: CustomerHistoryDeps = {
    findCustomersInText: historyFind,
    loadProfile: async (customer) => {
      profileCalls.push(customer.key)
      return { targets: [{ targetType: customer.key.startsWith("lead:") ? "lead" : "neo_account", targetId: customer.key.split(":")[1] }], owner: null }
    },
    listEvents: async (input) => ({
      events: input.targets.map((target) => ({
        id: `ev-${target.targetId}`,
        occurredAt: "2026-11-20T01:00:00.000Z",
        title: `기록 표식-${target.targetId}`,
        summary: null,
        nextActions: [],
        sourceType: "manual_note",
        sourceId: null,
        tags: ["billing"],
      })),
      total: input.targets.length,
    }),
  }
  const resolveCalls: string[] = []
  const deps: OrchestratorDeps = {
    ...fakeDeps().deps,
    resolveCustomer: async (question, request) => {
      resolveCalls.push(question)
      return resolveCustomer(question, { ...request, index: INDEX })
    },
    resolveContact: (question, openCustomer, resolved) => resolveContact(question, contactDeps, { openCustomer, ...(resolved ? { resolved } : {}) }),
    consultations: (question, openCustomer, now, resolved) =>
      findConsultations(question, consultationDeps, { openCustomer, actor: { canReadContent: true }, now, ...(resolved ? { resolved } : {}) }),
    customerHistory: (question, openCustomer, now, resolved) =>
      findCustomerHistory(question, historyDeps, { openCustomer, actor: { canReadContent: true }, now, ...(resolved ? { resolved } : {}) }),
    ...overrides,
  }
  return { deps, evidenceCalls, profileCalls, resolveCalls, contactFind, consultationFind, historyFind }
}

const input = (text: string, extra: Partial<TurnInput> = {}): TurnInput => ({ text, context: null, actor: STAFF_ACTOR, now: RESOLVER_NOW, ...extra })

function choiceOf(blocks: AiBlock[]) {
  const block = blocks.find((item) => item.kind === "choice")
  return block?.kind === "choice" ? block.card : undefined
}

async function turnWithEvents(text: string, deps: OrchestratorDeps, extra: Partial<TurnInput> = {}) {
  const events: AdminAiStreamEvent[] = []
  await runTurn(input(text, extra), deps, (event) => events.push(event))
  const blocks = events.flatMap((event) => (event.type === "block" ? [event.block] : []))
  const customer = events.find((event) => event.type === "customer")
  return { blocks, customer: customer?.type === "customer" ? customer.customer : undefined, events }
}

/** 표식 — 답에 실린 고객 키 표식(상담 요지·기록 제목). */
const markersIn = (blocks: AiBlock[]) => [...JSON.stringify(blocks).matchAll(/표식-([a-z0-9:-]+)/g)].map((match) => match[1])

describe("담당자 갈래", () => {
  it("동명이면 후보 고르기 — 어느 고객의 담당 자료도 읽지 않는다", async () => {
    const h = harness()
    const { blocks } = await collectTurn(input("[기관 A] 담당 누구야?"), h.deps)
    const card = choiceOf(blocks)
    expect(card).toMatchObject({ purpose: "customer", total: 4, ask: "[기관 A] 담당 누구야?" })
    expect(card?.options.map((option) => option.customerKey)).toEqual(["lead:a-1", "neo:200001", "neo:200002"])
    expect(blocks.some((block) => block.kind === "contact")).toBe(false)
    expect(h.evidenceCalls).toEqual([])
    expect(h.contactFind).not.toHaveBeenCalled()
  })

  it("지점까지 맞으면 그 고객 하나의 담당만", async () => {
    const h = harness()
    const { blocks } = await collectTurn(input("[기관 A] [지역 2]점 담당 누구야?"), h.deps)
    expect(h.evidenceCalls).toEqual(["neo:200001"])
    const contact = blocks.find((block) => block.kind === "contact")
    expect(JSON.stringify(contact)).toContain("[매니저 2]")
    expect(JSON.stringify(blocks)).not.toMatch(/\[매니저 [134]\]/)
  })

  it("이름이 비슷하기만 하면(오타) — 담당표에 없는 질문일 때만 후보, 한국 지사 업무면 그 담당 카드", async () => {
    const h = harness()
    const typo = await collectTurn(input("[기관 하늘솦]학원 담당 누구야?"), h.deps)
    expect(choiceOf(typo.blocks)).toMatchObject({ purpose: "customer", title: "이 고객을 찾으셨나요?" })
    const kr = await collectTurn(input("하늘숲 견적 누구한테 물어?"), h.deps)
    expect(choiceOf(kr.blocks)).toBeUndefined()
    expect(kr.blocks.find((block) => block.kind === "contact")).toMatchObject({ card: { target: { label: "한국 지사 업무" } } })
    expect(h.evidenceCalls).toEqual([])
  })
})

describe("상담 내역 갈래", () => {
  it("동명이면 후보 고르기 — 상담을 읽지 않는다", async () => {
    const h = harness()
    const consultations = vi.fn(h.deps.consultations!)
    const { blocks } = await collectTurn(input("[기관 A] 상담 내역 찾아 줘"), { ...h.deps, consultations })
    expect(choiceOf(blocks)?.total).toBe(4)
    expect(consultations).not.toHaveBeenCalled()
    expect(markersIn(blocks)).toEqual([])
  })

  it("지점까지 맞으면 그 고객의 상담만 — 같은 이름 다른 지점 상담은 섞이지 않는다", async () => {
    const h = harness()
    const { blocks } = await collectTurn(input("[기관 A] [지역 1]점 상담 내역 찾아 줘"), h.deps)
    expect(markersIn(blocks)).toEqual(["lead:a-1"])
    expect(h.consultationFind).not.toHaveBeenCalled()
  })

  it("동명 중 하나를 고르면 그 고객 상담만 — 이름만 같은 다른 고객 상담(기관명 일치)은 빼고 연결 리드로만 맞춘다", async () => {
    const h = harness()
    const picked = await collectTurn(input("[기관 C]학원 상담 내역 찾아 줘", { customer: { pickedKey: "lead:c-2" } }), h.deps)
    expect(markersIn(picked.blocks)).toEqual(["lead:c-2"])
    const other = await collectTurn(input("[기관 C]학원 상담 내역 찾아 줘", { customer: { pickedKey: "neo:200021" } }), h.deps)
    // NEO 쪽은 연결 리드가 없어 이름으로만 이어진다 — 같은 이름 고객이 있으니 이름 일치로 끌어오지 않는다(0건 + 화면 안내).
    expect(markersIn(other.blocks)).toEqual([])
  })

  it("확정 링크 고객은 리드 상담까지 — NEO 키로 물어도 연결 리드 상담이 나온다", async () => {
    const h = harness()
    const { blocks } = await collectTurn(input("neo:200051 상담 내역 찾아 줘"), h.deps)
    expect(markersIn(blocks)).toEqual(["lead:h-1"])
  })

  it("고객 낱말(지점 포함)은 찾는 낱말에서 빠진다", async () => {
    const h = harness()
    const { blocks } = await collectTurn(input("[기관 A] [지역 1]점 결제 오류 상담 있었나?"), h.deps)
    const card = blocks.find((block) => block.kind === "consultations")
    const basis = card?.kind === "consultations" ? card.card.basis : ""
    expect(basis).toContain("낱말 '결제' '오류' ·")
    expect(basis).not.toMatch(/'[^']*(?:지역|기관)[^']*'/)
    expect(markersIn(blocks)).toEqual(["lead:a-1"])
  })
})

describe("고객 이력 갈래", () => {
  it("동명(지점 없는 같은 이름)이면 후보 고르기 — 기록을 읽지 않는다", async () => {
    const h = harness()
    const { blocks } = await collectTurn(input("[기관 C]학원 결제 문제 있었나?"), h.deps)
    expect(choiceOf(blocks)).toMatchObject({ purpose: "customer", total: 2 })
    expect(h.profileCalls).toEqual([])
  })

  it("해지 고객과 활성 고객이 같은 이름이면 후보에 해지 표시", async () => {
    const h = harness()
    const { blocks } = await collectTurn(input("[기관 G]에듀 결제 문제 있었나?"), h.deps)
    const card = choiceOf(blocks)
    expect(card?.options.find((option) => option.customerKey === "lead:g-1")?.meta).toContain("해지·드랍")
    expect(h.profileCalls).toEqual([])
  })

  it("확정 링크 쌍은 한 고객 — 되묻지 않고 리드 키로 읽는다", async () => {
    const h = harness()
    const { blocks } = await collectTurn(input("[기관 H]학원 결제 문제 있었나?"), h.deps)
    expect(choiceOf(blocks)).toBeUndefined()
    expect(h.profileCalls).toEqual(["lead:h-1"])
    expect(markersIn(blocks)).toEqual(["h-1"])
  })

  it("오타는 후보로만 — 이 고객을 찾으셨나요?", async () => {
    const h = harness()
    const { blocks } = await collectTurn(input("[기관 하늘솦]학원 결제 문제 있었나?"), h.deps)
    expect(choiceOf(blocks)).toMatchObject({ title: "이 고객을 찾으셨나요?", total: 1 })
    expect(h.profileCalls).toEqual([])
  })

  it("열린 화면 고객 — 질문에 다른 단서가 없으면 그 고객(지금과 같음)", async () => {
    const h = harness()
    const context: AdminAiPageContext = { path: "/admin/crm/customers/x", label: "고객", entity: { type: "customer", id: "neo:200021", label: "[기관 C]학원" } }
    // 열린 화면 키는 "customer:neo:200021" 꼴 — 색인에 없어도 화면 고객 그대로 쓴다.
    await collectTurn(input("이 고객 결제 문제 있었나?", { context }), h.deps)
    expect(h.profileCalls).toEqual(["customer:neo:200021"])
  })
})

describe("대화 상태 — 고른 고객이 다음 질문의 '거기'", () => {
  it("하나로 정해지면 customer 이벤트, 다음 턴 recentKey 로 '거기'가 그 고객", async () => {
    const h = harness()
    const first = await turnWithEvents("[기관 A] [지역 3]캠퍼스 결제 문제 있었나?", h.deps)
    expect(first.customer).toEqual({ key: "neo:200002", name: "[기관 A] [지역 3]캠퍼스" })
    const second = await turnWithEvents("거기 담당 누구야?", h.deps, { customer: { recentKey: first.customer!.key }, history: ["[기관 A] [지역 3]캠퍼스 결제 문제 있었나?"] })
    expect(h.evidenceCalls).toEqual(["neo:200002"])
    expect(JSON.stringify(second.blocks)).toContain("[매니저 1]")
  })

  it("후보에서 고른 고객(pickedKey)으로 원래 질문을 다시 — 되묻지 않고 그 고객", async () => {
    const h = harness()
    const asked = await turnWithEvents("[기관 A] 결제 문제 있었나?", h.deps)
    const card = choiceOf(asked.blocks)
    expect(asked.customer).toBeUndefined()
    const pick = card!.options[1]
    const again = await turnWithEvents(card!.ask!, h.deps, { customer: { pickedKey: pick.customerKey } })
    expect(choiceOf(again.blocks)).toBeUndefined()
    expect(h.profileCalls).toEqual(["neo:200001"])
    expect(again.customer).toEqual({ key: "neo:200001", name: "[기관 A] [지역 2]점" })
  })

  it("한 턴 안에서도 앞 조각의 고객이 뒤 조각의 '거기'", async () => {
    const h = harness()
    await collectTurn(input("[기관 B]어학원 [지역 4]점 결제 문제 있었나? 거기 상담 내역도 찾아 줘"), h.deps)
    expect(h.profileCalls).toEqual(["neo:200011"])
  })
})

describe("해석기가 없거나 실패하면 지금 길", () => {
  it("resolveCustomer 가 던지면 갈래가 지금처럼 findCustomersInText 로 찾는다", async () => {
    const h = harness({
      resolveCustomer: async () => {
        throw new Error("index_down")
      },
    })
    await collectTurn(input("[기관 H]학원 결제 문제 있었나?"), h.deps)
    expect(h.historyFind).toHaveBeenCalled()
  })

  it("고객이 필요 없는 갈래(조회·묻기)는 해석기를 부르지 않는다", async () => {
    const h = harness()
    await collectTurn(input("환불 규정 알려 줘"), h.deps)
    expect(h.resolveCalls).toEqual([])
  })
})
