import { afterEach, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"
import { GET } from "@/app/api/cron/monthly-crm-alert/route"
import { isLastWeekdayKst, monthlySyncCard } from "@/lib/branch/monthly-crm-alert"

const mocks = vi.hoisted(() => ({ read: vi.fn(), send: vi.fn() }))
vi.mock("@/lib/branch/monthly-crm-alert", async (original) => ({
  ...await original<typeof import("@/lib/branch/monthly-crm-alert")>(), monthlySyncChecks: mocks.read,
}))
vi.mock("@/lib/wecom/crm-alert-delivery", () => ({ crmAlertWebhook: () => "configured", deliverCrmAlert: mocks.send }))

afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.clearAllMocks() })

it.each([
  ["2026-12-25", false], ["2026-12-31", true], ["2027-01-29", true], ["2027-01-31", false],
  ["2027-02-26", true], ["2027-07-30", true], ["2027-07-31", false], ["2028-02-29", true],
])("한국 달력의 마지막 평일 %s", (date, due) => {
  expect(isLastWeekdayKst(new Date(date + "T00:01:00+09:00"))).toBe(due)
})

it("정상은 생략하고 확인 불가와 미동기화 건수를 구별한다", () => {
  expect(monthlySyncCard("2026-12-31", [{ label: "담당", count: 0 }])).toBeNull()
  expect(monthlySyncCard("2026-12-31", [{ label: "담당", count: null }, { label: "리드", count: 3 }])?.template_card.sub_title_text)
    .toBe("담당 · 확인 불가\n리드 · 3건")
})

it("월말에만 조회하고 미리보기는 전송하지 않으며 주간과 별도 키로 보낸다", async () => {
  vi.stubEnv("CRON_SECRET", "test")
  vi.stubEnv("CRM_WECOM_ALERTS_ENABLED", "1")
  vi.useFakeTimers()
  const req = (path: string, token = "test") => new NextRequest("https://example.org/" + path, { headers: { authorization: "Bearer " + token } })
  mocks.read.mockResolvedValue([{ label: "담당", count: 1 }])
  vi.setSystemTime(new Date("2026-12-25T08:00Z"))
  expect((await GET(req("", "bad"))).status).toBe(401)
  expect((await (await GET(req(""))).json()).status).toBe("outside_schedule")
  expect(mocks.read).not.toHaveBeenCalled()
  expect((await (await GET(req("?dryRun=1"))).json()).status).toBe("preview")
  expect(mocks.send).not.toHaveBeenCalled()
  vi.setSystemTime(new Date("2026-12-31T08:00Z"))
  mocks.send.mockResolvedValue({ http: 200, body: { status: "sent" } })
  expect((await (await GET(req(""))).json()).status).toBe("sent")
  expect(mocks.send).toHaveBeenCalledWith("configured", "2026-12-31", "monthly", expect.any(Object), [])
})

it("일시 중지하면 월말에도 발송하지 않는다", async () => {
  vi.stubEnv("CRON_SECRET", "test")
  vi.stubEnv("CRM_WECOM_ALERTS_ENABLED", "0")
  vi.useFakeTimers()
  vi.setSystemTime(new Date("2026-12-31T02:00Z"))
  const req = new NextRequest("https://example.org/cron", { headers: { authorization: "Bearer test" } })
  expect((await (await GET(req)).json()).status).toBe("paused")
  expect(mocks.read).not.toHaveBeenCalled()
  expect(mocks.send).not.toHaveBeenCalled()
})
