"use client"

// 콕핏(렌즈 "cockpit") — 내 일 처리(Cockpit1 시안, 2026-12-04 사용자 승인). 탭 세 개 + 오른쪽 요약.
//  1. 이번 주 확인: 이번 주(KST) 확정 안 된 금액 + 지난 주에서 넘어온 것. [들어옴 · 확정] · [다음 주로] · [금액 고치기].
//  2. 다른 달 고치기: 회계연도 달 칩 → 그 달 금액이 있는 내 딜 → 기존 콕핏 편집기(CockpitEditor)를 줄 아래에 연다.
//  3. 내 기록: 내 범위의 초안 · 적용 항목(최신순), 이번 주 / 이번 달 / 전체 / 체크 대기만.
// "무조건 매출시트가 우선" — 여기서 옮기거나 고친 것은 전부 기존 칸 저장 · 편집기 저장(체크 큐 초안 → 적용)을 지난다.
// 저장 로직은 부모(SalesLedgerWorkbench)의 onCommitCell · saveDraft 그대로이고, 이 파일은 화면과 처리 기록만 가진다.
// 처리 뒤에는 늘 확인 링크 두 개 — "체크 큐에서 보기"(큐 레일) · "시트에서 확인 ↗"(매출시트 그 행).

import { useMemo, useState, type ReactNode } from "react"
import { Loader2, Plus } from "lucide-react"
import { CONFIDENCE_TOKENS } from "@/lib/branch/confidence-tokens"
import { revSheetRowUrl } from "@/lib/branch/rev-sheet-link"
import { SHEET_WRITE_MESSAGES } from "@/lib/branch/sheet-writeback/messages"
import {
  COCKPIT_LOG_STATUS_LABELS,
  cockpitLogCounts,
  cockpitLogMonthSum,
  cockpitWeekLabel,
  filterCockpitLog,
  kstDateOf,
  rowConfidenceTone,
  type CockpitLogFilter,
  type CockpitLogItem,
  type CockpitLogStatus,
  type CockpitTouchedCell,
  type CockpitWeekItem,
  type CockpitWeekTodo,
} from "./cockpit-logic"
import {
  ConfidenceStackBar,
  formatMoney,
  formatMonthLabel,
  productCategoryMeta,
  rowProductCategory,
  type LedgerRevenueRow,
} from "./shared"
import { rowMonthBucket } from "./workbench-shared"

export type CockpitTab = "week" | "month" | "log"

/** 이번 주 확인에서 처리한 한 건 — 되돌리기 · 확인 링크가 쓴다. */
export interface CockpitActionRecord {
  id: string
  kind: "confirm" | "defer" | "fix"
  item: CockpitWeekItem
  /** "확정" · "12월 W2로 옮김" · "금액 고침" */
  label: string
  /** 처리 전 칸 모습(되돌리기 계획, cockpit-logic.planCockpitUndo). */
  touched: CockpitTouchedCell[]
  /** 되돌릴 수 있나 — 금액 고치기가 이미 있던 대기 초안에 합쳐졌으면 체크 큐에서 고친다(false). */
  undoable: boolean
  /** 확인 링크용 시트 행(옮긴 곳이 다른 달이어도 같은 딜 행이다). */
  sheetRow: number | null
}

/** 편집기(CockpitEditor) 저장 결과 — 부모가 저장 함수를 감싸 알려 준다(저장 로직은 그대로). */
export interface CockpitLastSave {
  nonce: number
  rowId: string | null
  month: string
  sheetRow: number | null
  persisted: boolean
  /** 이미 있던 대기 초안을 고쳤다(새 초안이 아니다). */
  deduped: boolean
}

/** 보드 "콕핏에서 처리 →" — 그 딜 · 그 달을 다른 달 고치기 탭에서 연다. */
export interface CockpitFocus {
  nonce: number
  rowId: string
  month: string
}

type EditorTarget =
  | { kind: "new" }
  | { kind: "deal"; place: "week"; rowId: string; month: string; itemKey: string }
  | { kind: "deal"; place: "month"; rowId: string; month: string }

interface CockpitWorkspaceProps {
  today: string
  /** 범위 · 검색 필터가 반영된 행(내 담당이 기본). */
  rows: LedgerRevenueRow[]
  monthOptions: Array<{ value: string; label: string; current: boolean }>
  weekTodo: CockpitWeekTodo
  logItems: CockpitLogItem[]
  openDraftCount: number
  /** '2. 매출' 탭 URL — 없으면 시트 링크를 숨긴다. */
  revSheetBaseUrl: string | null
  aside: {
    monthLabel: string
    goal: number | null
    goalNote: string | null
    confirmed: number
    high: number
    expected: number
    total: number
    loading: boolean
  }
  /** 기존 콕핏 편집기(부모가 draftForm · 저장 함수를 묶어 둔 요소). */
  editor: ReactNode
  lastSave: CockpitLastSave | null
  focus: CockpitFocus | null
  onOpenEditor: (row: LedgerRevenueRow, month: string) => void
  onNewDeal: () => void
  onConfirm: (item: CockpitWeekItem) => Promise<CockpitActionRecord | null>
  onDefer: (item: CockpitWeekItem) => Promise<CockpitActionRecord | null>
  onUndo: (record: CockpitActionRecord) => Promise<boolean>
  onOpenQueue: () => void
  onShowInLedger: (customer: string, month: string) => void
  onOpenBoard: () => void
  /** 오른쪽 체크 큐 레일이 열려 폭이 좁다 — 요약을 아래로 내린다. */
  narrow?: boolean
  /** 바로 저장(T-D1) 켜짐 — 칸 · 편집기 저장이 체크 큐를 거치지 않고 시트 '2. 매출'에 바로 쓴다. 문구 · 확인 링크가 바뀐다. */
  directSave?: boolean
}

const LOG_FILTERS: Array<{ id: CockpitLogFilter; label: string }> = [
  { id: "week", label: "이번 주" },
  { id: "month", label: "이번 달" },
  { id: "all", label: "전체" },
  { id: "queued", label: "체크 대기만" },
]

const LOG_STATUS_CLASS: Record<CockpitLogStatus, string> = {
  queued: "bg-[#F0F0EC] text-[#31302E]",
  applied: "bg-[#ECFDF5] text-[#084734]",
  reversed: "bg-[#F6F5F4] text-[#615D59]",
  cancelled: "bg-[#F6F5F4] text-[#A39E98]",
}

const PRIMARY_BUTTON =
  "inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-[#084734] px-3.5 text-[13px] font-bold text-white transition hover:bg-[#065c41] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#084734] disabled:cursor-not-allowed disabled:opacity-45"
const SECONDARY_BUTTON =
  "inline-flex h-9 shrink-0 items-center justify-center rounded-lg border border-[#E8E8E4] bg-white px-3 text-[13px] text-[#31302E] transition hover:bg-[#F6F5F4] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#084734] disabled:cursor-not-allowed disabled:opacity-45"
const LINK_BUTTON =
  "whitespace-nowrap text-[12px] font-semibold text-[#084734] underline underline-offset-2 transition hover:text-[#065c41] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#084734]"
const CHIP = "h-[30px] rounded-full px-3 text-[12.5px] transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#084734]"
const CHIP_ON = "bg-[#111110] font-bold text-white"
const CHIP_OFF = "border border-[#E8E8E4] bg-white text-[#31302E] hover:bg-[#F6F5F4]"

/** 처리 뒤 확인 링크 — 체크 큐(레일) · 매출시트 그 행. */
export function CockpitVerifyLinks({
  onOpenQueue,
  sheetUrl,
  prefix,
  direct = false,
}: {
  onOpenQueue: () => void
  sheetUrl: string | null
  prefix?: ReactNode
  /** 바로 저장 — 체크 큐를 거치지 않으니 큐 링크 없이 시트 링크만. */
  direct?: boolean
}) {
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {prefix}
      {direct ? null : (
        <button type="button" onClick={onOpenQueue} className={LINK_BUTTON}>
          체크 큐에서 보기
        </button>
      )}
      {sheetUrl ? (
        <a href={sheetUrl} target="_blank" rel="noopener noreferrer" className={LINK_BUTTON}>
          시트에서 확인 ↗
        </a>
      ) : null}
    </span>
  )
}

function formatLogWhen(at: string): string {
  const date = kstDateOf(at)
  if (!date) return "—"
  const time = new Date(Date.parse(at) + 9 * 60 * 60 * 1000)
  const hh = String(time.getUTCHours()).padStart(2, "0")
  const mm = String(time.getUTCMinutes()).padStart(2, "0")
  return `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))} ${hh}:${mm}`
}

export function CockpitWorkspace({
  today,
  rows,
  monthOptions,
  weekTodo,
  logItems,
  openDraftCount,
  revSheetBaseUrl,
  aside,
  editor,
  lastSave,
  focus,
  onOpenEditor,
  onNewDeal,
  onConfirm,
  onDefer,
  onUndo,
  onOpenQueue,
  onShowInLedger,
  onOpenBoard,
  narrow = false,
  directSave = false,
}: CockpitWorkspaceProps) {
  const todayMonth = today.slice(0, 7)
  const [tab, setTab] = useState<CockpitTab>("week")
  const [fixMonth, setFixMonth] = useState(() =>
    monthOptions.some((option) => option.value === todayMonth) ? todayMonth : monthOptions[0]?.value ?? todayMonth,
  )
  const [logFilter, setLogFilter] = useState<CockpitLogFilter>("month")
  const [editorTarget, setEditorTarget] = useState<EditorTarget | null>(null)
  const [records, setRecords] = useState<CockpitActionRecord[]>([])
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [undoNotice, setUndoNotice] = useState<{ id: string; ok: boolean } | null>(null)
  // 편집기 저장 뒤 확인 링크 — 다른 달 고치기 · 새 딜(이번 주 금액 고치기는 처리 기록으로 간다).
  const [savedLink, setSavedLink] = useState<{ place: "month" | "new"; rowId: string | null; month: string; sheetRow: number | null } | null>(null)

  // 편집기 저장 결과가 새로 오면(렌더 중 상태 조정 — CockpitEditor 피드백 초기화와 같은 패턴) 처리 기록 · 확인 링크로 옮긴다.
  const [handledSaveNonce, setHandledSaveNonce] = useState<number | null>(lastSave?.nonce ?? null)
  if (lastSave && lastSave.nonce !== handledSaveNonce) {
    setHandledSaveNonce(lastSave.nonce)
    if (lastSave.persisted && editorTarget) {
      if (editorTarget.kind === "deal" && editorTarget.place === "week") {
        const item = weekTodo.items.find((candidate) => candidate.key === editorTarget.itemKey)
        if (item) {
          setRecords((current) => [
            {
              id: `fix-${lastSave.nonce}`,
              kind: "fix",
              item,
              label: "금액 고침",
              touched: [{ month: lastSave.month, week: item.week, prevAmount: item.amount, prevConfidence: item.confidence, hadPending: lastSave.deduped || directSave }],
              undoable: !lastSave.deduped,
              sheetRow: item.sheetRow,
            },
            ...current.filter((record) => record.item.key !== item.key),
          ])
        }
        setEditorTarget(null)
      } else {
        setSavedLink({
          place: editorTarget.kind === "new" ? "new" : "month",
          rowId: lastSave.rowId,
          month: lastSave.month,
          sheetRow: lastSave.sheetRow,
        })
        setEditorTarget(null)
      }
    }
  }
  // 보드 "콕핏에서 처리 →" — 다른 달 고치기 탭에서 그 딜 · 그 달 편집기를 연다(편집기 내용은 부모가 이미 채웠다).
  const [handledFocusNonce, setHandledFocusNonce] = useState<number | null>(null)
  if (focus && focus.nonce !== handledFocusNonce) {
    setHandledFocusNonce(focus.nonce)
    setTab("month")
    setFixMonth(focus.month)
    setSavedLink(null)
    setEditorTarget({ kind: "deal", place: "month", rowId: focus.rowId, month: focus.month })
  }

  const activeRecords = records
  const recordKeys = useMemo(() => new Set(activeRecords.map((record) => record.item.key)), [activeRecords])
  const todo = useMemo(
    () => weekTodo.items.filter((item) => !item.queued && !recordKeys.has(item.key)),
    [weekTodo.items, recordKeys],
  )
  // 이번 주 처리한 것 — 이 화면에서 처리한 것(되돌리기 가능) + 이미 체크 큐에 올라 있던 것(링크만).
  const queuedElsewhere = useMemo(
    () => weekTodo.items.filter((item) => item.queued && !recordKeys.has(item.key)),
    [weekTodo.items, recordKeys],
  )
  const rowById = useMemo(() => new Map(rows.map((row) => [row.id, row])), [rows])
  const showOwners = useMemo(() => new Set(rows.map((row) => row.manager ?? "")).size > 1, [rows])

  const monthRows = useMemo(() => {
    return rows
      .map((row) => {
        const bucket = rowMonthBucket(row, fixMonth, today)
        return { row, bucket, tone: rowConfidenceTone(bucket.total, bucket.confirmed, bucket.high) }
      })
      .filter(({ bucket }) => bucket.total !== 0)
      .sort((a, b) => b.bucket.total - a.bucket.total || a.row.customer.localeCompare(b.row.customer, "ko"))
  }, [rows, fixMonth, today])

  const filteredLog = useMemo(() => filterCockpitLog(logItems, logFilter, today), [logItems, logFilter, today])
  const logCounts = useMemo(() => cockpitLogCounts(logItems, today), [logItems, today])
  const logMonthSum = useMemo(() => cockpitLogMonthSum(logItems, today), [logItems, today])

  const runAction = async (item: CockpitWeekItem, action: (item: CockpitWeekItem) => Promise<CockpitActionRecord | null>) => {
    if (busyKey) return
    setBusyKey(item.key)
    try {
      const record = await action(item)
      if (record) setRecords((current) => [record, ...current.filter((existing) => existing.item.key !== item.key)])
    } finally {
      setBusyKey(null)
    }
  }

  const runUndo = async (record: CockpitActionRecord) => {
    if (busyKey) return
    setBusyKey(record.id)
    try {
      const ok = await onUndo(record)
      setUndoNotice({ id: record.id, ok })
      if (ok) setRecords((current) => current.filter((existing) => existing.id !== record.id))
    } finally {
      setBusyKey(null)
    }
  }

  const openWeekEditor = (item: CockpitWeekItem) => {
    const row = rowById.get(item.rowId)
    if (!row) return
    if (editorTarget?.kind === "deal" && editorTarget.place === "week" && editorTarget.itemKey === item.key) {
      setEditorTarget(null)
      return
    }
    setSavedLink(null)
    setEditorTarget({ kind: "deal", place: "week", rowId: item.rowId, month: item.month, itemKey: item.key })
    onOpenEditor(row, item.month)
  }

  const openMonthEditor = (row: LedgerRevenueRow) => {
    if (editorTarget?.kind === "deal" && editorTarget.place === "month" && editorTarget.rowId === row.id && editorTarget.month === fixMonth) {
      setEditorTarget(null)
      return
    }
    setSavedLink(null)
    setEditorTarget({ kind: "deal", place: "month", rowId: row.id, month: fixMonth })
    onOpenEditor(row, fixMonth)
  }

  const startNewDeal = () => {
    setSavedLink(null)
    setEditorTarget({ kind: "new" })
    onNewDeal()
  }

  const tabs: Array<{ id: CockpitTab; label: string; count: number | null }> = [
    { id: "week", label: "이번 주 확인", count: todo.length },
    { id: "month", label: "다른 달 고치기", count: null },
    { id: "log", label: "내 기록", count: logItems.length },
  ]

  const editorBlock = (
    <div className="rounded-xl border border-[#E8E8E4] bg-[#FAFAF8] p-2">
      {editor}
    </div>
  )

  const goalPct = aside.goal != null && aside.goal > 0 ? Math.round((aside.confirmed / aside.goal) * 100) : null

  return (
    <div className={`grid grid-cols-1 gap-5 ${narrow ? "" : "xl:grid-cols-[minmax(0,1.7fr)_minmax(300px,1fr)] xl:items-start"}`}>
      <section aria-label="콕핏" className="flex min-w-0 flex-col rounded-xl border border-[#E8E8E4] bg-white">
        <div className="flex flex-wrap items-end gap-1 border-b border-[#F0F0EC] px-4 pt-3.5">
          <div role="tablist" aria-label="콕핏 할 일" className="flex flex-wrap gap-1">
            {tabs.map((item) => {
              const active = tab === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  id={`cockpit-tab-${item.id}`}
                  aria-selected={active}
                  aria-controls={`cockpit-panel-${item.id}`}
                  onClick={() => setTab(item.id)}
                  className={`h-10 px-3.5 text-[14px] transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#084734] ${
                    active ? "font-bold text-[#111110] shadow-[inset_0_-2px_0_#111110]" : "text-[#615D59] hover:text-[#111110]"
                  }`}
                >
                  {item.label}
                  {item.count != null ? (
                    <span className={`ml-1.5 text-[12px] font-bold tabular-nums ${active ? "text-[#084734]" : "text-[#A39E98]"}`}>{item.count}</span>
                  ) : null}
                </button>
              )
            })}
          </div>
          <span className="flex-1" />
          <button type="button" onClick={startNewDeal} className={`${SECONDARY_BUTTON} mb-2 h-8 gap-1 text-[12.5px]`}>
            <Plus className="h-3.5 w-3.5" aria-hidden />
            새 딜
          </button>
        </div>

        {editorTarget?.kind === "new" ? <div className="px-4 pt-3">{editorBlock}</div> : null}
        {savedLink?.place === "new" ? (
          <p role="status" className="mx-4 mt-3 rounded-lg border border-[#084734]/15 bg-[#F2FAF6] px-3 py-2 text-[12px] text-[#084734]">
            <CockpitVerifyLinks
              direct={directSave}
              onOpenQueue={onOpenQueue}
              sheetUrl={revSheetRowUrl(revSheetBaseUrl, null)}
              prefix={<span className="font-bold">{directSave ? "새 딜을 시트에 저장했습니다 —" : "새 딜을 체크 큐에 넣었습니다 —"}</span>}
            />
          </p>
        ) : null}

        {tab === "week" ? (
          <div role="tabpanel" id="cockpit-panel-week" aria-labelledby="cockpit-tab-week" className="flex min-h-0 flex-col">
            <p className="px-5 pt-3 text-[12.5px] text-[#615D59]">
              {cockpitWeekLabel(weekTodo.month, weekTodo.week)} — {directSave ? "들어왔으면 시트에서 ✓ 확정" : "들어왔으면 확정"}, 아니면 다음 주로. 이것만 끝내면 이번 주 장부는 끝.
            </p>
            <ul className="px-3 py-1" aria-label="이번 주 확인할 딜">
              {todo.map((item) => {
                const token = CONFIDENCE_TOKENS[item.confidence]
                const meta = productCategoryMeta(item.productCategory)
                const busy = busyKey === item.key
                const editing = editorTarget?.kind === "deal" && editorTarget.place === "week" && editorTarget.itemKey === item.key
                const shownAmount = item.pending ? item.pending.amount : item.amount
                return (
                  <li key={item.key} className="border-b border-[#F0F0EC]">
                    <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2 px-2.5 py-3">
                      <div className="flex min-w-[200px] flex-1 flex-col gap-0.5">
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="text-[14.5px] font-bold text-[#111110]">{item.customer}</span>
                          <span className="rounded border border-[#E8E8E4] px-1.5 text-[11px] text-[#615D59]">{meta.shortLabel}</span>
                          {item.carried ? <span className="text-[11px] font-bold text-[#7A520F]">지난 주에서 넘어옴</span> : null}
                          {showOwners && item.manager ? <span className="text-[11px] text-[#88847E]">{item.manager}</span> : null}
                        </span>
                        <span className="text-[12px] text-[#615D59]">
                          {item.when} · 지금 <span className={`font-bold ${token.textClass}`}>{token.label}</span>
                          {item.pending ? <> · 체크 대기 초안 있음</> : null}
                          {item.memo ? <> · {item.memo}</> : null}
                        </span>
                        {item.lockReason ? <span className="text-[11.5px] text-[#A8741A]">{item.lockReason}</span> : null}
                      </div>
                      <span className={`min-w-[90px] text-right text-[17px] font-bold tabular-nums ${token.textClass}`}>{formatMoney(shownAmount)}</span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {directSave ? (
                          // 바로 저장(T-D1)에서는 앱이 확정(빨강)을 쓰지 않는다(사용자 결정 1) — 서버가 confirm_in_sheet 로 거절한다.
                          // 들어온 돈은 시트에서 ✓ 로 확정하므로 그 행으로 보낸다. 시트 주소가 없으면 까닭을 단 꺼진 버튼.
                          revSheetBaseUrl ? (
                            <a
                              href={revSheetRowUrl(revSheetBaseUrl, item.sheetRow) ?? undefined}
                              target="_blank"
                              rel="noopener noreferrer"
                              title={SHEET_WRITE_MESSAGES.confirm_in_sheet}
                              data-cockpit-confirm-in-sheet=""
                              className={PRIMARY_BUTTON}
                            >
                              시트에서 ✓ 확정 ↗
                            </a>
                          ) : (
                            <button type="button" disabled title={SHEET_WRITE_MESSAGES.confirm_in_sheet} className={PRIMARY_BUTTON}>
                              시트에서 ✓ 확정
                            </button>
                          )
                        ) : (
                          <button
                            type="button"
                            disabled={Boolean(busyKey) || Boolean(item.lockReason)}
                            onClick={() => void runAction(item, onConfirm)}
                            className={PRIMARY_BUTTON}
                          >
                            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : null}
                            들어옴 · 확정
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={Boolean(busyKey) || Boolean(item.lockReason)}
                          onClick={() => void runAction(item, onDefer)}
                          className={SECONDARY_BUTTON}
                        >
                          다음 주로
                        </button>
                        <button
                          type="button"
                          aria-expanded={editing}
                          onClick={() => openWeekEditor(item)}
                          className="h-9 px-2 text-[12.5px] text-[#615D59] underline underline-offset-2 transition hover:text-[#111110]"
                        >
                          {editing ? "접기" : "금액 고치기"}
                        </button>
                      </div>
                    </div>
                    {editing ? <div className="px-2.5 pb-3">{editorBlock}</div> : null}
                  </li>
                )
              })}
            </ul>
            {todo.length === 0 ? (
              <p className="px-5 py-10 text-center text-[14px] font-bold text-[#084734]">이번 주 확인할 딜을 모두 끝냈습니다</p>
            ) : null}

            {activeRecords.length > 0 || queuedElsewhere.length > 0 ? (
              <div className="border-t border-[#F0F0EC] px-3 pb-2 pt-3">
                <p className="px-2.5 text-[12.5px] font-bold text-[#31302E]">이번 주 처리한 것</p>
                <ul aria-label="이번 주 처리한 것">
                  {activeRecords.map((record) => (
                    <li key={record.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-[#F6F5F4] px-2.5 py-2.5 last:border-b-0">
                      <span className="min-w-[180px] flex-1">
                        <span className="text-[13.5px] font-bold text-[#111110]">{record.item.customer}</span>
                        <span className="ml-2 text-[12px] text-[#615D59]">
                          {cockpitWeekLabel(record.item.month, record.item.week)} {formatMoney(record.item.amount)} · {record.label}
                        </span>
                      </span>
                      <span className="rounded-full bg-[#F0F0EC] px-2 py-0.5 text-[11.5px] font-bold text-[#31302E]">체크 대기</span>
                      <CockpitVerifyLinks direct={directSave} onOpenQueue={onOpenQueue} sheetUrl={revSheetRowUrl(revSheetBaseUrl, record.sheetRow)} />
                      {record.undoable ? (
                        <button
                          type="button"
                          disabled={Boolean(busyKey)}
                          onClick={() => void runUndo(record)}
                          className="text-[12px] font-semibold text-[#615D59] underline underline-offset-2 transition hover:text-[#111110] disabled:opacity-45"
                        >
                          {busyKey === record.id ? "되돌리는 중…" : "되돌리기"}
                        </button>
                      ) : (
                        <span className="text-[11.5px] text-[#88847E]">있던 초안에 합쳐짐 — 큐에서 고친다</span>
                      )}
                    </li>
                  ))}
                  {queuedElsewhere.map((item) => (
                    <li key={item.key} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-[#F6F5F4] px-2.5 py-2.5 last:border-b-0">
                      <span className="min-w-[180px] flex-1">
                        <span className="text-[13.5px] font-bold text-[#111110]">{item.customer}</span>
                        <span className="ml-2 text-[12px] text-[#615D59]">
                          {cockpitWeekLabel(item.month, item.week)} {formatMoney(item.amount)} ·{" "}
                          {item.pending && item.pending.amount <= 0 ? "옮김" : "확정"}
                        </span>
                      </span>
                      <span className="rounded-full bg-[#F0F0EC] px-2 py-0.5 text-[11.5px] font-bold text-[#31302E]">체크 대기</span>
                      <CockpitVerifyLinks onOpenQueue={onOpenQueue} sheetUrl={revSheetRowUrl(revSheetBaseUrl, item.sheetRow)} />
                    </li>
                  ))}
                </ul>
                {undoNotice ? (
                  <p role="status" className={`px-2.5 pt-1 text-[12px] ${undoNotice.ok ? "text-[#084734]" : "text-[#B43E3E]"}`}>
                    {undoNotice.ok ? "되돌렸습니다 — 이번 주 확인 목록으로 돌아갔습니다." : (directSave ? "되돌리지 못했습니다 — 시트에서 그 칸을 확인하세요." : "되돌리지 못했습니다 — 체크 큐에서 그 초안 상태를 확인하세요.")}
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}

        {tab === "month" ? (
          <div role="tabpanel" id="cockpit-panel-month" aria-labelledby="cockpit-tab-month" className="flex min-h-0 flex-col">
            <div className="flex flex-wrap items-center gap-2 px-5 pb-2 pt-3">
              <span className="mr-1 text-[12.5px] text-[#615D59]">고칠 달</span>
              {monthOptions.map((option) => {
                const active = option.value === fixMonth
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setFixMonth(option.value)
                      if (editorTarget?.kind === "deal" && editorTarget.place === "month") setEditorTarget(null)
                      setSavedLink(null)
                    }}
                    className={`${CHIP} ${active ? CHIP_ON : CHIP_OFF}`}
                  >
                    {Number(option.value.slice(5, 7))}월{option.value === todayMonth ? " (이번 달)" : ""}
                  </button>
                )
              })}
            </div>
            <p className="px-5 pb-2 text-[12px] text-[#615D59]">
              {fixMonth < todayMonth
                ? "지난 달 정정 — 시트(12/1) 값을 장부에서 대체한다. 적용하면 그 달 합계가 바뀐다."
                : fixMonth > todayMonth
                  ? "미리 넣은 달 — 주가 다가오면 이번 주 확인에 올라온다."
                  : "이번 달 — 이번 주 금액은 [이번 주 확인]에서 확정 · 다음 주로 처리하면 빠르다."}
            </p>
            <ul className="px-3 pb-2" aria-label={`${formatMonthLabel(fixMonth)} 내 딜`}>
              {monthRows.map(({ row, bucket, tone }) => {
                const token = CONFIDENCE_TOKENS[tone]
                const open = editorTarget?.kind === "deal" && editorTarget.place === "month" && editorTarget.rowId === row.id && editorTarget.month === fixMonth
                const saved = savedLink?.place === "month" && savedLink.rowId === row.id && savedLink.month === fixMonth
                const metaParts = [
                  row.status || null,
                  productCategoryMeta(rowProductCategory(row)).shortLabel,
                  row.sheetRow != null ? `시트 ${row.sheetRow}행` : "새 행",
                  showOwners && row.manager ? row.manager : null,
                ].filter(Boolean)
                return (
                  <li key={row.id} className="border-b border-[#F0F0EC]">
                    <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2 px-2.5 py-3">
                      <span className="flex min-w-[200px] flex-1 flex-col gap-0.5">
                        <b className="text-[14px] text-[#111110]">{row.customer}</b>
                        <span className="text-[12px] text-[#615D59]">{metaParts.join(" · ")}</span>
                      </span>
                      <span className={`text-[16px] font-bold tabular-nums ${bucket.total > 0 ? token.textClass : "text-[#31302E]"}`}>
                        {formatMoney(bucket.total)}
                        {bucket.total > 0 ? <span className="ml-1.5 text-[11px]">{token.label}</span> : <span className="ml-1.5 text-[11px]">환불</span>}
                      </span>
                      <button type="button" aria-expanded={open} onClick={() => openMonthEditor(row)} className={`${SECONDARY_BUTTON} h-[34px] text-[12.5px]`}>
                        {open ? "접기" : fixMonth < todayMonth ? "정정하기" : "고치기"}
                      </button>
                    </div>
                    {saved && savedLink ? (
                      <p role="status" className="mx-2.5 mb-3 rounded-lg border border-[#084734]/15 bg-[#F2FAF6] px-3 py-2 text-[12px] text-[#084734]">
                        <CockpitVerifyLinks
                          direct={directSave}
                          onOpenQueue={onOpenQueue}
                          sheetUrl={revSheetRowUrl(revSheetBaseUrl, savedLink.sheetRow)}
                          prefix={<span className="font-bold">{directSave ? "시트에 저장했습니다 —" : "체크 큐에 넣었습니다 —"}</span>}
                        />
                      </p>
                    ) : null}
                    {open ? <div className="px-2.5 pb-3">{editorBlock}</div> : null}
                  </li>
                )
              })}
            </ul>
            {monthRows.length === 0 ? (
              <p className="px-5 py-10 text-center text-[13px] text-[#615D59]">{formatMonthLabel(fixMonth)}에 금액이 있는 내 딜이 없습니다 — [+ 새 딜]로 넣을 수 있다.</p>
            ) : null}
          </div>
        ) : null}

        {tab === "log" ? (
          <div role="tabpanel" id="cockpit-panel-log" aria-labelledby="cockpit-tab-log" className="flex min-h-0 flex-col">
            <div className="flex flex-wrap items-center gap-2 px-5 pb-2 pt-3">
              {LOG_FILTERS.map((filter) => {
                const active = logFilter === filter.id
                return (
                  <button
                    key={filter.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setLogFilter(filter.id)}
                    className={`h-7 rounded-full px-2.5 text-[12px] transition ${active ? CHIP_ON : CHIP_OFF}`}
                  >
                    {filter.label}
                  </button>
                )
              })}
              <span className="flex-1" />
              <span className="text-[12px] text-[#615D59]">
                이번 달 내가 넣은 금액 <b className="tabular-nums text-[#111110]">{formatMoney(logMonthSum)}</b>
              </span>
            </div>
            <ul className="px-3 pb-2" aria-label="내 기록">
              {filteredLog.map((item) => (
                <li key={item.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-[#F0F0EC] px-2.5 py-2.5 text-[13px]">
                  <span className="w-[84px] shrink-0 tabular-nums text-[#615D59]">{formatLogWhen(item.at)}</span>
                  <span className="flex min-w-[160px] flex-1 flex-col">
                    <b className="truncate text-[#111110]">{item.customer}</b>
                    <span className="truncate text-[12px] text-[#615D59]">{item.what}</span>
                  </span>
                  <span className="w-[96px] shrink-0 text-right font-bold tabular-nums text-[#111110]">{formatMoney(item.amount)}</span>
                  <span className={`w-[72px] shrink-0 rounded-full px-2 py-0.5 text-center text-[11.5px] font-bold ${LOG_STATUS_CLASS[item.status]}`}>
                    {COCKPIT_LOG_STATUS_LABELS[item.status]}
                  </span>
                  <span className="ml-auto flex shrink-0 flex-wrap items-center justify-end gap-x-2.5 text-[12px]">
                    {item.status === "queued" ? (
                      <button type="button" onClick={onOpenQueue} className={LINK_BUTTON}>열기</button>
                    ) : null}
                    {item.status === "applied" || item.status === "reversed" ? (
                      <button type="button" onClick={() => onShowInLedger(item.customer, item.month)} className={LINK_BUTTON}>장부에서 보기</button>
                    ) : null}
                    {revSheetBaseUrl ? (
                      <a href={revSheetRowUrl(revSheetBaseUrl, item.sheetRow) ?? undefined} target="_blank" rel="noopener noreferrer" className={LINK_BUTTON}>
                        시트 ↗
                      </a>
                    ) : null}
                  </span>
                </li>
              ))}
            </ul>
            {filteredLog.length === 0 ? (
              <p className="px-5 py-10 text-center text-[13px] text-[#615D59]">이 조건에 맞는 기록이 없습니다.</p>
            ) : null}
          </div>
        ) : null}

        <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-[#F0F0EC] px-5 py-3 text-[12px] text-[#615D59]">
          <span>
            {directSave
              ? "매출시트가 우선 — 여기서 옮기거나 고친 것은 시트 '2. 매출'에 바로 저장된다. 시트에서 확인할 수 있다."
              : "매출시트가 우선 — 여기서 옮기거나 고친 것은 체크 큐를 거쳐 장부에 들어간다. 시트에서 확인할 수 있다."}
          </span>
          {!directSave || openDraftCount > 0 ? (
            <button type="button" onClick={onOpenQueue} className={LINK_BUTTON}>
              체크 큐 {openDraftCount.toLocaleString("ko-KR")}건
            </button>
          ) : null}
        </div>
      </section>

      <aside aria-label="이번 달 요약" className="flex min-w-0 flex-col gap-3.5">
        <section className="flex flex-col gap-2.5 rounded-xl border border-[#E8E8E4] bg-white px-4 py-4">
          <div className="flex flex-wrap items-baseline gap-2">
            <span className="text-[13px] font-bold text-[#111110]">
              {aside.monthLabel} 목표 {aside.goal != null ? formatMoney(aside.goal) : "—"}
            </span>
            <span className="flex-1" />
            <span className={`text-[20px] font-bold tabular-nums ${CONFIDENCE_TOKENS.confirmed.textClass}`}>
              {aside.loading ? "–" : formatMoney(aside.confirmed)}
            </span>
            {goalPct != null ? <span className="text-[12px] text-[#615D59]">확정 {goalPct}%</span> : null}
          </div>
          {aside.total > 0 ? (
            <ConfidenceStackBar total={aside.total} confirmed={aside.confirmed} high={aside.high} />
          ) : (
            <div className="h-[10px] rounded-sm bg-[#F0F0EC]" aria-hidden />
          )}
          <div className="flex flex-wrap gap-x-3.5 gap-y-1 text-[12px] text-[#31302E]">
            <span><b className={CONFIDENCE_TOKENS.confirmed.textClass}>확정</b> {formatMoney(aside.confirmed)}</span>
            <span><b className={CONFIDENCE_TOKENS["high-confidence"].textClass}>고확도</b> {formatMoney(aside.high)}</span>
            <span><b className={CONFIDENCE_TOKENS.expected.textStrongClass}>예정</b> {formatMoney(aside.expected)}</span>
          </div>
          {aside.goalNote ? <p className="text-[11px] text-[#88847E]">{aside.goalNote}</p> : null}
        </section>
        <section className="flex flex-col gap-2.5 rounded-xl border border-[#E8E8E4] bg-white px-4 py-4">
          <span className="text-[13px] font-bold text-[#111110]">내가 넣은 것 — 처리 상태</span>
          <div className="grid grid-cols-3 gap-2">
            {[
              { label: "체크 대기", value: logCounts.queued },
              { label: "이번 주 적용됨", value: logCounts.appliedThisWeek },
              { label: "되돌려짐", value: logCounts.reversed },
            ].map((cell) => (
              <span key={cell.label} className="flex flex-col gap-0.5 rounded-lg bg-[#FAFAF8] px-2.5 py-2.5">
                <span className="text-[11.5px] text-[#615D59]">{cell.label}</span>
                <b className="text-[18px] tabular-nums text-[#111110]">{cell.value.toLocaleString("ko-KR")}건</b>
              </span>
            ))}
          </div>
        </section>
        <section className="flex flex-col gap-2 rounded-xl border border-[#E8E8E4] bg-white px-4 py-4">
          <span className="text-[13px] font-bold text-[#111110]">진행 상황은 보드에서</span>
          <span className="text-[12.5px] leading-relaxed text-[#615D59]">
            주차별로 어디까지 들어왔는지, 팀 · 담당자 전체 흐름은 보드에서 본다. 콕핏은 내가 처리할 것만 보인다.
          </span>
          <button type="button" onClick={onOpenBoard} className={`${LINK_BUTTON} self-start text-[12.5px] font-bold`}>
            진행 상황은 보드에서 →
          </button>
        </section>
      </aside>
    </div>
  )
}
