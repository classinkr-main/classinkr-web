import { NextRequest } from "next/server"
import type { User } from "@supabase/supabase-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  DEMO_AUTH_AUTHORIZE_PATH, DEMO_AUTH_CALLBACK_PATH, DEMO_AUTH_START_PATH, PROD_ORIGIN, TEST_ORIGIN,
  type DemoAdminGrant,
} from "@/lib/admin/demo-auth-contract"

const mocks = vi.hoisted(() => ({
  canVerify: vi.fn(),
  challenge: vi.fn(),
  verifier: vi.fn(),
  verifyGrant: vi.fn(),
  rpc: vi.fn(),
  readUser: vi.fn(),
  createUser: vi.fn(),
  generateLink: vi.fn(),
  verifyOtp: vi.fn(),
  createServerClient: vi.fn(),
}))

vi.mock("@/lib/admin/demo-auth-grant", () => ({
  canVerifyDemoAdminGrant: mocks.canVerify,
  demoAuthChallenge: mocks.challenge,
  createDemoAuthVerifier: mocks.verifier,
  verifyDemoAdminGrant: mocks.verifyGrant,
}))
vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: () => ({
    rpc: mocks.rpc,
    auth: { admin: { getUserById: mocks.readUser, createUser: mocks.createUser, generateLink: mocks.generateLink } },
  }),
}))
vi.mock("@supabase/ssr", () => ({ createServerClient: mocks.createServerClient }))

import { POST as start } from "@/app/api/admin/demo-auth/start/route"
import { GET as callback } from "@/app/api/admin/demo-auth/callback/route"
import { DEMO_AUTH_FLOW_COOKIE, DEMO_DATABASE_ORIGIN } from "@/lib/admin/demo-auth-session"

const VERIFIER = "v".repeat(43)
const CHALLENGE = "c".repeat(43)
const USER_ID = "00000000-0000-4000-8000-000000000111"
const OTHER_ID = "00000000-0000-4000-8000-000000000112"
const demoIdentity: User = {
  id: USER_ID,
  app_metadata: { classin_demo_source_user_id: USER_ID },
  email: "classin-demo-0123456789abcdef0123456789abcdef@classin.invalid",
  email_confirmed_at: "2026-12-04T00:00:00.000Z",
  user_metadata: {},
  aud: "authenticated",
  created_at: "2026-12-04T00:00:00.000Z",
}

function request(path: string, params?: Record<string, string>) {
  const url = new URL(path, TEST_ORIGIN)
  if (params) url.search = new URLSearchParams(params).toString()
  return url
}

function callbackRequest({ cookie = true, params = { grant: "opaque" } }: { cookie?: boolean; params?: Record<string, string> } = {}) {
  const req = new NextRequest(request(DEMO_AUTH_CALLBACK_PATH, params))
  if (cookie) req.cookies.set(DEMO_AUTH_FLOW_COOKIE, JSON.stringify({ verifier: VERIFIER }))
  return req
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv("NEXT_PUBLIC_CLASSIN_DEMO", "1")
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", DEMO_DATABASE_ORIGIN)
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "synthetic-test-key")
  mocks.canVerify.mockReturnValue(true)
  mocks.verifier.mockReturnValue(VERIFIER)
  mocks.challenge.mockReturnValue(CHALLENGE)
  const grant: DemoAdminGrant = {
    sourceUserId: USER_ID,
    displayName: "Test Admin",
    role: "ADMIN",
    navPreset: "super",
    navOverrides: { "/admin/blog": "primary" },
    capabilities: ["blog:edit"],
    challenge: CHALLENGE,
    jti: "j".repeat(43),
    expiresAt: Date.now() + 60_000,
  }
  mocks.verifyGrant.mockReturnValue(grant)
  mocks.rpc.mockResolvedValue({ data: true, error: null })
  mocks.readUser.mockResolvedValue({ data: { user: demoIdentity }, error: null })
  mocks.generateLink.mockResolvedValue({ data: { user: demoIdentity, properties: { hashed_token: "mock-hash" } }, error: null })
  mocks.verifyOtp.mockResolvedValue({ data: { user: demoIdentity, session: {} }, error: null })
  mocks.createServerClient.mockImplementation((_url, _key, options) => ({
    auth: {
      verifyOtp: async (payload: unknown) => {
        const result = await mocks.verifyOtp(payload)
        options.cookies.setAll([{ name: "sb-test-auth-token", value: "sandbox-session", options: { path: "/" } }])
        return result
      },
    },
  }))
})

afterEach(() => vi.unstubAllEnvs())

describe("test account handoff", () => {
  it("accepts only same-origin starts and redirects with a secure, bound verifier", () => {
    const req = new NextRequest(request(DEMO_AUTH_START_PATH, { return: "manager-blog", slug: "staff-post" }), {
      method: "POST", headers: { origin: TEST_ORIGIN },
    })
    const res = start(req)
    expect(res.status).toBe(303)
    expect(res.headers.get("location")).toBe(PROD_ORIGIN + DEMO_AUTH_AUTHORIZE_PATH + "?challenge=" + CHALLENGE)
    expect(res.headers.get("referrer-policy")).toBe("no-referrer")
    expect(res.headers.get("cache-control")).toContain("no-store")
    expect(res.cookies.get(DEMO_AUTH_FLOW_COOKIE)).toMatchObject({
      secure: true, httpOnly: true, sameSite: "lax", path: "/", maxAge: 600,
    })
    expect(JSON.parse(res.cookies.get(DEMO_AUTH_FLOW_COOKIE)!.value)).toEqual({
      verifier: VERIFIER, managerSlug: "staff-post",
    })
    expect(start(new NextRequest(req.url, { method: "POST", headers: { origin: "https://example.invalid" } })).status).toBe(403)
    expect(start(new NextRequest(req.url, { method: "POST" })).status).toBe(403)
  })

  it("disables both endpoints if the configured database or host is wrong", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://unrelated.supabase.co")
    expect(start(new NextRequest(request(DEMO_AUTH_START_PATH), { method: "POST", headers: { origin: TEST_ORIGIN } })).status).toBe(404)
    expect((await callback(callbackRequest())).status).toBe(404)
    expect(mocks.rpc).not.toHaveBeenCalled()
  })

  it("does not consume a grant without the original browser, signature, or atomic replay check", async () => {
    expect((await callback(callbackRequest({ cookie: false }))).headers.get("location")).toContain("demo_auth=failed")
    expect(mocks.verifyGrant).not.toHaveBeenCalled()
    mocks.verifyGrant.mockReturnValueOnce(null)
    expect((await callback(callbackRequest())).headers.get("location")).toContain("demo_auth=failed")
    expect(mocks.rpc).not.toHaveBeenCalled()
    mocks.rpc.mockResolvedValueOnce({ data: false, error: null })
    expect((await callback(callbackRequest())).headers.get("location")).toContain("demo_auth=failed")
    expect(mocks.readUser).not.toHaveBeenCalled()
  })

  it("provisions a uniquely bound synthetic identity and sets only the test session", async () => {
    mocks.readUser.mockResolvedValueOnce({ data: { user: null }, error: { status: 404 } })
    mocks.createUser.mockResolvedValue({ data: { user: demoIdentity }, error: null })
    const req = callbackRequest()
    req.cookies.set(DEMO_AUTH_FLOW_COOKIE, JSON.stringify({ verifier: VERIFIER, managerSlug: "운영-글" }))
    const res = await callback(req)
    expect(new URL(res.headers.get("location")!).pathname).toBe("/share/blog/manager/%EC%9A%B4%EC%98%81-%EA%B8%80")
    expect(mocks.verifyGrant).toHaveBeenCalledWith("opaque", { challenge: CHALLENGE })
    expect(mocks.rpc).toHaveBeenNthCalledWith(1, "classin_demo_claim_admin_grant", expect.objectContaining({ p_jti: "j".repeat(43) }))
    expect(mocks.createUser).toHaveBeenCalledWith({
      id: USER_ID, email: expect.stringMatching(/@classin\.invalid$/), email_confirm: true,
      app_metadata: { classin_demo_source_user_id: USER_ID },
    })
    expect(mocks.rpc).toHaveBeenNthCalledWith(2, "classin_demo_sync_admin_profile", expect.objectContaining({
      p_user_id: USER_ID, p_role: "ADMIN", p_nav_preset: "super", p_capabilities: ["blog:edit"],
    }))
    expect(mocks.generateLink).toHaveBeenCalledWith({ type: "magiclink", email: demoIdentity.email })
    expect(mocks.createServerClient).toHaveBeenCalledWith(DEMO_DATABASE_ORIGIN, "synthetic-test-key", expect.any(Object))
    expect(res.cookies.get(DEMO_AUTH_FLOW_COOKIE)?.maxAge).toBe(0)
    expect(res.cookies.get("sb-test-auth-token")?.value).toBe("sandbox-session")
  })

  it("refuses a colliding local identity or mismatched session", async () => {
    mocks.readUser.mockResolvedValueOnce({ data: { user: { ...demoIdentity, app_metadata: {} } }, error: null })
    const collision = await callback(callbackRequest())
    expect(collision.headers.get("location")).toContain("demo_auth=failed")
    expect(mocks.generateLink).not.toHaveBeenCalled()

    mocks.verifyOtp.mockResolvedValueOnce({ data: { user: { ...demoIdentity, id: OTHER_ID }, session: {} }, error: null })
    const wrongSession = await callback(callbackRequest())
    expect(wrongSession.headers.get("location")).toContain("demo_auth=failed")
    expect(wrongSession.cookies.get("sb-test-auth-token")).toBeUndefined()
  })
})
