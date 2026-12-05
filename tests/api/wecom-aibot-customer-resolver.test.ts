// 위컴 방 — 고객 해석기(동명 후보 카드)의 단체방 이중 잠금. 연결 단계(aibot-server.ts)와 브리지(aibot-bridge.ts groupScopedDeps)
// 둘 다에서 해석기가 떨어져야 하고, 단체방 답에는 고객 이름·담당·후보 줄이 나가지 않아야 한다. 1:1 은 후보 목록이 글로 나간다.
// 가명 고객 표(tests/admin-ai/fixtures/customer-resolver-table.ts), DB·모델·네트워크 없음.
import { describe, expect, it, vi } from "vitest"

const hoisted = vi.hoisted(() => ({ buildServerOrchestratorDeps: vi.fn() }))

vi.mock("@/lib/admin-ai/server/deps", () => ({ buildServerOrchestratorDeps: hoisted.buildServerOrchestratorDeps, serverOpsDeps: {} }))
vi.mock("@/lib/wecom/aibot-accounts", () => ({ lookupAdminByEmail: async () => ({ ok: false, reason: "not_found" }) }))

import type { StaffIdentity } from "@/lib/admin-ai/server/actor"
import { findConsultations } from "@/lib/admin-ai/server/consultations"
import { findCustomerHistory } from "@/lib/admin-ai/server/customer-history"
import { buildCustomerIndex, resolveCustomer } from "@/lib/admin-ai/server/customer-resolver"
import { collectTurn, type OrchestratorDeps } from "@/lib/admin-ai/server/orchestrator"
import { resolveContact, type ResolveContactDeps } from "@/lib/internal-cs-chat/contact"
import { answerWecomMessage, GROUP_SCOPE_TEXT, groupScopedDeps, type BridgeDeps, type WecomInboundMessage } from "@/lib/wecom/aibot-bridge"
import { buildWecomBridgeDeps, withoutConsultations } from "@/lib/wecom/aibot-server"

import { fakeDeps } from "../admin-ai/server/fakes"
import { RESOLVER_INPUT, RESOLVER_NOW, RESOLVER_ROWS } from "../admin-ai/fixtures/customer-resolver-table"

const INDEX = buildCustomerIndex(RESOLVER_INPUT)
const ADMIN: StaffIdentity = { source: "supabase", role: "ADMIN", name: "스태프(샘플)", userId: "user-1", capabilities: [] }
const SITE = "https://example.test"

/** 고객 이름·담당·후보 줄의 흔적 — 단체방 답에 하나도 없어야 한다. 위컴 글 모양은 대괄호를 전각(［］)으로 바꾼다. */
const CUSTOMER_TRACE = /[［[](?:기관|매니저|지역)|후보|어느 고객|neo:|lead:|UID/

function message(overrides: Partial<WecomInboundMessage> = {}): WecomInboundMessage {
  return { msgid: "m-1", aibotid: "bot-1", chattype: "single", fromUserId: "wx-staff-1", msgtype: "text", text: "[기관 A] 담당 누구야?", ...overrides }
}

function orchestrator() {
  const resolveSpy = vi.fn((question: string, request: Parameters<NonNullable<OrchestratorDeps["resolveCustomer"]>>[1]) =>
    Promise.resolve(resolveCustomer(question, { ...request, index: INDEX }))
  )
  const contactDeps: ResolveContactDeps = {
    // 옛 이름 일치(첫 고객) — 단체방 브리지는 고객사 카드를 1:1 안내로 바꾼다.
    findCustomersInText: async (question) =>
      RESOLVER_ROWS.filter((row) => question.includes(row.name)).map((row) => ({ key: row.key, name: row.name, href: row.href })),
    loadCustomerEvidence: async () => null,
    listStaff: async () => [],
    krContacts: [],
  }
  const base: OrchestratorDeps = {
    ...fakeDeps().deps,
    resolveCustomer: resolveSpy,
    resolveContact: (question, openCustomer, resolved) => resolveContact(question, contactDeps, { openCustomer, ...(resolved ? { resolved } : {}) }),
    consultations: (question, openCustomer, now, resolved) =>
      findConsultations(question, { channelTalk: async (limit) => ({ records: [], limit }) }, { openCustomer, actor: { canReadContent: true }, now, ...(resolved ? { resolved } : {}) }),
    customerHistory: (question, openCustomer, now, resolved) =>
      findCustomerHistory(
        question,
        { loadProfile: async () => ({ targets: [{ targetType: "lead", targetId: "x" }], owner: null }), listEvents: async () => ({ events: [], total: 0 }) },
        { openCustomer, actor: { canReadContent: true }, now, ...(resolved ? { resolved } : {}) }
      ),
  }
  return { base, resolveSpy }
}

function bridge(base: OrchestratorDeps): BridgeDeps {
  return {
    userMap: new Map([["wx-staff-1", "staff1@example.test"]]),
    lookupAdmin: async () => ({ ok: true as const, admin: ADMIN }),
    orchestratorDeps: () => base,
    collectTurn,
    siteUrl: SITE,
    now: () => RESOLVER_NOW,
  }
}

describe("단체방 — 고객 해석기 이중 잠금", () => {
  it("브리지: groupScopedDeps 가 해석기를 뗀다", () => {
    const { base } = orchestrator()
    expect(base.resolveCustomer).toBeDefined()
    expect(groupScopedDeps(base).resolveCustomer).toBeUndefined()
  })

  it("연결 단계: withoutConsultations(단체방 연결)가 해석기를 뗀다", () => {
    const { base } = orchestrator()
    expect(withoutConsultations(base).resolveCustomer).toBeUndefined()
  })

  it("연결 단계: buildWecomBridgeDeps — 단체방은 고객 조회를 끈 연결 + 해석기 없음, 1:1 은 그대로", () => {
    hoisted.buildServerOrchestratorDeps.mockReset()
    hoisted.buildServerOrchestratorDeps.mockImplementation((options: { customerContacts?: boolean }) => ({
      ...orchestrator().base,
      ...(options.customerContacts === false ? { resolveCustomer: undefined } : {}),
    }))
    const deps = buildWecomBridgeDeps({ token: "t", key: Buffer.alloc(32), botId: "b", userMap: new Map(), allowedChatIds: new Set() })
    const group = deps.orchestratorDeps(ADMIN, "group")
    const single = deps.orchestratorDeps(ADMIN, "single")
    expect(hoisted.buildServerOrchestratorDeps.mock.calls.map(([options]) => (options as { customerContacts?: boolean }).customerContacts)).toEqual([false, true])
    expect(group.resolveCustomer).toBeUndefined()
    expect(single.resolveCustomer).toBeDefined()
    // 서버 연결이 해석기를 실어 보내더라도(실수) 단체방 연결은 떼어 낸다.
    hoisted.buildServerOrchestratorDeps.mockImplementation(() => orchestrator().base)
    expect(deps.orchestratorDeps(ADMIN, "group").resolveCustomer).toBeUndefined()
  })

  it.each([
    "[기관 A] 담당 누구야?",
    "[기관 A] 결제 문제 있었나?",
    "[기관 C]학원 상담 내역 찾아 줘",
    "[기관 A] [지역 2]점 담당 누구야?",
    "[기관 하늘솦]학원 담당 누구야?",
    "[기관 H]학원 결제 문제 있었나? 거기 담당은?",
  ])("단체방 답에 고객 이름·담당·후보가 나가지 않고 해석기를 부르지 않는다: %s", async (text) => {
    const { base, resolveSpy } = orchestrator()
    // 서버 연결이 해석기를 실은 채로 와도(브리지 단독 잠금) 막혀야 한다.
    const reply = await answerWecomMessage(message({ chattype: "group", chatid: "room-1", text: `@갈매봇 ${text}` }), bridge(base))
    expect(reply.outcome).toBe("answered")
    expect(reply.markdown).not.toMatch(CUSTOMER_TRACE)
    expect(resolveSpy).not.toHaveBeenCalled()
  })

  it("단체방 상담·고객 이력은 1:1 안내", async () => {
    const { base } = orchestrator()
    const reply = await answerWecomMessage(message({ chattype: "group", chatid: "room-1", text: "@갈매봇 [기관 A] 결제 문제 있었나?" }), bridge(base))
    expect(reply.markdown).toContain(GROUP_SCOPE_TEXT)
  })
})

describe("1:1 — 동명은 후보 목록 글", () => {
  it("동명이면 후보 줄(지점·담당)을 글로 — 고객 키는 글에 싣지 않는다", async () => {
    const { base, resolveSpy } = orchestrator()
    const reply = await answerWecomMessage(message({ text: "[기관 A] 담당 누구야?" }), bridge(base))
    expect(resolveSpy).toHaveBeenCalled()
    expect(reply.markdown).toContain("어느 고객인가요?")
    expect(reply.markdown).toMatch(/[［[]지역1[］\]]점/)
    expect(reply.markdown).toMatch(CUSTOMER_TRACE) // 잠금 시험의 흔적 정규식이 실제 글 모양을 알아본다(헛통과 방지).
    expect(reply.markdown).toContain("후보 4곳")
    expect(reply.markdown).not.toMatch(/neo:|lead:/)
  })

  it("지점까지 맞으면 되묻지 않는다", async () => {
    const { base } = orchestrator()
    const reply = await answerWecomMessage(message({ text: "[기관 A] [지역 2]점 담당 누구야?" }), bridge(base))
    expect(reply.markdown).not.toContain("어느 고객인가요?")
  })
})
