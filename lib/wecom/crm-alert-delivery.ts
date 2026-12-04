import "server-only"
import { createSupabaseAdminClient } from "@/lib/supabase/admin"

export function crmAlertWebhook() {
  const webhook = process.env.WECOM_NEO_SYNC_WEBHOOK_URL?.trim()
  return webhook && /^https:\/\/qyapi\.weixin\.qq\.com\/cgi-bin\/webhook\/send\?key=[\w-]+$/.test(webhook) ? webhook : null
}

export async function deliverCrmAlert(webhook: string, period: string, mode: string, message: object, managers: string[]) {
  const receipt = createSupabaseAdminClient().from("weekly_crm_alert_delivery")
  const key = { period, mode }
  const failure = (status: string, http: number) => ({ ok: false, http, body: { status }, managers: [] })
  const claim = await receipt.insert({ ...key, status: "sending", manager_names: managers })
  if (claim.error) {
    if (claim.error.code !== "23505") return failure("claim_failed", 503)
    const retry = await receipt.update({ status: "sending", updated_at: new Date().toISOString(), manager_names: managers })
      .match({ ...key, status: "rejected" }).select("status").maybeSingle()
    if (retry.error) return failure("claim_failed", 503)
    if (!retry.data) {
      const prior = await receipt.select("status, manager_names").match(key).single()
      const sent = prior.data?.status === "sent"
      if (!sent) return failure("verify_delivery", 409)
      return { ok: true, http: 200, body: { status: "already_sent" }, managers: (prior.data?.manager_names ?? []) as string[] }
    }
  }
  try {
    const response = await fetch(webhook, { method: "POST", redirect: "error", signal: AbortSignal.timeout(8000),
      headers: { "Content-Type": "application/json" }, body: JSON.stringify(message) })
    if (!response.ok) throw new Error("unknown delivery")
    const body = await response.json()
    if (typeof body?.errcode !== "number") throw new Error("unknown delivery")
    const ok = body.errcode === 0
    const result = await receipt.update({ status: ok ? "sent" : "rejected", updated_at: new Date().toISOString() })
      .match({ ...key, status: "sending" }).select("status").single()
    if (result.error) throw new Error("receipt unavailable")
    return { ok, http: ok ? 200 : 502, body: { status: ok ? "sent" : "rejected", errcode: body.errcode }, managers }
  } catch {
    return failure("verify_delivery", 502)
  }
}
