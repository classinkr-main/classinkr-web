import { beforeEach, afterEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"
import { GET, POST } from "@/app/api/cron/weekly-crm-alert/route"
import { compareSalesKpi, revenueCheck, weeklyCard, weeklyMonths } from "@/lib/branch/weekly-crm-alert"
import { reconcileRevLedger } from "@/lib/branch/reconcile/rev-ledger-reconcile"
import { revGrid, sheetInput, mirrorDeals, ledgerInput, BASE_ROWS, AS_OF, SYNC_AT, NOW, monthCol } from "../branch/reconcile/fixtures/rev-reconcile-fixtures"
import { KPI_METRICS, type KpiRow } from "@/lib/branch/parsers/kpi"

const h = vi.hoisted(() => ({ receipt: new Map<string, string>(), collect: vi.fn(), managers: new Map<string, string[]>(), bindings: [] as { manager_name: string; wecom_user_id: string | null; mobile: string | null }[] }))
vi.mock("@/lib/branch/weekly-crm-alert", async (getActual) => ({
  ...await getActual<typeof import("@/lib/branch/weekly-crm-alert")>(), readWeeklyChecks: h.collect,
}))
vi.mock("@/lib/supabase/admin", () => ({ createSupabaseAdminClient: () => ({ from: (table: string) => table === "weekly_crm_alert_wecom_members" ? {
  select: () => ({ in: (_: string, names: string[]) => ({ data: h.bindings.filter(b => names.includes(b.manager_name)) }) }),
} : ({
  insert: async (row: { period: string; mode: string; status: string; manager_names: string[] }) => {
    const key = row.period + row.mode
    if (h.receipt.has(key)) return { error: { code: "23505" } }
    h.managers.set(key, row.manager_names)
    h.receipt.set(key, row.status)
    return {}
  },
  update: ({ status }: { status: string }) => ({ match: (q: { period: string; mode: string; status: string }) => {
    const key = q.period + q.mode, matched = h.receipt.get(key) === q.status
    if (matched) h.receipt.set(key, status)
    const result = () => ({ data: matched ? { status } : null, error: null })
    return { select: () => ({ single: result, maybeSingle: result }) }
  } }),
  select: () => ({ match: (q: { period: string; mode: string }) => ({
    single: () => ({ data: { status: h.receipt.get(q.period + q.mode), manager_names: h.managers.get(q.period + q.mode) } }),
  }) }),
}) }) }))
const req = (path = "", token = "cron") => new NextRequest("https://example.org/cron" + path, { headers: { Authorization: "Bearer " + token } })
const send = vi.fn()
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date("2026-12-04T08:00:00Z"))
  vi.stubEnv("CRON_SECRET", "cron")
  vi.stubEnv("CRM_WECOM_ALERTS_ENABLED", "1")
  vi.stubEnv("WECOM_NEO_SYNC_WEBHOOK_URL", "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=example")
  h.receipt.clear()
  h.managers.clear()
  h.bindings.length = 0
  h.collect.mockResolvedValue([{ label: "매출", counts: { "확정 매출": 2 } }])
  send.mockReset().mockImplementation(async () => Response.json({ errcode: 0 }))
  vi.stubGlobal("fetch", send)
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals() })

describe("홈페이지 주간 대조", () => {
  it("12월 첫 주부터 시작하고 이후 월 경계는 KST 기준으로 대조한다", () => {
    expect(weeklyMonths(new Date("2026-11-27T08:00Z"))).toEqual([])
    expect(weeklyMonths(new Date("2026-12-04T08:00Z"))).toEqual(["2026-12"])
    expect(weeklyMonths(new Date("2027-01-01T08:00Z"))).toEqual(["2026-12", "2027-01"])
  })
  it("동일 담당·지표의 목표와 실적이 모두 달라도 한 건이다", () => {
    const pairs = Object.fromEntries(KPI_METRICS.map(k => [k, { actual: 1, goal: 2 }])) as KpiRow["pairs"]
    const expected = { member: "박한", pairs }
    const actual = { member: "Han", pairs: { ...pairs, VST: { actual: 2, goal: 3 } } }
    expect(compareSalesKpi([expected], [actual]).details).toEqual(["박한 · 방문 (목표·실적)"])
    expect(compareSalesKpi([expected], [actual]).counts).toEqual({ 방문: 1 })
    expect(compareSalesKpi([], [actual]).unavailable).toBe(true)
    expect(compareSalesKpi([expected, expected], [actual]).unavailable).toBe(true)
  })
  it("금액이 바뀐 행의 담당과 고객사를 한 번만 표시한다", () => {
    const rows = BASE_ROWS.map((row, i) => i === 0 ? { ...row, manager: "Han", customer: "예시가람학원" } : row)
    const grid = revGrid(rows)
    const deals = mirrorDeals(grid, { today: AS_OF, syncedAt: SYNC_AT })
    grid[2][monthCol("2026-12")] = { value: 9999, numberValue: 9999, bg: null }
    const report = reconcileRevLedger(sheetInput(grid), ledgerInput(deals), {
      fiscalYear: 2026, asOf: AS_OF, now: NOW, months: ["2026-12"],
    })
    expect(revenueCheck("2026-12", report, false).details).toEqual(["박한 · 예시가람학원"])
    expect(revenueCheck("2026-12", report, true).details).toBeUndefined()
  })
  it("상세 행 제한을 넘으면 남은 항목 수를 표시한다", () => {
    const details = Array.from({ length: 8 }, (_, i) => "예시 담당 · 예시 고객사" + i)
    const text = weeklyCard("2026-12-04", [{ label: "매출", counts: {}, details }])?.template_card.sub_title_text
    expect(text).toContain("예시 고객사4")
    expect(text).not.toContain("예시 고객사5")
    expect(text).toContain("외 3개 항목")
  })
  it("확인 불가를 0건과 구분한다", () => {
    expect(weeklyCard("2026-12-04", [{ label: "매출", counts: {} }])).toBeNull()
    expect(weeklyCard("2026-12-04", [{ label: "매출", counts: {}, unavailable: true }])?.template_card.sub_title_text).toContain("확인 불가")
  })
  it("확인 불가를 불일치 강조 숫자에 더하지 않는다", () => {
    const checks: Parameters<typeof weeklyCard>[1] = [{ label: "2026-12 매출", counts: { "총매출": 3, "확정 매출": 3 } },
      { label: "2026-12 컴퍼스 평가표", counts: {}, unavailable: true }]
    const card = weeklyCard("2026-12-04", checks)?.template_card
    expect(card?.emphasis_content.title).toBe("1")
    expect(card?.sub_title_text).toContain("12월 컴퍼스 평가표  ·  원천 확인 불가")
    expect(weeklyCard("2026-12-04", [checks[1]])?.template_card.source.desc_color).toBe(1)
  })
  it("일시 중지하면 정기·테스트 발송을 모두 건너뛴다", async () => {
    vi.stubEnv("CRM_WECOM_ALERTS_ENABLED", "0")
    expect((await (await GET(req())).json()).status).toBe("paused")
    expect((await (await POST(req())).json()).status).toBe("paused")
    expect(send).not.toHaveBeenCalled()
    expect(h.receipt.size).toBe(0)
  })
  it("권한과 요일을 검사하고 미리보기는 발송하지 않는다", async () => {
    expect((await POST(req("", "wrong"))).status).toBe(401)
    vi.setSystemTime(new Date("2026-12-03T08:00Z"))
    expect((await (await GET(req())).json()).status).toBe("outside_schedule")
    expect((await (await GET(req("?dryRun=1"))).json()).status).toBe("preview")
    expect(send).not.toHaveBeenCalled()
    expect(h.receipt.size).toBe(0)
  })
  it("지정한 고객사와 콘텐츠 지표를 같은 예시 카드에 넣는다", async () => {
    const makeRequest = (labels: object) => new NextRequest("https://example.org/cron", {
      method: "POST", headers: { Authorization: "Bearer cron", "Content-Type": "application/json" },
      body: JSON.stringify(labels),
    })
    const sample = { manager: "요청자", customer: "예시학원", metric: "콘텐츠 발행 수" }
    expect((await POST(makeRequest({ ...sample, metric: "" }))).status).toBe(400)
    expect((await POST(makeRequest(sample))).status).toBe(200)
    expect(send).toHaveBeenCalledTimes(1)
    const card = JSON.parse(send.mock.calls[0][1].body).template_card
    expect(card.source.desc).toContain("예시 데이터")
    expect(card.source.desc_color).toBe(2)
    expect(card.emphasis_content.title).toBe("2")
    expect(card.horizontal_content_list).toEqual([
      { keyname: "매출", value: "요청자 · 예시학원" },
      { keyname: "영업 KPI", value: "요청자 · 콘텐츠 발행 수 (실적)" },
    ])
    expect(card.sub_title_text).toContain("확정 매출 1건")
  })
  it("같은 담당의 매출·KPI를 한 번만 호출하고 기존 카드 뒤에 누락된 멘션만 보낸다", async () => {
    const request = () => new NextRequest("https://example.org/cron", {
      method: "POST", headers: { Authorization: "Bearer cron", "Idempotency-Key": "12345678-1234-4321-abcd-123456789abc" },
      body: JSON.stringify({ manager: "문준혁", customer: "예시학원", metric: "콘텐츠 발행 수" }),
    })
    expect((await (await POST(request())).json()).mentions.unmapped).toBe(1)
    h.bindings.push({ manager_name: "문준혁", wecom_user_id: "sample-manager", mobile: null })
    send.mockResolvedValueOnce(Response.json({ errcode: 93000 }))
    expect((await POST(request())).status).toBe(502)
    expect((await (await POST(request())).json()).mentions.accepted).toBe(1)
    expect((await (await POST(request())).json()).status).toBe("already_sent")
    const messages = send.mock.calls.map(call => JSON.parse(call[1].body))
    expect(messages.map(m => m.msgtype)).toEqual(["template_card", "text", "text"])
    expect(messages[2].text.mentioned_list).toEqual(["sample-manager"])
  })
  it("테스트와 실발송을 독립적으로 한 번만 보낸다", async () => {
    await Promise.all([POST(req()), POST(req()), GET(req()), GET(req())])
    expect(send).toHaveBeenCalledTimes(2)
    expect([...h.receipt.values()]).toEqual(["sent", "sent"])
  })
  it("전달 여부가 불명확하면 반복하지 않고 명시적인 거절만 재시도한다", async () => {
    send.mockRejectedValueOnce(new Error("timeout"))
    expect((await POST(req())).status).toBe(502)
    expect((await POST(req())).status).toBe(409)
    send.mockResolvedValueOnce(Response.json({ errcode: 93000 }))
    expect((await GET(req())).status).toBe(502)
    expect((await GET(req())).status).toBe(200)
    expect(send).toHaveBeenCalledTimes(3)
  })
})
