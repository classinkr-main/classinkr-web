// GET /api/admin/branch/alerts — 장부 "알림" 탭의 CRM 대조(시트 CRM 점검 탭) 읽기. 읽기 전용 · 실패해도 200 + crm.error.
// 시트 · 구글 호출 없음 — 시트 읽기(readBranchTab)는 목이다.
import { NextRequest, NextResponse } from "next/server"
import { afterEach, describe, expect, it, vi } from "vitest"

const { requireVerifiedAdminContext, readBranchTab, resolvePersonalBranchManager } = vi.hoisted(() => ({
  requireVerifiedAdminContext: vi.fn(),
  readBranchTab: vi.fn(),
  resolvePersonalBranchManager: vi.fn(),
}))

vi.mock("server-only", () => ({}))
// 캐시는 통과 — 라우트 · 읽기 함수의 모양만 본다.
vi.mock("next/cache", () => ({ unstable_cache: (fn: unknown) => fn, revalidateTag: vi.fn() }))
vi.mock("@/lib/admin-auth", () => ({
  BRANCH_READ_ADMIN_API_ROLES: ["SUPER_ADMIN", "ADMIN", "BRANCH", "EDITOR", "VIEWER"],
  requireVerifiedAdminContext,
}))
vi.mock("@/lib/admin/personal-branch", () => ({ resolvePersonalBranchManager }))
vi.mock("@/lib/admin-api-response", () => ({ adminCachedJson: (body: unknown) => NextResponse.json(body) }))
vi.mock("@/lib/branch/google-sheets", () => ({
  readBranchTab,
  envSheetId: () => "EXAMPLE_SHEET_ID_FOR_TESTS",
}))

import { GET } from "@/app/api/admin/branch/alerts/route"
import { BranchSheetTabMissingError } from "@/lib/branch/sheet-tabs"
import { crmCheckErrorMessage, readBranchAlertsPayload } from "@/lib/branch/read-crm-check"

const cell = (value: string | number | null) =>
  typeof value === "number" ? { value: String(value), numberValue: value, bg: null } : { value, bg: null }
const tab = (rows: Array<Array<string | number | null>>) => ({ key: "crm", sheetId: 1900010, title: "4 CRM점검", grid: rows.map((r) => r.map(cell)) })

const GRID = [
  ["CRM 기준 시각", null, "2026-12-04 15:50"],
  ["월", "CRM", "매출시트", "차이", "상태"],
  ["2026-11", 300, 500, 200, "차이"],
  [],
  ["월", "담당", "고객 (매출시트 이름)", "CRM", "매출시트", "차이", "구분", null, "접수", "보고자", "내용", "상태"],
  ["2026-11", "예시A", "예시 가람학원", 300, 500, 200, "금액 다름"],
]

function asAdmin() {
  requireVerifiedAdminContext.mockResolvedValue({ role: "ADMIN", name: "관리자", capabilities: [], source: "supabase" })
  resolvePersonalBranchManager.mockResolvedValue("__unmapped_current_user__")
}

function asManager(manager: string) {
  requireVerifiedAdminContext.mockResolvedValue({ role: "BRANCH", name: manager, capabilities: [], source: "supabase" })
  resolvePersonalBranchManager.mockResolvedValue(manager)
}

function request() {
  return new NextRequest("https://classin.kr/api/admin/branch/alerts")
}

afterEach(() => {
  vi.clearAllMocks()
  vi.restoreAllMocks()
})

describe("GET /api/admin/branch/alerts", () => {
  it("관리자 인증이 막으면 그 응답 그대로 — 시트를 읽지 않는다", async () => {
    requireVerifiedAdminContext.mockResolvedValue(NextResponse.json({ error: "Unauthorized" }, { status: 401 }))
    const res = await GET(request())
    expect(res.status).toBe(401)
    expect(readBranchTab).not.toHaveBeenCalled()
  })

  it("읽기 역할(BRANCH_READ_ADMIN_API_ROLES)로 검사하고, CRM 점검 탭을 gid 키 'crm' 으로 읽는다", async () => {
    asAdmin()
    readBranchTab.mockResolvedValue(tab(GRID))
    const res = await GET(request())
    expect(res.status).toBe(200)
    expect(requireVerifiedAdminContext.mock.calls[0][1]).toEqual(["SUPER_ADMIN", "ADMIN", "BRANCH", "EDITOR", "VIEWER"])
    expect(readBranchTab).toHaveBeenCalledWith("EXAMPLE_SHEET_ID_FOR_TESTS", "crm")
    const body = await res.json()
    expect(body.crm.baseAt).toBe("2026-12-04 15:50")
    expect(body.crm.monthTotals).toHaveLength(1)
    expect(body.crm.diffs).toEqual([
      expect.objectContaining({ month: "2026-11", manager: "예시A", customer: "예시 가람학원", crm: 300, sheet: 500, diff: 200, kind: "금액 다름", memo: null }),
    ])
    expect(body.crm.error).toBeUndefined()
    expect(typeof body.readAt).toBe("string")
  })

  it("탭이 없으면 200 + crm.error · 빈 목록 · readAt null(주차 확정 묶음은 화면에서 그대로 돈다)", async () => {
    asAdmin()
    vi.spyOn(console, "warn").mockImplementation(() => {})
    readBranchTab.mockRejectedValue(new BranchSheetTabMissingError("crm", 1900010, ["4 CRM점검", "4. CRM"]))
    const res = await GET(request())
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toEqual({
      crm: { baseAt: null, monthTotals: [], diffs: [], error: expect.stringContaining("gid 1900010") },
      readAt: null,
      visibility: { kind: "all" },
    })
  })

  it("머리줄이 없으면(탭 구조 변경) 그 문구 그대로", async () => {
    asAdmin()
    vi.spyOn(console, "warn").mockImplementation(() => {})
    readBranchTab.mockResolvedValue(tab([["CRM 대조"], ["아무것도 없음"]]))
    const body = await (await GET(request())).json()
    expect(body.crm.error).toMatch(/머리줄을 찾지 못했습니다/)
    expect(body.crm.diffs).toEqual([])
  })
})

describe("GET /api/admin/branch/alerts — 보는 범위", () => {
  const TEAM_GRID = [
    ["CRM 기준 시각", null, "2026-12-04 15:50"],
    ["월", "CRM", "매출시트", "차이", "상태"],
    ["2026-11", 300, 500, 200, "차이"],
    [],
    ["월", "담당", "고객 (매출시트 이름)", "CRM", "매출시트", "차이", "구분", null, "접수", "보고자", "내용", "상태"],
    ["2026-11", "Han", "예시 가람학원", 300, 500, 200, "금액 다름"],
    ["2026-11", "Wangchan", "예시 나래학원", 100, 200, 100, "금액 다름"],
    ["2026-11", "Somang", "예시 다솜학원", 100, 300, 200, "금액 다름"],
    ["2026-11", "", "예시 미배정학원", 100, 300, 200, "금액 다름"],
  ]

  it("매니저는 자기 줄만, 월별 합계(전사 숫자)는 빼고", async () => {
    asManager("Somang")
    readBranchTab.mockResolvedValue(tab(TEAM_GRID))
    const body = await (await GET(request())).json()
    expect(body.crm.diffs.map((diff: { customer: string }) => diff.customer)).toEqual(["예시 다솜학원"])
    expect(body.crm.monthTotals).toEqual([])
    expect(body.visibility).toEqual({ kind: "managers", self: "Somang", managers: ["Somang"] })
  })

  it("팀장(박한)은 자기 + 팀원(이왕찬 · 김민재)", async () => {
    asManager("Han")
    readBranchTab.mockResolvedValue(tab(TEAM_GRID))
    const body = await (await GET(request())).json()
    expect(body.crm.diffs.map((diff: { customer: string }) => diff.customer)).toEqual(["예시 가람학원", "예시 나래학원"])
  })

  it("관리자는 전체(미배정 포함) · 월별 합계도", async () => {
    asAdmin()
    readBranchTab.mockResolvedValue(tab(TEAM_GRID))
    const body = await (await GET(request())).json()
    expect(body.crm.diffs).toHaveLength(4)
    expect(body.crm.monthTotals).toHaveLength(1)
  })
})

describe("readBranchAlertsPayload · crmCheckErrorMessage", () => {
  it("권한 · env · 그 밖의 오류를 화면 문구로 — 시트 ID 를 싣지 않는다", () => {
    expect(crmCheckErrorMessage(new Error("[branch/sheets] x failed after retries: The caller does not have permission"))).toMatch(/권한/)
    expect(crmCheckErrorMessage(new Error("Missing env: GOOGLE_BRANCH_DASHBOARD_SHEET_ID"))).toMatch(/ID 설정/)
    const other = crmCheckErrorMessage(new Error("socket hang up 1AbCdEfGhIjKlMnOp"))
    expect(other).not.toContain("1AbCdEfGhIjKlMnOp")
  })

  it("읽기 함수를 바꿔 끼워도 같은 모양", async () => {
    const payload = await readBranchAlertsPayload(async () => ({ baseAt: null, monthTotals: [], diffs: [], warnings: ["w"], readAt: "2026-12-05T00:00:00.000Z" }))
    expect(payload).toEqual({ crm: { baseAt: null, monthTotals: [], diffs: [], warnings: ["w"] }, readAt: "2026-12-05T00:00:00.000Z" })
  })
})
