import { NextRequest, NextResponse } from "next/server"
import { readWeeklyChecks, weeklyCard, type WeeklyCheck } from "@/lib/branch/weekly-crm-alert"
import { businessDateAsUtc } from "@/lib/branch/fiscal"
import { checkCronAuth } from "@/lib/server/cron-auth"
import { createSupabaseAdminClient } from "@/lib/supabase/admin"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"
export const maxDuration = 180

async function handle(req: NextRequest, sample: boolean) {
  if (checkCronAuth(req) !== "ok") return NextResponse.json({ error: "unauthorized" }, { status: 401 })
  const dryRun = req.nextUrl.searchParams.get("dryRun") === "1"
  const now = new Date()
  const day = businessDateAsUtc(now)
  if (!sample && !dryRun && day.getUTCDay() !== 5) return NextResponse.json({ status: "outside_schedule" })
  const period = day.toISOString().slice(0, 10)
  const checks: WeeklyCheck[] = sample
    ? [{ label: "매출", counts: { "확정 매출": 2 }, details: ["김예시 · 예시가람학원", "이예시 · 예시나래교육"] },
       { label: "영업 지표", counts: { "방문": 1 }, details: ["김예시 · 방문 (실적)"] }]
    : await readWeeklyChecks(now)
  const card = weeklyCard(period, checks, sample)
  if (dryRun || !card) return NextResponse.json({ status: dryRun ? "preview" : "quiet", checks })
  const webhook = process.env.WECOM_NEO_SYNC_WEBHOOK_URL?.trim()
  if (!webhook || !/^https:\/\/qyapi\.weixin\.qq\.com\/cgi-bin\/webhook\/send\?key=[\w-]+$/.test(webhook)) {
    return NextResponse.json({ error: "webhook_not_configured" }, { status: 503 })
  }
  const receipt = createSupabaseAdminClient().from("weekly_crm_alert_delivery")
  const key = { period, mode: sample ? "sample" : "weekly" }
  const claim = await receipt.insert({ ...key, status: "sending" })
  if (claim.error) {
    if (claim.error.code !== "23505") return NextResponse.json({ error: "claim_failed" }, { status: 503 })
    const retry = await receipt.update({ status: "sending", updated_at: now.toISOString() })
      .match({ ...key, status: "rejected" }).select("status").maybeSingle()
    if (retry.error) return NextResponse.json({ error: "claim_failed" }, { status: 503 })
    if (!retry.data) {
      const prior = await receipt.select("status").match(key).single()
      const sent = prior.data?.status === "sent"
      return NextResponse.json({ status: sent ? "already_sent" : "verify_delivery" }, { status: sent ? 200 : 409 })
    }
  }
  try {
    const response = await fetch(webhook, { method: "POST", redirect: "error", signal: AbortSignal.timeout(8000),
      headers: { "Content-Type": "application/json" }, body: JSON.stringify(card) })
    if (!response.ok) throw new Error("unknown delivery")
    const body = await response.json()
    if (typeof body?.errcode !== "number") throw new Error("unknown delivery")
    const ok = body.errcode === 0
    const result = await receipt.update({ status: ok ? "sent" : "rejected", updated_at: new Date().toISOString() })
      .match({ ...key, status: "sending" }).select("status").single()
    if (result.error) throw new Error("receipt unavailable")
    return NextResponse.json({ status: ok ? "sent" : "rejected", errcode: body.errcode }, { status: ok ? 200 : 502 })
  } catch {
    return NextResponse.json({ status: "verify_delivery" }, { status: 502 })
  }
}

export const GET = (req: NextRequest) => handle(req, false)
export const POST = (req: NextRequest) => handle(req, true)
