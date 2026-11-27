import "server-only"

import {
  COLLECTION_RECONCILE_ALIAS_SOURCE,
  collectionReconcileMonths,
  computeCollectionReconcile,
  type CollectionReconAlias,
  type CollectionReconNeoRecord,
  type CollectionReconResult,
  type CollectionReconRevDeal,
} from "@/lib/crm/collection-reconcile"
import { normalizeCrmName } from "@/lib/crm-source-linking"
import { getExternalCrmLatestSyncedAt } from "@/lib/external-crm/latest-synced-at"
import { fetchAllSupabaseRows } from "@/lib/repositories/branch-hw"
import { createSupabaseAdminClient } from "@/lib/supabase/admin"

// 수금 대조(REV 장부 ↔ NEO 业绩·回款) 데이터 적재 + 수기 연결 쓰기. 계산 규칙은 lib/crm/collection-reconcile.ts.

type Sb = ReturnType<typeof createSupabaseAdminClient>

const NEO_SOURCE = "xiaoshouyi"
/** NEO 자료가 이보다 오래되면 패널이 경고한다 */
export const COLLECTION_RECONCILE_STALE_DAYS = 3

export interface CollectionReconcileResponse extends CollectionReconResult {
  freshness: {
    revSyncedAt: string | null
    neoSyncedAt: string | null
    neoStaleDays: number | null
    /** 마지막 NEO 동기화 실행(자동·수동) — 자동 동기화가 멈춰 있는지 보여 준다 */
    neoLastRun: { status: string | null; trigger: string | null; startedAt: string | null; error: string | null } | null
  }
}

function kstToday(now = new Date()) {
  return new Date(now.getTime() + 9 * 3_600_000).toISOString().slice(0, 10)
}

function kstOf(iso: string | null) {
  return iso ? new Date(new Date(iso).getTime() + 9 * 3_600_000).toISOString().slice(0, 10) : null
}

async function fetchNeoObject(sb: Sb, objectApiKey: string) {
  return fetchAllSupabaseRows<CollectionReconNeoRecord & { id: string }>((afterId, limit) => {
    let query = sb
      .from("external_crm_records")
      .select("id, external_id, payload")
      .eq("source_system", NEO_SOURCE)
      .eq("object_api_key", objectApiKey)
      .eq("is_stale", false)
      .order("id", { ascending: true })
      .limit(limit)
    if (afterId) query = query.gt("id", afterId)
    return query
  })
}

export async function getCollectionReconcile(): Promise<CollectionReconcileResponse> {
  const sb = createSupabaseAdminClient()

  const [revRows, accounts, shroffAccounts, salesPerformances, collections, aliasResult, neoSynced, lastRunResult] =
    await Promise.all([
      fetchAllSupabaseRows<CollectionReconRevDeal & { id: string; synced_at: string | null }>((afterId, limit) => {
        let query = sb
          .from("branch_rev_deals")
          .select(
            "id, sheet_row, customer_name, manager, deal_type, product_version, monthly_payments, monthly_confirmed, monthly_high_conf, monthly_red, synced_at"
          )
          .order("id", { ascending: true })
          .limit(limit)
        if (afterId) query = query.gt("id", afterId)
        return query
      }),
      fetchNeoObject(sb, "account"),
      fetchNeoObject(sb, "ShroffAccount__c"),
      fetchNeoObject(sb, "SalesPerformance__c"),
      fetchNeoObject(sb, "Collection__c"),
      sb
        .from("crm_match_aliases")
        .select("id, alias, normalized_alias, source_record_key")
        .eq("source_system", COLLECTION_RECONCILE_ALIAS_SOURCE)
        .eq("status", "active")
        .limit(5000),
      getExternalCrmLatestSyncedAt(sb, {
        sourceSystem: NEO_SOURCE,
        objectApiKeys: ["SalesPerformance__c", "Collection__c", "account"],
      }),
      sb
        .from("external_crm_sync_runs")
        .select("status, trigger, started_at, error")
        .eq("source_system", NEO_SOURCE)
        .order("started_at", { ascending: false })
        .limit(1),
    ])

  if (aliasResult.error) throw new Error(`수기 연결을 읽지 못했습니다: ${aliasResult.error.message}`)
  if (neoSynced.error) throw new Error(`NEO 동기화 시각을 읽지 못했습니다: ${neoSynced.error.message ?? "unknown"}`)

  const aliases: CollectionReconAlias[] = (aliasResult.data ?? [])
    .filter((a) => a.source_record_key)
    .map((a) => ({ id: a.id, alias: a.alias, normalizedAlias: a.normalized_alias, accountId: String(a.source_record_key) }))

  const today = kstToday()
  const neoSyncedAt = neoSynced.latestSyncedAt
  const months = collectionReconcileMonths(today, kstOf(neoSyncedAt))
  const result = computeCollectionReconcile({ months, revDeals: revRows, accounts, shroffAccounts, salesPerformances, collections, aliases })

  const revSyncedAt = revRows.reduce<string | null>((max, r) => (r.synced_at && (!max || r.synced_at > max) ? r.synced_at : max), null)
  const lastRun = lastRunResult.error ? null : lastRunResult.data?.[0] ?? null

  return {
    ...result,
    freshness: {
      revSyncedAt,
      neoSyncedAt,
      neoStaleDays: neoSyncedAt ? Math.floor((Date.now() - Date.parse(neoSyncedAt)) / 86_400_000) : null,
      neoLastRun: lastRun
        ? {
            status: lastRun.status ?? null,
            trigger: lastRun.trigger ?? null,
            startedAt: lastRun.started_at ?? null,
            error: typeof lastRun.error === "string" ? lastRun.error : lastRun.error ? JSON.stringify(lastRun.error) : null,
          }
        : null,
    },
  }
}

export class CollectionReconcileInputError extends Error {}

/** 'REV 고객 ↔ NEO 계정'을 같은 고객으로 확정한다. 이미 같은 연결이 있으면 그대로 둔다. */
export async function linkCollectionReconcileAccount(input: {
  revName: string
  accountId: string
  basis: "amount" | "name"
  actor: { userId?: string | null; name?: string | null }
}) {
  const sb = createSupabaseAdminClient()
  const revName = input.revName.trim()
  const normalized = normalizeCrmName(revName)
  if (normalized.length < 2) throw new CollectionReconcileInputError("장부 고객 이름이 너무 짧습니다.")

  const [revCheck, accountCheck, existing] = await Promise.all([
    sb.from("branch_rev_deals").select("id").eq("customer_name", revName).limit(1),
    sb
      .from("external_crm_records")
      .select("display_name, payload")
      .eq("source_system", NEO_SOURCE)
      .eq("object_api_key", "account")
      .eq("external_id", input.accountId)
      .eq("is_stale", false)
      .limit(1),
    sb
      .from("crm_match_aliases")
      .select("id")
      .eq("source_system", COLLECTION_RECONCILE_ALIAS_SOURCE)
      .eq("status", "active")
      .eq("normalized_alias", normalized)
      .eq("source_record_key", input.accountId)
      .limit(1),
  ])
  for (const r of [revCheck, accountCheck, existing]) if (r.error) throw new Error(r.error.message)
  if (!revCheck.data?.length) throw new CollectionReconcileInputError("장부(REV)에 없는 고객 이름입니다.")
  const account = accountCheck.data?.[0]
  if (!account) throw new CollectionReconcileInputError("NEO 계정을 찾지 못했습니다.")
  if (existing.data?.[0]) return { id: existing.data[0].id as string, created: false }

  const payload = (account.payload ?? {}) as { accountName?: string }
  const canonical = payload.accountName ?? account.display_name ?? input.accountId
  const { data, error } = await sb
    .from("crm_match_aliases")
    .insert({
      alias: revName,
      normalized_alias: normalized,
      canonical_name: canonical,
      normalized_canonical_name: normalizeCrmName(canonical),
      source_system: COLLECTION_RECONCILE_ALIAS_SOURCE,
      source_record_key: input.accountId,
      // target_type 은 비워 두고(기존 매칭 대상 아님) target_id 에 NEO 계정 id 를 둔다 —
      // 활성 별칭 유일 인덱스가 (이름, target_type, target_id, 원천)이라, 비워 두면 한 장부 고객을
      // NEO 계정 둘 이상(과사람 → 국어관·해운 센터)에 묶을 수 없다.
      target_id: input.accountId,
      status: "active",
      metadata: {
        learned_from: "collection_reconcile",
        neo_object: "account",
        basis: input.basis,
        actor_name: input.actor.name ?? null,
      },
      created_by: input.actor.userId ?? null,
    })
    .select("id")
    .single()
  if (error) throw new Error(error.message)
  return { id: data.id as string, created: true }
}

/** 수기 연결을 해제한다(행은 지우지 않고 rejected 로 남긴다). */
export async function unlinkCollectionReconcileAlias(aliasId: string) {
  const sb = createSupabaseAdminClient()
  const { data, error } = await sb
    .from("crm_match_aliases")
    .update({ status: "rejected", updated_at: new Date().toISOString() })
    .eq("id", aliasId)
    .eq("source_system", COLLECTION_RECONCILE_ALIAS_SOURCE)
    .select("id")
  if (error) throw new Error(error.message)
  if (!data?.length) throw new CollectionReconcileInputError("해제할 연결을 찾지 못했습니다.")
}
