"use client"

// 장부 "알림" 탭(렌즈 "alerts", 2026-12-05) — 보기 전용. 기획 rev-sheet-sync-alerts-plan-2026-12-04 §3.5 시안 D · 알림 문구 규칙.
//  왼쪽 "주차 확정이 필요해요": 끝난 주차인데 시트에 ✓(확정)가 없는 금액(이번 달 · 지난달) — 화면이 가진 행에서 고른다.
//  오른쪽 "CRM과 달라요": 시트 CRM 점검 탭(gid 1900010)이 NEO 수금과 비교한 고객별 차이 — 시트 결과 그대로.
// 보기 둘(12/5 시안 E2 · E3): "매니저별"(담당 한 명 = 칸 하나) · "표"(알림 있는 고객사 × 달, 안 맞는 칸 표시 + 오른쪽 목록).
// 알림 한 줄 = "고객사 · 달 · 문제 [CRM ¥ / 매출시트 ¥]" · 담당 이름 · 링크 하나(12/5 "더 간결하게"). 이유 · 고치는 법은 "자세히". 이 화면은 아무것도 쓰지 않는다 —
// 고치는 곳은 시트(행 딥링크)와 콕핏("콕핏에서 처리 →", 보드와 같은 길)이다. 숫자 판정은 ledger/alerts-logic.ts.

import { useCallback, useEffect, useState, type ReactNode } from "react"
import { adminFetchJson } from "@/lib/admin-client"
import { isSingleManagerVisibility, type AlertVisibility } from "@/lib/branch/alert-visibility"
import { AlertTriangle, ArrowUpRight, BellRing, Check, Loader2, Minus } from "lucide-react"
import { CONFIDENCE_TOKENS } from "@/lib/branch/confidence-tokens"
import type { CrmCheckMonthTotal } from "@/lib/branch/parsers/crm-check"
import { CRM_CHECK_SHEET_TAB_GID, revSheetRowUrl, sheetTabUrlWithGid } from "@/lib/branch/rev-sheet-link"
import {
  ALERT_CHECK_STATUS_LABEL,
  ALERT_CHECK_STATUSES,
  ALERT_GRID_UNKNOWN_MONTH,
  alertCheckedAtLabel,
  alertCheckFingerprint,
  alertCheckKey,
  alertCheckOf,
  alertManagerName,
  alertMonthLabel,
  alertsBrief,
  buildAlertGrid,
  buildManagerColumns,
  crmAlertLine,
  crmBaseAtLabel,
  kstClockLabel,
  managerInitial,
  weekAlertLine,
  isAlertCheckStatus,
  type AlertCheckState,
  type AlertCheckStatus,
  type AlertEntry,
  type AlertManagerCount,
  type CrmDiffAlert,
  type WeekConfirmAlert,
} from "./alerts-logic"
import { formatMoneyExact } from "@/lib/branch/ledger-format"
import { formatMoney, productCategoryMeta } from "./shared"

export interface AlertsPanelProps {
  /** 보는 범위 — 매니저(자기 것만)면 칩을 숨기고 한 칸을 넓게 쓴다. 담당 연결이 없으면 안내만. */
  visibility: AlertVisibility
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
  "whitespace-nowrap text-[16px] font-semibold text-[#084734] underline underline-offset-2 transition hover:text-[#065c41] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#084734]"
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

/** 줄 하나의 확인(체크) — 결과 · 저장 중 · 고르기(null = 확인 풀기). */
interface RowCheck {
  state: AlertCheckState | null
  busy: boolean
  onSet: (status: AlertCheckStatus | null) => void
}

/** 결과별 상자 모양 — 수정함(초록 ✓) · 본사 요청(주황 ↗) · 문제 없음(회색 –). */
const CHECK_BOX_TONE: Record<AlertCheckStatus, string> = {
  fixed: "border-[#084734] bg-[#084734] text-white",
  hq_requested: "border-[#A8741A] bg-[#FBF1E0] text-[#7A520F]",
  not_issue: "border-[#A39E98] bg-[#F0F0EC] text-[#615D59]",
}
const CHECK_TEXT_TONE: Record<AlertCheckStatus, string> = {
  fixed: "text-[#084734]",
  hq_requested: "text-[#7A520F]",
  not_issue: "text-[#615D59]",
}

function CheckStatusIcon({ status, className }: { status: AlertCheckStatus; className: string }) {
  if (status === "hq_requested") return <ArrowUpRight className={className} strokeWidth={2.75} aria-hidden />
  if (status === "not_issue") return <Minus className={className} strokeWidth={3} aria-hidden />
  return <Check className={className} strokeWidth={3} aria-hidden />
}

/**
 * 확인 메뉴 — 네모(살짝 둥근) 상자를 누르면 결과 셋 중 하나를 고른다. 이미 고른 줄은 "확인 풀기"도 보인다.
 * trigger="text" 는 칸 머리의 "모두 처리"(아직 안 고른 줄 전부에 같은 결과).
 */
function CheckMenu({
  status,
  busy,
  label,
  onSet,
  trigger = "box",
}: {
  status: AlertCheckStatus | null
  busy: boolean
  label: string
  onSet: (status: AlertCheckStatus | null) => void
  trigger?: "box" | "text"
}) {
  const [open, setOpen] = useState(false)
  const pick = (next: AlertCheckStatus | null) => {
    setOpen(false)
    onSet(next)
  }
  return (
    <div
      className="relative shrink-0"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false)
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") setOpen(false)
      }}
    >
      {trigger === "box" ? (
        <button
          type="button"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={status ? `${label} — ${ALERT_CHECK_STATUS_LABEL[status]}(바꾸기)` : `${label} 확인`}
          title={status ? ALERT_CHECK_STATUS_LABEL[status] : "확인"}
          disabled={busy}
          onClick={() => setOpen((value) => !value)}
          className={`mt-1 inline-flex h-6 w-6 items-center justify-center rounded-[6px] border transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#084734] disabled:opacity-60 ${
            status ? CHECK_BOX_TONE[status] : "border-[#BDB9B2] bg-white hover:border-[#084734]"
          }`}
        >
          {status ? <CheckStatusIcon status={status} className="h-4 w-4" /> : null}
        </button>
      ) : (
        <button
          type="button"
          aria-haspopup="menu"
          aria-expanded={open}
          disabled={busy}
          onClick={() => setOpen((value) => !value)}
          className="rounded-md px-1.5 py-1 text-[12px] font-semibold text-[#084734] hover:bg-[#ECFDF5] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#084734] disabled:opacity-60"
        >
          {label}
        </button>
      )}
      {open ? (
        <div
          role="menu"
          className={`absolute z-20 mt-1 w-[184px] rounded-lg border border-[#E8E8E4] bg-white p-1 shadow-[0_8px_24px_rgba(0,0,0,0.12)] ${trigger === "box" ? "left-0" : "right-0"}`}
        >
          {ALERT_CHECK_STATUSES.map((option) => (
            <button
              key={option}
              type="button"
              role="menuitemradio"
              aria-checked={status === option}
              onClick={() => pick(option)}
              className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-[13.5px] text-[#31302E] hover:bg-[#F6F5F4] focus-visible:bg-[#F6F5F4] focus-visible:outline-none"
            >
              <span className={`inline-flex h-4 w-4 items-center justify-center rounded-[4px] border ${CHECK_BOX_TONE[option]}`}>
                <CheckStatusIcon status={option} className="h-2.5 w-2.5" />
              </span>
              {ALERT_CHECK_STATUS_LABEL[option]}
            </button>
          ))}
          {status ? (
            <button
              type="button"
              role="menuitem"
              onClick={() => pick(null)}
              className="mt-0.5 w-full rounded-md border-t border-[#F0F0EC] px-2 py-1.5 text-left text-[12px] text-[#615D59] hover:bg-[#F6F5F4] focus-visible:bg-[#F6F5F4] focus-visible:outline-none"
            >
              확인 풀기
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

/**
 * 알림 한 줄(12/5 "더 심플하고 읽기 쉽게") — 두 줄로 끝낸다.
 *   1줄: 고객사 · 달 · 문제 [비교 — 만 단위, 정확한 금액은 마우스]
 *   2줄: (표 보기에서만) 담당 · 확인 상태 · 자세히 — 매니저별 칸에서는 칸 머리가 담당이라 다시 쓰지 않는다.
 * 이유 · 고치는 법 · 두 번째 링크는 "자세히"를 펼쳐야 보인다.
 */
function AlertRow({
  title,
  compare,
  compareExact,
  compareTone,
  manager,
  showManager = false,
  muted,
  action,
  children,
  check,
}: {
  title: string
  compare: string
  compareExact: string
  compareTone: string
  manager: string | null
  showManager?: boolean
  muted?: boolean
  action: ReactNode
  children: ReactNode
  check?: RowCheck
}) {
  const [open, setOpen] = useState(false)
  const checked = check?.state != null
  const dim = muted || checked
  return (
    <li className={`border-t border-[#F0F0EC] first:border-t-0 ${dim ? "bg-[#FAFAF8]" : "bg-white"}`}>
      <div className="flex items-start gap-3.5 px-5 py-4">
        {check ? <CheckMenu status={check.state?.status ?? null} busy={check.busy} label={title} onSet={check.onSet} /> : <InitialCircle manager={manager} />}
        <div className="min-w-0 flex-1">
          <p className={`text-[20px] leading-snug ${checked ? "text-[#615D59]" : "text-[#111110]"}`}>
            <b className={checked ? "font-semibold" : undefined}>{title}</b>{" "}
            <span title={compareExact} className={`whitespace-nowrap tabular-nums ${checked ? "text-[#A39E98]" : compareTone}`}>
              [{compare}]
            </span>
          </p>
          <p className="mt-1 flex flex-wrap items-center gap-x-1.5 text-[17px] text-[#615D59]">
            {showManager ? (
              <span>
                담당 <b className="font-semibold text-[#31302E]">{alertManagerName(manager)}</b>
              </span>
            ) : null}
            {check?.state ? (
              <span>
                {showManager ? "· " : ""}
                <span className={`font-semibold ${CHECK_TEXT_TONE[check.state.status]}`}>{ALERT_CHECK_STATUS_LABEL[check.state.status]}</span>{" "}
                {check.state.checkedBy} {alertCheckedAtLabel(check.state.checkedAt)}
              </span>
            ) : null}
            <button
              type="button"
              aria-expanded={open}
              onClick={() => setOpen((value) => !value)}
              className="font-semibold text-[#615D59] underline-offset-2 hover:text-[#31302E] hover:underline"
            >
              {showManager || check?.state ? "· " : ""}
              {open ? "접기" : "자세히"}
            </button>
          </p>
          {open ? <div className="mt-1.5 flex flex-col gap-1 text-[16px] text-[#615D59]">{children}</div> : null}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1 pt-0.5">{action}</div>
      </div>
    </li>
  )
}

function WeekCard({ item, revSheetBaseUrl, onOpenCockpit, check, showManager }: { item: WeekConfirmAlert; revSheetBaseUrl: string | null; onOpenCockpit: AlertsPanelProps["onOpenCockpit"]; check?: RowCheck; showManager?: boolean }) {
  const token = CONFIDENCE_TOKENS[item.confidence]
  const sheetUrl = item.sheetRow != null ? revSheetRowUrl(revSheetBaseUrl, item.sheetRow) : null
  const meta = productCategoryMeta(item.productCategory)
  const line = weekAlertLine(item)
  return (
    <AlertRow
      title={line.title}
      compare={line.compare}
      compareExact={line.compareExact}
      compareTone={item.overdueWeeks >= 2 ? "text-[#7A520F]" : "text-[#615D59]"}
      manager={item.manager}
      showManager={showManager}
      check={check}
      action={
        sheetUrl ? (
          <a href={sheetUrl} target="_blank" rel="noopener noreferrer" className={LINK} title={formatMoneyExact(item.amount)}>
            시트에서 ✓ ↗
          </a>
        ) : (
          <button type="button" onClick={() => onOpenCockpit(item.rowId, item.month)} className={LINK}>
            콕핏에서 처리 →
          </button>
        )
      }
    >
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px]">
        <span className={`rounded border px-1.5 py-px font-semibold ${token.chipClass}`}>{token.label}</span>
        <span className="rounded border border-[#E8E8E4] px-1.5 py-px">{meta.shortLabel}</span>
      </p>
      <p className="text-[#31302E]">입금됐으면 시트에서 ✓, 안 들어왔으면 다음 주로.</p>
      {sheetUrl ? (
        <button type="button" onClick={() => onOpenCockpit(item.rowId, item.month)} className={`${LINK} w-fit`}>
          콕핏에서 처리 →
        </button>
      ) : null}
    </AlertRow>
  )
}

function CrmCard({ item, revSheetBaseUrl, crmTabUrl, check, showManager }: { item: CrmDiffAlert; revSheetBaseUrl: string | null; crmTabUrl: string | null; check?: RowCheck; showManager?: boolean }) {
  const sheetUrl = item.sheetRow != null ? revSheetRowUrl(revSheetBaseUrl, item.sheetRow) : null
  const tabUrl = revSheetRowUrl(crmTabUrl, item.tabRow)
  const line = crmAlertLine(item)
  const memoLabel = item.memo
    ? `${item.memoState === "resolved" ? `확인 끝 · ${item.memo.status}` : item.memo.status ?? "확인 중"}${item.memo.reporter ? `: ${item.memo.reporter}` : ""}`
    : null
  return (
    <AlertRow
      title={line.title}
      compare={line.compare}
      compareExact={line.compareExact}
      compareTone={item.handled ? "text-[#A39E98]" : "text-[#31302E]"}
      manager={item.manager}
      showManager={showManager}
      muted={item.handled}
      check={check}
      action={
        <>
          {sheetUrl ? (
            <a href={sheetUrl} target="_blank" rel="noopener noreferrer" className={LINK}>
              시트 열기 ↗
            </a>
          ) : tabUrl ? (
            <a href={tabUrl} target="_blank" rel="noopener noreferrer" className={LINK}>
              CRM 점검 탭 ↗
            </a>
          ) : null}
          {memoLabel ? (
            <span
              className={`text-[11px] font-semibold ${item.memoState === "resolved" ? "text-[#084734]" : "text-[#7A520F]"}`}
              title={item.memo?.text ?? undefined}
            >
              {memoLabel}
            </span>
          ) : null}
        </>
      }
    >
      <p className="tabular-nums">
        차이 <b className="text-[#111110]" title={item.diff != null ? formatMoneyExact(item.diff) : undefined}>{signedMoney(item.diff)}</b>
        {item.kind ? ` · ${item.kind}` : ""} · {crmReason(item)}
      </p>
      {item.memo?.text ? <p className="line-clamp-2">메모 — {item.memo.text}</p> : null}
      <p className="text-[#31302E]">
        {item.memoState === "resolved"
          ? "확인 메모로 끝난 줄입니다 — 시트나 CRM을 고치면 다음 갱신 때 사라집니다."
          : "입금 내역을 보고 시트가 틀렸으면 시트 행을, 맞으면 CRM 수금을 고치세요."}
      </p>
      {sheetUrl && tabUrl ? (
        <a href={tabUrl} target="_blank" rel="noopener noreferrer" className={`${LINK} w-fit`}>
          CRM 점검 탭 ↗
        </a>
      ) : null}
    </AlertRow>
  )
}

/** 보기 — 매니저별 칸(E2) · 표(E3). 사람마다 마지막 고른 것을 기억한다(브라우저 저장, 실패해도 기본값). */
type AlertsView = "managers" | "grid"
const VIEW_STORAGE_KEY = "ledger.alerts.view"

function readStoredView(): AlertsView {
  try {
    return window.localStorage.getItem(VIEW_STORAGE_KEY) === "grid" ? "grid" : "managers"
  } catch {
    return "managers"
  }
}

function EntryRow({
  entry,
  revSheetBaseUrl,
  crmTabUrl,
  onOpenCockpit,
  check,
  showManager = false,
}: {
  entry: AlertEntry
  revSheetBaseUrl: string | null
  crmTabUrl: string | null
  onOpenCockpit: AlertsPanelProps["onOpenCockpit"]
  check: RowCheck
  /** 표 보기의 섞인 목록에서만 담당을 쓴다(매니저별 칸은 칸 머리가 담당). */
  showManager?: boolean
}) {
  return entry.kind === "crm" ? (
    <CrmCard item={entry.item} revSheetBaseUrl={revSheetBaseUrl} crmTabUrl={crmTabUrl} check={check} showManager={showManager} />
  ) : (
    <WeekCard item={entry.item} revSheetBaseUrl={revSheetBaseUrl} onOpenCockpit={onOpenCockpit} check={check} showManager={showManager} />
  )
}

function monthHeader(month: string): string {
  return month === ALERT_GRID_UNKNOWN_MONTH ? "달 모름" : alertMonthLabel(month)
}

/** 매니저 확인(체크) 기록 — 서버 표(branch_ledger_alert_checks)에 모두가 같이 본다. 표가 아직 없으면 이 브라우저에만 저장한다. */
const CHECKS_URL = "/api/admin/branch/alerts/checks"
const LOCAL_CHECKS_KEY = "ledger.alerts.checks"

interface ChecksResponse {
  available: boolean
  checks: Array<{ alertKey: string; status: string; fingerprint: string; checkedBy: string; checkedAt: string }>
}

function toCheckMap(rows: ChecksResponse["checks"]): Map<string, AlertCheckState> {
  const map = new Map<string, AlertCheckState>()
  for (const row of rows) {
    if (!map.has(row.alertKey) && isAlertCheckStatus(row.status)) {
      map.set(row.alertKey, { status: row.status, fingerprint: row.fingerprint, checkedBy: row.checkedBy, checkedAt: row.checkedAt })
    }
  }
  return map
}

function readLocalChecks(): Map<string, AlertCheckState> {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(LOCAL_CHECKS_KEY) ?? "[]") as unknown
    if (!Array.isArray(parsed)) return new Map()
    return new Map(
      parsed.filter(
        (entry): entry is [string, AlertCheckState] =>
          Array.isArray(entry) && typeof entry[0] === "string" && !!entry[1] && isAlertCheckStatus((entry[1] as AlertCheckState).status),
      ),
    )
  } catch {
    return new Map()
  }
}

function writeLocalChecks(map: ReadonlyMap<string, AlertCheckState>) {
  try {
    window.localStorage.setItem(LOCAL_CHECKS_KEY, JSON.stringify(Array.from(map.entries())))
  } catch {
    // 저장 못 해도 이번 화면에서는 보인다.
  }
}

function useAlertChecks() {
  const [checks, setChecks] = useState<Map<string, AlertCheckState>>(() => new Map())
  /** null = 아직 모름 · true = 서버 · false = 이 브라우저만 */
  const [shared, setShared] = useState<boolean | null>(null)
  const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set())
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    adminFetchJson<ChecksResponse>(CHECKS_URL, { cache: "no-store" })
      .then((data) => {
        if (!alive) return
        setShared(data.available)
        setChecks(data.available ? toCheckMap(data.checks) : readLocalChecks())
      })
      .catch(() => {
        if (!alive) return
        setShared(false)
        setChecks(readLocalChecks())
        setError("확인 기록을 못 읽어 이 브라우저 기록만 보입니다.")
      })
    return () => {
      alive = false
    }
  }, [])

  const toggle = useCallback(
    async (entries: readonly AlertEntry[], status: AlertCheckStatus | null) => {
      const on = status != null
      if (entries.length === 0) return
      const keys = entries.map(alertCheckKey)
      const before = checks
      const next = new Map(checks)
      const now = new Date().toISOString()
      for (const entry of entries) {
        if (on) next.set(alertCheckKey(entry), { status: status ?? "fixed", fingerprint: alertCheckFingerprint(entry), checkedBy: "나", checkedAt: now })
        else next.delete(alertCheckKey(entry))
      }
      setChecks(next)
      setError(null)
      if (shared === false) {
        writeLocalChecks(next)
        return
      }
      setBusy((current) => new Set([...current, ...keys]))
      try {
        const body = on
          ? { check: entries.map((entry) => ({ alertKey: alertCheckKey(entry), status, fingerprint: alertCheckFingerprint(entry), manager: entry.item.manager })) }
          : { uncheck: keys }
        const data = await adminFetchJson<ChecksResponse>(CHECKS_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        })
        if (data.available) {
          setChecks(toCheckMap(data.checks))
        } else {
          setShared(false)
          writeLocalChecks(next)
        }
      } catch (cause) {
        setChecks(before)
        setError(`확인을 저장하지 못했습니다 — ${cause instanceof Error ? cause.message : "다시 눌러 주세요"}`)
      } finally {
        setBusy((current) => {
          const rest = new Set(current)
          for (const key of keys) rest.delete(key)
          return rest
        })
      }
    },
    [checks, shared],
  )

  return { checks, shared, busy, error, toggle }
}

export function AlertsPanel({
  visibility,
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
  // 이 패널은 SalesLedgerWorkbench 가 ssr:false 로 싣는다 — 첫 렌더부터 브라우저 저장값을 읽어도 하이드레이션이 어긋나지 않는다.
  const [view, setView] = useState<AlertsView>(readStoredView)
  const chooseView = (next: AlertsView) => {
    setView(next)
    try {
      window.localStorage.setItem(VIEW_STORAGE_KEY, next)
    } catch {
      // 저장 못 해도 이번 화면에서는 바뀐다.
    }
  }

  const crmTabUrl = sheetTabUrlWithGid(revSheetBaseUrl, CRM_CHECK_SHEET_TAB_GID)
  const crmItems = crm.loading || crm.error ? [] : crm.items
  const alertChecks = useAlertChecks()
  const checkOf = (entry: AlertEntry) => alertCheckOf(entry, alertChecks.checks)
  const rowCheck = (entry: AlertEntry): RowCheck => {
    const state = checkOf(entry)
    return { state, busy: alertChecks.busy.has(alertCheckKey(entry)), onSet: (status) => void alertChecks.toggle([entry], status) }
  }
  // 확인한 줄은 칸 · 목록 맨 아래로, 열린 수에서 뺀다(확인 중/끝난 CRM 메모와 같은 대접).
  const columns = buildManagerColumns(rowsLoading ? [] : weekItems, crmItems).map((column) => {
    const entries = [...column.entries.filter((entry) => !checkOf(entry)), ...column.entries.filter((entry) => checkOf(entry))]
    const checkedCount = column.entries.length - entries.filter((entry) => !checkOf(entry)).length
    const open = entries.filter((entry) => !checkOf(entry) && !(entry.kind === "crm" && entry.item.handled)).length
    const hqCount = entries.filter((entry) => checkOf(entry)?.status === "hq_requested").length
    return { ...column, entries, open, checkedCount, hqCount }
  })
  const checkedItemKeys = new Set(columns.flatMap((column) => column.entries.filter((entry) => checkOf(entry)).map((entry) => entry.key)))
  const grid = buildAlertGrid(rowsLoading ? [] : weekItems, crmItems)
  const listEntries = columns.flatMap((column) => column.entries)
  const brief = alertsBrief(rowsLoading ? [] : weekItems, crmItems)
  const openTotal = columns.reduce((sum, column) => sum + column.open, 0)
  const baseAtLabel = crmBaseAtLabel(crm.baseAt)
  const readAtLabel = kstClockLabel(readAt)
  const diffMonths = crm.monthTotals.filter((total) => total.diff != null && total.diff !== 0)
  const stillLoading = rowsLoading || crm.loading
  // 매니저는 자기 것만 본다 — 담당 칩이 필요 없고, 한 칸을 화면 폭 전부로 쓴다(줄은 넓은 화면에서 두 줄씩).
  const single = isSingleManagerVisibility(visibility)
  const unmapped = visibility.kind === "managers" && visibility.managers.length === 0
  const viewButton = (id: AlertsView, label: string) => (
    <button
      type="button"
      aria-pressed={view === id}
      onClick={() => chooseView(id)}
      className={`h-[30px] rounded-md px-3 text-[12.5px] transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#084734] ${
        view === id ? "bg-white font-bold text-[#111110] shadow-[0_1px_2px_rgba(0,0,0,0.08)]" : "text-[#615D59] hover:text-[#111110]"
      }`}
    >
      {label}
    </button>
  )

  return (
    <section aria-label="알림 — 금액 불일치 · 주차 확정 필요" className="flex min-w-0 flex-col gap-4">
      {/* 위 요약 — 건수 · 담당별 칩(누르면 그 담당만) · 기준 시각 · 보기 고르기 */}
      <div className="rounded-xl border border-[#E8E8E4] bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          {/* 간략 요약(12/5) — 몇 건인지 한 줄, 가장 급한 것 둘. 자세한 건 아래 줄마다. */}
          <div className="flex min-w-0 flex-col gap-1">
            <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[20px] font-bold text-[#111110]">
              <BellRing className="h-5 w-5 text-[#084734]" aria-hidden />
              <span>
                고칠 것 <span className="tabular-nums text-[#B43E3E]">{stillLoading ? "–" : `${openTotal.toLocaleString("ko-KR")}건`}</span>
              </span>
              {stillLoading ? null : <span className="text-[17px] font-semibold text-[#615D59]">{brief.counts}</span>}
            </p>
            {!stillLoading && (brief.oldest || brief.biggest) ? (
              <p className="flex flex-wrap gap-x-5 gap-y-0.5 pl-[30px] text-[17px] text-[#31302E]">
                {brief.oldest ? (
                  <span>
                    <span className="text-[#615D59]">가장 오래 밀림</span> <b className="font-semibold">{brief.oldest}</b>
                  </span>
                ) : null}
                {brief.biggest ? (
                  <span>
                    <span className="text-[#615D59]">가장 큰 차이</span> <b className="font-semibold">{brief.biggest}</b>
                  </span>
                ) : null}
              </p>
            ) : null}
          </div>
          <span className="flex-1" />
          <p className="flex flex-wrap items-center gap-x-3 text-[12px] text-[#615D59]">
            {baseAtLabel ? <span>CRM 기준 <b className="tabular-nums text-[#31302E]">{baseAtLabel}</b></span> : null}
            {readAtLabel ? <span>시트 기준 <b className="tabular-nums text-[#31302E]">{readAtLabel}</b></span> : null}
          </p>
          <div role="group" aria-label="보기" className="inline-flex rounded-lg bg-[#F0F0EC] p-0.5">
            {viewButton("managers", "매니저별")}
            {viewButton("grid", "표")}
          </div>
        </div>
        {single ? null : (
        <div role="group" aria-label="담당별 건수 — 누르면 그 담당만" className="mt-3 flex flex-wrap items-center gap-1.5">
          {managerCounts.length === 0 ? (
            <span className="text-[12px] text-[#615D59]">{stillLoading ? "건수를 세는 중…" : "열린 알림이 없습니다."}</span>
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
                  title={`${entry.manager} — 금액 불일치 ${entry.crm}건 · 확정 안 됨 ${entry.week}건`}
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
              {visibility.kind === "managers" ? "팀 전체 보기" : "전체 담당자 보기"}
            </button>
          ) : null}
        </div>
        )}
      </div>

      {crm.error ? (
        <p role="alert" className="flex items-start gap-2 rounded-lg border border-[#F2B8B8] bg-[#FCE9E9] px-3 py-2 text-[12px] font-semibold text-[#8F2C2C]">
          <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
          <span>CRM 점검 탭을 못 읽었습니다 — {crm.error}. 금액 불일치는 빠진 채로 보입니다.</span>
        </p>
      ) : null}
      {crm.warnings.length > 0 ? (
        <p className="rounded-lg border border-[#ECD29C] bg-[#FBF1E0] px-3 py-2 text-[12px] text-[#7A520F]">{crm.warnings.join(" ")}</p>
      ) : null}
      {alertChecks.error ? (
        <p role="alert" className="rounded-lg border border-[#F2B8B8] bg-[#FCE9E9] px-3 py-2 text-[12px] font-semibold text-[#8F2C2C]">{alertChecks.error}</p>
      ) : alertChecks.shared === false ? (
        <p className="text-[11.5px] text-[#615D59]">확인 표시는 지금 이 브라우저에만 저장됩니다(서버 저장 준비 전).</p>
      ) : null}
      {stillLoading ? <LoadingLine label={rowsLoading ? "시트 행을 불러오는 중…" : "CRM 점검 탭을 읽는 중…"} /> : null}

      {unmapped ? (
        <EmptyLine>이 계정이 장부 담당과 연결되지 않아 볼 알림이 없습니다 — 관리자에게 담당 연결을 요청하세요.</EmptyLine>
      ) : !stillLoading && listEntries.length === 0 ? (
        <EmptyLine>고칠 것이 없습니다 — 금액이 CRM과 맞고, 끝난 주차는 모두 ✓ 됐어요.</EmptyLine>
      ) : view === "managers" ? (
        /* 시안 E2 — 담당 한 명 = 칸 하나(조례 때 한 사람씩) */
        <div className={`grid grid-cols-1 items-start gap-4 ${single ? "" : "md:grid-cols-2 2xl:grid-cols-3"}`}>
          {columns.map((column) => (
            <section
              key={column.manager}
              aria-label={`${column.manager} 알림`}
              className="flex min-w-0 flex-col overflow-hidden rounded-xl border border-[#E8E8E4] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.04)]"
            >
              <header className="flex items-center gap-2.5 border-b border-[#F0F0EC] px-3.5 py-3">
                <InitialCircle manager={column.raw} />
                <h3 className="text-[19px] font-bold text-[#111110]">{column.manager}</h3>
                <span className="ml-auto text-[12px] tabular-nums text-[#615D59]">
                  <b className={column.checkedCount === column.entries.length ? "text-[#084734]" : "text-[#111110]"}>{column.checkedCount}</b>/{column.entries.length} 확인
                </span>
                {column.hqCount > 0 ? <span className="text-[12px] font-semibold text-[#7A520F]">본사 대기 {column.hqCount}</span> : null}
                {column.checkedCount < column.entries.length ? (
                  <CheckMenu
                    trigger="text"
                    status={null}
                    busy={false}
                    label="모두 처리"
                    onSet={(status) => void alertChecks.toggle(column.entries.filter((entry) => !checkOf(entry)), status)}
                  />
                ) : null}
              </header>
              <ul className={single ? "xl:grid xl:grid-cols-2 xl:[&>li:nth-child(2)]:border-t-0 xl:[&>li:nth-child(even)]:border-l xl:[&>li:nth-child(even)]:border-l-[#F0F0EC]" : undefined}>
                {column.entries.map((entry) => (
                  <EntryRow key={entry.key} entry={entry} revSheetBaseUrl={revSheetBaseUrl} crmTabUrl={crmTabUrl} onOpenCockpit={onOpenCockpit} check={rowCheck(entry)} />
                ))}
              </ul>
            </section>
          ))}
        </div>
      ) : (
        /* 시안 E3 — 알림 있는 고객사 × 달, 안 맞는 칸 표시 + 오른쪽 목록 */
        <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_480px]">
          <section aria-label="알림 표" className="min-w-0 overflow-hidden rounded-xl border border-[#E8E8E4] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-[18px] tabular-nums">
                <thead>
                  <tr className="bg-[#FAFAF8] text-[15px] text-[#615D59]">
                    <th scope="col" className="sticky left-0 bg-[#FAFAF8] px-4 py-3 text-left font-semibold">고객사</th>
                    <th scope="col" className="px-3 py-3 text-left font-semibold">담당</th>
                    {grid.months.map((month) => (
                      <th key={month} scope="col" className="px-3 py-3 text-right font-semibold">{monthHeader(month)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {grid.rows.map((row) => {
                    const rowUrl = row.sheetRow != null ? revSheetRowUrl(revSheetBaseUrl, row.sheetRow) : null
                    return (
                      <tr key={row.key} className="border-t border-[#F0F0EC]">
                        <th scope="row" className="sticky left-0 bg-white px-4 py-3 text-left font-bold text-[#111110]">
                          {rowUrl ? (
                            <a href={rowUrl} target="_blank" rel="noopener noreferrer" className="hover:underline">{row.customer}</a>
                          ) : row.customer}
                        </th>
                        <td className="px-3 py-3 text-[#31302E]">{row.manager}</td>
                        {grid.months.map((month) => {
                          const marks = row.cells[month] ?? []
                          if (marks.length === 0) return <td key={month} className="px-3 py-3 text-right text-[#A39E98]">—</td>
                          const isDone = (mark: (typeof marks)[number]) => mark.handled || checkedItemKeys.has(mark.key)
                          const crmOpen = marks.some((mark) => mark.kind === "crm" && !isDone(mark))
                          const late = marks.some((mark) => mark.late && !isDone(mark))
                          const tone = crmOpen || late
                            ? "bg-[#FCE9E9] text-[#8F2C2C] shadow-[inset_0_0_0_1px_#F2B8B8]"
                            : marks.every(isDone)
                              ? "bg-[#FAFAF8] text-[#615D59]"
                              : "bg-[#FBF1E0] text-[#7A520F] shadow-[inset_0_0_0_1px_#ECD29C]"
                          return (
                            <td key={month} className={`px-3 py-3 text-right font-semibold ${tone}`} title={marks.map((mark) => mark.hint).join("\n")}>
                              {marks.map((mark) => (
                                <span key={mark.key} className="block whitespace-nowrap">
                                  {mark.text} <span aria-label={mark.kind === "crm" ? "금액 불일치" : "확정 안 됨"}>{mark.kind === "crm" ? "●" : "◐"}</span>
                                </span>
                              ))}
                            </td>
                          )
                        })}
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            <p className="flex flex-wrap gap-x-5 gap-y-1 border-t border-[#F0F0EC] px-4 py-3 text-[15px] text-[#615D59]">
              <span><span className="text-[#B43E3E]">●</span> 금액 불일치(칸 = 매출시트 금액, 마우스를 올리면 CRM과 비교)</span>
              <span><span className="text-[#A8741A]">◐</span> 확정 안 됨(✓ 없음) — 2주 넘으면 빨강</span>
            </p>
          </section>
          <aside aria-label="고칠 것 목록" className="min-w-0 overflow-hidden rounded-xl border border-[#E8E8E4] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
            <h3 className="border-b border-[#F0F0EC] px-5 py-3.5 text-[19px] font-bold text-[#111110]">
              고칠 것 <span className="tabular-nums text-[#B43E3E]">{openTotal.toLocaleString("ko-KR")}</span>
            </h3>
            <ul>
              {listEntries.map((entry) => (
                <EntryRow key={entry.key} entry={entry} revSheetBaseUrl={revSheetBaseUrl} crmTabUrl={crmTabUrl} onOpenCockpit={onOpenCockpit} check={rowCheck(entry)} showManager />
              ))}
            </ul>
          </aside>
        </div>
      )}

      {!crm.loading && !crm.error && crm.monthTotals.length > 0 ? (
        <details className="rounded-xl border border-[#E8E8E4] bg-white px-4 py-3 text-[12px] text-[#615D59]">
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
  )
}
