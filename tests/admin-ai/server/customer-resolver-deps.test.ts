// 고객 해석기 서버 연결 — 이름 색인 60초 캐시, 실패는 캐시하지 않음, 보조 자료(별칭·링크) 실패는 계속, 로그에 원문·이름 없음,
// 그리고 연결 단계: 고객 조회를 끈 연결(위컴 단체방)에는 해석기를 싣지 않는다. 저장소 함수는 모두 가짜다(가명 값).
import { afterEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  getCrmUnifiedCustomers: vi.fn(),
  listResolverCustomerAliases: vi.fn(),
  listConfirmedLeadNeoAccountLinks: vi.fn(),
}))

vi.mock("@/lib/repositories/crm-unified-customers", () => ({ getCrmUnifiedCustomers: mocks.getCrmUnifiedCustomers }))
vi.mock("@/lib/repositories/crm-match-aliases", () => ({ listResolverCustomerAliases: mocks.listResolverCustomerAliases }))
vi.mock("@/lib/repositories/crm-source-links", () => ({ listConfirmedLeadNeoAccountLinks: mocks.listConfirmedLeadNeoAccountLinks }))
vi.mock("@/lib/internal-cs-chat/context", () => ({ buildInternalEvidence: async () => null }))
vi.mock("@/lib/internal-cs-chat/contact-deps", () => ({ buildContactDeps: () => ({ findCustomersInText: async () => [] }) }))
vi.mock("@/lib/admin-ai/server/consultation-deps", () => ({ buildConsultationDeps: () => ({}) }))
vi.mock("@/lib/admin-ai/server/customer-history-deps", () => ({ buildCustomerHistoryDeps: () => ({}) }))
vi.mock("@/lib/admin-ai/server/llm/adapter", () => ({ getAdminAiModelAdapter: () => null }))
vi.mock("@/lib/admin-ai/server/ticket-claims", () => ({ readConfirmSetup: () => ({ cardSecret: null }) }))

import { getCustomerIndex, resetCustomerIndexCache, resolveCustomerOnServer, CUSTOMER_INDEX_TTL_MS } from "@/lib/admin-ai/server/customer-resolver-deps"
import { resolveCustomer } from "@/lib/admin-ai/server/customer-resolver"
import { buildServerOrchestratorDeps } from "@/lib/admin-ai/server/deps"

const ROWS = [
  { key: "lead:a-1", name: "[기관 A] [지역 1]점", href: "/a1", sourceLabel: "리드", ownerName: "[매니저 1]", contact: "010-0000-1234", lifecycle: "active_lead", statusLabel: "진행", lastContactAt: null, updatedAt: "2026-11-30T00:00:00Z" },
  { key: "neo:200001", name: "[기관 A] [지역 2]점", href: "/a2", sourceLabel: "NEO 계정", ownerName: "[매니저 2]", contact: null, lifecycle: "closed", statusLabel: "해지", lastContactAt: null, updatedAt: null },
  { key: "lead:h-1", name: "[기관 H]학원", href: "/h1", sourceLabel: "리드", ownerName: null, contact: null, lifecycle: "active_lead", statusLabel: "진행", lastContactAt: null, updatedAt: null },
  { key: "neo:200051", name: "[기관 H]학원", href: "/h2", sourceLabel: "NEO 계정", ownerName: null, contact: null, lifecycle: "active_account", statusLabel: "활성", lastContactAt: null, updatedAt: null },
]

function stubRepositories() {
  mocks.getCrmUnifiedCustomers.mockResolvedValue({ rows: ROWS })
  mocks.listResolverCustomerAliases.mockResolvedValue({ rows: [{ alias: "[Org Alpha]", targetType: "lead", targetId: "a-1" }], truncated: false })
  mocks.listConfirmedLeadNeoAccountLinks.mockResolvedValue(new Map([["h-1", "200051"]]))
}

afterEach(() => {
  vi.clearAllMocks()
  vi.restoreAllMocks()
  resetCustomerIndexCache()
})

describe("이름 색인", () => {
  it("지금 고객 찾기와 같은 모집단(2,000행·미확인 제외)을 읽고, 별칭·확정 링크를 붙인다", async () => {
    stubRepositories()
    const index = await getCustomerIndex(0, false)
    expect(mocks.getCrmUnifiedCustomers).toHaveBeenCalledWith({ limit: 2_000, includeUnconfirmed: false })
    expect(resolveCustomer("[Org Alpha] 담당", { index, now: 0 }).candidates[0]?.key).toBe("lead:a-1")
    const linked = resolveCustomer("[기관 H]학원 결제", { index, now: 0 })
    expect(linked.status).toBe("one")
    expect(linked.candidates[0]?.linkedKeys).toEqual(["neo:200051"])
    // closed 는 해지로 본다.
    expect(resolveCustomer("[기관 A] [지역 2]점", { index, now: 0 }).candidates[0]?.inactive).toBe(true)
  })

  it("60초 캐시 — 안에서는 다시 읽지 않고, 지나면 다시 읽는다", async () => {
    stubRepositories()
    const now = Date.now()
    await getCustomerIndex(now, false)
    await getCustomerIndex(now + 1_000, false)
    expect(mocks.getCrmUnifiedCustomers).toHaveBeenCalledTimes(1)
    await getCustomerIndex(Date.now() + CUSTOMER_INDEX_TTL_MS + 1, false)
    expect(mocks.getCrmUnifiedCustomers).toHaveBeenCalledTimes(2)
  })

  it("목록 읽기 실패는 캐시하지 않고 던진다 — 다음 요청이 다시 읽는다", async () => {
    mocks.getCrmUnifiedCustomers.mockRejectedValueOnce(new Error("db_down"))
    mocks.listResolverCustomerAliases.mockResolvedValue({ rows: [], truncated: false })
    mocks.listConfirmedLeadNeoAccountLinks.mockResolvedValue(new Map())
    await expect(getCustomerIndex(0, false)).rejects.toThrow("db_down")
    mocks.getCrmUnifiedCustomers.mockResolvedValue({ rows: ROWS })
    await expect(getCustomerIndex(0, false)).resolves.toBeDefined()
  })

  it("별칭·링크 읽기 실패는 해석을 막지 않는다(별칭 없이, 묶지 않고 계속)", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    mocks.getCrmUnifiedCustomers.mockResolvedValue({ rows: ROWS })
    mocks.listResolverCustomerAliases.mockRejectedValue(new Error("x"))
    mocks.listConfirmedLeadNeoAccountLinks.mockRejectedValue(new Error("y"))
    const index = await getCustomerIndex(0, false)
    expect(resolveCustomer("[기관 H]학원 결제", { index, now: 0 }).status).toBe("many")
    expect(warn.mock.calls.map(([line]) => String(line))).toEqual([
      "[admin-ai/customer-resolver] aliases_failed code=Error",
      "[admin-ai/customer-resolver] links_failed code=Error",
    ])
  })

  it("연락처 끝자리 스위치가 꺼져 있으면 전화를 색인에 넣지도 않는다", async () => {
    stubRepositories()
    const off = await getCustomerIndex(0, false)
    expect(resolveCustomer("1234 고객 결제", { index: off, now: 0, phoneMatch: true }).status).toBe("none")
    resetCustomerIndexCache()
    const on = await getCustomerIndex(0, true)
    expect(resolveCustomer("1234 고객 결제", { index: on, now: 0, phoneMatch: true }).candidates[0]?.key).toBe("lead:a-1")
  })
})

describe("로그", () => {
  it("해석 결과·후보 수·단계·출처만 — 질문 원문·고객 이름·담당 이름 없음", async () => {
    stubRepositories()
    const info = vi.spyOn(console, "info").mockImplementation(() => {})
    await resolveCustomerOnServer("[기관 A] 담당 누구야?", { openCustomer: null, conversationKey: null, pickedKey: null, viewerName: "[매니저 1]", now: 0 })
    const lines = info.mock.calls.map(([line]) => String(line))
    expect(lines).toEqual(["[admin-ai/customer-resolver] status=many candidates=2 stage=name_only from=question"])
    expect(lines.join("\n")).not.toMatch(/기관|매니저|담당|010/)
  })

  it("색인 실패는 오류 종류만 남기고 던진다(조율기가 건너뛴다)", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    mocks.getCrmUnifiedCustomers.mockRejectedValue(new TypeError("[기관 A] secret"))
    mocks.listResolverCustomerAliases.mockResolvedValue({ rows: [], truncated: false })
    mocks.listConfirmedLeadNeoAccountLinks.mockResolvedValue(new Map())
    await expect(
      resolveCustomerOnServer("[기관 A] 담당", { openCustomer: null, conversationKey: null, pickedKey: null, viewerName: null, now: 0 })
    ).rejects.toThrow()
    expect(warn.mock.calls.map(([line]) => String(line))).toEqual(["[admin-ai/customer-resolver] index_failed code=TypeError"])
  })
})

describe("연결 단계", () => {
  it("기본(어드민 위젯·위컴 1:1)은 해석기를 싣고, 고객 조회를 끈 연결(위컴 단체방)은 싣지 않는다", () => {
    expect(buildServerOrchestratorDeps({ sub: "staff:sample", canReadConsultations: true }).resolveCustomer).toBeDefined()
    const group = buildServerOrchestratorDeps({ sub: "staff:sample", canReadConsultations: false, customerContacts: false, contactNames: false, internalEvidence: false })
    expect(group.resolveCustomer).toBeUndefined()
  })
})
