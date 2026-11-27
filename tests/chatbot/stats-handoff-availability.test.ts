import { afterEach, describe, expect, it, vi } from "vitest"
const fixture = vi.hoisted(() => ({ failed: false }))
vi.mock("next/cache", () => ({ unstable_cache: (fn: unknown) => fn, revalidateTag: vi.fn() }))
vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: () => ({
    from: (table: string) => {
      const result = table === "chatbot_channel_handoffs" && fixture.failed
        ? { data: null, error: { message: "synthetic unavailable" } }
        : { data: [], error: null }
      const query = {
        select: () => query, gte: () => query, lte: () => query, order: () => query,
        limit: () => query, in: () => query,
        then: (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve),
      }
      return query
    },
  }),
}))
import { getChatbotStats } from "@/lib/chatbot/service"
describe("channel handoff availability", () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks() })
  function enable() {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://synthetic.invalid")
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "synthetic-test-only")
    vi.stubEnv("SUPABASE_SECRET_KEY", "synthetic-test-only")
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "synthetic-test-only")
  }
  it("preserves other stats but marks failed channel reads unavailable", async () => {
    enable(); fixture.failed = true
    vi.spyOn(console, "warn").mockImplementation(() => {})
    const result = await getChatbotStats(new URLSearchParams({ from: "2026-11-01", to: "2026-11-02" }))
    expect(result.channelHandoffsUnavailable).toBe(true)
    expect(result.totals.questionCount).toBe(0)
    expect(result.warning).toBeUndefined()
  })
  it("distinguishes successfully measured zero", async () => {
    enable(); fixture.failed = false
    const result = await getChatbotStats(new URLSearchParams({ from: "2026-11-01" }))
    expect(result.channelHandoffsUnavailable).toBe(false)
    expect(result.channelHandoffs.total).toBe(0)
  })
})
