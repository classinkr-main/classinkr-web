"use client"

import { useCallback, useEffect, useState, type ReactNode } from "react"
import { ChevronDown, ChevronRight, Coins, Link2, Unlink } from "lucide-react"

import { adminFetchJson, adminFetchJsonCached, clearAdminRequestCache } from "@/lib/admin-client"
import { CRM_CACHE_SWR_MS } from "@/lib/crm/client-cache"
import type { CollectionReconClass, CollectionReconGroup, CollectionReconResult } from "@/lib/crm/collection-reconcile"

// server-only 리포는 import 금지 — 응답 shape 는 순수 모듈 타입 + freshness 만 로컬 선언.
type ReconcileResponse = CollectionReconResult & {
  freshness: {
    revSyncedAt: string | null
    neoSyncedAt: string | null
    neoStaleDays: number | null
    neoLastRun: { status: string | null; trigger: string | null; startedAt: string | null; error: string | null } | null
  }
}

const API = "/api/admin/crm/reconcile/collections"
const STALE_DAYS = 3
const MATCH_ROW_CAP = 60

const DANGER = "text-[#B43E3E] border-[#B43E3E]/50"
const WARN = "text-[#A8741A] border-[#A8741A]/50"
const QUIET = "text-[#1a1a1a]/50 border-[rgba(0,0,0,0.15)]"

const CLASS_META: Record<CollectionReconClass, { label: string; hint: string; tone: string }> = {
  rev_no_neo: { label: "미수 의심", hint: "장부엔 확정, NEO 계정에 실적 없음", tone: DANGER },
  rev_no_account: { label: "NEO 계정 없음", hint: "장부엔 확정, NEO 계정을 못 찾음", tone: DANGER },
  rev_more: { label: "장부 > NEO", hint: "장부가 NEO 실적보다 많음", tone: DANGER },
  neo_more: { label: "장부 누락 의심", hint: "NEO 실적이 장부보다 많음", tone: WARN },
  neo_only: { label: "장부에 없음", hint: "NEO 실적은 있는데 장부에 고객이 없음", tone: WARN },
  month_shift: { label: "달만 다름", hint: "금액은 같고 적은 달만 다름", tone: QUIET },
  match: { label: "일치", hint: "", tone: QUIET },
}
const ATTENTION: CollectionReconClass[] = ["rev_no_neo", "rev_no_account", "rev_more", "neo_more", "neo_only"]

const won = (n: number) => `¥${Math.round(n).toLocaleString("ko-KR")}`
const signed = (n: number) => (n > 0 ? `+${won(n)}` : n < 0 ? `−${won(-n)}` : "0")
const ym = (m: string) => `${Number(m.slice(5))}월`
function kst(iso: string | null) {
  if (!iso) return "-"
  const d = new Date(new Date(iso).getTime() + 9 * 3_600_000)
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`
}

function Chip({ tone, children }: { tone: string; children: ReactNode }) {
  return <span className={`inline-flex items-center whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-semibold ${tone}`}>{children}</span>
}

// REV 장부 확정 매출 ↔ NEO 业绩·回款 고객×월 대조 — 규칙은 lib/crm/collection-reconcile.ts.
// 금액이 같은 짝 추천을 사람이 확정하면 crm_match_aliases(collection_reconcile)에 남고 다음 대조부터 한 고객으로 묶인다.
export default function CollectionReconcilePanel() {
  const [open, setOpen] = useState(false)
  const [data, setData] = useState<ReconcileResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<"attention" | CollectionReconClass>("attention")
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const load = useCallback((fresh = false) => {
    setLoading(true)
    const request = fresh
      ? adminFetchJson<ReconcileResponse>(API)
      : adminFetchJsonCached<ReconcileResponse>(API, undefined, {
          cacheKey: API,
          ttlMs: 90_000,
          staleWhileRevalidateMs: CRM_CACHE_SWR_MS,
          onRevalidated: ({ data: next }) => {
            if (next) setData(next)
          },
        })
    request
      .then((d) => {
        setData(d)
        setError(d ? null : "수금 대조를 불러오지 못했습니다.")
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "수금 대조를 불러오지 못했습니다."))
      .finally(() => setLoading(false))
  }, [])

  // #collections 딥링크로 들어오면 펼친 채 시작한다
  useEffect(() => {
    if (window.location.hash === "#collections") {
      setOpen(true)
      load()
    }
  }, [load])

  const toggle = () => {
    const next = !open
    setOpen(next)
    if (next && !data && !loading) load()
  }

  async function mutate(key: string, body: Record<string, unknown>, done: string) {
    setBusy(key)
    setNotice(null)
    try {
      await adminFetchJson(API, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      clearAdminRequestCache(API)
      setNotice(done)
      load(true)
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "저장하지 못했습니다.")
    } finally {
      setBusy(null)
    }
  }

  const groups = (data?.groups ?? []).filter((g) => (filter === "attention" ? ATTENTION.includes(g.class) : g.class === filter))
  const visibleGroups = filter === "match" ? groups.slice(0, MATCH_ROW_CAP) : groups
  const attentionCount = ATTENTION.reduce((s, c) => s + (data?.byClass[c].count ?? 0), 0)
  const neoGap = data ? data.totals.neo - data.totals.rev : 0
  const lastRun = data?.freshness.neoLastRun
  const neoStale = (data?.freshness.neoStaleDays ?? 0) > STALE_DAYS

  return (
    <section id="collections" className="mt-6 scroll-mt-20 rounded-2xl border border-[rgba(0,0,0,0.08)] bg-[#fafaf8]">
      <button type="button" onClick={toggle} aria-expanded={open} className="flex w-full flex-wrap items-center gap-2 px-5 py-4 text-left">
        {open ? <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#1a1a1a]/40" /> : <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#1a1a1a]/40" />}
        <Coins className="h-3.5 w-3.5 shrink-0 text-[#1a1a1a]/30" />
        <span className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[#1a1a1a]/35">Reconcile</span>
        <span className="text-[13px] font-semibold text-[#111110]">수금 대조</span>
        <span className="text-[11px] text-[#1a1a1a]/40">장부 확정 매출과 NEO 실적·수금을 고객×월로 맞춥니다</span>
        {data ? (
          <span className="ml-auto flex flex-wrap items-center gap-1.5">
            <Chip tone={DANGER}>미수 의심 {data.byClass.rev_no_neo.count}</Chip>
            <Chip tone={QUIET}>확인 필요 {attentionCount}</Chip>
            {data.suggestions.length ? <Chip tone="text-[#084734] border-[#084734]/50">짝 추천 {data.suggestions.length}</Chip> : null}
            {neoStale ? <Chip tone={WARN}>NEO {data.freshness.neoStaleDays}일 전 자료</Chip> : null}
          </span>
        ) : null}
      </button>

      {open ? (
        <div className="space-y-5 border-t border-[rgba(0,0,0,0.08)] px-5 py-4 text-[12px]">
          {loading && !data ? <p className="text-[#1a1a1a]/45">대조 계산 중...</p> : null}
          {error ? <p className="text-[#B43E3E]">{error}</p> : null}
          {data ? (
            <>
              {/* 기준 시각 — NEO 가 묵었으면 숫자보다 먼저 보이게 */}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[#1a1a1a]/50">
                <span>장부 기준 {kst(data.freshness.revSyncedAt)}</span>
                <span className={neoStale ? "font-semibold text-[#A8741A]" : ""}>
                  NEO 기준 {kst(data.freshness.neoSyncedAt)}
                  {neoStale ? ` · ${data.freshness.neoStaleDays}일 지남` : ""}
                </span>
                {lastRun && lastRun.status !== "success" ? (
                  <span className="text-[#A8741A]">
                    NEO 자동 동기화 {lastRun.status === "skipped" ? "건너뜀" : lastRun.status} ({kst(lastRun.startedAt)}){lastRun.error ? `: ${lastRun.error}` : ""}
                  </span>
                ) : null}
                <span>
                  기간 {ym(data.months[0] ?? "")}~{ym(data.months[data.months.length - 1] ?? "")} (NEO 자료가 다 찬 달까지)
                </span>
              </div>

              <dl className="grid grid-cols-2 gap-x-6 gap-y-2 border-y border-[rgba(0,0,0,0.08)] py-3 sm:grid-cols-4">
                <div>
                  <dt className="text-[11px] text-[#1a1a1a]/45">장부 확정 매출</dt>
                  <dd className="text-[15px] font-semibold tabular-nums text-[#111110]">{won(data.totals.rev)}</dd>
                </div>
                <div>
                  <dt className="text-[11px] text-[#1a1a1a]/45">NEO 실적(业绩)</dt>
                  <dd className="text-[15px] font-semibold tabular-nums text-[#111110]">{won(data.totals.neo)}</dd>
                </div>
                <div>
                  <dt className="text-[11px] text-[#1a1a1a]/45">NEO − 장부</dt>
                  <dd className="text-[15px] font-semibold tabular-nums text-[#111110]">{signed(neoGap)}</dd>
                </div>
                <div>
                  <dt className="text-[11px] text-[#1a1a1a]/45">미수 의심</dt>
                  <dd className="text-[15px] font-semibold tabular-nums text-[#B43E3E]">{won(data.byClass.rev_no_neo.rev)}</dd>
                </div>
              </dl>

              {data.suggestions.length ? (
                <div className="space-y-2">
                  <h3 className="text-[12px] font-semibold text-[#111110]">
                    같은 고객일 수 있는 짝 <span className="font-normal text-[#1a1a1a]/45">· 같은 달에 금액이 똑같이 남은 장부 고객과 NEO 계정</span>
                  </h3>
                  <ul className="divide-y divide-[rgba(0,0,0,0.06)] border-y border-[rgba(0,0,0,0.08)]">
                    {data.suggestions.map((s) => {
                      const key = `${s.revName}:${s.accountId}`
                      return (
                        <li key={key} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                          <span className="font-medium text-[#111110]">{s.revName}</span>
                          <span className="text-[#1a1a1a]/35">↔</span>
                          <span className="font-medium text-[#111110]">{s.accountName}</span>
                          <span className="tabular-nums text-[#1a1a1a]/50">
                            {s.matches.map((m) => `${ym(m.month)} ${won(m.revAmount)}`).join(" · ")}
                          </span>
                          <button
                            type="button"
                            disabled={busy !== null}
                            onClick={() => mutate(key, { action: "link", revName: s.revName, accountId: s.accountId, basis: "amount" }, `${s.revName} ↔ ${s.accountName} 연결했습니다.`)}
                            className="ml-auto inline-flex items-center gap-1 rounded-md border border-[#084734]/40 px-2 py-1 text-[11px] font-semibold text-[#084734] hover:bg-[#084734]/5 disabled:opacity-40"
                          >
                            <Link2 className="h-3 w-3" />
                            {busy === key ? "연결 중..." : "같은 고객으로 연결"}
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                </div>
              ) : null}
              {notice ? <p className="text-[11px] text-[#1a1a1a]/60" role="status">{notice}</p> : null}

              <div className="flex flex-wrap gap-1.5" aria-label="분류">
                {(["attention", ...ATTENTION, "month_shift", "match"] as const).map((c) => {
                  const count = c === "attention" ? attentionCount : data.byClass[c].count
                  const active = filter === c
                  return (
                    <button
                      key={c}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setFilter(c)}
                      title={c === "attention" ? "일치·달만 다름을 뺀 전부" : CLASS_META[c].hint}
                      className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold ${active ? "border-[#111110] text-[#111110]" : "border-[rgba(0,0,0,0.12)] text-[#1a1a1a]/50 hover:text-[#111110]"}`}
                    >
                      {c === "attention" ? "확인 필요" : CLASS_META[c].label} {count}
                    </button>
                  )
                })}
              </div>

              {visibleGroups.length === 0 ? (
                <p className="text-[#1a1a1a]/45">이 분류에 해당하는 고객이 없습니다.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[880px] text-left">
                    <thead>
                      <tr className="border-b border-[rgba(0,0,0,0.08)] text-[10px] font-semibold uppercase tracking-[0.12em] text-[#1a1a1a]/35">
                        <th className="py-2 pr-3">판정</th>
                        <th className="py-2 pr-3">장부 고객 (REV 행)</th>
                        <th className="py-2 pr-3">NEO 계정</th>
                        <th className="py-2 pr-3">담당</th>
                        <th className="py-2 pr-3 text-right">장부</th>
                        <th className="py-2 pr-3 text-right">NEO</th>
                        <th className="py-2 pr-3 text-right">장부 − NEO</th>
                        <th className="py-2 pr-3">어긋난 달 (장부 / NEO)</th>
                        <th className="py-2 text-right">回款 승인 / 미승인</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visibleGroups.map((g) => (
                        <GroupRow key={g.key} group={g} busy={busy} onUnlink={(aliasId, label) => mutate(aliasId, { action: "unlink", aliasId }, `${label} 연결을 해제했습니다.`)} />
                      ))}
                    </tbody>
                  </table>
                  {filter === "match" && groups.length > MATCH_ROW_CAP ? (
                    <p className="mt-2 text-[11px] text-[#1a1a1a]/40">차이가 큰 순으로 {MATCH_ROW_CAP}곳만 표시합니다.</p>
                  ) : null}
                </div>
              )}

              <div className="grid gap-5 lg:grid-cols-2">
                <div className="overflow-x-auto">
                  <h3 className="mb-1 text-[12px] font-semibold text-[#111110]">월별</h3>
                  <table className="w-full text-left tabular-nums">
                    <thead>
                      <tr className="border-b border-[rgba(0,0,0,0.08)] text-[10px] font-semibold uppercase tracking-[0.12em] text-[#1a1a1a]/35">
                        <th className="py-1.5 pr-3">월</th>
                        <th className="py-1.5 pr-3 text-right">장부</th>
                        <th className="py-1.5 pr-3 text-right">NEO</th>
                        <th className="py-1.5 text-right">NEO − 장부</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.monthly.map((m) => (
                        <tr key={m.month} className="border-b border-[rgba(0,0,0,0.05)]">
                          <td className="py-1.5 pr-3">{ym(m.month)}</td>
                          <td className="py-1.5 pr-3 text-right">{won(m.rev)}</td>
                          <td className="py-1.5 pr-3 text-right">{won(m.neo)}</td>
                          <td className="py-1.5 text-right">{signed(m.neo - m.rev)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {data.totals.neoUnassigned.count ? (
                    <p className="mt-1 text-[11px] text-[#1a1a1a]/40">
                      고객 계정이 없는 NEO 실적 {data.totals.neoUnassigned.count}건 {won(data.totals.neoUnassigned.amount)}은 월별에서 빠져 있습니다.
                    </p>
                  ) : null}
                </div>

                <div>
                  <h3 className="mb-1 text-[12px] font-semibold text-[#111110]">승인 안 된 수기 回款</h3>
                  {data.pendingManualCollections.length === 0 ? (
                    <p className="text-[#1a1a1a]/45">없습니다. 충전할 때 자동으로 생기는 미승인 기록은 정상이라 뺐습니다.</p>
                  ) : (
                    <ul className="divide-y divide-[rgba(0,0,0,0.06)] border-y border-[rgba(0,0,0,0.08)]">
                      {data.pendingManualCollections.map((c) => (
                        <li key={c.id} className="flex flex-wrap gap-x-3 py-1.5">
                          <span className="font-medium text-[#111110]">{c.accountName || "-"}</span>
                          <span className="text-[#1a1a1a]/50">{c.name}</span>
                          <span className="ml-auto tabular-nums">
                            {c.amount.toLocaleString("ko-KR")} {c.currency} · {c.date ?? "실수금일 없음"}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              <p className="text-[11px] leading-relaxed text-[#1a1a1a]/40">
                장부는 REV 빨간 글자(확정) 금액, NEO는 业绩(SalesPerformance)을 위안으로 비교합니다. 回款은 입금 통화 그대로라 같은 고객 业绩과의
                비율로 통화를 가려 환산합니다(원화 {data.rates.krwPerCny}원/위안 · 달러 {data.rates.cnyPerUsd}위안). 이름은 학원·어학원 같은 말을
                빼고 맞추며, 다른 이름은 위 짝 추천에서 연결합니다. 장부 금액 정정은 시트에서 합니다.
              </p>
            </>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}

function GroupRow({
  group: g,
  busy,
  onUnlink,
}: {
  group: CollectionReconGroup
  busy: string | null
  onUnlink: (aliasId: string, label: string) => void
}) {
  const meta = CLASS_META[g.class]
  return (
    <tr className="border-b border-[rgba(0,0,0,0.05)] align-top">
      <td className="py-2 pr-3">
        <span title={meta.hint}>
          <Chip tone={meta.tone}>{meta.label}</Chip>
        </span>
      </td>
      <td className="max-w-[220px] py-2 pr-3">
        <span className="block font-medium text-[#111110]">{g.revNames.join(" / ") || "-"}</span>
        {g.sheetRows.length ? <span className="block text-[10px] tabular-nums text-[#1a1a1a]/40">REV {g.sheetRows.join("·")}</span> : null}
      </td>
      <td className="max-w-[240px] py-2 pr-3">
        <span className="block text-[#1a1a1a]/70">{g.neoAccounts.map((a) => a.name).join(" / ") || "-"}</span>
        {g.manualLinks.map((l) => {
          const acc = g.neoAccounts.find((a) => a.id === l.accountId)?.name ?? l.accountId
          return (
            <button
              key={l.aliasId}
              type="button"
              disabled={busy !== null}
              onClick={() => onUnlink(l.aliasId, `${l.revName} ↔ ${acc}`)}
              title="수기로 묶은 연결을 해제합니다"
              className="mt-0.5 inline-flex items-center gap-1 text-[10px] text-[#1a1a1a]/40 hover:text-[#B43E3E] disabled:opacity-40"
            >
              <Unlink className="h-2.5 w-2.5" />
              수기 연결: {acc}
            </button>
          )
        })}
      </td>
      <td className="py-2 pr-3 text-[#1a1a1a]/55">{g.managers.join(", ") || "-"}</td>
      <td className="py-2 pr-3 text-right tabular-nums">{won(g.rev)}</td>
      <td className="py-2 pr-3 text-right tabular-nums">{won(g.neo)}</td>
      <td className="py-2 pr-3 text-right font-semibold tabular-nums">{signed(g.diff)}</td>
      <td className="py-2 pr-3 tabular-nums text-[#1a1a1a]/55">
        {g.diffMonths.map((m) => `${ym(m)} ${won(g.revByMonth[m])} / ${won(g.neoByMonth[m])}`).join(" · ") || "-"}
      </td>
      <td className="py-2 text-right tabular-nums text-[#1a1a1a]/55">
        {g.collectionApprovedCny || g.collectionPendingCny ? `${won(g.collectionApprovedCny)} / ${won(g.collectionPendingCny)}` : "-"}
      </td>
    </tr>
  )
}
