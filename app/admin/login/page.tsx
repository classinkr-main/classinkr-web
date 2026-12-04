"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { Lock } from "lucide-react"
import Image from "next/image"
import { resolveAdminLandingHref } from "@/components/admin/admin-nav-access"
import { clearAdminSessionStorage } from "@/lib/admin-client"
import { ADMIN_REQUESTS_HREF, canSubmitAdminRequest, requestContextQuery } from "@/lib/admin/requests"
import { getAdminAuthErrorMessage } from "@/lib/admin-auth-errors"
import { DEMO_AUTH_AUTHORIZE_PATH, DEMO_AUTH_CHALLENGE, DEMO_AUTH_START_PATH, PROD_ORIGIN } from "@/lib/admin/demo-auth-contract"
import { getManagerBlogReaderPath } from "@/lib/blog-reader-link"
import { createSupabaseBrowserClient } from "@/lib/supabase/browser"
import { hasSupabaseBrowserEnv } from "@/lib/supabase/public-env"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ADMIN_PASSWORD_CHANGED_NOTICE_KEY } from "@/lib/auth/admin-password"

const INVALID_CREDENTIALS_MESSAGE = "이메일 또는 비밀번호가 올바르지 않습니다."
const UNAUTHORIZED_MESSAGE = "관리자 권한이 있는 계정만 로그인할 수 있습니다."
const isDemoLogin = process.env.NEXT_PUBLIC_CLASSIN_DEMO === "1"

function demoAdminAuthorizeHref() {
  const params = new URLSearchParams(window.location.search)
  if (params.get("return") === "demo-admin" && window.location.origin === PROD_ORIGIN) {
    const challenges = params.getAll("challenge")
    if (challenges.length === 1 && DEMO_AUTH_CHALLENGE.test(challenges[0])) {
      return DEMO_AUTH_AUTHORIZE_PATH + "?" + new URLSearchParams({ challenge: challenges[0] })
    }
  }
  return null
}

function adminReturnHref(role: string) {
  const params = new URLSearchParams(window.location.search)
  const slug = params.get("slug")
  if (params.get("return") === "manager-blog" && slug && /^[\p{L}\p{N}\p{M}_-]+$/u.test(slug)) {
    return getManagerBlogReaderPath(slug)
  }
  if (params.get("return") === "requests" && canSubmitAdminRequest(role)) {
    const query = requestContextQuery(params).toString()
    return query ? `${ADMIN_REQUESTS_HREF}?${query}` : ADMIN_REQUESTS_HREF
  }
  return null
}

export default function AdminLoginPage() {
  const router = useRouter()
  const useSupabaseAuth = hasSupabaseBrowserEnv()
  const [demoLogin, setDemoLogin] = useState({ failed: false, href: DEMO_AUTH_START_PATH })

  useEffect(() => {
    if (!isDemoLogin) return
    const params = new URLSearchParams(window.location.search)
    const slug = params.get("slug")
    const href = params.get("return") === "manager-blog" && slug
      ? DEMO_AUTH_START_PATH + "?" + new URLSearchParams({ return: "manager-blog", slug })
      : DEMO_AUTH_START_PATH
    setDemoLogin({ failed: params.has("demo_auth"), href })
  }, [])
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [loading, setLoading] = useState(false)
  const [shake, setShake] = useState(false)

  useEffect(() => {
    if (sessionStorage.getItem(ADMIN_PASSWORD_CHANGED_NOTICE_KEY) !== "success") return

    sessionStorage.removeItem(ADMIN_PASSWORD_CHANGED_NOTICE_KEY)
    setNotice("비밀번호가 변경되었습니다. 새 비밀번호로 다시 로그인해 주세요.")
  }, [])

  const triggerShake = () => {
    setShake(true)
    setTimeout(() => setShake(false), 200)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError("")
    setLoading(true)

    try {
      clearAdminSessionStorage()

      if (!useSupabaseAuth) {
        const response = await fetch("/api/admin/auth", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ password }),
        })

        const data = await response.json().catch(() => null)

        if (!response.ok) {
          setError(getAdminAuthErrorMessage(data?.code))
          triggerShake()
          return
        }

        sessionStorage.setItem("admin_password", "legacy-session")
        sessionStorage.setItem("admin_token", "legacy-session")
        sessionStorage.setItem("admin_role", data?.role ?? "admin")
        sessionStorage.setItem("admin_name", data?.name ?? "Admin")
        sessionStorage.setItem("admin_email", "")

        if (data?.branch) {
          sessionStorage.setItem("admin_branch", data.branch)
        } else {
          sessionStorage.removeItem("admin_branch")
        }

        // 레거시 비밀번호 세션은 admin_profiles 를 거치지 않아 nav_preset 이 없다 — 역할만으로 판정한다.
        router.replace(resolveAdminLandingHref({ role: data?.role ?? "admin" }))
        router.refresh()
        return
      }

      const supabase = createSupabaseBrowserClient()
      const { data: signInData, error: signInError } = await supabase.auth.signInWithPassword({
        email,
        password,
      })

      if (signInError || !signInData.user) {
        setError(INVALID_CREDENTIALS_MESSAGE)
        triggerShake()
        return
      }

      // nav_preset 은 착지 화면을 고르는 데만 쓴다(전체 사이드바 지정 계정 → Overview).
      // 20260729 마이그레이션 이전 환경에서는 컬럼이 없어 select 가 실패한다 — AdminShell 과 같은
      // 규칙으로 3컬럼으로 폴백한다(= preset 없음 = 역할만으로 판정). select 하나로 로그인이 막히면 안 된다.
      const extended = await supabase
        .from("admin_profiles")
        .select("display_name, role, status, nav_preset")
        .eq("user_id", signInData.user.id)
        .single()

      const { data: profile } = extended.error
        ? await supabase
            .from("admin_profiles")
            .select("display_name, role, status")
            .eq("user_id", signInData.user.id)
            .single()
        : extended

      if (!profile) {
        await supabase.auth.signOut()
        setError("관리자 프로필이 없습니다. 관리자 초대를 확인해 주세요.")
        triggerShake()
        return
      }

      if (profile.status !== "ACTIVE") {
        await supabase.auth.signOut()
        setError(
          profile.status === "INVITED"
            ? "초대를 수락한 후 접근할 수 있습니다."
            : UNAUTHORIZED_MESSAGE
        )
        triggerShake()
        return
      }

      sessionStorage.setItem("admin_password", "supabase-authed")
      sessionStorage.setItem("admin_token", "supabase-authed")
      sessionStorage.setItem("admin_role", profile.role)
      sessionStorage.setItem("admin_name", profile.display_name)
      sessionStorage.setItem("admin_email", signInData.user.email ?? "")
      sessionStorage.removeItem("admin_branch")

      const navPreset = (profile as { nav_preset?: string | null }).nav_preset ?? null
      const authorizeHref = demoAdminAuthorizeHref()
      if (authorizeHref) {
        window.location.assign(authorizeHref)
        return
      }
      router.replace(adminReturnHref(profile.role) ?? resolveAdminLandingHref({ role: profile.role, preset: navPreset }))
      router.refresh()
    } catch (err) {
      console.error("[AdminLogin] 오류:", err)
      clearAdminSessionStorage()
      setError(useSupabaseAuth ? INVALID_CREDENTIALS_MESSAGE : "서버 연결에 실패했습니다.")
      triggerShake()
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#FAFAF8] px-4">
      <div className="w-full max-w-sm">
        <div className="rounded-2xl border border-[#e8e8e4] bg-white p-8 shadow-sm">
          <div className="flex flex-col items-center mb-6 gap-3">
            <Image
              src="/images/logo.png"
              alt="Classin"
              width={120}
              height={32}
              className="object-contain"
              style={{ width: "auto", height: "auto" }}
              priority
            />
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#f0f0ec]">
              <Lock className="h-4 w-4 text-[#1a1a1a]/40" />
            </div>
          </div>
          <h1 className="mb-1 text-center text-sm font-medium text-[#A39E98]">
            Admin
          </h1>
          <p className="mb-6 text-center text-[13px] text-[#1a1a1a]/40">
            {isDemoLogin ? "기존 어드민 계정으로 테스트 환경에 로그인하세요." : useSupabaseAuth
              ? "관리자 계정으로 로그인하세요."
              : "관리자 비밀번호로 로그인하세요."}
          </p>

          {isDemoLogin ? (
            <div className="space-y-3">
              {demoLogin.failed && (
                <p role="alert" className="text-[13px] text-[#B85C33]">
                  테스트 로그인에 실패했습니다. 운영 어드민 권한을 확인하고 다시 시도해 주세요.
                </p>
              )}
              <form method="post" action={demoLogin.href}>
                <Button type="submit" className="w-full">기존 어드민 계정으로 로그인</Button>
              </form>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-3">
              {notice ? (
                <p
                  role="status"
                  aria-live="polite"
                  className="rounded-xl bg-[#ECFDF5] px-3 py-2 text-[13px] text-[#084734]"
                >
                  {notice}
                </p>
              ) : null}
              {useSupabaseAuth ? (
                <Input
                  type="email"
                  placeholder="이메일"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  autoFocus
                  autoComplete="email"
                  aria-invalid={!!error}
                  aria-describedby="admin-login-error"
                  className={shake ? "animate-shake" : undefined}
                />
              ) : null}
              <Input
                type="password"
                placeholder={useSupabaseAuth ? "비밀번호" : "관리자 비밀번호"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoFocus={!useSupabaseAuth}
                autoComplete="current-password"
                aria-invalid={!!error}
                aria-describedby="admin-login-error"
                className={shake ? "animate-shake" : undefined}
              />
              {error ? (
                <p id="admin-login-error" role="alert" aria-live="polite" className="text-[13px] text-[#B85C33]">{error}</p>
              ) : null}
              <Button
                type="submit"
                className="w-full"
                disabled={loading || !password || (useSupabaseAuth && !email)}
              >
                {loading ? "로그인 중..." : "로그인"}
              </Button>
            </form>
          )}
        </div>
      </div>
    </div>
  )
}
