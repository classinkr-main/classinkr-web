import { describe, expect, it } from "vitest"
import { chatbotStatsAvailable, chatbotStatsRangeLabel } from "@/lib/admin/chatbot-stats-presentation"
describe("chatbot statistics presentation", () => {
  it("does not treat warning responses or failed/loading reads as measured zero", () => {
    expect(chatbotStatsAvailable({ warning: "source unavailable" }, "loaded")).toBe(false)
    expect(chatbotStatsAvailable(null, "loaded")).toBe(false)
    expect(chatbotStatsAvailable({}, "loading")).toBe(false)
    expect(chatbotStatsAvailable({}, "failed")).toBe(false)
    expect(chatbotStatsAvailable({}, "loaded")).toBe(true)
  })
  it("shows the actual API interval instead of claiming today or seven days", () => {
    expect(chatbotStatsRangeLabel({ from: "2026-10-14", to: null })).toBe("2026-10-14 ~ 현재 · API 조회 날짜 기준")
    expect(chatbotStatsRangeLabel({ from: "2026-11-01", to: "2026-11-03" })).toContain("2026-11-03")
    expect(chatbotStatsRangeLabel()).toBe("집계 기간 확인 필요")
  })
})
