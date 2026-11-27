import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
vi.mock("next/link", () => ({ default: ({ children }: { children: never }) => createElement("span", null, children) }))
import { TrafficConversionPanel } from "@/components/admin/traffic/TrafficConversionPanel"
const base = { activeTab: "conversions" as const, onTabChange: () => {}, loading: false, metrics: { cta: 0, demo: 0, newsletter: 0, download: 0 }, eventTotal: 0, eventRows: [], buttonRows: [], status: null, rangeDays: 7 }
describe("traffic metric availability and definitions", () => {
  it("shows unavailable rather than zero when summary fails", () => {
    const html = renderToStaticMarkup(createElement(TrafficConversionPanel, { ...base, eventsUnavailable: true, leadConversionsUnavailable: true }))
    expect(html).toContain("확인 필요")
    expect(html).not.toContain("0회")
    expect(html).not.toContain("0건")
    expect(html).toContain("CTA 집계를 불러오지 못했습니다")
  })
  it("retains measured zero and explains non-equivalent windows and populations", () => {
    const html = renderToStaticMarkup(createElement(TrafficConversionPanel, base))
    expect(html).toContain("0회")
    expect(html).toContain("직전 7×24시간")
    expect(html).toContain("KST 날짜 구간과 다릅니다")
    expect(html).toContain("재문의·Compass 합산 아님")
    expect(html).toContain("실제 파일 수신 완료·자료 신청 수와 다름")
  })
  it("keeps successful events visible if only lead source fails", () => {
    const html = renderToStaticMarkup(createElement(TrafficConversionPanel, { ...base, metrics: { ...base.metrics, download: 12 }, leadConversionsUnavailable: true }))
    expect(html).toContain("12회")
    expect(html).toContain("리드 조회 실패")
  })
  it("diagnostics do not pretend failed collection is an empty dataset", () => {
    const html = renderToStaticMarkup(createElement(TrafficConversionPanel, { ...base, activeTab: "diagnostics", eventsUnavailable: true }))
    expect(html).toContain("이벤트 집계를 불러오지 못했습니다")
    expect(html).not.toContain("수집된 이벤트가 없습니다")
  })
})
