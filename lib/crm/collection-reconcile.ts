import { confirmedMonthAmount } from "@/lib/branch/computations/rev-confirmed"
import { normalizeCrmName } from "@/lib/crm-source-linking"

// ── 수금 대조: REV 장부 확정 매출 ↔ NEO 业绩(SalesPerformance__c) ↔ NEO 回款(Collection__c) ──
//
// 그레인은 고객×월(CNY). 6월 합계가 장부·NEO 业绩 모두 421,998로 일치해(2026-11-20 실측)
// 장부 확정 매출과 같은 기준인 것은 业绩이다. 回款은 입금 통화 그대로라 业绩 금액 비율로
// 통화를 가려 CNY로 환산하고, 승인 여부와 함께 보조 신호로만 쓴다.
//
// 고객 묶기: REV 고객명과 NEO 계정명을 normalizeCrmName 으로 맞추고, 사람이 확정한 연결
// (crm_match_aliases, source_system = COLLECTION_RECONCILE_ALIAS_SOURCE)을 더한다. 한 REV 고객이
// 여러 NEO 계정에, 여러 REV 고객이 한 계정에 걸리면 union-find 로 한 그룹이 된다.
// 원본 스크립트: tmp/collection-recon-20261120/recon.mjs (같은 결과를 내야 한다).

/** 수금 대조에서 사람이 확정한 'REV 고객 ↔ NEO 계정' 연결이 쓰는 별칭 원천 이름. 기존 매칭은 이 원천을 읽지 않는다. */
export const COLLECTION_RECONCILE_ALIAS_SOURCE = "collection_reconcile"

export interface CollectionReconRevDeal {
  sheet_row: number | null
  customer_name: string | null
  manager: string | null
  deal_type: string | null
  product_version: string | null
  monthly_payments: Record<string, number> | null
  monthly_confirmed?: Record<string, number> | null
  monthly_high_conf?: Record<string, number> | null
  monthly_red?: Record<string, boolean> | null
}

export interface CollectionReconNeoRecord {
  external_id: string
  payload: Record<string, unknown> | null
}

export interface CollectionReconAlias {
  id: string
  alias: string
  normalizedAlias: string
  accountId: string
}

export interface CollectionReconInput {
  months: string[]
  revDeals: CollectionReconRevDeal[]
  accounts: CollectionReconNeoRecord[]
  shroffAccounts: CollectionReconNeoRecord[]
  salesPerformances: CollectionReconNeoRecord[]
  collections: CollectionReconNeoRecord[]
  aliases: CollectionReconAlias[]
}

export type CollectionReconClass =
  | "rev_no_neo" // 장부 확정인데 NEO 계정에 业绩 0 — 미수 의심
  | "rev_no_account" // 장부 확정인데 NEO 계정을 못 찾음
  | "rev_more" // 장부 > NEO
  | "neo_more" // NEO > 장부 — 장부 누락 의심
  | "neo_only" // NEO 业绩은 있는데 장부에 고객이 없음
  | "month_shift" // 금액은 같고 월만 다름
  | "match"

export const COLLECTION_RECON_CLASS_ORDER: CollectionReconClass[] = [
  "rev_no_neo",
  "rev_no_account",
  "rev_more",
  "neo_more",
  "neo_only",
  "month_shift",
  "match",
]

export interface CollectionReconGroup {
  key: string
  class: CollectionReconClass
  revNames: string[]
  neoAccounts: Array<{ id: string; name: string }>
  /** 수기 연결(별칭) id — 패널의 '연결 해제' 대상 */
  manualLinks: Array<{ aliasId: string; revName: string; accountId: string }>
  managers: string[]
  dealTypes: string[]
  sheetRows: number[]
  rev: number
  neo: number
  /** 장부 − NEO */
  diff: number
  revByMonth: Record<string, number>
  neoByMonth: Record<string, number>
  diffMonths: string[]
  collectionApprovedCny: number
  collectionPendingCny: number
}

export interface CollectionReconSuggestion {
  revName: string
  accountId: string
  accountName: string
  /** 금액이 맞은 달들(같은 짝이 여러 달 맞으면 근거가 그만큼 강하다) */
  matches: Array<{ month: string; revAmount: number; neoAmount: number }>
}

export interface CollectionReconPendingCollection {
  id: string
  name: string
  accountName: string
  amount: number
  currency: string
  cny: number
  date: string | null
  approvalStatus: number | null
}

export interface CollectionReconResult {
  months: string[]
  totals: { rev: number; neo: number; neoUnassigned: { count: number; amount: number } }
  byClass: Record<CollectionReconClass, { count: number; rev: number; neo: number; diff: number }>
  monthly: Array<{ month: string; rev: number; neo: number }>
  groups: CollectionReconGroup[]
  suggestions: CollectionReconSuggestion[]
  pendingManualCollections: CollectionReconPendingCollection[]
  rates: { krwPerCny: number; cnyPerUsd: number; krwSamples: number; usdSamples: number }
}

const DAY_MS = 86_400_000
const KST_OFFSET_MS = 9 * 3_600_000
/** 금액이 같은 짝을 추천할 최소 금액(위안) — 100위안 단위 온라인 교실끼리 엉뚱하게 묶이지 않게 */
const SUGGESTION_MIN_AMOUNT = 1000

function num(value: unknown): number {
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

function str(value: unknown): string | null {
  if (value == null || value === "") return null
  return String(value)
}

/** epoch ms → KST 'YYYY-MM-DD' */
export function kstDate(ms: unknown): string | null {
  if (ms == null || ms === "") return null
  const t = Number(ms)
  if (!Number.isFinite(t)) return null
  return new Date(t + KST_OFFSET_MS).toISOString().slice(0, 10)
}

function round(n: number) {
  return Math.round(n)
}

function median(values: number[], fallback: number) {
  if (!values.length) return fallback
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

function emptyByClass(): CollectionReconResult["byClass"] {
  return Object.fromEntries(
    COLLECTION_RECON_CLASS_ORDER.map((c) => [c, { count: 0, rev: 0, neo: 0, diff: 0 }])
  ) as CollectionReconResult["byClass"]
}

export function computeCollectionReconcile(input: CollectionReconInput): CollectionReconResult {
  const months = [...input.months].sort()
  const monthSet = new Set(months)

  // ── NEO 계정 이름 색인
  const accountName = new Map<string, string>()
  for (const r of input.accounts) {
    const p = r.payload ?? {}
    accountName.set(String(r.external_id), str(p.accountName) ?? str(p.name) ?? String(r.external_id))
  }
  const shroffAccount = new Map<string, string | null>()
  const nameIndex = new Map<string, Set<string>>()
  const addName = (name: string | null, accountId: string | null) => {
    const key = normalizeCrmName(name)
    if (!accountId || key.length < 2) return
    const set = nameIndex.get(key) ?? new Set<string>()
    set.add(accountId)
    nameIndex.set(key, set)
  }
  for (const [id, name] of accountName) addName(name, id)
  for (const r of input.shroffAccounts) {
    const p = r.payload ?? {}
    const acc = str(p.Account__c)
    shroffAccount.set(String(r.external_id), acc)
    if (acc) addName(str(p.schoolName__c) ?? str(p.name), acc)
  }

  const aliasByName = new Map<string, CollectionReconAlias[]>()
  for (const a of input.aliases) {
    const list = aliasByName.get(a.normalizedAlias) ?? []
    list.push(a)
    aliasByName.set(a.normalizedAlias, list)
  }

  function matchAccounts(normalized: string): string[] {
    if (!normalized) return []
    const exact = nameIndex.get(normalized)
    if (exact) return [...exact]
    if (normalized.length < 3) return []
    const hits = new Set<string>()
    for (const [name, ids] of nameIndex) {
      if (name.length >= 3 && (name.includes(normalized) || normalized.includes(name))) ids.forEach((id) => hits.add(id))
    }
    // ponytail: 포함 매칭이 3계정을 넘으면 너무 흔한 이름이라 버린다(예: '수학'). 별칭으로 확정해야 묶인다
    return hits.size <= 3 ? [...hits] : []
  }

  // ── union-find
  const parent = new Map<string, string>()
  const find = (x: string): string => {
    if (!parent.has(x)) parent.set(x, x)
    const p = parent.get(x)!
    if (p === x) return x
    const root = find(p)
    parent.set(x, root)
    return root
  }
  const union = (a: string, b: string) => parent.set(find(a), find(b))

  // ── REV: 고객(정규화 이름)별 확정 매출
  interface RevAgg {
    names: Set<string>
    managers: Set<string>
    dealTypes: Set<string>
    rows: number[]
    byMonth: Record<string, number>
  }
  const revByKey = new Map<string, RevAgg>()
  for (const d of input.revDeals) {
    const name = (d.customer_name ?? "").trim()
    const normalized = normalizeCrmName(name)
    const key = `R:${normalized || `row${d.sheet_row ?? "?"}`}`
    const agg = revByKey.get(key) ?? { names: new Set(), managers: new Set(), dealTypes: new Set(), rows: [], byMonth: {} }
    if (name) agg.names.add(name)
    if (d.manager) agg.managers.add(d.manager)
    if (d.deal_type) agg.dealTypes.add(d.deal_type)
    if (d.sheet_row != null) agg.rows.push(d.sheet_row)
    for (const month of months) {
      const total = num(d.monthly_payments?.[month])
      agg.byMonth[month] = (agg.byMonth[month] ?? 0) + confirmedMonthAmount(d, month, total)
    }
    revByKey.set(key, agg)
    find(key)
  }

  const manualLinksByRevKey = new Map<string, CollectionReconGroup["manualLinks"]>()
  for (const [key, agg] of revByKey) {
    const normalized = key.slice(2)
    for (const id of matchAccounts(normalized)) union(key, `A:${id}`)
    for (const a of aliasByName.get(normalized) ?? []) {
      if (!accountName.has(a.accountId)) continue
      union(key, `A:${a.accountId}`)
      const list = manualLinksByRevKey.get(key) ?? []
      list.push({ aliasId: a.id, revName: [...agg.names][0] ?? a.alias, accountId: a.accountId })
      manualLinksByRevKey.set(key, list)
    }
  }

  // ── NEO 业绩 (CNY)
  const spByAccount = new Map<string, { byMonth: Record<string, number>; rows: Array<{ date: string; amount: number }> }>()
  const neoUnassigned = { count: 0, amount: 0 }
  for (const r of input.salesPerformances) {
    const p = r.payload ?? {}
    const date = kstDate(p.GetDate__c)
    const month = date?.slice(0, 7)
    if (!month || !monthSet.has(month)) continue
    const amount = num(p.amount_Collected__c)
    const shroff = str(p.ShroffAccount__c)
    const acc = str(p.Account__c) ?? (shroff ? shroffAccount.get(shroff) ?? null : null)
    if (!acc) {
      neoUnassigned.count += 1
      neoUnassigned.amount += amount
      continue
    }
    const agg = spByAccount.get(acc) ?? { byMonth: {}, rows: [] }
    agg.byMonth[month] = (agg.byMonth[month] ?? 0) + amount
    agg.rows.push({ date: date!, amount })
    spByAccount.set(acc, agg)
    find(`A:${acc}`)
  }

  // ── NEO 回款: 입금 통화를 같은 계정 业绩(±60일)과의 비율로 판별
  interface Col {
    id: string
    name: string
    acc: string | null
    amount: number
    date: string | null
    month: string | null
    status: number | null
    received: boolean
    currency: string
    cny: number
  }
  const krwRatios: number[] = []
  const usdRates: number[] = []
  const cols: Col[] = []
  for (const r of input.collections) {
    const p = r.payload ?? {}
    const date = kstDate(p.ActualTime__c ?? p.CollectionDate__c ?? p.createdAt)
    const month = date?.slice(0, 7) ?? null
    if (!month || !monthSet.has(month)) continue
    const amount = num(p.Amount__c)
    const name = str(p.name) ?? ""
    const acc = str(p.orderAccountId__c)
    const near = (spByAccount.get(acc ?? "")?.rows ?? []).filter(
      (s) => s.amount > 0 && Math.abs(Date.parse(s.date) - Date.parse(date!)) <= 60 * DAY_MS
    )
    const hit = (lo: number, hi: number) => near.find((s) => amount / s.amount >= lo && amount / s.amount <= hi)
    let currency: string
    if (name.startsWith("充值记录收款") || hit(0.9, 1.1)) currency = "CNY"
    else if (hit(150, 260)) {
      currency = "KRW"
      krwRatios.push(amount / hit(150, 260)!.amount)
    } else if (hit(0.13, 0.16)) {
      currency = "USD"
      usdRates.push(hit(0.13, 0.16)!.amount / amount)
    } else {
      // ponytail: 계좌 이름(airwallex·花旗)은 KRW·CNY 도 받아 통화 근거가 못 된다. 비율 매칭이 안 되면
      // 100만 이상=원화, 그 아래=위안으로 추정('?' 표시). 위안 100만 넘는 단건이 흔해지면 깨진다
      currency = amount >= 1_000_000 ? "KRW?" : "CNY?"
    }
    const status = p.approvalStatus == null ? null : num(p.approvalStatus)
    cols.push({ id: String(r.external_id), name, acc, amount, date, month, status, received: p.ActualTime__c != null, currency, cny: 0 })
  }
  const krwPerCny = median(krwRatios, 200)
  const cnyPerUsd = median(usdRates, 7)
  const colByAccount = new Map<string, Col[]>()
  for (const c of cols) {
    c.cny = c.currency.startsWith("KRW") ? c.amount / krwPerCny : c.currency.startsWith("USD") ? c.amount * cnyPerUsd : c.amount
    if (!c.acc) continue
    const list = colByAccount.get(c.acc) ?? []
    list.push(c)
    colByAccount.set(c.acc, list)
  }

  // ── 그룹 집계
  const members = new Map<string, { revKeys: string[]; accounts: string[] }>()
  for (const x of parent.keys()) {
    const root = find(x)
    const m = members.get(root) ?? { revKeys: [], accounts: [] }
    if (x.startsWith("R:")) m.revKeys.push(x)
    else m.accounts.push(x.slice(2))
    members.set(root, m)
  }

  const groups: CollectionReconGroup[] = []
  const byClass = emptyByClass()
  for (const [root, m] of members) {
    const revByMonth = Object.fromEntries(months.map((mo) => [mo, 0])) as Record<string, number>
    const neoByMonth = Object.fromEntries(months.map((mo) => [mo, 0])) as Record<string, number>
    const revNames = new Set<string>()
    const managers = new Set<string>()
    const dealTypes = new Set<string>()
    const sheetRows: number[] = []
    const manualLinks: CollectionReconGroup["manualLinks"] = []
    for (const k of m.revKeys) {
      const r = revByKey.get(k)!
      r.names.forEach((n) => revNames.add(n))
      r.managers.forEach((n) => managers.add(n))
      r.dealTypes.forEach((n) => dealTypes.add(n))
      sheetRows.push(...r.rows)
      manualLinks.push(...(manualLinksByRevKey.get(k) ?? []))
      for (const mo of months) revByMonth[mo] += r.byMonth[mo] ?? 0
    }
    for (const a of m.accounts) for (const mo of months) neoByMonth[mo] += spByAccount.get(a)?.byMonth[mo] ?? 0

    const rev = months.reduce((s, mo) => s + revByMonth[mo], 0)
    const neo = months.reduce((s, mo) => s + neoByMonth[mo], 0)
    if (Math.abs(rev) < 1 && Math.abs(neo) < 1) continue

    const diff = rev - neo
    const tol = Math.max(50, 0.01 * Math.max(Math.abs(rev), Math.abs(neo)))
    const diffMonths = months.filter((mo) => Math.abs(revByMonth[mo] - neoByMonth[mo]) > tol)
    let cls: CollectionReconClass | null
    if (!m.revKeys.length) cls = neo > tol ? "neo_only" : null
    else if (!m.accounts.length) cls = rev > tol ? "rev_no_account" : null
    else if (Math.abs(diff) <= tol) cls = diffMonths.length ? "month_shift" : "match"
    else if (Math.abs(neo) < 1) cls = "rev_no_neo"
    else cls = diff > 0 ? "rev_more" : "neo_more"
    if (!cls) continue

    const groupCols = m.accounts.flatMap((a) => colByAccount.get(a) ?? [])
    const group: CollectionReconGroup = {
      key: root,
      class: cls,
      revNames: [...revNames],
      neoAccounts: m.accounts.map((id) => ({ id, name: accountName.get(id) ?? id })),
      manualLinks,
      managers: [...managers],
      dealTypes: [...dealTypes],
      sheetRows: [...new Set(sheetRows)].sort((a, b) => a - b),
      rev: round(rev),
      neo: round(neo),
      diff: round(diff),
      revByMonth: mapRound(revByMonth),
      neoByMonth: mapRound(neoByMonth),
      diffMonths,
      collectionApprovedCny: round(groupCols.filter((c) => c.status === 3).reduce((s, c) => s + c.cny, 0)),
      collectionPendingCny: round(groupCols.filter((c) => c.status !== 3).reduce((s, c) => s + c.cny, 0)),
    }
    groups.push(group)
    const bucket = byClass[cls]
    bucket.count += 1
    bucket.rev += group.rev
    bucket.neo += group.neo
    bucket.diff += group.diff
  }
  groups.sort(
    (a, b) =>
      COLLECTION_RECON_CLASS_ORDER.indexOf(a.class) - COLLECTION_RECON_CLASS_ORDER.indexOf(b.class) ||
      Math.abs(b.diff) - Math.abs(a.diff)
  )

  // ── 금액이 같은 짝 추천: 장부만 남은 달(+)과 NEO만 남은 달(−)이 같은 금액이고 그 달에 유일하면
  const surplus = { rev: [] as Array<{ g: CollectionReconGroup; month: string; amount: number }>, neo: [] as Array<{ g: CollectionReconGroup; month: string; amount: number }> }
  for (const g of groups) {
    for (const mo of months) {
      const r = g.revByMonth[mo] - g.neoByMonth[mo]
      if (r >= SUGGESTION_MIN_AMOUNT && g.revNames.length) surplus.rev.push({ g, month: mo, amount: r })
      if (-r >= SUGGESTION_MIN_AMOUNT && g.neoAccounts.length) surplus.neo.push({ g, month: mo, amount: -r })
    }
  }
  const close = (a: number, b: number) => Math.abs(a - b) <= Math.max(1, 0.001 * Math.max(a, b))
  const suggestionByPair = new Map<string, CollectionReconSuggestion>()
  for (const r of surplus.rev) {
    const neoSide = surplus.neo.filter((n) => n.month === r.month && n.g !== r.g && close(n.amount, r.amount))
    if (neoSide.length !== 1) continue
    const n = neoSide[0]
    const revSide = surplus.rev.filter((x) => x.month === r.month && x.g !== n.g && close(x.amount, n.amount))
    if (revSide.length !== 1) continue
    const accountsThatMonth = n.g.neoAccounts.filter((a) => (spByAccount.get(a.id)?.byMonth[r.month] ?? 0) > 0)
    if (accountsThatMonth.length !== 1) continue
    const pairKey = `${r.g.revNames[0]}\u0000${accountsThatMonth[0].id}`
    const s = suggestionByPair.get(pairKey) ?? {
      revName: r.g.revNames[0],
      accountId: accountsThatMonth[0].id,
      accountName: accountsThatMonth[0].name,
      matches: [],
    }
    s.matches.push({ month: r.month, revAmount: round(r.amount), neoAmount: round(n.amount) })
    suggestionByPair.set(pairKey, s)
  }
  const suggestions = [...suggestionByPair.values()].sort(
    (a, b) => b.matches.reduce((x, m) => x + m.revAmount, 0) - a.matches.reduce((x, m) => x + m.revAmount, 0)
  )

  // ── 사람이 등록했는데 승인되지 않은 回款(충전 자동 기록 제외)
  const pendingManualCollections = cols
    .filter((c) => c.status !== 3 && !c.name.startsWith("充值记录收款"))
    .sort((a, b) => b.cny - a.cny)
    .map((c) => ({
      id: c.id,
      name: c.name,
      accountName: c.acc ? accountName.get(c.acc) ?? c.acc : "",
      amount: c.amount,
      currency: c.currency,
      cny: round(c.cny),
      date: c.date,
      approvalStatus: c.status,
    }))

  const monthly = months.map((month) => ({
    month,
    rev: round([...revByKey.values()].reduce((s, r) => s + (r.byMonth[month] ?? 0), 0)),
    neo: round([...spByAccount.values()].reduce((s, a) => s + (a.byMonth[month] ?? 0), 0)),
  }))

  return {
    months,
    totals: {
      rev: monthly.reduce((s, m) => s + m.rev, 0),
      neo: round(monthly.reduce((s, m) => s + m.neo, 0) + neoUnassigned.amount),
      neoUnassigned: { count: neoUnassigned.count, amount: round(neoUnassigned.amount) },
    },
    byClass,
    monthly,
    groups,
    suggestions,
    pendingManualCollections,
    rates: { krwPerCny: Math.round(krwPerCny * 10) / 10, cnyPerUsd: Math.round(cnyPerUsd * 1000) / 1000, krwSamples: krwRatios.length, usdSamples: usdRates.length },
  }
}

function mapRound(values: Record<string, number>) {
  return Object.fromEntries(Object.entries(values).map(([k, v]) => [k, round(v)]))
}

/**
 * 대조할 달: 회계연도(4월 시작) 첫 달부터, NEO 마지막 동기화 달과 이번 달 중 이른 달의 직전 달까지.
 * NEO 가 11/9 에 반영됐으면 11월은 반쯤 비어 있어 뺀다. 결과가 비면(4월 초 등) 직전 회계연도 12개월.
 */
export function collectionReconcileMonths(todayKst: string, neoSyncedKst: string | null): string[] {
  const today = todayKst.slice(0, 7)
  const neo = neoSyncedKst ? neoSyncedKst.slice(0, 7) : today
  const end = neo < today ? neo : today // 이 달은 제외
  const [y, mo] = today.split("-").map(Number)
  const fyStartYear = mo >= 4 ? y : y - 1
  const build = (startYear: number, endExclusive: string) => {
    const out: string[] = []
    for (let i = 0; i < 12; i++) {
      const d = new Date(Date.UTC(startYear, 3 + i, 1))
      const key = d.toISOString().slice(0, 7)
      if (key >= endExclusive) break
      out.push(key)
    }
    return out
  }
  const months = build(fyStartYear, end)
  return months.length ? months : build(fyStartYear - 1, `${fyStartYear}-04`)
}
