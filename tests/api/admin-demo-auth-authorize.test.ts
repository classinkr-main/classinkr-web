import { NextRequest } from "next/server"
import { beforeEach, describe, expect, it, vi } from "vitest"

const fakes = vi.hoisted(() => ({
  canIssue: vi.fn(),
  issue: vi.fn(),
  getUser: vi.fn(),
  profile: vi.fn(),
  from: vi.fn(),
  select: vi.fn(),
  eq: vi.fn(),
}))
vi.mock("@/lib/admin/demo-auth-grant", () => ({
  canIssueDemoAdminGrant: fakes.canIssue,
  issueDemoAdminGrant: fakes.issue,
}))
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: vi.fn(async () => ({ auth: { getUser: fakes.getUser }, from: fakes.from })),
}))

import { GET } from "@/app/api/admin/demo-auth/authorize/route"
import { DEMO_AUTH_AUTHORIZE_PATH, DEMO_AUTH_CALLBACK_PATH, PROD_ORIGIN, TEST_ORIGIN } from "@/lib/admin/demo-auth-contract"

const challenge = "b".repeat(43)
const user = {
  id: "4d7de44d-26e4-4463-8681-cf4e98294437",
  email: "demo-admin@example.invalid",
  email_confirmed_at: "2026-01-01T00:00:00.000Z",
}
const profile = {
  display_name: "ClassIn Demo",
  role: "ADMIN",
  status: "ACTIVE",
  nav_preset: "super",
  nav_overrides: { "/admin/blog": "hidden", arbitrary: "shown" },
  capabilities: ["hardware.inbound"],
}

function request(origin = PROD_ORIGIN, query = new URLSearchParams({ challenge }).toString()) {
  return new NextRequest(origin + DEMO_AUTH_AUTHORIZE_PATH + "?" + query)
}

function location(response: Response) {
  const header = response.headers.get("Location")
  expect(header).toBeTruthy()
  return new URL(header!)
}

beforeEach(() => {
  vi.resetAllMocks()
  fakes.canIssue.mockReturnValue(true)
  fakes.issue.mockReturnValue("sealed-one-time-grant")
  fakes.getUser.mockResolvedValue({ data: { user }, error: null })
  fakes.profile.mockResolvedValue({ data: profile, error: null })
  fakes.from.mockReturnValue({ select: fakes.select })
  fakes.select.mockReturnValue({ eq: fakes.eq })
  fakes.eq.mockReturnValue({ maybeSingle: fakes.profile })
})

describe("handoff from the live ClassIn admin site", () => {
  it("runs only on the configured production origin", async () => {
    expect((await GET(request(TEST_ORIGIN))).status).toBe(404)
    fakes.canIssue.mockReturnValue(false)
    expect((await GET(request())).status).toBe(404)
    expect(fakes.getUser).not.toHaveBeenCalled()
  })

  it("rejects malformed or duplicate challenges before reading a session", async () => {
    expect((await GET(request(PROD_ORIGIN, "challenge=notvalid"))).status).toBe(400)
    expect((await GET(request(PROD_ORIGIN, "challenge=" + challenge + "&challenge=" + challenge))).status).toBe(400)
    expect(fakes.getUser).not.toHaveBeenCalled()
  })

  it("returns an anonymous user to the existing production sign-in screen", async () => {
    fakes.getUser.mockResolvedValueOnce({ data: { user: null }, error: null })
    const response = await GET(request(PROD_ORIGIN, "challenge=" + challenge + "&redirect=https://example.invalid/"))
    const result = location(response)
    expect(response.status).toBe(303)
    expect(response.headers.get("Cache-Control")).toBe("private, no-store")
    expect(response.headers.get("Referrer-Policy")).toBe("no-referrer")
    expect(result.origin + result.pathname).toBe(PROD_ORIGIN + "/admin/login")
    expect([...result.searchParams]).toEqual([["return", "demo-admin"], ["challenge", challenge]])
    expect(fakes.from).not.toHaveBeenCalled()
  })

  it("denies unconfirmed emails and missing, suspended or non-staff admin profiles", async () => {
    fakes.getUser.mockResolvedValueOnce({ data: { user: { ...user, email_confirmed_at: null } }, error: null })
    expect((await GET(request())).status).toBe(403)

    for (const p of [null, { ...profile, status: "SUSPENDED" }, { ...profile, role: "EDITOR" }]) {
      fakes.profile.mockResolvedValueOnce({ data: p, error: null })
      expect((await GET(request())).status).toBe(403)
    }
    expect(fakes.issue).not.toHaveBeenCalled()
  })

  it("fails closed if Auth or the current profile cannot be verified", async () => {
    fakes.getUser.mockResolvedValueOnce({ data: { user: null }, error: { status: 503 } })
    expect((await GET(request())).status).toBe(503)
    fakes.profile.mockResolvedValueOnce({ data: null, error: { code: "500" } })
    expect((await GET(request())).status).toBe(503)
    expect(fakes.issue).not.toHaveBeenCalled()
  })

  it("seals the fresh staff profile into a verifier-bound grant for the fixed callback", async () => {
    const response = await GET(request(PROD_ORIGIN, "challenge=" + challenge + "&callback=https://example.invalid/"))
    const callback = location(response)
    expect(response.status).toBe(303)
    expect(response.headers.get("Referrer-Policy")).toBe("no-referrer")
    expect(callback.origin + callback.pathname).toBe(TEST_ORIGIN + DEMO_AUTH_CALLBACK_PATH)
    expect([...callback.searchParams]).toEqual([["grant", "sealed-one-time-grant"]])
    expect(fakes.eq).toHaveBeenCalledWith("user_id", user.id)
    expect(fakes.issue).toHaveBeenCalledWith({
      sourceUserId: user.id,
      displayName: profile.display_name,
      role: "ADMIN",
      navPreset: "super",
      navOverrides: { "/admin/blog": "hidden" },
      capabilities: ["hardware.inbound"],
    }, challenge)
  })
})
