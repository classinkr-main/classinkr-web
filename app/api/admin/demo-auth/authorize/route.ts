import { type NextRequest, NextResponse } from "next/server"
import { normalizeNavOverrides } from "@/components/admin/admin-nav-access"
import {
  DEMO_AUTH_CALLBACK_PATH,
  DEMO_AUTH_CHALLENGE,
  PROD_ORIGIN,
  TEST_ORIGIN,
} from "@/lib/admin/demo-auth-contract"
import { canIssueDemoAdminGrant, issueDemoAdminGrant } from "@/lib/admin/demo-auth-grant"
import { createSupabaseServerClient } from "@/lib/supabase/server"

export const dynamic = "force-dynamic"

const privateHeaders = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
}

function redirect(target: URL) {
  return NextResponse.redirect(target, { status: 303, headers: privateHeaders })
}

function fail(status: 400 | 403 | 404 | 503, error: string) {
  return NextResponse.json({ error }, { status, headers: privateHeaders })
}

export async function GET(request: NextRequest) {
  if (request.nextUrl.origin !== PROD_ORIGIN || !canIssueDemoAdminGrant()) {
    return fail(404, "이 주소에서는 테스트 어드민 인증을 사용할 수 없습니다.")
  }

  const challenges = request.nextUrl.searchParams.getAll("challenge")
  const [challenge] = challenges
  if (challenges.length !== 1 || !DEMO_AUTH_CHALLENGE.test(challenge)) {
    return fail(400, "테스트 사이트에서 로그인을 다시 시작해 주세요.")
  }

  try {
    const supabase = await createSupabaseServerClient()
    // Ask Auth for the current account. The normal short-lived administrator
    // cache isn't sufficient when issuing a credential for another environment.
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (!user) {
      if (authError?.status && authError.status >= 500) {
        return fail(503, "관리자 인증을 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.")
      }
      const login = new URL("/admin/login", PROD_ORIGIN)
      login.searchParams.set("return", "demo-admin")
      login.searchParams.set("challenge", challenge)
      return redirect(login)
    }
    if (authError) {
      return fail(503, "관리자 인증을 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.")
    }

    const { data: profile, error: profileError } = await supabase
      .from("admin_profiles")
      .select("display_name, role, status, nav_preset, nav_overrides, capabilities")
      .eq("user_id", user.id)
      .maybeSingle()

    if (profileError) {
      return fail(503, "관리자 권한을 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.")
    }
    if (!user.email || !user.email_confirmed_at || profile?.status !== "ACTIVE"
      || (profile.role !== "ADMIN" && profile.role !== "SUPER_ADMIN")) {
      return fail(403, "운영 홈페이지의 활성 관리자 계정으로만 테스트 사이트에 로그인할 수 있습니다.")
    }

    const grant = issueDemoAdminGrant({
      sourceUserId: user.id,
      displayName: profile.display_name,
      role: profile.role,
      navPreset: typeof profile.nav_preset === "string" ? profile.nav_preset : null,
      navOverrides: normalizeNavOverrides(profile.nav_overrides),
      capabilities: Array.isArray(profile.capabilities)
        ? profile.capabilities.filter((value): value is string => typeof value === "string")
        : [],
    }, challenge)

    const target = new URL(DEMO_AUTH_CALLBACK_PATH, TEST_ORIGIN)
    target.searchParams.set("grant", grant)
    return redirect(target)
  } catch {
    return fail(503, "테스트 어드민 로그인 요청을 처리하지 못했습니다. 다시 시도해 주세요.")
  }
}
