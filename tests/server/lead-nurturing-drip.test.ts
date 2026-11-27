import { describe, expect, it, vi, beforeEach, afterEach } from "vitest"
import type { LeadRecord } from "@/lib/repositories/leads"

const MOCK_LEADS: LeadRecord[] = [
  {
    id: "lead-d3",
    source: "newsletter",
    email: "director3@academy.com",
    name: "박원장",
    org: "대치 수학",
    phone: "010-1111-2222",
    timestamp: new Date(Date.now() - 4 * 24 * 60 * 60 * 1000).toISOString(), // 4 days ago -> D3
    status: "new",
    notes: "",
  },
  {
    id: "lead-d7",
    source: "newsletter",
    email: "director7@academy.com",
    name: "이원장",
    org: "분당 국어",
    phone: "010-3333-4444",
    timestamp: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString(), // 8 days ago -> D7
    status: "new",
    notes: "[drip:d3:2026-11-06]",
  },
  {
    id: "lead-d14",
    source: "newsletter",
    email: "director14@academy.com",
    name: "최원장",
    org: "목동 영어",
    phone: "010-5555-6666",
    timestamp: new Date(Date.now() - 16 * 24 * 60 * 60 * 1000).toISOString(), // 16 days ago -> D14
    status: "new",
    notes: "[drip:d3:2026-10-28] [drip:d7:2026-11-02]",
  },
  {
    id: "lead-already-d3",
    source: "newsletter",
    email: "already@academy.com",
    name: "정원장",
    timestamp: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString(),
    status: "new",
    notes: "[drip:d3:2026-11-05]", // already sent
  },
  {
    id: "lead-converted",
    source: "newsletter",
    email: "converted@academy.com",
    name: "강원장",
    timestamp: new Date(Date.now() - 4 * 24 * 60 * 60 * 1000).toISOString(),
    status: "converted", // converted -> skip
    notes: "",
  },
]

describe("lead-nurturing-drip", () => {
  const sendEmail = vi.fn().mockResolvedValue({ provider: "resend", sent: 1, failed: 0 })
  const updateLead = vi.fn().mockResolvedValue({})
  const getLeads = vi.fn().mockResolvedValue(MOCK_LEADS)

  const prevEnv = process.env.LEAD_NURTURING_DRIP_ENABLED

  beforeEach(() => {
    vi.resetModules()
    delete process.env.LEAD_NURTURING_DRIP_ENABLED
    sendEmail.mockClear()
    updateLead.mockClear()
    getLeads.mockClear()
    vi.doMock("@/lib/email", () => ({
      sendEmail,
      wrapCampaignHtml: (body: string) => `<html>${body}</html>`,
    }))
    vi.doMock("@/lib/repositories/leads", () => ({
      getLeads,
      updateLead,
    }))
  })

  afterEach(() => {
    if (prevEnv !== undefined) {
      process.env.LEAD_NURTURING_DRIP_ENABLED = prevEnv
    } else {
      delete process.env.LEAD_NURTURING_DRIP_ENABLED
    }
  })

  it("dryRun 모드에서는 메일을 발송하지 않고 대상만 집계한다", async () => {
    const { processNurturingDrip } = await import("@/lib/server/lead-nurturing-drip")
    const result = await processNurturingDrip({ dryRun: true })

    expect(result.dryRun).toBe(true)
    expect(result.sentD3).toBe(1)
    expect(result.sentD7).toBe(1)
    expect(result.sentD14).toBe(1)
    expect(sendEmail).not.toHaveBeenCalled()
    expect(updateLead).not.toHaveBeenCalled()
  })

  it("스위치가 꺼져 있으면(기본 안전 모드) dryRun: false여도 메일을 발송하지 않는다", async () => {
    delete process.env.LEAD_NURTURING_DRIP_ENABLED
    const { processNurturingDrip } = await import("@/lib/server/lead-nurturing-drip")
    const result = await processNurturingDrip({ dryRun: false })

    expect(result.dryRun).toBe(false)
    expect(result.enabled).toBe(false)
    expect(result.sentD3).toBe(1)
    expect(result.sentD7).toBe(1)
    expect(result.sentD14).toBe(1)
    expect(sendEmail).not.toHaveBeenCalled()
    expect(updateLead).not.toHaveBeenCalled()
  })

  it("스위치가 켜져 있을 때 각 단계별 이메일을 발송하고 리드 메모에 기록한다", async () => {
    process.env.LEAD_NURTURING_DRIP_ENABLED = "true"
    const { processNurturingDrip } = await import("@/lib/server/lead-nurturing-drip")
    const result = await processNurturingDrip({ dryRun: false })

    expect(result.dryRun).toBe(false)
    expect(result.enabled).toBe(true)
    expect(result.sentD3).toBe(1)
    expect(result.sentD7).toBe(1)
    expect(result.sentD14).toBe(1)

    expect(sendEmail).toHaveBeenCalledTimes(3)
    expect(updateLead).toHaveBeenCalledTimes(3)

    // D3 대상 검증
    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "director3@academy.com",
        subject: expect.stringContaining("진단표의 3개 이상 항목에 해당되셨나요?"),
      })
    )

    // D7 대상 검증
    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "director7@academy.com",
        subject: expect.stringContaining("실제 학원 도입 변화"),
      })
    )

    // D14 대상 검증
    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "director14@academy.com",
        subject: expect.stringContaining("1개 교실 파일럿으로 검증하세요"),
      })
    )
  })
})
