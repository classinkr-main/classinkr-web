import "server-only"

import { randomBytes } from "node:crypto"
import { NextResponse, type NextRequest } from "next/server"
import type { User } from "@supabase/supabase-js"
import { getManagerBlogReaderPath } from "@/lib/blog-reader-link"
import { createSupabaseAdminClient } from "@/lib/supabase/admin"
import { DEMO_AUTH_CHALLENGE, TEST_ORIGIN, type DemoAdminGrant } from "./demo-auth-contract"

export const DEMO_DATABASE_ORIGIN = "https://ackkughjyzooyyvvssdt.supabase.co"
export const DEMO_AUTH_FLOW_COOKIE = "__Host-classin-demo-auth"
const MIRRORED_USER_METADATA = "classin_demo_source_user_id"
const DEMO_LOGIN_WINDOW_SECONDS = 600
const TEST_IDENTITY_EMAIL = /^classin-demo-[a-f0-9]{32}@classin\.invalid$/
const MANAGER_BLOG_SLUG = /^[\p{L}\p{N}\p{M}_-]{1,180}$/u

export function isDemoAdminRequest(req: NextRequest) {
  return (
    process.env.NEXT_PUBLIC_CLASSIN_DEMO === "1" &&
    process.env.NEXT_PUBLIC_SUPABASE_URL === DEMO_DATABASE_ORIGIN &&
    req.nextUrl.origin === TEST_ORIGIN
  )
}

export function demoAdminResponse(response: NextResponse) {
  response.headers.set("Cache-Control", "private, no-store")
  response.headers.set("Referrer-Policy", "no-referrer")
  response.headers.set("X-Robots-Tag", "noindex, nofollow")
  return response
}

export function demoAdminError(reason: "failed" | "unavailable", slug?: string) {
  const target = new URL("/admin/login", TEST_ORIGIN)
  target.searchParams.set("demo_auth", reason)
  if (slug && MANAGER_BLOG_SLUG.test(slug)) {
    target.searchParams.set("return", "manager-blog")
    target.searchParams.set("slug", slug)
  }
  const response = demoAdminResponse(NextResponse.redirect(target, 303))
  clearDemoAdminFlow(response)
  return response
}

function flowCookie(response: NextResponse, value: string, maxAge: number) {
  response.cookies.set(DEMO_AUTH_FLOW_COOKIE, value, {
    secure: true,
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge,
  })
}

export function setDemoAdminFlow(response: NextResponse, verifier: string, params: URLSearchParams) {
  const slug = params.get("slug")
  const managerSlug = params.get("return") === "manager-blog" && slug && MANAGER_BLOG_SLUG.test(slug) ? slug : undefined
  flowCookie(response, JSON.stringify({ verifier, managerSlug }), DEMO_LOGIN_WINDOW_SECONDS)
}

export function clearDemoAdminFlow(response: NextResponse) {
  flowCookie(response, "", 0)
}

export function readDemoAdminFlow(req: NextRequest) {
  const value = req.cookies.get(DEMO_AUTH_FLOW_COOKIE)?.value
  if (!value || value.length > 1_200) return null

  try {
    const { verifier, managerSlug } = JSON.parse(value) as { verifier?: unknown; managerSlug?: unknown }
    if (typeof verifier !== "string" || !DEMO_AUTH_CHALLENGE.test(verifier)) return null
    return {
      verifier,
      managerSlug: typeof managerSlug === "string" && MANAGER_BLOG_SLUG.test(managerSlug) ? managerSlug : undefined,
    }
  } catch {
    return null
  }
}

export function getDemoAdminDestination(slug?: string) {
  return new URL(slug && MANAGER_BLOG_SLUG.test(slug) ? getManagerBlogReaderPath(slug) : "/admin", TEST_ORIGIN)
}

export function isProvisionedDemoUser(user: User | null | undefined, sourceUserId: string): user is User & { email: string } {
  return Boolean(
    user &&
    user.id === sourceUserId &&
    user.app_metadata[MIRRORED_USER_METADATA] === sourceUserId &&
    user.email &&
    TEST_IDENTITY_EMAIL.test(user.email) &&
    user.email_confirmed_at
  )
}

export async function consumeDemoAdminGrant(grant: DemoAdminGrant) {
  const { data, error } = await createSupabaseAdminClient().rpc("classin_demo_claim_admin_grant", {
    p_jti: grant.jti,
    p_expires_at: new Date(grant.expiresAt).toISOString(),
  })
  return !error && data === true
}

export async function provisionDemoAdmin(grant: DemoAdminGrant) {
  const admin = createSupabaseAdminClient()
  const { sourceUserId } = grant
  const latest = await admin.auth.admin.getUserById(sourceUserId)
  if (latest.error && latest.error.status !== 404) throw new Error("Could not read demo identity")

  let user = latest.data?.user
  if (!user) {
    const created = await admin.auth.admin.createUser({
      id: sourceUserId,
      email: `classin-demo-${randomBytes(16).toString("hex")}@classin.invalid`,
      email_confirm: true,
      app_metadata: { [MIRRORED_USER_METADATA]: sourceUserId },
    })

    // Concurrent initial handoffs can see the same missing user. Verify the
    // persisted binding before continuing in either case.
    if (created.error && ![409, 422].includes(created.error.status ?? 0)) {
      throw new Error("Could not provision demo identity")
    }
    if (created.error) {
      const concurrent = await admin.auth.admin.getUserById(sourceUserId)
      if (concurrent.error) throw new Error("Could not read concurrent demo identity")
      user = concurrent.data?.user
    } else {
      user = created.data?.user
    }
  }
  if (!isProvisionedDemoUser(user, sourceUserId)) throw new Error("Unbound demo identity")

  const { data, error } = await admin.rpc("classin_demo_sync_admin_profile", {
    p_user_id: sourceUserId,
    p_display_name: grant.displayName,
    p_role: grant.role,
    p_capabilities: grant.capabilities,
    p_nav_preset: grant.navPreset,
    p_nav_overrides: grant.navOverrides,
    p_snapshot_at: new Date(grant.expiresAt).toISOString(),
  })
  if (error || data !== true) throw new Error("Could not sync demo profile")

  // The admin API returns a one-time link without using the email provider.
  const link = await admin.auth.admin.generateLink({ type: "magiclink", email: user.email })
  if (link.error || !link.data.properties?.hashed_token || !isProvisionedDemoUser(link.data.user, sourceUserId)) {
    throw new Error("Could not issue demo session")
  }

  return link.data.properties.hashed_token
}
