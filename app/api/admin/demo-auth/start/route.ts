import { NextResponse, type NextRequest } from "next/server"
import { DEMO_AUTH_AUTHORIZE_PATH, PROD_ORIGIN, TEST_ORIGIN } from "@/lib/admin/demo-auth-contract"
import { canVerifyDemoAdminGrant, createDemoAuthVerifier, demoAuthChallenge } from "@/lib/admin/demo-auth-grant"
import { demoAdminError, demoAdminResponse, isDemoAdminRequest, setDemoAdminFlow } from "@/lib/admin/demo-auth-session"

export const runtime = "nodejs"

export function POST(req: NextRequest) {
  if (!isDemoAdminRequest(req)) return demoAdminResponse(new NextResponse(null, { status: 404 }))
  if (req.headers.get("origin") !== TEST_ORIGIN) return demoAdminResponse(new NextResponse(null, { status: 403 }))
  if (!canVerifyDemoAdminGrant()) return demoAdminError("unavailable")

  const verifier = createDemoAuthVerifier()
  const target = new URL(DEMO_AUTH_AUTHORIZE_PATH, PROD_ORIGIN)
  target.searchParams.set("challenge", demoAuthChallenge(verifier))
  const response = demoAdminResponse(NextResponse.redirect(target, 303))
  setDemoAdminFlow(response, verifier, req.nextUrl.searchParams)
  return response
}
