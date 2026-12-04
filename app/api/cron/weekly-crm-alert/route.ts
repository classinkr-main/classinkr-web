import { crmAlertWebhook, deliverCrmAlert } from "@/lib/wecom/crm-alert-delivery"
import { createHash } from "node:crypto"
import { branchMemberDisplayName, isKnownBranchMember } from "@/lib/branch/member-names"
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
  if (!dryRun && process.env.CRM_WECOM_ALERTS_ENABLED !== "1") {
    return NextResponse.json({ status: "paused" })
  }
  const now = new Date()
  const day = businessDateAsUtc(now)
  if (!sample && !dryRun && day.getUTCDay() !== 5) return NextResponse.json({ status: "outside_schedule" })
  const period = day.toISOString().slice(0, 10)
  const requestId = sample ? req.headers.get("Idempotency-Key")?.toLowerCase() : null
  if (requestId != null && !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(requestId)) {
    return NextResponse.json({ error: "invalid_sample_key" }, { status: 400 })
  }
  let checks: WeeklyCheck[]
  if (sample) {
    // Read fixture labels only on the authenticated sample path.
    // A bodyless POST keeps the original demonstration card.
    if (!req.body) {
      checks = [
        { label: "매출", counts: { "확정 매출": 2 }, details: ["김예시 · 예시가람학원", "이예시 · 예시나래교육"] },
        { label: "영업 지표", counts: { "방문": 1 }, details: ["김예시 · 방문 (실적)"] },
      ]
    } else {
      const fixture = await req.json().catch(() => null)
      const labels = [fixture?.manager, fixture?.customer, fixture?.metric]
      if (!labels.every(v => typeof v === "string" && v.trim().length > 0 && v.length <= 40 && !/[\r\n\t]/.test(v))) {
        return NextResponse.json({ error: "invalid_sample_labels" }, { status: 400 })
      }
      const [manager, customer, metric] = labels.map(v => v.trim())
      checks = [
        { label: "매출", counts: { "확정 매출": 1 }, managers: [manager], details: [manager + " · " + customer] },
        { label: "영업 지표", counts: { [metric]: 1 }, managers: [manager], details: [manager + " · " + metric + " (실적)"] },
      ]
    }
  } else {
    checks = await readWeeklyChecks(now)
  }
  const card = weeklyCard(period, checks, sample)
  if (dryRun || !card) return NextResponse.json({ status: dryRun ? "preview" : "quiet", checks })
  const webhook = crmAlertWebhook()
  if (!webhook) return NextResponse.json({ error: "webhook_not_configured" }, { status: 503 })
  const mode = sample ? (requestId ? "sample:" + requestId : "sample") : "weekly"
  const managers = [...new Set(checks.flatMap(check => check.managers ?? [])
    .filter(isKnownBranchMember).map(branchMemberDisplayName))]
  const result = await deliverCrmAlert(webhook, period, mode, card, managers)
  if (!result.ok || !result.managers.length) return NextResponse.json(result.body, { status: result.http })
  const directory = await createSupabaseAdminClient().from("weekly_crm_alert_wecom_members")
    .select("manager_name, wecom_user_id, mobile").in("manager_name", result.managers)
  if (directory.error) return NextResponse.json({ ...result.body, mentions: "lookup_failed" }, { status: 503 })

  let accepted = 0
  let failed = 0
  for (const person of directory.data ?? []) {
    const target = person.wecom_user_id ? { mentioned_list: [person.wecom_user_id] } : { mentioned_mobile_list: [person.mobile] }
    const text = { content: (sample ? "[테스트] " : "") + person.manager_name + "님, 위 카드의 담당 항목을 확인해 주세요.", ...target }
    const suffix = createHash("sha256").update(person.manager_name).digest("hex")
    const mention = await deliverCrmAlert(webhook, period, mode + ":mention:" + suffix, { msgtype: "text", text }, [])
    if (mention.ok) accepted++
    else failed++
  }
  return NextResponse.json({ ...result.body, mentions: { accepted, failed, unmapped: result.managers.length - (directory.data?.length ?? 0) } },
    { status: failed ? 502 : 200 })
}

export const GET = (req: NextRequest) => handle(req, false)
export const POST = (req: NextRequest) => handle(req, true)
