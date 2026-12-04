import "server-only"
import { unstable_cache, revalidateTag } from "next/cache"
import { createSupabaseAdminClient } from "@/lib/supabase/admin"
import { normalizeBranchMemberName } from "@/lib/branch/member-names"

export const BRANCH_REV_DEALS_CACHE_TAG = "branch-rev-deals"
const BRANCH_REV_DEALS_REVALIDATE_SECONDS = 60

export interface BranchRevDeal {
  id: string; sheet_row: number
  customer_name: string; branch_contact: string | null
  team: string | null; manager: string | null
  deal_type: string | null; status: string | null
  first_payment: string | null; product_version: string | null
  region: string | null; importance: string | null; note: string | null
  contract_target: number | null
  monthly_payments: Record<string, number>
  monthly_red: Record<string, boolean>
  // 주차 칸 글자색 기반 금액 분해(빨강=확정, 파랑=임박 90%+).
  // 마이그레이션(rev_color_amounts) 적용 전 행에는 없을 수 있어 optional
  monthly_confirmed?: Record<string, number> | null
  monthly_high_conf?: Record<string, number> | null
  raw: Record<string, unknown>; synced_at: string
}

type BranchRevDealListRow = Omit<BranchRevDeal, "raw"> & {
  raw?: Record<string, unknown> | null
}

// raw는 별도 관리 — id~synced_at은 모든 소비처가 공통으로 쓰는 경량 컬럼이고,
// raw(원본 84칸 row + weeklyPayments)는 파이프라인 주차 프로젝션·DB 마이그레이션 등
// 일부 소비처만 필요로 하는 대용량 JSON이라 기본 SELECT에서 뺀다(withRaw opt-in).
const BRANCH_REV_DEAL_COLUMN_LIST = [
  "id",
  "sheet_row",
  "customer_name",
  "branch_contact",
  "team",
  "manager",
  "deal_type",
  "status",
  "first_payment",
  "product_version",
  "region",
  "importance",
  "note",
  "contract_target",
  "monthly_payments",
  "monthly_red",
  "monthly_confirmed",
  "monthly_high_conf",
  "synced_at",
]

const BRANCH_REV_DEAL_LIST_COLUMNS = BRANCH_REV_DEAL_COLUMN_LIST.join(", ")
const BRANCH_REV_DEAL_LIST_COLUMNS_WITH_RAW = [...BRANCH_REV_DEAL_COLUMN_LIST, "raw"].join(", ")

// getBranchRevDeal 콜러(딜 슬라이드오버·초안 프리필)는 raw JSON을 읽지 않으므로
// 상세 조회에서는 대용량 raw 컬럼을 생략해 페이로드를 줄인다.
const BRANCH_REV_DEAL_DETAIL_COLUMNS = BRANCH_REV_DEAL_LIST_COLUMNS

function normalizeDealRow(deal: BranchRevDealListRow): BranchRevDeal {
  return {
    ...deal,
    manager: normalizeBranchMemberName(deal.manager),
    monthly_payments: deal.monthly_payments ?? {},
    monthly_red: deal.monthly_red ?? {},
    monthly_confirmed: deal.monthly_confirmed ?? {},
    monthly_high_conf: deal.monthly_high_conf ?? {},
    raw: deal.raw ?? {},
  }
}

const BRANCH_REV_DEALS_PAGE_SIZE = 1000

async function fetchBranchRevDeals(team: string, withRaw: boolean): Promise<BranchRevDeal[]> {
  const sb = createSupabaseAdminClient()
  const columns = withRaw ? BRANCH_REV_DEAL_LIST_COLUMNS_WITH_RAW : BRANCH_REV_DEAL_LIST_COLUMNS
  // PostgREST는 요청당 기본 1000행에서 조용히 절단한다 — REV 시트(BD/MKT/CSM 미러)가
  // 1000행을 넘기면 매출·파이프라인이 실제보다 낮게 잡힌다. 결정적 order(id) + range로
  // 짧은 페이지가 나올 때까지 이어 읽는다(안정 페이징에 유니크 정렬 필수).
  const rows: BranchRevDealListRow[] = []
  for (let from = 0; ; from += BRANCH_REV_DEALS_PAGE_SIZE) {
    let q = sb
      .from("branch_rev_deals")
      .select(columns)
      .order("id", { ascending: true })
      .range(from, from + BRANCH_REV_DEALS_PAGE_SIZE - 1)
    if (team !== "ALL") q = q.eq("team", team)
    const { data, error } = await q
    if (error) throw error
    const page = (data ?? []) as unknown as BranchRevDealListRow[]
    rows.push(...page)
    if (page.length < BRANCH_REV_DEALS_PAGE_SIZE) break
  }
  return rows.map(normalizeDealRow)
}

const listCachedBranchRevDeals = unstable_cache(
  fetchBranchRevDeals,
  [BRANCH_REV_DEALS_CACHE_TAG],
  { revalidate: BRANCH_REV_DEALS_REVALIDATE_SECONDS, tags: [BRANCH_REV_DEALS_CACHE_TAG] },
)

// withRaw: 기본 false(raw 컬럼 제외) — REV 원장 raw(원본 84칸 row + weeklyPayments)는
// 주차 프로젝션(lib/branch/computations/pipeline.ts의 weeklyPaymentsFromRaw)과 DB-native
// 마이그레이션(sales-ledger-rev-import.ts)만 필요로 한다. 그 외 소비처(data-quality/insights/
// crm-account-money/heatmap·kpi 경유 readRevDealsPreferActive)는 raw를 쓰지 않으므로
// 기본값으로 Supabase 왕복 페이로드를 줄인다. 필요한 호출부만 { withRaw: true }로 명시한다.
export async function listBranchRevDeals(
  filter?: { team?: string },
  opts?: { withRaw?: boolean },
): Promise<BranchRevDeal[]> {
  return listCachedBranchRevDeals(filter?.team && filter.team !== "ALL" ? filter.team : "ALL", opts?.withRaw ?? false)
}

// 캐시를 거치지 않는 전량 읽기 — REV DB 임포트 캡처와 라이브 원본을 대조하는 시트 QC용.
// replaceBranchRevDeals의 revalidateTag(…, "max")는 stale-while-revalidate라, 동기화 직후
// 같은 요청에서 listBranchRevDeals를 부르면 동기화 이전 미러가 돌아올 수 있다. 화면 읽기는
// 일반 화면 읽기는 계속 캐시판을 쓴다. 시트 QC는 옛 미러와 최신 시트 비교로 오탐하지 않게 이 함수를 쓴다.
export async function listBranchRevDealsFresh(opts?: { withRaw?: boolean }): Promise<BranchRevDeal[]> {
  return fetchBranchRevDeals("ALL", opts?.withRaw ?? false)
}

export async function getBranchRevDeal(id: string): Promise<BranchRevDeal | null> {
  const sb = createSupabaseAdminClient()
  const { data, error } = await sb
    .from("branch_rev_deals")
    .select(BRANCH_REV_DEAL_DETAIL_COLUMNS)
    .eq("id", id)
    .maybeSingle()
  if (error) throw error
  if (!data) return null
  const deal = data as unknown as BranchRevDealListRow
  return normalizeDealRow(deal)
}

/** 동기화 파서(parsers/rev.ts RevDealParsed)가 내는 행 — 미러 한 행 갱신·삽입에 쓰는 칸만. */
export interface BranchRevDealSheetRow {
  sheet_row: number
  customer_name: string
  branch_contact: string | null
  team: string | null
  manager: string | null
  deal_type: string | null
  status: string | null
  first_payment: string | null
  product_version: string | null
  region: string | null
  importance: string | null
  note: string | null
  contract_target: number | null
  monthly_payments: Record<string, number>
  monthly_red: Record<string, boolean>
  monthly_confirmed: Record<string, number>
  monthly_high_conf: Record<string, number>
  raw: Record<string, unknown>
}

function sheetRowColumns(row: BranchRevDealSheetRow, syncedAt: string) {
  return {
    sheet_row: row.sheet_row,
    customer_name: row.customer_name,
    branch_contact: row.branch_contact,
    team: row.team,
    manager: row.manager,
    deal_type: row.deal_type,
    status: row.status,
    first_payment: row.first_payment,
    product_version: row.product_version,
    region: row.region,
    importance: row.importance,
    note: row.note,
    contract_target: row.contract_target == null || !Number.isFinite(row.contract_target) ? null : Math.round(row.contract_target),
    monthly_payments: row.monthly_payments,
    monthly_red: row.monthly_red,
    monthly_confirmed: row.monthly_confirmed,
    monthly_high_conf: row.monthly_high_conf,
    raw: row.raw,
    synced_at: syncedAt,
  }
}

/**
 * 시트 쓰기(양방향 싱크 P1-7) 직후 미러 한 행을 바꾼다 — 쓰기 확인용으로 되읽은 그 행을 동기화와 같은 파서로 읽은 값이다
 * (확도가 동기화와 같다). 행은 숨김 Row ID(raw.rowId)로 찾고, 정확히 한 행일 때만 바꾼다. 못 찾거나 둘 이상이면
 * fallbackDealId(초안의 sourceDealId — 미러 id 일 때만 맞는다)로 한 번 더 찾는다. 그래도 없으면 null(다음 동기화가 맞춘다).
 * 실패는 던진다 — 호출부(apply-service)가 경고로만 남긴다(시트에는 이미 썼다).
 */
export async function updateBranchRevDealFromSheetRow(
  match: { rowId: string; fallbackDealId?: string | null },
  row: BranchRevDealSheetRow,
  syncedAt: string = new Date().toISOString(),
): Promise<BranchRevDeal | null> {
  const sb = createSupabaseAdminClient()
  const { data: byRowId, error: findError } = await sb
    .from("branch_rev_deals")
    .select("id")
    .eq("raw->>rowId", match.rowId)
    .limit(2)
  if (findError) throw findError
  let id: string | null = byRowId && byRowId.length === 1 ? (byRowId[0] as { id: string }).id : null
  if (!id && match.fallbackDealId) {
    const { data: byId, error: idError } = await sb.from("branch_rev_deals").select("id").eq("id", match.fallbackDealId).maybeSingle()
    if (idError) throw idError
    id = (byId as { id: string } | null)?.id ?? null
  }
  if (!id) return null
  const { data, error } = await sb
    .from("branch_rev_deals")
    .update(sheetRowColumns(row, syncedAt))
    .eq("id", id)
    .select(BRANCH_REV_DEAL_LIST_COLUMNS_WITH_RAW)
    .maybeSingle()
  if (error) throw error
  revalidateTag(BRANCH_REV_DEALS_CACHE_TAG, "max")
  return data ? normalizeDealRow(data as unknown as BranchRevDealListRow) : null
}

/**
 * 앱에서 시트에 새 고객 행을 끼운 뒤(P2-1) 미러에 그 행을 넣는다 — 되읽은 행을 동기화와 같은 파서로 읽은 값. 다음 동기화가
 * 미러 전체를 다시 만들 때까지 화면이 그 행을 본다. 같은 Row ID 행이 이미 있으면 그 행을 바꾼다.
 */
export async function insertBranchRevDealFromSheetRow(
  rowId: string,
  row: BranchRevDealSheetRow,
  syncedAt: string = new Date().toISOString(),
): Promise<BranchRevDeal | null> {
  const existing = await updateBranchRevDealFromSheetRow({ rowId }, row, syncedAt)
  if (existing) return existing
  const sb = createSupabaseAdminClient()
  const { data, error } = await sb
    .from("branch_rev_deals")
    .insert(sheetRowColumns(row, syncedAt))
    .select(BRANCH_REV_DEAL_LIST_COLUMNS_WITH_RAW)
    .maybeSingle()
  if (error) throw error
  revalidateTag(BRANCH_REV_DEALS_CACHE_TAG, "max")
  return data ? normalizeDealRow(data as unknown as BranchRevDealListRow) : null
}

export async function replaceBranchRevDeals(rows: unknown[]): Promise<number> {
  const sb = createSupabaseAdminClient()
  const { error } = await sb.rpc("replace_branch_rev_deals", { rows })
  if (error) throw error
  revalidateTag(BRANCH_REV_DEALS_CACHE_TAG, "max")
  return rows.length
}
