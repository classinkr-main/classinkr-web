// POST /api/admin/branch/ledger-drafts/direct — 장부 칸 저장 = 바로 시트에 쓰기(양방향 싱크 T-D1·T-D2).
// 반영 서비스·초안 저장소·미러·계정 매핑은 전부 목이다 — 실제 시트·DB 호출 없음.
import { NextRequest } from "next/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { SHEET_WRITE_MESSAGES } from "@/lib/branch/sheet-writeback/messages"

const requireVerifiedAdminContext = vi.fn()
const createBranchSalesLedgerDraft = vi.fn()
const applyLedgerDraftsWithSheetWrite = vi.fn()
const resolvePersonalBranchManager = vi.fn()
const getBranchRevDeal = vi.fn()

vi.mock("@/lib/admin-auth", () => ({ CRM_STAFF_ADMIN_API_ROLES: ["ADMIN", "EDITOR"], requireVerifiedAdminContext }))
vi.mock("@/lib/admin/personal-branch", () => ({ resolvePersonalBranchManager }))
vi.mock("@/lib/repositories/branch-deals", () => ({ getBranchRevDeal }))
vi.mock("@/lib/repositories/branch-sales-ledger-drafts", () => ({
  createBranchSalesLedgerDraft,
  isBranchSalesLedgerDraftsNotReadyError: () => false,
}))
vi.mock("@/lib/branch/sheet-writeback/apply-service", () => ({ applyLedgerDraftsWithSheetWrite }))

const BASELINE = {
  v: 1,
  rowId: "r_0123456789ab",
  sheetRow: 3,
  customer: "가나학원",
  month: "2026-12",
  weeks: [],
  capturedAt: "2026-12-04T01:00:00.000Z",
}

function body(partial: Record<string, unknown> = {}) {
  return {
    kind: "edit-row",
    customer: "가나학원",
    month: "2026-12",
    amount: 700,
    manager: "Han",
    team: "BD",
    sourceDealId: "deal-1",
    sourceSnapshot: { sheetBaseline: BASELINE },
    metadata: { confidence: "high-confidence", week: "w2", confidenceTouched: true },
    ...partial,
  }
}

async function post(payload: Record<string, unknown>) {
  const { POST } = await import("@/app/api/admin/branch/ledger-drafts/direct/route")
  const response = await POST(
    new NextRequest("https://classin.kr/api/admin/branch/ledger-drafts/direct", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    }),
  )
  return { response, json: await response.json() }
}

const DRAFT = { id: "draft-1", kind: "edit-row", status: "checked", sourceDealId: "deal-1" }

beforeEach(() => {
  requireVerifiedAdminContext.mockResolvedValue({ source: "supabase", role: "ADMIN", name: "Tester", userId: "u1", capabilities: [] })
  createBranchSalesLedgerDraft.mockImplementation(async (input: Record<string, unknown>) => ({ draft: { ...DRAFT, status: input.status ?? "draft" }, dedupedRecent: false }))
  resolvePersonalBranchManager.mockResolvedValue("Han")
  getBranchRevDeal.mockResolvedValue({ id: "deal-1", manager: "Han" })
})

afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllEnvs()
})

function writeOn() {
  vi.stubEnv("BRANCH_REV_SHEET_WRITE_ENABLED", "1")
  vi.stubEnv("VERCEL_ENV", "production")
  vi.stubEnv("BRANCH_REV_SHEET_LOCKED_AT", "")
}

describe("꺼짐 — 초안만 만들고 큐로(queued)", () => {
  it("201 { ok, queued, draft, sheet: disabled } · 반영 서비스는 부르지 않는다", async () => {
    vi.stubEnv("BRANCH_REV_SHEET_WRITE_ENABLED", "")
    const { response, json } = await post(body())
    expect(response.status).toBe(201)
    expect(json).toEqual({ ok: true, queued: true, draft: { ...DRAFT, status: "draft" }, sheet: { code: "disabled", message: SHEET_WRITE_MESSAGES.disabled } })
    expect(applyLedgerDraftsWithSheetWrite).not.toHaveBeenCalled()
  })

  it("매니저(EDITOR)는 미러 행 담당이 자기여야 한다 — 아니면 403 not_own_row", async () => {
    vi.stubEnv("BRANCH_REV_SHEET_WRITE_ENABLED", "")
    requireVerifiedAdminContext.mockResolvedValue({ source: "supabase", role: "EDITOR", name: "박한", userId: "u2", capabilities: [] })
    getBranchRevDeal.mockResolvedValue({ id: "deal-1", manager: "Junhyuk" })
    const { response, json } = await post(body())
    expect(response.status).toBe(403)
    expect(json.sheet).toEqual({ code: "not_own_row", message: SHEET_WRITE_MESSAGES.not_own_row })
    expect(createBranchSalesLedgerDraft).not.toHaveBeenCalled()
  })
})

describe("켜짐 — 만들기·자가 체크·반영 한 번", () => {
  it("관리자: checked 로 만들고 ownerManager null 로 반영, 응답에 시트 결과·미러 행", async () => {
    writeOn()
    const deal = { id: "deal-1", customer: "가나학원", monthlyPayments: { "2026-12": 700 } }
    applyLedgerDraftsWithSheetWrite.mockResolvedValue({
      mode: "on",
      results: [{ id: "draft-1", ok: true, status: 200, draft: { ...DRAFT, status: "applied" }, sheet: { code: "written", message: SHEET_WRITE_MESSAGES.written }, deal }],
    })
    const { response, json } = await post({ ...body(), status: "draft" })
    expect(response.status).toBe(200)
    expect(createBranchSalesLedgerDraft).toHaveBeenCalledWith(expect.objectContaining({ status: "checked", kind: "edit-row" }), "Tester")
    expect(applyLedgerDraftsWithSheetWrite).toHaveBeenCalledWith(["draft-1"], "Tester", { ownerManager: null })
    expect(json).toEqual({
      ok: true,
      status: 200,
      draft: { ...DRAFT, status: "applied" },
      sheet: { code: "written", message: SHEET_WRITE_MESSAGES.written },
      deal,
    })
  })

  it("매니저: 자기 이름을 ownerManager 로 넘긴다(라이브 시트 Manager 칸 판정은 반영 서비스) · 거절은 그 상태·코드로", async () => {
    writeOn()
    requireVerifiedAdminContext.mockResolvedValue({ source: "supabase", role: "EDITOR", name: "박한", userId: "u2", capabilities: [] })
    applyLedgerDraftsWithSheetWrite.mockResolvedValue({
      mode: "on",
      results: [{ id: "draft-1", ok: false, status: 409, error: SHEET_WRITE_MESSAGES.confirmed_cell, sheet: { code: "confirmed_cell", message: SHEET_WRITE_MESSAGES.confirmed_cell } }],
    })
    const { response, json } = await post(body())
    expect(applyLedgerDraftsWithSheetWrite).toHaveBeenCalledWith(["draft-1"], "박한", { ownerManager: "Han" })
    expect(response.status).toBe(409)
    expect(json).toMatchObject({ ok: false, status: 409, sheet: { code: "confirmed_cell" }, error: SHEET_WRITE_MESSAGES.confirmed_cell, draft: { id: "draft-1" } })
    expect(json.deal).toBeUndefined()
  })

  it("매니저의 새 행은 초안 담당이 자기여야 한다", async () => {
    writeOn()
    requireVerifiedAdminContext.mockResolvedValue({ source: "supabase", role: "EDITOR", name: "박한", userId: "u2", capabilities: [] })
    const { response } = await post(body({ kind: "new-row", manager: "Somang", sourceDealId: null, sourceSnapshot: {} }))
    expect(response.status).toBe(403)
    expect(createBranchSalesLedgerDraft).not.toHaveBeenCalled()
  })

  it("본문 오류는 400(초안 POST 와 같은 파서)", async () => {
    writeOn()
    const { response } = await post(body({ amount: 0 }))
    expect(response.status).toBe(400)
  })
})
