"use client"

// 장부 "알림" 탭(렌즈 "alerts", 2026-12-05) — 보기 전용. 기획 rev-sheet-sync-alerts-plan-2026-12-04 §3.5 시안 D · 알림 문구 규칙.
//  왼쪽 "주차 확정이 필요해요": 끝난 주차인데 시트에 ✓(확정)가 없는 금액(이번 달 · 지난달) — 화면이 가진 행에서 고른다.
//  오른쪽 "CRM과 달라요": 시트 CRM 점검 탭(gid 1900010)이 NEO 수금과 비교한 고객별 차이 — 시트 결과 그대로.
// 카드 한 장 = 담당(머리글자 원) · 한 문장 제목 · 이유 한 줄 · 고치는 법 한 줄 · 링크. 이 화면은 아무것도 쓰지 않는다 —
// 고치는 곳은 시트(행 딥링크)와 콕핏("콕핏에서 처리 →", 보드와 같은 길)이다. 숫자 판정은 ledger/alerts-logic.ts.

import { AlertTriangle, BellRing, Loader2 } from "lucide-react"
import { CONFIDENCE_TOKENS } from "@/lib/branch/confidence-tokens"
import type { CrmCheckMonthTotal } from "@/lib/branch/parsers/crm-check"
import { CRM_CHECK_SHEET_TAB_GID, revSheetRowUrl, sheetTabUrlWithGid } from "@/lib/branch/rev-sheet-link"
import {
  alertMonthLabel,
  crmBaseAtLabel,
  groupAlertsByManager,
  kstClockLabel,
  managerInitial,
  overdueLabel,
  type AlertManagerCount,
  type CrmDiffAlert,
  type WeekConfirmAlert,
} from "./alerts-logic"
import { formatMoneyExact } from "@/lib/branch/ledger-format"
import { formatMoney, productCategoryMeta } from "./shared"

export interface AlertsPanelProps {
  /** 시트 행을 아직 불러오는 중 — 주차 묶음은 "불러오는 중". */
  rowsLoading: boolean
  /** 범위(담당 · 검색)가 반영된 주차 확정 필요 목록. */
  weekItems: WeekConfirmAlert[]
  crm: {
    /** 범위가 반영된 CRM 차이 목록. */
    items: CrmDiffAlert[]
    monthTotals: CrmCheckMonthTotal[]
    baseAt: string | null
    loading: boolean
    /** 탭을 못 읽었다(서버 문구) 또는 요청 실패. */
    error: string | null
    warnings: string[]
  }
  /** 시트를 읽은 시각(ISO) — "시트 기준 HH:mm". */
  readAt: string | null
  managerCounts: AlertManagerCount[]
  /** 지금 고른 담당(1명이면 그 이름 — 칩이 눌린 모양). 전체면 null. */
  selectedManager: string | null
  onSelectManager: (manager: string) => void
  /** 전체 담당자로 — 한 명만 보고 있을 때 칩 줄 끝에 보인다. 없으면 숨김. */
  onShowAll: (() => void) | null
  /** '2. 매출' 탭 URL — 없으면 시트 링크를 숨긴다. */
  revSheetBaseUrl: string | null
  /** "콕핏에서 처리 →" — 보드와 같은 길(그 딜 · 그 달 편집기). */
  onOpenCockpit: (rowId: string, month: string) => void
}

const LINK =
  "whitespace-nowrap text-[12px] font-semibold text-[#084734] underline underline-offset-2 transition hover:text-[#065c41] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#084734]"
const CHIP =
  "inline-flex h-[30px] items-center gap-1.5 rounded-full px-2.5 text-[12.5px] transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#084734]"
const CHIP_ON = "bg-[#111110] font-bold text-white"
const CHIP_OFF = "border border-[#E8E8E4] bg-white text-[#31302E] hover:bg-[#F6F5F4]"

/** 부호 있는 금액 — 양수는 "+¥…", 음수는 "-¥…"(formatMoney 규칙), 없으면 "—". */
function signedMoney(value: number | null): string {
  if (value == null) return "—"
  return value > 0 ? `+${formatMoney(value)}` : formatMoney(value)
}

function plainMoney(value: number | null): string {
  return value == null ? "—" : formatMoney(value)
}

function InitialCircle({ manager, size = "md" }: { manager: string | null; size?: "sm" | "md" }) {
  return (
    <span
      aria-hidden
      className={`inline-flex shrink-0 items-center justify-center rounded-full bg-[#EAF6F0] font-bold text-[#084734] ${size === "sm" ? "h-5 w-5 text-[10.5px]" : "h-7 w-7 text-[12.5px]"}`}
    >
      {managerInitial(manager)}
    </span>
  )
}

function GroupHeader({ manager, count, extra }: { manager: string; count: number; extra?: string }) {
  return (
    <div className="flex items-center gap-2 px-1 pb-1.5 pt-3">
      <InitialCircle manager={manager} />
      <b className="text-[13.5px] text-[#111110]">{manager}</b>
      <span className="text-[12px] tabular-nums text-[#615D59]">
        {count.toLocaleString("ko-KR")}건{extra ? ` · ${extra}` : ""}
      </span>
    </div>
  )
}

function EmptyLine({ children }: { children: string }) {
  return (
    <p className="m-4 rounded-lg border border-dashed border-[rgba(0,0,0,0.12)] bg-[#FAFAF8] p-5 text-center text-[12.5px] text-[#615D59]">
      {children}
    </p>
  )
}

function LoadingLine({ label }: { label: string }) {
  return (
    <p role="status" className="m-4 flex items-center justify-center gap-2 rounded-lg bg-[#FAFAF8] p-5 text-[12.5px] text-[#615D59]">
      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
      {label}
    </p>
  )
}

/** CRM 차이 한 줄의 이유 — 시트가 적은 금액만 보고 고른다(새 계산 없음). */
function crmReason(item: CrmDiffAlert): string {
  if (!item.crm) return "CRM에 이 달 수금 기록이 없습니다."
  if (!item.sheet) return "매출시트에 이 달 금액이 없습니다."
  return "같은 달 금액이 서로 다릅니다."
}

function WeekCard({ item, revSheetBaseUrl, onOpenCockpit }: { item: WeekConfirmAlert; revSheetBaseUrl: string | null; onOpenCockpit: AlertsPanelProps["onOpenCockpit"] }) {
  const token = CONFIDENCE_TOKENS[item.confidence]
  const sheetUrl = item.sheetRow != null ? revSheetRowUrl(revSheetBaseUrl, item.sheetRow) : null
  const meta = productCategoryMeta(item.productCategory)
  return (
    <li className="rounded-xl border border-[#E8E8E4] bg-white p-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
      <p className="text-[14px] font-bold leading-snug text-[#111110]">
        {item.customer} {item.weekLabel}{" "}
        <span className="tabular-nums" title={formatMoneyExact(item.amount)}>{formatMoney(item.amount)}</span>
        <span className="font-semibold text-[#615D59]"> — 아직 확정 안 됨</span>
      </p>
      <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px]">
        <span className={`rounded border px-1.5 py-px font-semibold ${token.chipClass}`}>{token.label}</span>
        <span className="rounded border border-[#E8E8E4] px-1.5 py-px text-[#615D59]">{meta.shortLabel}</span>
        <span className={`font-bold ${item.overdueWeeks >= 2 ? "text-[#B43E3E]" : "text-[#7A520F]"}`}>{overdueLabel(item.overdueWeeks)}</span>
      </p>
      <p className="mt-1.5 text-[12.5px] text-[#31302E]">입금됐으면 시트에서 ✓, 안 들어왔으면 다음 주로.</p>
      <p className="mt-2 flex flex-wrap items-center gap-x-3.5 gap-y-1">
        {sheetUrl ? (
          <a href={sheetUrl} target="_blank" rel="noopener noreferrer" className={LINK}>
            시트에서 ✓ 하기 ↗
          </a>
        ) : null}
        <button type="button" onClick={() => onOpenCockpit(item.rowId, item.month)} className={LINK}>
          콕핏에서 처리 →
        </button>
      </p>
    </li>
  )
}

function CrmCard({ item, revSheetBaseUrl, crmTabUrl }: { item: CrmDiffAlert; revSheetBaseUrl: string | null; crmTabUrl: string | null }) {
  const sheetUrl = item.sheetRow != null ? revSheetRowUrl(revSheetBaseUrl, item.sheetRow) : null
  const tabUrl = revSheetRowUrl(crmTabUrl, item.tabRow)
  const diffTone = item.diff == null || item.diff === 0 ? "text-[#111110]" : item.diff < 0 ? "text-[#B43E3E]" : "text-[#7A520F]"
  return (
    <li className={`rounded-xl border border-[#E8E8E4] p-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.04)] ${item.handled ? "bg-[#FAFAF8]" : "bg-white"}`}>
      <p className="text-[14px] font-bold leading-snug text-[#111110]">
        {item.customer} {alertMonthLabel(item.month, item.monthLabel)}
        <span className="font-semibold text-[#615D59]"> — 시트와 CRM 수금이 다름</span>
      </p>
      <p className="mt-1.5 flex flex-wrap items-baseline gap-x-1.5 text-[12.5px] tabular-nums text-[#31302E]">
        <span>시트 <b className="text-[#111110]" title={item.sheet != null ? formatMoneyExact(item.sheet) : undefined}>{plainMoney(item.sheet)}</b></span>
        <span className="text-[#A39E98]">·</span>
        <span>CRM <b className="text-[#111110]" title={item.crm != null ? formatMoneyExact(item.crm) : undefined}>{plainMoney(item.crm)}</b></span>
        <span className="text-[#A39E98]">·</span>
        <span>차이 <b className={diffTone} title={item.diff != null ? formatMoneyExact(item.diff) : undefined}>{signedMoney(item.diff)}</b></span>
      </p>
      <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px]">
        {item.kind ? <span className="rounded border border-[#E8E8E4] bg-[#F6F5F4] px-1.5 py-px font-semibold text-[#31302E]">{item.kind}</span> : null}
        {item.memo ? (
          <span
            className={`rounded border px-1.5 py-px font-semibold ${
              item.memoState === "resolved"
                ? "border-[#BDEFD8] bg-[#ECFDF5] text-[#084734]"
                : "border-[#ECD29C] bg-[#FBF1E0] text-[#7A520F]"
            }`}
            title={item.memo.text ?? undefined}
          >
            {item.memoState === "resolved" ? `확인 끝 · ${item.memo.status}` : item.memo.status ?? "확인 중"}
            {item.memo.reporter ? `: ${item.memo.reporter}` : ""}
          </span>
        ) : null}
        <span className="text-[#615D59]">{crmReason(item)}</span>
      </p>
      {item.memo?.text ? <p className="mt-1 line-clamp-2 text-[12px] text-[#615D59]">메모 — {item.memo.text}</p> : null}
      <p className="mt-1.5 text-[12.5px] text-[#31302E]">
        {item.memoState === "resolved"
          ? "확인 메모로 끝난 줄입니다 — 시트나 CRM을 고치면 다음 갱신 때 목록에서 사라집니다."
          : item.memoState === "reviewing"
            ? "누가 이미 보고 있습니다 — 메모를 확인하세요."
            : item.memoState === "open"
              ? "메모가 '미처리'입니다 — 입금 내역을 보고 시트가 틀렸으면 시트 행을, 맞으면 CRM 수금을 고치세요."
              : "입금 내역을 보고 시트가 틀렸으면 시트 행을, 맞으면 CRM 수금을 고치세요."}
      </p>
      <p className="mt-2 flex flex-wrap items-center gap-x-3.5 gap-y-1">
        {sheetUrl ? (
          <a href={sheetUrl} target="_blank" rel="noopener noreferrer" className={LINK}>
            시트 행 보기 ↗
          </a>
        ) : null}
        {tabUrl ? (
          <a href={tabUrl} target="_blank" rel="noopener noreferrer" className={LINK}>
            CRM 점검 탭 ↗
          </a>
        ) : null}
      </p>
    </li>
  )
}

export function AlertsPanel({
  rowsLoading,
  weekItems,
  crm,
  readAt,
  managerCounts,
  selectedManager,
  onSelectManager,
  onShowAll,
  revSheetBaseUrl,
  onOpenCockpit,
}: AlertsPanelProps) {
  const crmTabUrl = sheetTabUrlWithGid(revSheetBaseUrl, CRM_CHECK_SHEET_TAB_GID)
  const weekGroups = groupAlertsByManager(weekItems)
  const crmGroups = groupAlertsByManager(crm.items)
  const handledCount = crm.items.filter((item) => item.handled).length
  const baseAtLabel = crmBaseAtLabel(crm.baseAt)
  const readAtLabel = kstClockLabel(readAt)
  const diffMonths = crm.monthTotals.filter((total) => total.diff != null && total.diff !== 0)

  return (
    <section aria-label="알림 — 주차 확정 필요 · CRM과 다름" className="flex min-w-0 flex-col gap-4">
      {/* 위 요약 — 두 묶음 건수 · 담당별 칩(누르면 그 담당만) · 기준 시각 */}
      <div className="rounded-xl border border-[#E8E8E4] bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <p className="flex items-center gap-2 text-[15px] font-bold text-[#111110]">
            <BellRing className="h-4 w-4 text-[#084734]" aria-hidden />
            <span>
              주차 확정 필요 <span className="tabular-nums text-[#7A520F]">{rowsLoading ? "–" : weekItems.length.toLocaleString("ko-KR")}</span>
            </span>
            <span className="text-[#A39E98]">·</span>
            <span>
              CRM과 다름 <span className="tabular-nums text-[#B43E3E]">{crm.loading || crm.error ? "–" : crm.items.length.toLocaleString("ko-KR")}</span>
              {handledCount > 0 ? <span className="ml-1 text-[12px] font-semibold text-[#615D59]">(확인 중 {handledCount})</span> : null}
            </span>
          </p>
          <span className="flex-1" />
          <p className="flex flex-wrap items-center gap-x-3 text-[12px] text-[#615D59]">
            {baseAtLabel ? <span>CRM 기준 <b className="tabular-nums text-[#31302E]">{baseAtLabel}</b></span> : null}
            {readAtLabel ? <span>시트 기준 <b className="tabular-nums text-[#31302E]">{readAtLabel}</b></span> : null}
          </p>
        </div>
        <div role="group" aria-label="담당별 건수 — 누르면 그 담당만" className="mt-3 flex flex-wrap items-center gap-1.5">
          {managerCounts.length === 0 ? (
            <span className="text-[12px] text-[#615D59]">{rowsLoading || crm.loading ? "건수를 세는 중…" : "열린 알림이 없습니다."}</span>
          ) : (
            managerCounts.map((entry) => {
              const on = selectedManager != null && entry.raw != null && entry.raw.toLowerCase() === selectedManager.toLowerCase()
              return (
                <button
                  key={entry.manager}
                  type="button"
                  aria-pressed={on}
                  disabled={entry.raw == null}
                  onClick={() => entry.raw && onSelectManager(entry.raw)}
                  title={`${entry.manager} — 주차 확정 ${entry.week}건 · CRM과 다름 ${entry.crm}건`}
                  className={`${CHIP} ${on ? CHIP_ON : CHIP_OFF} disabled:cursor-default`}
                >
                  <span
                    aria-hidden
                    className={`inline-flex h-5 w-5 items-center justify-center rounded-full text-[10.5px] font-bold ${on ? "bg-white text-[#084734]" : "bg-[#EAF6F0] text-[#084734]"}`}
                  >
                    {managerInitial(entry.raw)}
                  </span>
                  {entry.manager}
                  <span className="tabular-nums">{(entry.week + entry.crm).toLocaleString("ko-KR")}</span>
                </button>
              )
            })
          )}
          {onShowAll ? (
            <button type="button" onClick={onShowAll} className={`${CHIP} ${CHIP_OFF}`}>
              전체 담당자 보기
            </button>
          ) : null}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2 xl:items-start">
        {/* 주차 확정이 필요해요 */}
        <section aria-labelledby="alerts-week-title" className="flex min-w-0 flex-col rounded-xl border border-[#E8E8E4] bg-[#FAFAF8]">
          <header className="border-b border-[#F0F0EC] bg-white px-4 py-3 rounded-t-xl">
            <h2 id="alerts-week-title" className="flex items-baseline gap-2 text-[15px] font-bold text-[#111110]">
              주차 확정이 필요해요
              <span className="text-[13px] tabular-nums text-[#7A520F]">{rowsLoading ? "" : weekItems.length.toLocaleString("ko-KR")}</span>
            </h2>
            <p className="mt-0.5 text-[12px] text-[#615D59]">끝난 주차(이번 달 · 지난달)인데 시트에 ✓(확정)가 없는 금액입니다. 시트가 우선 — 고치는 곳은 시트입니다.</p>
          </header>
          {rowsLoading ? (
            <LoadingLine label="시트 행을 불러오는 중…" />
          ) : weekItems.length === 0 ? (
            <EmptyLine>끝난 주차에 확정 안 된 금액이 없습니다 — 모두 ✓ 됐어요.</EmptyLine>
          ) : (
            <div className="px-3 pb-3">
              {weekGroups.map((group) => (
                <div key={group.manager}>
                  <GroupHeader
                    manager={group.manager}
                    count={group.items.length}
                    extra={formatMoney(group.items.reduce((sum, item) => sum + item.amount, 0))}
                  />
                  <ul className="flex flex-col gap-2">
                    {group.items.map((item) => (
                      <WeekCard key={item.key} item={item} revSheetBaseUrl={revSheetBaseUrl} onOpenCockpit={onOpenCockpit} />
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* CRM과 달라요 */}
        <section aria-labelledby="alerts-crm-title" className="flex min-w-0 flex-col rounded-xl border border-[#E8E8E4] bg-[#FAFAF8]">
          <header className="border-b border-[#F0F0EC] bg-white px-4 py-3 rounded-t-xl">
            <h2 id="alerts-crm-title" className="flex items-baseline gap-2 text-[15px] font-bold text-[#111110]">
              CRM과 달라요
              <span className="text-[13px] tabular-nums text-[#B43E3E]">{crm.loading || crm.error ? "" : crm.items.length.toLocaleString("ko-KR")}</span>
            </h2>
            <p className="mt-0.5 text-[12px] text-[#615D59]">시트 CRM 점검 탭이 NEO 수금과 매출시트를 비교한 결과를 그대로 보입니다(앱은 다시 계산하지 않습니다).</p>
          </header>
          {crm.error ? (
            <p role="alert" className="mx-4 mt-3 flex items-start gap-2 rounded-lg border border-[#F2B8B8] bg-[#FCE9E9] px-3 py-2 text-[12px] font-semibold text-[#8F2C2C]">
              <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
              <span>CRM 점검 탭을 못 읽었습니다 — {crm.error}</span>
            </p>
          ) : null}
          {crm.warnings.length > 0 ? (
            <p className="mx-4 mt-3 rounded-lg border border-[#ECD29C] bg-[#FBF1E0] px-3 py-2 text-[12px] text-[#7A520F]">{crm.warnings.join(" ")}</p>
          ) : null}
          {crm.loading ? (
            <LoadingLine label="CRM 점검 탭을 읽는 중…" />
          ) : crm.error ? null : crm.items.length === 0 ? (
            <EmptyLine>CRM 수금과 다른 고객이 없습니다.</EmptyLine>
          ) : (
            <div className="px-3 pb-3">
              {crmGroups.map((group) => (
                <div key={group.manager}>
                  <GroupHeader manager={group.manager} count={group.items.length} />
                  <ul className="flex flex-col gap-2">
                    {group.items.map((item) => (
                      <CrmCard key={item.key} item={item} revSheetBaseUrl={revSheetBaseUrl} crmTabUrl={crmTabUrl} />
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
          {!crm.loading && !crm.error && crm.monthTotals.length > 0 ? (
            <details className="mx-4 mb-3 mt-1 text-[12px] text-[#615D59]">
              <summary className="cursor-pointer select-none font-semibold text-[#31302E]">
                월별 합계(시트 CRM 대조) — 차이 있는 달 {diffMonths.length}개
              </summary>
              <table className="mt-2 w-full tabular-nums">
                <thead>
                  <tr className="text-left text-[11px] text-[#88847E]">
                    <th className="py-1 font-semibold">월</th>
                    <th className="py-1 text-right font-semibold">CRM</th>
                    <th className="py-1 text-right font-semibold">매출시트</th>
                    <th className="py-1 text-right font-semibold">차이</th>
                    <th className="py-1 pl-3 font-semibold">상태</th>
                  </tr>
                </thead>
                <tbody>
                  {crm.monthTotals.map((total, index) => (
                    <tr key={`${total.monthLabel}-${index}`} className="border-t border-[#F0F0EC]">
                      <td className="py-1 text-[#31302E]">{alertMonthLabel(total.month, total.monthLabel)}</td>
                      <td className="py-1 text-right">{plainMoney(total.crm)}</td>
                      <td className="py-1 text-right">{plainMoney(total.sheet)}</td>
                      <td className={`py-1 text-right ${total.diff ? "font-bold text-[#B43E3E]" : ""}`}>{signedMoney(total.diff)}</td>
                      <td className="py-1 pl-3">{total.status ?? ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          ) : null}
        </section>
      </div>
    </section>
  )
}
