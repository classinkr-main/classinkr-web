// lib/marketing/insights/input-builder.ts — 공유 perf 캐시 소비 회귀 가드 (2026-09-04).
//
// insights 빌더는 이제 raw assembleMarketingPerf가 아니라 perf 라우트와 같은 Data Cache
// 엔트리(getCachedMarketingPerf)를 소비한다. 이 목은 assembleMarketingPerf를 아예 제공하지
// 않는다 — 빌더가 실수로 그걸 다시 부르면 "getCachedMarketingPerf/assembleMarketingPerf is
// not a function"으로 즉시 드러난다.
import { beforeEach, describe, expect, it, vi } from "vitest"

const FAKE_PERF = {
  period: {
    key: "30d",
    since: "2026-08-01",
    until: "2026-08-30",
    prevSince: "2026-07-01",
    prevUntil: "2026-07-31",
    prevBasis: "trailing",
  },
  snapshotAt: "2026-08-30T00:00:00.000Z",
  metaDataThrough: "2026-08-30",
  kpis: {
    spendUsd: { value: 100, previous: 50, deltaPct: 100, currency: "USD" },
    leads: { value: 10, previous: 5, deltaPct: 100 },
    adLeads: { value: 8, previous: 4, deltaPct: 100 },
    cplUsd: { value: 12.5, previous: 12.5, deltaPct: 0, currency: "USD" },
    leadConversionRate: { value: 20, previous: 20, deltaPct: 0 },
    budgetExecutionPct: { value: 50, previous: null, deltaPct: null, currency: "KRW" },
  },
  daily: [],
  scoreboard: [],
  funnel: { impressions: 100, clicks: 10, adLeads: 8, contacted: 4, convertedLeads: 2 },
  leadDailyBySource: {},
  channelMix: [],
  channelLive: [],
  attributionFunnel: { stages: [], byChannel: [], endToEndPct: null },
  updatesFeed: [],
}

const mocks = vi.hoisted(() => ({
  getCachedMarketingPerf: vi.fn(),
  getCompassAdsDaily: vi.fn(),
  listCampaigns: vi.fn(),
  getMetaInsightsDailyRange: vi.fn(),
}))

vi.mock("@/lib/marketing/perf-assemble", () => ({
  getCachedMarketingPerf: mocks.getCachedMarketingPerf,
  kstToday: () => "2026-08-30",
}))
vi.mock("@/lib/compass/bridge", () => ({ getCompassAdsDaily: mocks.getCompassAdsDaily }))
vi.mock("@/lib/repositories/marketing-campaigns", () => ({ listCampaigns: mocks.listCampaigns }))
vi.mock("@/lib/repositories/meta-insights-daily", () => ({
  getMetaInsightsDailyRange: mocks.getMetaInsightsDailyRange,
}))

describe("Compass creative truncation input", () => {
  beforeEach(() => {vi.resetModules(); vi.clearAllMocks(); mocks.getCachedMarketingPerf.mockResolvedValue(FAKE_PERF); mocks.listCampaigns.mockResolvedValue([]); mocks.getMetaInsightsDailyRange.mockResolvedValue([])})
  const rows = [{day:"2026-08-29",ad_id:"synthetic",ad_name:"Synthetic",spend_usd:100,leads:10}]
  it("withholds incomplete ranking instead of inviting whole-period recommendations", async () => {
    mocks.getCompassAdsDaily.mockResolvedValue({rows,down:false,truncated:true})
    const {buildMarketingInsightInput}=await import("@/lib/marketing/insights/input-builder")
    const out=await buildMarketingInsightInput()
    expect(out.creatives).toEqual({measured:false,top:[],worst_cpl:[]})
    expect(out.data_caveats.join(" ")).toContain("일부만 조회")
    expect(out.data_caveats.join(" ")).not.toContain("기간 내 Compass 소재 행 없음")
    expect(out.kpis.spend_usd).toBe(100)
  })
  it("preserves complete nonempty creative measurements", async()=>{
    mocks.getCompassAdsDaily.mockResolvedValue({rows,down:false,truncated:false})
    const {buildMarketingInsightInput}=await import("@/lib/marketing/insights/input-builder")
    const out=await buildMarketingInsightInput()
    expect(out.creatives.measured).toBe(true); expect(out.creatives.top[0].spend_usd).toBe(100)
    expect(out.creatives.worst_cpl[0].cpl_usd).toBe(10)
    expect(out.data_caveats.join(" ")).not.toContain("일부만 조회")
  })
  it("preserves down and genuine empty distinctions", async()=>{
    for (const down of [true,false]) {
      vi.resetModules(); mocks.getCompassAdsDaily.mockResolvedValue({rows:[],down})
      const {buildMarketingInsightInput}=await import("@/lib/marketing/insights/input-builder")
      const out=await buildMarketingInsightInput()
      expect(out.creatives.measured).toBe(false)
      expect(out.data_caveats.join(" ")).toContain(down?"조회 실패":"기간 내 Compass 소재 행 없음")
    }
  })
})
