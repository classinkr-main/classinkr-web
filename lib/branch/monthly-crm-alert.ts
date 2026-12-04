import "server-only"

import { businessDateAsUtc } from "./fiscal"
import { WEBSITE_FORM_LEAD_SOURCES } from "@/lib/lead-types"
import { syncLeadContactFromCompassWithinBudget } from "@/lib/server/lead-contact-compass-sync"
import { createSupabaseAdminClient } from "@/lib/supabase/admin"

export function isLastWeekdayKst(now: Date) {
  const day = businessDateAsUtc(now)
  const last = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + 1, 0))
  if (last.getUTCDay() === 0) last.setUTCDate(last.getUTCDate() - 2)
  else if (last.getUTCDay() === 6) last.setUTCDate(last.getUTCDate() - 1)
  return day.getTime() === last.getTime()
}

export async function monthlySyncChecks(now: Date, period: string) {
  const since = new Date(period.slice(0, 7) + "-01T00:00:00+09:00").toISOString()
  const [audit, contact] = await Promise.allSettled([
    createSupabaseAdminClient().rpc("monthly_crm_sync_checks", { p_now: now.toISOString(), p_sources: [...WEBSITE_FORM_LEAD_SOURCES] }),
    syncLeadContactFromCompassWithinBudget({ dryRun: true, dryRunSince: since, now, budgetMs: 45_000 }),
  ])
  const data = audit.status === "fulfilled" && !audit.value.error ? audit.value.data : null
  const lead = contact.status === "fulfilled" && contact.value.status === "ok" ? contact.value : null
  return [
    { label: "NEO → Compass 검수 대상 유형", count: data?.compass?.reviewTypes },
    { label: "NEO → Compass 실행 경고", count: data?.compass?.warnings },
    { label: "NEO → 어드민 정기 동기화 미완료", count: data?.adminRun },
    { label: "NEO 고객 스냅샷 갱신 지연", count: data?.adminSnapshot },
    { label: "홈페이지 → Compass 리드 미전달", count: data?.unlinked },
    { label: "Compass → 어드민 연락 상태 미반영", count: lead && lead.toContacted + lead.toClosed },
    { label: "Compass → 어드민 담당 미반영", count: lead && !lead.owner.skipped ? lead.toAssigned + lead.owner.unmapped : null },
  ].map(({ label, count }) => ({ label, count: typeof count === "number" && Number.isSafeInteger(count) && count >= 0 ? count : null }))
}

export function monthlySyncCard(period: string, checks: { label: string; count: number | null }[]) {
  const issues = checks.filter(check => check.count !== 0)
  if (!issues.length) return null
  const url = "https://classin.co.kr/admin/crm"
  return { msgtype: "template_card", template_card: {
    card_type: "text_notice",
    source: { desc: "클래스인 홈페이지 · 월말 점검", desc_color: 2 },
    main_title: { title: "월말 CRM 동기화 점검", desc: period + " · 한국 기준" },
    sub_title_text: issues.map(check => check.label + " · " + (check.count == null ? "확인 불가" : check.count + "건")).join("\n"),
    jump_list: [{ type: 1, title: "홈페이지 CRM 열기", url }], card_action: { type: 1, url },
  } }
}
