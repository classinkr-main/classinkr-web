// R-11 (ledger-prelock-debug-2026-11-25) — 시트 고정(12/1) 뒤 DQ-10 이 얼린 미러를 오늘 날짜의 라이브 REV 파싱과 비교해
// 장부 상태 레일에 '정합 이슈'(재동기화 확인)가 영영 남았다. 고정 중에는 시트가 얼어 있으니 라이브 REV 를 읽지 않고
// DQ-10 을 건너뛴다(캐시 없는 REV 서식 읽기도 사라진다).
import { NextRequest } from "next/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({ quality: vi.fn(), sheet: vi.fn(), deals: vi.fn() }))
vi.mock("@/lib/admin-auth", () => ({ verifyAdmin: vi.fn(async () => null) }))
vi.mock("@/lib/compass/kr-team", () => ({ readCompassKrTeam: vi.fn(async () => ({ state: "not_configured", snapshot: null })) }))
vi.mock("@/lib/branch/google-sheets", async () => {
  // 탭 gid 읽기(readBranchTab)도 같은 목으로 — 지금 이름의 범위로 바꿔 넘긴다(시트 호출 없음).
  const { nominalBranchRange } = await import("@/lib/branch/sheet-tabs")
  return {
    envSheetId: () => "sheet",
    readRangeWithFormat: mocks.sheet,
    readBranchTab: async (id: string, key: "rev" | "dsh" | "kpi") => ({ grid: await mocks.sheet(id, nominalBranchRange(key)) }),
  }
})
vi.mock("next/cache", () => ({ unstable_cache: (fn: unknown) => fn }))
vi.mock("@/lib/repositories/branch-deals", () => ({ listBranchRevDealsFresh: mocks.deals }))
vi.mock("@/lib/repositories/branch-hw", () => ({ listHwInbound: async () => [], listHwOutbound: async () => [], listHwStock: async () => [] }))
vi.mock("@/lib/repositories/hardware-inventory", () => ({ listHardwareItems: async () => [] }))
vi.mock("@/lib/branch/computations/data-quality", () => ({ DATA_QUALITY_RULE_COUNT: 9, runDataQuality: mocks.quality }))
import { GET } from "@/app/api/admin/branch/data-quality/route"

const req = () => new NextRequest("http://localhost/api/admin/branch/data-quality")
const revReads = () => mocks.sheet.mock.calls.filter(([, range]) => String(range).startsWith("'2. 매출'"))

beforeEach(() => {
  vi.clearAllMocks()
  mocks.sheet.mockResolvedValue([])
  mocks.quality.mockReturnValue([])
  mocks.deals.mockResolvedValue([{ sheet_row: 3, customer_name: "예시학원1" }])
})
afterEach(() => {
  vi.unstubAllEnvs()
})

describe("GET /api/admin/branch/data-quality — 시트 고정 중 DQ-10", () => {
  it("고정 중에는 라이브 REV 를 읽지 않고 DQ-10 대조를 건너뛴다", async () => {
    vi.stubEnv("BRANCH_REV_SHEET_LOCKED_AT", "2026-12-01")
    vi.useFakeTimers({ now: new Date("2026-12-03T03:00:00Z"), toFake: ["Date"] })
    try {
      const body = await (await GET(req())).json()
      expect(revReads()).toHaveLength(0)
      expect(mocks.quality).toHaveBeenCalledWith(expect.objectContaining({ revColorSource: undefined }))
      expect(body.checkSources.revColors).toBe("frozen")
    } finally {
      vi.useRealTimers()
    }
  })

  it("고정 날짜 전에는 지금처럼 라이브 REV 와 대조한다", async () => {
    vi.stubEnv("BRANCH_REV_SHEET_LOCKED_AT", "2026-12-01")
    vi.useFakeTimers({ now: new Date("2026-11-30T03:00:00Z"), toFake: ["Date"] })
    try {
      const body = await (await GET(req())).json()
      expect(revReads()).toHaveLength(1)
      expect(body.checkSources.revColors).toBe("unavailable") // 원본 0행 + 미러 있음 = 대조 미완료(기존 규칙)
    } finally {
      vi.useRealTimers()
    }
  })
})
