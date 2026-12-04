import { NextRequest, NextResponse } from "next/server"
import { getBusinessDateParts } from "@/lib/business-time"
import { isLastWeekdayKst, monthlySyncCard, monthlySyncChecks } from "@/lib/branch/monthly-crm-alert"
import { checkCronAuth } from "@/lib/server/cron-auth"
import { crmAlertWebhook, deliverCrmAlert } from "@/lib/wecom/crm-alert-delivery"

export const maxDuration = 120

export async function GET(req: NextRequest) {
  if (checkCronAuth(req) !== "ok") return NextResponse.json({ error: "unauthorized" }, { status: 401 })
  const dryRun = req.nextUrl.searchParams.get("dryRun") === "1"
  if (!dryRun && process.env.CRM_WECOM_ALERTS_ENABLED !== "1") {
    return NextResponse.json({ status: "paused" })
  }
  const now = new Date()
  if (!dryRun && !isLastWeekdayKst(now)) return NextResponse.json({ status: "outside_schedule" })
  const period = getBusinessDateParts(now).date
  const checks = await monthlySyncChecks(now, period)
  const card = monthlySyncCard(period, checks)
  if (dryRun) return NextResponse.json({ status: "preview", period, checks })
  if (!card) return NextResponse.json({ status: "quiet" })
  const webhook = crmAlertWebhook()
  if (!webhook) return NextResponse.json({ error: "webhook_not_configured" }, { status: 503 })
  const result = await deliverCrmAlert(webhook, period, "monthly", card, [])
  return NextResponse.json(result.body, { status: result.http })
}
