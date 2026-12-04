import { beforeEach, describe, expect, it, vi } from "vitest"

import { submitDemoRequest } from "@/components/sections/DemoConsultationForm"
import { trackLeadSubmitted } from "@/lib/analytics"
import { submitLead } from "@/lib/submitLead"

vi.mock("@/lib/analytics", () => ({ trackLeadSubmitted: vi.fn() }))
vi.mock("@/lib/submitLead", () => ({ submitLead: vi.fn() }))

function exampleForm() {
  const data = new FormData()
  for (const [key, value] of Object.entries({
    name: "테스트", org: "예시 학원", role: "원장", size: "10명 미만", email: "test@example.org",
    phone: "010-0000-0000", goal: "녹화", timeline: "방학 전", website: "",
  })) data.set(key, value)
  return data
}

describe("상담 폼 제출", () => {
  beforeEach(() => vi.resetAllMocks())

  it.each([true, false])("동의 두 항목과 CTA 출처를 반영하고 서버 접수 결과를 돌려준다 (국외 이전 %s)", async (transfer) => {
    const result = { ok: true, stored: true, leadId: "lead-id", conversionEventId: "event-id", warnings: ["external delay"] }
    vi.mocked(submitLead).mockResolvedValue(result)
    expect(await submitDemoRequest(exampleForm(), "hero_demo", false, { provide: true, transfer })).toBe(result)
    expect(submitLead).toHaveBeenCalledWith({
      source: "demo_modal", sourceDetail: "hero_demo", name: "테스트", org: "예시 학원", role: "원장",
      size: "10명 미만", email: "test@example.org", phone: "010-0000-0000",
      message: "상담 목표: 녹화\n희망 시점: 방학 전", marketingConsent: false, adConsent: transfer, website: undefined,
    })
    expect(trackLeadSubmitted).toHaveBeenCalledWith(expect.objectContaining({
      formType: "demo", source: "demo_modal", stored: true, dedupeKey: "event-id",
      eventId: "event-id", transactionId: "lead-id", adConsent: transfer,
    }))
  })

  it("접수 실패를 호출자에게 전달하고 전환을 기록하지 않는다", async () => {
    vi.mocked(submitLead).mockRejectedValue(new Error("접수 실패"))
    await expect(submitDemoRequest(exampleForm(), "recording_hero_demo", true, {
      provide: false, transfer: false,
    })).rejects.toThrow("접수 실패")
    expect(trackLeadSubmitted).not.toHaveBeenCalled()
  })
})
