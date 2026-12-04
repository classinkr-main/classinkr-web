"use client"

// 보드(렌즈 "board") — 보기 전용 진행 상황(Cockpit2 시안, 2026-12-04 사용자 승인). "보드는 수정 안 됨".
// 위 띠: 범위 목표 · 확정 금액과 % · 확정/고확도/예정 스택 바 · 지난 주에서 넘어옴 · 체크 대기.
// 아래: 선택 달의 W1~W5 칸(+ 월합계만), 이번 주(KST) 칸 강조, 칸마다 "확정 n% · m건".
// 카드를 누르면 읽기 전용 팝오버(그 딜 · 그 달의 장부 흐름 · 상품 · 담당 · 팀)와 "콕핏에서 처리 →" · "시트에서 보기 ↗"만 열린다 —
// 편집기 · 입력 레일 · 초안 만들기 경로는 이 화면에 없다(고치는 일은 콕핏에서 한다).
// 데이터 산식은 매트릭스와 동일한 shared 헬퍼(rowWeeklySplit·rowMonth*)만 쓴다(forecast-board-model.ts) — 별도 집계 금지.

import { Fragment, useEffect, useMemo, useState } from "react"
import { CalendarRange } from "lucide-react"
import { CONFIDENCE_TOKENS, type ConfidenceKey } from "@/lib/branch/confidence-tokens"
import { getBusinessDateParts } from "@/lib/business-time"
import { formatMoneyExact } from "@/lib/branch/ledger-format"
import { revSheetRowUrl } from "@/lib/branch/rev-sheet-link"
import { branchTeamLabel } from "@/lib/branch/current-organization"
import { cockpitWeekLabel, ledgerWeekIndexOfDate, type DealHistoryEvent } from "./cockpit-logic"
import {
  buildForecastBoardModel,
  FORECAST_BOARD_COLUMN_CAP,
  forecastColumnShares,
  type ForecastBoardCard,
} from "./forecast-board-model"
import {
  ConfidenceStackBar,
  formatMoney,
  formatMonthLabel,
  OPEN_HATCH_BACKGROUND,
  productCategoryMeta,
  type LedgerRevenueRow,
} from "./shared"

// 주차 날짜 구획 라벨의 SSOT는 shared로 이동(입력 레일 주차 분해 그리드와 공용) — 기존 소비처
// (tests/branch/forecast-board.test.ts 등)의 import 표면 유지를 위한 재수출.
export { FORECAST_WEEK_RANGE_LABELS } from "./shared"
// 보드 모델은 forecast-board-model.ts(순수 함수)로 옮겼다 — 같은 이름으로 다시 내보낸다.
export { buildForecastBoardModel, FORECAST_BOARD_COLUMN_CAP } from "./forecast-board-model"
export type { ForecastBoardCard, ForecastBoardColumn, ForecastBoardModel } from "./forecast-board-model"

// 좌측 확도 보더 색은 클래스 리터럴 대신 CONFIDENCE_TOKENS[…].color를 인라인 스타일로
// 소비한다(확도 색 리터럴 재정의 금지 — confidence-tokens SSOT·디자인 토큰 가드 규약).
const CARD_TONE_CLASS: Record<ConfidenceKey, string> = {
  confirmed: "border border-[#FFC9CF] border-l-[3px] bg-[#FFF0F1]",
  "high-confidence": "border border-[#BFDBFE] border-l-[3px] bg-[#EFF6FF]",
  expected: "border border-dashed border-[#ECD29C] bg-white",
}

/** 보드 카드 키 — 콕핏 이번 주 확인 항목 키(`${rowId}::${month}::w${week}`)와 같은 모양. */
function cardKey(card: Pick<ForecastBoardCard, "rowId" | "week">, month: string): string {
  return card.week == null ? `${card.rowId}::${month}::month` : `${card.rowId}::${month}::w${card.week}`
}

interface ForecastBoardProps {
  rows: LedgerRevenueRow[]
  selectedMonth: string
  /** 오늘(KST 영업일 'YYYY-MM-DD') — 확도를 읽는 날 · 이번 주. 생략하면 지금의 KST 영업일(F-10). */
  today?: string
  /** 범위(내 담당 · 팀 · 전체) 선택 달 목표. 필터로 모집단이 목표와 달라지면 null(goalNote 가 까닭을 말한다). */
  goal: number | null
  /** "내" · "BD" · "KR 전체" · 담당자 이름 — 목표 라벨 앞에 붙는다. */
  scopeLabel: string
  goalNote?: string
  /** 담당자가 둘 이상 보이는 범위(전체 담당자 · 팀)면 카드에 담당자를 적는다. */
  showOwners: boolean
  /** 범위 안 체크 대기 초안 수. */
  queueCount: number
  /** 콕핏 이번 주 확인의 넘어온 항목 키(아직 처리 안 된 것) — 카드 메모와 위 띠 건수. 이번 달을 볼 때만 의미가 있다. */
  carriedKeys: ReadonlySet<string>
  /** 그 딜 · 그 달의 장부 흐름(초안 · 항목에서 고른 것, cockpit-logic.buildDealMonthHistory). */
  history: (row: LedgerRevenueRow, month: string) => DealHistoryEvent[]
  /** '2. 매출' 탭 URL(서버가 env 로 만든다). 없으면 시트 링크를 숨긴다. */
  revSheetBaseUrl: string | null
  /** "콕핏에서 처리 →" — 콕핏으로 가서 그 딜 · 그 달을 연다. */
  onOpenCockpit: (row: LedgerRevenueRow, month: string) => void
  /** REV 레일 "보드에서 보기"로 넘어온 행 — 카드에 고리만 친다(렌즈 교차 점프, 보기 전용). */
  selectedRowId?: string | null
  loading?: boolean
}

export function ForecastBoard({
  rows,
  selectedMonth,
  today: todayProp,
  goal,
  scopeLabel,
  goalNote,
  showOwners,
  queueCount,
  carriedKeys,
  history,
  revSheetBaseUrl,
  onOpenCockpit,
  selectedRowId = null,
  loading = false,
}: ForecastBoardProps) {
  // 이번 달은 KST 영업일 기준이다 — UTC 로 자르면 매월 1일 00:00~08:59 KST 에 지난달로 읽힌다(F-10).
  const today = todayProp ?? getBusinessDateParts().date
  const todayMonth = today.slice(0, 7)
  const viewingThisMonth = selectedMonth === todayMonth
  const currentWeek = ledgerWeekIndexOfDate(today)
  const model = useMemo(() => buildForecastBoardModel(rows, selectedMonth, today), [rows, selectedMonth, today])
  const rowById = useMemo(() => new Map(rows.map((row) => [row.id, row])), [rows])
  const [expandedColumns, setExpandedColumns] = useState<Set<string>>(() => new Set())
  // 열린 팝오버(카드 하나) — 달이 바뀌면 닫는다.
  const [openKey, setOpenKey] = useState<string | null>(null)
  const [openKeyMonth, setOpenKeyMonth] = useState(selectedMonth)
  if (openKeyMonth !== selectedMonth) {
    setOpenKeyMonth(selectedMonth)
    setOpenKey(null)
  }
  useEffect(() => {
    if (!openKey) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpenKey(null)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [openKey])

  const confirmedPct = model.monthTotal > 0 ? Math.round((model.monthConfirmed / model.monthTotal) * 100) : 0
  const highPct = model.monthTotal > 0 ? Math.round((model.monthHighConfidence / model.monthTotal) * 100) : 0
  const openPct = Math.max(100 - confirmedPct - highPct, 0)
  const goalPct = goal != null && goal > 0 ? Math.round((model.monthConfirmed / goal) * 100) : null
  const carriedCount = viewingThisMonth || selectedMonth < todayMonth ? carriedKeys.size : 0

  return (
    <section className="min-w-0 rounded-lg border border-[rgba(0,0,0,0.08)] bg-white" aria-label="보드 — 진행 상황">
      {/* 위 띠 — 목표 · 확정 · 스택 바 · 넘어옴 · 체크 대기 */}
      <div className="border-b border-[rgba(0,0,0,0.08)] p-4">
        <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:gap-7">
          <div className="flex shrink-0 gap-7">
            <p className="flex flex-col gap-0.5">
              <span className="flex items-center gap-1.5 text-[12px] text-[#615D59]">
                <CalendarRange className="h-3.5 w-3.5 text-[#084734]" />
                {scopeLabel} {formatMonthLabel(selectedMonth)} 목표
              </span>
              <span className="text-[18px] font-bold tabular-nums text-[#111110]">{goal != null ? formatMoney(goal) : "—"}</span>
            </p>
            <p className="flex flex-col gap-0.5">
              <span className="text-[12px] text-[#615D59]">확정</span>
              <span className={`text-[18px] font-bold tabular-nums ${CONFIDENCE_TOKENS.confirmed.textClass}`}>
                {loading ? "–" : formatMoney(model.monthConfirmed)}
                {goalPct != null ? ` · ${goalPct}%` : ""}
              </span>
            </p>
          </div>
          <div className="min-w-0 flex-1">
            {model.monthTotal > 0 ? (
              <ConfidenceStackBar total={model.monthTotal} confirmed={model.monthConfirmed} high={model.monthHighConfidence} />
            ) : (
              <div className="h-[10px] rounded-sm bg-[#F0F0EC]" aria-hidden />
            )}
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] font-semibold text-[#615D59]">
              <span>
                <span className={`inline-block h-2 w-2 rounded-[2px] align-middle ${CONFIDENCE_TOKENS.confirmed.bgClass}`} />{" "}
                {CONFIDENCE_TOKENS.confirmed.label}{" "}
                <span className={`font-bold tabular-nums ${CONFIDENCE_TOKENS.confirmed.textClass}`}>{formatMoney(model.monthConfirmed)}</span> · {confirmedPct}%
              </span>
              <span>
                <span className={`inline-block h-2 w-2 rounded-[2px] align-middle ${CONFIDENCE_TOKENS["high-confidence"].bgClass}`} />{" "}
                {CONFIDENCE_TOKENS["high-confidence"].label}{" "}
                <span className={`font-bold tabular-nums ${CONFIDENCE_TOKENS["high-confidence"].textClass}`}>{formatMoney(model.monthHighConfidence)}</span> · {highPct}%
              </span>
              <span>
                <span
                  className="inline-block h-2 w-2 rounded-[2px] border border-[#ECD29C] align-middle"
                  style={{ background: OPEN_HATCH_BACKGROUND }}
                />{" "}
                {CONFIDENCE_TOKENS.expected.label}(잔여){" "}
                <span className="font-bold tabular-nums text-[#7A520F]">{formatMoney(model.monthOpen)}</span> · {openPct}%
              </span>
              <span className="flex-1" />
              <span className="text-[#31302E]">
                {formatMonthLabel(selectedMonth)} 합계 <span className="font-bold tabular-nums text-[#111110]">{formatMoney(model.monthTotal)}</span>
                {viewingThisMonth ? <> · 오늘은 <b>W{currentWeek + 1}</b></> : null}
              </span>
            </div>
            {goalNote ? <p className="mt-1 text-[11px] text-[#88847E]">{goalNote}</p> : null}
          </div>
          <div className="flex shrink-0 gap-2">
            <p className="flex flex-col gap-0.5 rounded-lg bg-[#FBF1E0] px-3 py-2">
              <span className="text-[11.5px] text-[#7A520F]">지난 주에서 넘어옴</span>
              <span className="text-[16px] font-bold tabular-nums text-[#7A520F]">{carriedCount.toLocaleString("ko-KR")}건</span>
            </p>
            <p className="flex flex-col gap-0.5 rounded-lg bg-[#F6F5F4] px-3 py-2">
              <span className="text-[11.5px] text-[#615D59]">체크 대기</span>
              <span className="text-[16px] font-bold tabular-nums text-[#111110]">{queueCount.toLocaleString("ko-KR")}건</span>
            </p>
          </div>
        </div>
      </div>

      <div className="min-w-0 overflow-x-auto">
        {model.dealCount === 0 ? (
          <div className="m-4 rounded-lg border border-dashed border-[rgba(0,0,0,0.12)] bg-[#FAFAF8] p-6 text-center text-[12px] text-[#615D59]">
            {loading ? "불러오는 중입니다." : `${formatMonthLabel(selectedMonth)}에 금액이 있는 행이 없습니다 — 다른 달을 고르거나 범위를 넓혀 보세요.`}
          </div>
        ) : (
          <div className="grid min-w-[1040px] grid-cols-6 gap-2.5 p-3">
            {model.columns.map((column, columnIndex) => {
              const monthOnly = column.id === "month-only"
              const isNow = viewingThisMonth && !monthOnly && columnIndex === currentWeek
              const expanded = expandedColumns.has(column.id)
              const visibleCards = expanded ? column.cards : column.cards.slice(0, FORECAST_BOARD_COLUMN_CAP)
              const hiddenCount = column.cards.length - visibleCards.length
              const shares = forecastColumnShares(column)
              const columnConfirmedPct = shares.total > 0 ? Math.round((shares.confirmed / shares.total) * 100) : 0
              return (
                <div
                  key={column.id}
                  aria-label={`${column.label} ${column.subLabel}${isNow ? " · 이번 주" : ""}`}
                  className={`flex min-w-0 flex-col rounded-xl bg-white ${
                    isNow ? "border-2 border-[#084734]" : monthOnly ? "border border-[#ECD29C]" : "border border-[rgba(0,0,0,0.08)]"
                  }`}
                >
                  <div className={`flex flex-col gap-1.5 border-b border-[rgba(0,0,0,0.06)] px-3 pb-2.5 pt-3 ${monthOnly ? "bg-[#FBF1E0]/60" : ""}`}>
                    <span className="flex items-baseline gap-1.5 whitespace-nowrap">
                      <b className={`text-[14px] ${monthOnly ? "text-[#7A520F]" : "text-[#111110]"}`}>{column.label}</b>
                      <span className="truncate text-[11px] text-[#615D59]">{column.subLabel}</span>
                      <span className="flex-1" />
                      <b className="text-[12.5px] tabular-nums text-[#111110]" title={column.total > 0 ? formatMoneyExact(column.total) : undefined}>
                        {column.total > 0 ? formatMoney(column.total) : "—"}
                      </b>
                    </span>
                    {shares.total > 0 ? (
                      <ConfidenceStackBar total={shares.total} confirmed={shares.confirmed} high={shares.high} />
                    ) : (
                      <span className="h-[10px] rounded-sm bg-[#F0F0EC]" aria-hidden />
                    )}
                    <span className="flex items-baseline gap-1.5 text-[11px] text-[#615D59]">
                      {column.cards.length > 0
                        ? `확정 ${columnConfirmedPct}% · ${column.cards.length.toLocaleString("ko-KR")}건`
                        : "아직 없음"}
                      <span className="flex-1" />
                      {isNow ? <span className="font-bold text-[#084734]">이번 주</span> : null}
                    </span>
                  </div>
                  <div className="flex min-h-[220px] flex-col gap-2 p-2">
                    {visibleCards.length === 0 ? (
                      <p className="py-6 text-center text-[11px] font-semibold text-[#A39E98]">—</p>
                    ) : (
                      visibleCards.map((card) => {
                        const row = rowById.get(card.rowId)
                        const key = cardKey(card, selectedMonth)
                        const open = openKey === key
                        const token = CONFIDENCE_TOKENS[card.confidence]
                        const partial = card.confidence !== "confirmed" && card.confirmedRatio > 0
                        const meta = productCategoryMeta(card.productCategory)
                        const carried = carriedKeys.has(key)
                        const popoverId = `board-card-flow-${key.replace(/[^A-Za-z0-9_-]/g, "_")}`
                        return (
                          <Fragment key={key}>
                            <button
                              type="button"
                              disabled={!row}
                              aria-expanded={open}
                              aria-controls={open ? popoverId : undefined}
                              onClick={() => setOpenKey(open ? null : key)}
                              title={[
                                `${card.customer} · ${token.label}`,
                                card.inferred ? "주차 미입력 — 결제 시작일로 추정 배치" : null,
                                partial ? `확정 ${Math.round(card.confirmedRatio * 100)}% 포함` : null,
                                card.draft ? "장부 입력(적용 초안) 행" : null,
                                "누르면 흐름 보기(보기 전용)",
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                              className={`flex flex-col gap-1 rounded-lg px-2.5 py-2 text-left transition hover:brightness-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#084734]/30 ${CARD_TONE_CLASS[card.confidence]} ${
                                open ? "ring-2 ring-[#111110]" : selectedRowId === card.rowId ? "ring-2 ring-[#084734]/30" : ""
                              }`}
                              style={card.confidence === "expected" ? undefined : { borderLeftColor: token.color }}
                            >
                              <span className="flex w-full min-w-0 items-center gap-1.5">
                                <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: token.color }} aria-hidden />
                                <span className="min-w-0 flex-1 truncate text-[12.5px] font-bold text-[#111110]">{card.customer}</span>
                                {showOwners && card.manager ? (
                                  <span className="shrink-0 truncate text-[10.5px] text-[#615D59]">{card.manager}</span>
                                ) : null}
                              </span>
                              <span className="flex w-full items-baseline gap-1">
                                <span className={`text-[14.5px] font-bold tabular-nums ${token.textClass}`} title={formatMoneyExact(card.amount)}>
                                  {formatMoney(card.amount)}
                                </span>
                                <span className="flex-1" />
                                <span className={`text-[10.5px] font-bold ${token.textClass}`}>{token.label}</span>
                              </span>
                              <span className="flex w-full items-center gap-1.5 text-[10px] font-semibold">
                                <span className={card.productCategory === "hardware" ? "text-[#7A520F]" : "text-[#615D59]"}>{meta.shortLabel}</span>
                                {card.inferred ? <span className="text-[#A39E98]">추정</span> : null}
                                {card.draft ? <span className="rounded-sm bg-[#F6F5F4] px-1 text-[#615D59]">장부</span> : null}
                              </span>
                              {carried ? (
                                <span className="text-[11px] font-semibold text-[#7A520F]">
                                  {card.week != null ? `${cockpitWeekLabel(selectedMonth, card.week)}에서 넘어옴 — 아직 확정 아님` : "넘어옴"}
                                </span>
                              ) : null}
                              {partial ? (
                                <span className="mt-0.5 flex h-[3px] overflow-hidden rounded-sm bg-[#F0F0EC]">
                                  <span className={CONFIDENCE_TOKENS.confirmed.bgClass} style={{ width: `${card.confirmedRatio * 100}%` }} />
                                  {card.highRatio > 0 && (
                                    <span className={CONFIDENCE_TOKENS["high-confidence"].bgClass} style={{ width: `${card.highRatio * 100}%` }} />
                                  )}
                                </span>
                              ) : null}
                            </button>
                            {open && row ? (
                              <BoardCardFlow
                                id={popoverId}
                                row={row}
                                card={card}
                                month={selectedMonth}
                                events={history(row, selectedMonth)}
                                sheetUrl={revSheetRowUrl(revSheetBaseUrl, card.sheetRow)}
                                onOpenCockpit={() => onOpenCockpit(row, selectedMonth)}
                              />
                            ) : null}
                          </Fragment>
                        )
                      })
                    )}
                    {hiddenCount > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedColumns((prev) => {
                            const next = new Set(prev)
                            next.add(column.id)
                            return next
                          })
                        }
                        className="rounded-md border border-dashed border-[rgba(0,0,0,0.12)] px-2 py-1.5 text-[10.5px] font-bold text-[#615D59] transition hover:bg-[#F6F5F4]"
                      >
                        +{hiddenCount.toLocaleString("ko-KR")}장 더 보기
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      <p className="border-t border-[rgba(0,0,0,0.08)] px-4 py-2.5 text-[11.5px] text-[#615D59]">
        보드는 보기 전용이다. 카드를 누르면 그 달 흐름(입력 · 체크 · 적용 · 되돌림)이 보이고, 고치는 일은 콕핏에서 한다. 범위를 [전체 담당자]로 바꾸면 팀 전체가 보인다.
        <span className="ml-1 text-[#A39E98]">· &lsquo;월합계만&rsquo;은 주차 미배정 · 추정=결제 시작일 기반 배치</span>
      </p>
    </section>
  )
}

// 카드 흐름 팝오버 — 읽기 전용. 링크 두 개(콕핏으로 가기 · 시트 열기) 말고는 누를 것이 없다.
function BoardCardFlow({
  id,
  row,
  card,
  month,
  events,
  sheetUrl,
  onOpenCockpit,
}: {
  id: string
  row: LedgerRevenueRow
  card: ForecastBoardCard
  month: string
  events: DealHistoryEvent[]
  sheetUrl: string | null
  onOpenCockpit: () => void
}) {
  const meta = productCategoryMeta(card.productCategory)
  return (
    <div
      id={id}
      role="region"
      aria-label={`${card.customer} ${formatMonthLabel(month)} 흐름`}
      className="flex flex-col gap-1.5 rounded-lg border border-[#111110] bg-white px-3 py-2.5 text-[12px] text-[#31302E] shadow-[0_8px_20px_rgba(17,17,16,0.12)]"
    >
      <b className="text-[12.5px] text-[#111110]">흐름 · {formatMonthLabel(month)}</b>
      {events.length > 0 ? (
        <ul className="flex flex-col gap-1">
          {events.map((event, index) => (
            <li key={`${event.at}-${index}`} className="flex gap-2">
              <span className="w-10 shrink-0 tabular-nums text-[#615D59]">{event.day}</span>
              <span className="min-w-0">{event.text}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[#615D59]">이 달 장부 기록이 없습니다 — 시트 값 그대로입니다.</p>
      )}
      <p className="text-[#615D59]">
        {meta.shortLabel} · {row.manager || "담당 미지정"} · {row.team ? branchTeamLabel(row.team) : "팀 미지정"}
        {card.sheetRow != null ? ` · 시트 ${card.sheetRow}행` : " · 새 행"}
      </p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <button
          type="button"
          onClick={onOpenCockpit}
          className="text-[12px] font-bold text-[#084734] underline underline-offset-2 transition hover:text-[#065c41] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#084734]"
        >
          콕핏에서 처리 →
        </button>
        {sheetUrl ? (
          <a
            href={sheetUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[12px] font-semibold text-[#615D59] underline underline-offset-2 transition hover:text-[#111110]"
          >
            시트에서 보기 ↗
          </a>
        ) : null}
      </div>
    </div>
  )
}
