import "server-only"

// crm_match_aliases 읽기 전용 — 갈매봇 고객 해석기(lib/admin-ai/server/customer-resolver-deps.ts)가 별칭을 같은 고객 키에 붙일 때 쓴다.
// 쓰기·학습은 crm-source-links.ts(tryLearnAliasFromConfirmedLink)가 맡는다. 이 파일은 select 만 한다.
import { createSupabaseAdminClient } from "@/lib/supabase/admin"
import { fetchSupabasePages } from "@/lib/supabase/pagination"

/** 해석기 색인용 상한 — 넘으면 잘린 채 쓰고 truncated 로 알린다(별칭은 보조 단서라 실패·절단이 해석을 막지 않는다). */
export const RESOLVER_ALIAS_ROW_LIMIT = 10_000

export interface ResolverAliasRow {
  alias: string
  /** 통합 고객 키로 바꿀 수 있는 대상만 — lead(리드), customer(전환 고객). */
  targetType: "lead" | "customer"
  targetId: string
}

export interface ResolverAliasRead {
  rows: ResolverAliasRow[]
  truncated: boolean
}

/** 활성 별칭 중 통합 고객 키(lead:…·customer:…)로 이어지는 것. 실패하면 던진다(호출자가 별칭 없이 계속한다). */
export async function listResolverCustomerAliases(): Promise<ResolverAliasRead> {
  const sb = createSupabaseAdminClient()
  const result = await fetchSupabasePages<{ id: string; alias: string | null; target_type: string | null; target_id: string | null }>({
    maxRows: RESOLVER_ALIAS_ROW_LIMIT,
    fetchPage: (from, to) =>
      sb
        .from("crm_match_aliases")
        .select("id, alias, target_type, target_id", from === 0 ? { count: "exact" } : undefined)
        .eq("status", "active")
        .in("target_type", ["lead", "customer"])
        .order("id", { ascending: true })
        .range(from, to),
  })
  if (result.error) throw new Error(`crm_match_aliases 읽기 실패: ${result.error.message ?? "unknown"}`)
  const rows: ResolverAliasRow[] = []
  for (const row of result.data) {
    const alias = row.alias?.trim()
    const targetId = row.target_id?.trim()
    if (!alias || !targetId || (row.target_type !== "lead" && row.target_type !== "customer")) continue
    rows.push({ alias, targetType: row.target_type, targetId })
  }
  return { rows, truncated: result.truncated }
}
