import { createServerClient } from "@supabase/ssr"
import { NextResponse, type NextRequest } from "next/server"
import { canVerifyDemoAdminGrant, demoAuthChallenge, verifyDemoAdminGrant } from "@/lib/admin/demo-auth-grant"
import {
  clearDemoAdminFlow,
  consumeDemoAdminGrant,
  demoAdminError,
  demoAdminResponse,
  getDemoAdminDestination,
  isDemoAdminRequest,
  isProvisionedDemoUser,
  provisionDemoAdmin,
  readDemoAdminFlow,
} from "@/lib/admin/demo-auth-session"
import { getSupabaseBrowserEnv } from "@/lib/supabase/public-env"

export const runtime = "nodejs"
export const maxDuration = 20

export async function GET(req: NextRequest) {
  if (!isDemoAdminRequest(req)) return demoAdminResponse(new NextResponse(null, { status: 404 }))

  const flow = readDemoAdminFlow(req)
  const expired = () => demoAdminError("failed", flow?.managerSlug)
  const grants = req.nextUrl.searchParams.getAll("grant")
  if (!flow || grants.length !== 1) return expired()
  if (!canVerifyDemoAdminGrant()) return demoAdminError("unavailable", flow.managerSlug)

  try {
    const grant = verifyDemoAdminGrant(grants[0], { challenge: demoAuthChallenge(flow.verifier) })
    if (!grant || !(await consumeDemoAdminGrant(grant))) return expired()

    const tokenHash = await provisionDemoAdmin(grant)
    const response = demoAdminResponse(NextResponse.redirect(getDemoAdminDestination(flow.managerSlug), 303))
    clearDemoAdminFlow(response)

    const { url, publishableKey } = getSupabaseBrowserEnv()
    const supabase = createServerClient(url, publishableKey, {
      cookies: {
        getAll: () => req.cookies.getAll(),
        setAll: (cookiesToSet) => {
          for (const { name, value, options } of cookiesToSet) response.cookies.set(name, value, options)
        },
      },
    })

    const { data, error } = await supabase.auth.verifyOtp({ type: "email", token_hash: tokenHash })
    if (error || !data.session || !isProvisionedDemoUser(data.user, grant.sourceUserId)) return expired()
    return response
  } catch {
    // URLs, claims, and Supabase errors can contain private identity or token data.
    console.error("[demo-admin-auth] Could not establish the test session")
    return expired()
  }
}
