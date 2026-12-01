import { NextRequest } from "next/server"
import { beforeEach, describe, expect, it, vi } from "vitest"

// 고객 HW 견적 저장(작성기 → HardwareQuotesPanel onSave)이 부르는 PUT createOnly.
// 정산이 없을 때만 기본 초안을 만들고, 있으면(직원이 고친 발행 건·취소 건) 덮거나 되살리거나 수정 메일을 보내지 않는다.
// 라우트와 저장소는 실물, Supabase 만 가짜(쓰기 기록).

const state = vi.hoisted(() => ({
  row: null as Record<string, unknown> | null,
  writes: [] as { op: "insert" | "update"; values: Record<string, unknown> }[],
  notify: vi.fn(),
}))

function fakeClient() {
  const query = (op: "select" | "insert" | "update", values?: Record<string, unknown>) => {
    if (op !== "select") state.writes.push({ op, values: values ?? {} })
    const result = () => {
      if (op === "insert") state.row = { id: "ds_new", created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z", ...values }
      if (op === "update" && state.row) state.row = { ...state.row, ...values }
      return { data: state.row, error: null }
    }
    const chain: Record<string, unknown> = {}
    for (const method of ["eq", "in", "is", "select", "order", "limit"]) chain[method] = () => chain
    chain.maybeSingle = () => Promise.resolve(result())
    chain.single = () => Promise.resolve(result())
    return chain
  }
  return {
    from: () => ({
      select: () => query("select"),
      insert: (values: Record<string, unknown>) => query("insert", values),
      update: (values: Record<string, unknown>) => query("update", values),
    }),
  }
}

vi.mock("server-only", () => ({}))
vi.mock("@/lib/supabase/admin", () => ({ createSupabaseAdminClient: () => fakeClient() }))
vi.mock("@/lib/admin-auth", () => ({
  CRM_STAFF_ADMIN_API_ROLES: ["ADMIN"],
  requireVerifiedAdminContext: vi.fn(async () => ({ userId: "u_1", name: "운영자", role: "ADMIN" })),
}))
vi.mock("@/lib/auth/audit", () => ({ logAdminAudit: vi.fn() }))
vi.mock("@/lib/server/distributor-settlement-api", () => ({
  distributorActor: () => "운영자",
  readJsonObject: async (req: Request) => req.json(),
  distributorWriteError: (error: unknown) => {
    throw error
  },
  loadDistributorSettlementPayload: vi.fn(),
}))
vi.mock("@/lib/server/distributor-settlement-issue", () => ({
  loadQuoteContext: vi.fn(async () => ({
    document: { id: "qd_1", deal_id: "deal_1", quote_number: "Q-2026-014" },
    version: { id: "qv_2", total_amount: 9_000_000 },
  })),
  notifyDistributorSettlementRevised: state.notify,
}))

import { PUT } from "@/app/api/admin/quotes/[id]/distributor-settlement/route"

// 직원이 견적 상세에서 고친 정산 — 수기 원가·직접 추가 줄·할인·문구·다른 총판 메일.
const STAFF_LINES = [
  { sourceLineNumber: 1, itemCode: "board-86", itemName: '86" 전자칠판(협의가)', itemType: "hardware", quantity: 2, unitPrice: 2_400_000, included: true },
  { sourceLineNumber: 0, itemName: "설치비", itemType: "service", quantity: 1, unitPrice: 300_000, included: true },
]
const STAFF_ROW = {
  id: "ds_1",
  quote_document_id: "qd_1",
  deal_id: "deal_1",
  fulfillment_mode: "C",
  source_version_id: "qv_1",
  distributor_name: "퀴드러닝",
  distributor_email: "staff-edited@example.com",
  issue_trigger: "on_accept",
  auto_email: true,
  lines: STAFF_LINES,
  vat_included: true,
  total_amount: 5_100_000,
  paid_amount: 0,
  discount: { mode: "amount", value: 100_000 },
  document_text: { title: "총판 공급 견적서(협의)" },
  created_at: "2026-11-30T00:00:00Z",
  updated_at: "2026-11-30T00:00:00Z",
}

// 작성기 "이어서 편집" → 수량 변경 → 다시 저장할 때 보내는 본문(정책표 단가·기본 총판).
const QUOTE_SAVE_BODY = {
  createOnly: true,
  distributorName: "퀴드러닝",
  distributorEmail: "default@example.com",
  fulfillmentMode: "C",
  issueTrigger: "on_accept",
  autoEmail: true,
  priceTemplateId: null,
  vatIncluded: true,
  notes: null,
  lines: [
    { sourceLineNumber: 1, itemCode: "board-86", itemName: '86" 전자칠판', itemType: "hardware", quantity: 3, unitPrice: 2_650_000, included: true },
  ],
}

const put = (body: unknown) =>
  PUT(
    new NextRequest("https://classin.co.kr/api/admin/quotes/qd_1/distributor-settlement", {
      method: "PUT",
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: "qd_1" }) }
  )

beforeEach(() => {
  state.row = null
  state.writes = []
  state.notify.mockReset()
  state.notify.mockImplementation(async ({ settlement }) => settlement)
})

describe("PUT createOnly — 고객 견적 재저장", () => {
  it("발행된 정산이 있으면 수정·메일 없이 그대로 둔다", async () => {
    state.row = { ...STAFF_ROW, status: "issued", share_token: "t".repeat(48), distributor_confirmed_at: "2026-11-30T01:00:00Z" }
    const response = await put(QUOTE_SAVE_BODY)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ settlement: null, kept: true })
    expect(state.writes).toEqual([])
    expect(state.notify).not.toHaveBeenCalled()
    expect(state.row).toMatchObject({ status: "issued", lines: STAFF_LINES, distributor_confirmed_at: "2026-11-30T01:00:00Z" })
  })

  it("취소된 정산은 되살리지 않는다", async () => {
    state.row = { ...STAFF_ROW, status: "cancelled", cancelled_at: "2026-11-30T02:00:00Z" }
    const response = await put(QUOTE_SAVE_BODY)
    expect((await response.json()).kept).toBe(true)
    expect(state.writes).toEqual([])
    expect(state.row).toMatchObject({ status: "cancelled", lines: STAFF_LINES })
  })

  it("직원이 고친 초안도 정책표 기본값으로 덮지 않는다", async () => {
    state.row = { ...STAFF_ROW, status: "draft" }
    await put(QUOTE_SAVE_BODY)
    expect(state.writes).toEqual([])
    expect(state.row).toMatchObject({
      lines: STAFF_LINES,
      distributor_email: "staff-edited@example.com",
      discount: { mode: "amount", value: 100_000 },
      document_text: { title: "총판 공급 견적서(협의)" },
    })
  })

  it("정산이 없으면 기본 초안을 만든다", async () => {
    const response = await put(QUOTE_SAVE_BODY)
    expect(response.status).toBe(200)
    const payload = await response.json()
    expect(payload.kept).toBeUndefined()
    expect(payload.settlement).toMatchObject({ id: "ds_new", status: "draft" })
    expect(state.writes).toHaveLength(1)
    expect(state.writes[0]).toMatchObject({
      op: "insert",
      values: { quote_document_id: "qd_1", status: "draft", source_version_id: "qv_2", distributor_email: "default@example.com" },
    })
  })

  it("createOnly 없는 저장(총판 정산 편집기)은 지금처럼 초안을 고친다", async () => {
    state.row = { ...STAFF_ROW, status: "draft" }
    const { createOnly: _createOnly, ...editorBody } = QUOTE_SAVE_BODY
    void _createOnly
    const response = await put(editorBody)
    expect(response.status).toBe(200)
    expect(state.writes).toHaveLength(1)
    expect(state.writes[0].op).toBe("update")
    expect(state.row).toMatchObject({ distributor_email: "default@example.com", status: "draft" })
  })
})
