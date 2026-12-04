"use client"

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react"

import { RECEIPT_KINDS, buildMonthFlows, type FlowKind, type MonthFlow, type ReceiptKind } from "@/lib/partner-settlement"

import { KIND_META, MINUS, man, won } from "./format"
import { CARD, CARD_HEAD, TABLE_BOX, useSnapshot } from "./ui"

// 잔액 흐름 — 월별 다리 그래프(2026-12-04, 계정 보드 시안의 그래프를 옮긴 것).
// 달마다 막대 둘: 왼쪽은 지난달 말 잔액에서 청구만큼 올라가고, 오른쪽은 받은 만큼(이체 · 카드 · 장부) 내려온다.
// 내려앉은 높이가 월말 잔액이고 다음 달 막대가 거기서 다시 시작한다.
// 색은 어드민 팔레트(DESIGN.md) — 받은 돈은 그린과 회색, 잔액 선만 빨강. 파랑은 쓰지 않는다.

const INK = "#111110"
const CHARGE = "#31302E"
const MUTED = "#615D59"
const LINE = "#E8E8E4"
const SHEET = "#FFFFFF"
const BALANCE = "#B43E3E"
const RECEIPT_FILL: Record<ReceiptKind, string> = { transfer: "#084734", card: "#8F8A84", ledger: "#A8741A" }

const H = 240
const L = 46
const R = 54
const B = 30
const BW = 34
const GAP = 10
/** 한 달 칸의 최소 폭 — 칸이 이보다 좁아지면 그림을 옆으로 늘리고 가로 스크롤로 본다 */
const MIN_SLOT = 82
/** 칸 폭을 재기 전(첫 그리기 · 서버 마크업)의 그림 폭 */
const BASE_W = 640
const MAX_W = 760
const LABEL_PX = 11.5

const LEGEND_LABEL: Record<ReceiptKind, string> = {
  transfer: "받은 돈 · 쿼드 이체",
  card: "받은 돈 · 고객 카드",
  ledger: "장부 기준 (미확인)",
}

/** 눈금 간격을 1 · 2 · 5 × 10ⁿ 로 맞춘다 */
export function niceStep(raw: number): number {
  if (!(raw > 0)) return 1
  const pow = 10 ** Math.floor(Math.log10(raw))
  const n = raw / pow
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * pow
}

// 글자 폭은 추정(고정폭 0.6em · 한글 0.95em) — 라벨 겹침 판정에만 쓴다
const textWidth = (text: string, px: number) => [...text].reduce((a, ch) => a + (/[ㄱ-힣]/.test(ch) ? 0.95 : 0.6) * px, 0)

/** 막대 한 칸. round 가 "top"/"bottom" 이면 그 끝만 3px 둥글게 (6px 보다 짧으면 각지게) */
function barPath(x: number, y0: number, y1: number, w: number, round: "top" | "bottom" | null) {
  const height = y1 - y0
  const r = height >= 6 ? 3 : 0
  if (!round || !r) return `M${x},${y0}h${w}v${height}h${-w}Z`
  if (round === "top") return `M${x},${y1}V${y0 + r}a${r},${r} 0 0 1 ${r},${-r}h${w - 2 * r}a${r},${r} 0 0 1 ${r},${r}V${y1}Z`
  return `M${x},${y0}h${w}V${y1 - r}a${r},${r} 0 0 1 ${-r},${r}h${-(w - 2 * r)}a${r},${r} 0 0 1 ${-r},${-r}Z`
}

type Segment = { key: string; flow: MonthFlow; kind: FlowKind; amount: number }

const amountOf = (flow: MonthFlow, kind: FlowKind) => (kind === "charge" ? flow.charges : flow[kind])
const segmentKey = (flow: MonthFlow, kind: FlowKind) => `${flow.month}-${kind}`

export function FlowCard() {
  const S = useSnapshot()
  const flows = useMemo(() => buildMonthFlows(S), [S])
  // 데이터에 실제로 있는 받은 돈 경로만 그린다 (장부 기준은 통장 대조 뒤 0건)
  const kinds = useMemo(() => RECEIPT_KINDS.filter((k) => flows.some((f) => f[k] > 0)), [flows])
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "")
  const chargeHatch = `ps-charge-${uid}`
  const ledgerHatch = `ps-ledger-${uid}`

  const card = useRef<HTMLElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const tip = useRef<HTMLDivElement>(null)
  // 칸 폭을 재서 그 폭 그대로 그린다 — 화면 폭에 따라 글자가 커지거나 작아지지 않게.
  const [boxWidth, setBoxWidth] = useState(BASE_W)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const measure = () => {
      if (el.clientWidth > 0) setBoxWidth(el.clientWidth)
    }
    measure()
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const segmentEls = useRef(new Map<string, SVGGElement>())
  // 마우스가 올라간 칸이 먼저, 없으면 키보드 초점(또는 탭)이 있는 칸
  const [hovered, setHovered] = useState<string | null>(null)
  const [focused, setFocused] = useState<string | null>(null)
  const activeKey = hovered ?? focused

  const segments = useMemo(() => {
    const map = new Map<string, Segment>()
    for (const flow of flows) {
      for (const kind of ["charge", ...kinds] as FlowKind[]) {
        map.set(segmentKey(flow, kind), { key: segmentKey(flow, kind), flow, kind, amount: amountOf(flow, kind) })
      }
    }
    return map
  }, [flows, kinds])
  const active = activeKey ? segments.get(activeKey) ?? null : null

  // 툴팁은 그린 뒤 제 크기를 재서 칸 위(자리가 없으면 아래)에 놓는다
  useLayoutEffect(() => {
    const tipEl = tip.current
    const cardEl = card.current
    const segEl = activeKey ? segmentEls.current.get(activeKey) : null
    if (!tipEl || !cardEl || !segEl) return
    const c = cardEl.getBoundingClientRect()
    const r = segEl.getBoundingClientRect()
    const left = Math.max(8, Math.min(r.left + r.width / 2 - c.left - tipEl.offsetWidth / 2, c.width - tipEl.offsetWidth - 8))
    let top = r.top - c.top - tipEl.offsetHeight - 8
    if (top < 8) top = r.bottom - c.top + 8
    tipEl.style.left = `${left}px`
    tipEl.style.top = `${top}px`
  }, [activeKey, boxWidth])

  useEffect(() => {
    if (!activeKey) return
    const close = () => {
      setHovered(null)
      setFocused(null)
    }
    const onPointerDown = (e: PointerEvent) => {
      if (!(e.target instanceof Element) || !e.target.closest("[data-flow-seg]")) close()
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") close()
    }
    document.addEventListener("pointerdown", onPointerDown)
    document.addEventListener("keydown", onKeyDown)
    return () => {
      document.removeEventListener("pointerdown", onPointerDown)
      document.removeEventListener("keydown", onKeyDown)
    }
  }, [activeKey])

  // 넓은 칸에서는 MAX_W 까지만 쓴다(막대 사이가 벌어지지 않게), 좁으면 달 수 × 최소 칸 폭까지 줄이고 그 밑은 가로 스크롤.
  const W = Math.max(Math.min(Math.floor(boxWidth), MAX_W), L + R + flows.length * MIN_SLOT)
  const tops = flows.map((f) => f.startBalance + f.charges)
  const marks = flows.flatMap((f, i) => [f.startBalance, tops[i], f.endBalance])
  const lowest = Math.min(0, ...marks)
  const highest = Math.max(0, ...marks)
  const grid = niceStep((highest - lowest) / 4)
  const step = grid / 2
  const lo = Math.floor(lowest / step) * step
  const hi = Math.max(Math.ceil(highest / step) * step, lo + step)
  const slot = (W - L - R) / flows.length
  const cxOf = (i: number) => L + slot * (i + 0.5)
  const labels = flows.map((f) => ({ up: `+${man(f.charges)}`, down: `${MINUS}${man(f.transfer + f.card + f.ledger)}` }))
  // 청구(+) · 받은 돈(−) 라벨을 막대 위에 나란히 둘 자리가 없으면 달마다 두 줄로 쌓는다
  const stacked = labels.some((l) => textWidth(l.up, LABEL_PX) + textWidth(l.down, LABEL_PX) + 12 > slot)
  const TOP = stacked ? 36 : 26
  const y = (v: number) => TOP + ((hi - v) / (hi - lo)) * (H - TOP - B)
  const gridValues: number[] = []
  for (let v = Math.ceil(lo / grid) * grid; v <= hi; v += grid) gridValues.push(v)

  const segmentProps = (flow: MonthFlow, kind: FlowKind) => {
    const key = segmentKey(flow, kind)
    const head = `${flow.month} ${KIND_META[kind].label} ${won(amountOf(flow, kind))}원`
    return {
      head,
      props: {
        "data-flow-seg": key,
        tabIndex: 0,
        role: "img" as const,
        "aria-label": `${head}, ${flow.entries[kind].length}건`,
        className: "group cursor-default outline-none",
        ref: (el: SVGGElement | null) => {
          if (el) segmentEls.current.set(key, el)
          else segmentEls.current.delete(key)
        },
        onMouseEnter: () => setHovered(key),
        onMouseLeave: () => setHovered(null),
        onFocus: () => setFocused(key),
        onBlur: () => setFocused((current) => (current === key ? null : current)),
        onClick: () => setFocused(key),
      },
    }
  }

  const hit = (x: number, yTop: number, yBot: number) => {
    const height = Math.max(14, yBot - yTop)
    return (
      <rect
        x={x}
        y={(yTop + yBot) / 2 - height / 2}
        width={BW}
        height={height}
        fill="transparent"
        className="group-hover:stroke-[#111110] group-hover:[stroke-width:1] group-focus-visible:stroke-[#111110] group-focus-visible:[stroke-width:2]"
      />
    )
  }

  const swatch = (kind: FlowKind) => (
    <svg width={10} height={10} viewBox="0 0 10 10" aria-hidden className="block shrink-0">
      {kind === "charge" ? (
        <>
          <rect x={0.6} y={0.6} width={8.8} height={8.8} rx={1.5} fill={SHEET} stroke={CHARGE} strokeWidth={1.25} />
          <rect width={10} height={10} rx={1.5} fill={`url(#${chargeHatch})`} />
        </>
      ) : (
        <>
          <rect width={10} height={10} rx={1.5} fill={RECEIPT_FILL[kind]} />
          {kind === "ledger" ? <rect width={10} height={10} rx={1.5} fill={`url(#${ledgerHatch})`} /> : null}
        </>
      )}
    </svg>
  )

  const shown = active ? active.flow.entries[active.kind].slice(0, 8) : []
  const rest = active ? active.flow.entries[active.kind].length - shown.length : 0

  return (
    <section ref={card} aria-labelledby="ps-flow" className={`${CARD} relative flex flex-col xl:col-span-5`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h2 id="ps-flow" className={CARD_HEAD}>
          잔액 흐름
        </h2>
        <p className="text-[11.5px] text-[#78736D]">청구만큼 올라가고 받은 만큼 내려갑니다 · 단위 원</p>
      </div>
      <ul className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[12px] text-[#615D59]" aria-label="막대 색">
        <li className="flex items-center gap-1.5">{swatch("charge")}청구 (받을 돈)</li>
        {kinds.map((k) => (
          <li key={k} className="flex items-center gap-1.5">
            {swatch(k)}
            {LEGEND_LABEL[k]}
          </li>
        ))}
        <li className="flex items-center gap-1.5">
          <svg width={16} height={10} viewBox="0 0 16 10" aria-hidden className="block shrink-0">
            <line x1={1} x2={15} y1={5} y2={5} stroke={BALANCE} strokeWidth={2} strokeLinecap="round" />
            <circle cx={8} cy={5} r={3} fill={SHEET} stroke={BALANCE} strokeWidth={2} />
          </svg>
          월말 잔액
        </li>
      </ul>

      <div ref={box} className="mt-2 overflow-x-auto">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          width={W}
          height={H}
          role="group"
          aria-label={`월별 청구와 받은 돈. 월말 잔액은 ${flows.map((f) => `${f.month} ${man(f.endBalance)}`).join(", ")} 원입니다.`}
          className="block"
        >
          <defs>
            <pattern id={ledgerHatch} width={4.5} height={4.5} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect x={0} y={0} width={1.3} height={4.5} fill={SHEET} />
            </pattern>
            <pattern id={chargeHatch} width={6} height={6} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect x={0} y={0} width={1.2} height={6} fill={CHARGE} opacity={0.55} />
            </pattern>
          </defs>

          {gridValues.map((v) => {
            const gy = Math.round(y(v)) + 0.5
            return (
              <g key={v}>
                <line x1={L} x2={W - R} y1={gy} y2={gy} stroke={v === 0 ? MUTED : LINE} strokeWidth={1} />
                <text className="num" x={L - 3} y={gy} dy="0.35em" textAnchor="end" fontSize={11} fill={MUTED}>
                  {v === 0 ? "0" : man(v)}
                </text>
              </g>
            )
          })}

          {flows.map((flow, i) => {
            const cx = cxOf(i)
            const x1 = cx - GAP / 2 - BW
            const x2 = cx + GAP / 2
            const yPrev = y(flow.startBalance)
            const yTop = y(tops[i])
            const yEnd = y(flow.endBalance)
            const isLast = i === flows.length - 1
            const xr = x2 + BW
            const { up, down } = labels[i]
            // 나란히 둘 때도 두 라벨이 겹치면 왼쪽(청구)을 12px 올린다
            const clash = textWidth(up, LABEL_PX) / 2 + textWidth(down, LABEL_PX) / 2 + 4 > BW + GAP
            const parts = kinds.filter((k) => flow[k] > 0)
            let cursor = tops[i]
            const charge = segmentProps(flow, "charge")
            return (
              <g key={flow.month}>
                {/* 지난달 말 잔액 → 이번 달 청구 막대 밑 */}
                {i > 0 ? (
                  <line x1={cxOf(i - 1) + GAP / 2 + BW} x2={x1} y1={yPrev} y2={yPrev} stroke={BALANCE} strokeWidth={2} strokeLinecap="round" />
                ) : null}
                {/* 청구 꼭대기 → 받은 돈 막대 */}
                <line x1={x1 + BW} x2={x2} y1={yTop} y2={yTop} stroke={MUTED} strokeWidth={1} strokeDasharray="3 2" />

                <g {...charge.props}>
                  <title>{charge.head}</title>
                  <path d={barPath(x1, yTop, yPrev, BW, "top")} fill={SHEET} stroke={CHARGE} strokeWidth={1.25} />
                  <path d={barPath(x1, yTop, yPrev, BW, "top")} fill={`url(#${chargeHatch})`} />
                  {hit(x1, yTop, yPrev)}
                </g>

                {parts.map((k, j) => {
                  const last = j === parts.length - 1
                  const a = y(cursor)
                  cursor -= flow[k]
                  const b = last ? y(cursor) : Math.max(a + 1, y(cursor) - 2)
                  const seg = segmentProps(flow, k)
                  const d = barPath(x2, a, b, BW, last ? "bottom" : null)
                  return (
                    <g key={k} {...seg.props}>
                      <title>{seg.head}</title>
                      <path d={d} fill={RECEIPT_FILL[k]} />
                      {k === "ledger" ? <path d={d} fill={`url(#${ledgerHatch})`} /> : null}
                      {hit(x2, a, b)}
                    </g>
                  )
                })}

                <text
                  className="num"
                  x={stacked ? cx : x1 + BW / 2}
                  y={yTop - 7 - (stacked ? 13 : clash ? 12 : 0)}
                  textAnchor="middle"
                  fontSize={LABEL_PX}
                  fill={INK}
                  stroke={SHEET}
                  strokeWidth={3}
                  strokeLinejoin="round"
                  paintOrder="stroke"
                >
                  {up}
                </text>
                <text
                  className="num"
                  x={stacked ? cx : x2 + BW / 2}
                  y={yTop - 7}
                  textAnchor="middle"
                  fontSize={LABEL_PX}
                  fill={INK}
                  stroke={SHEET}
                  strokeWidth={3}
                  strokeLinejoin="round"
                  paintOrder="stroke"
                >
                  {down}
                </text>

                {/* 월말 잔액: 받은 돈 막대가 내려앉은 높이에 점. 마지막 달은 오른쪽으로 뽑아 크게 적는다 */}
                {isLast ? <line x1={xr} x2={xr + 10} y1={yEnd} y2={yEnd} stroke={BALANCE} strokeWidth={2} strokeLinecap="round" /> : null}
                <circle cx={xr} cy={yEnd} r={3.5} fill={SHEET} stroke={BALANCE} strokeWidth={2} />
                <text
                  className="num"
                  x={isLast ? xr + 14 : xr + 7}
                  y={isLast ? yEnd : yEnd + 16}
                  dy={isLast ? "0.35em" : undefined}
                  fontSize={isLast ? 14 : 12.5}
                  fontWeight={700}
                  fill={BALANCE}
                  stroke={SHEET}
                  strokeWidth={4}
                  strokeLinejoin="round"
                  paintOrder="stroke"
                >
                  {man(flow.endBalance)}
                </text>
                <text className="num" x={cx} y={H - B + 19} textAnchor="middle" fontSize={12} fill={MUTED}>
                  {flow.month}
                </text>
              </g>
            )
          })}
        </svg>
      </div>

      {active ? (
        <div
          ref={tip}
          role="tooltip"
          className="pointer-events-none absolute z-[5] w-max max-w-[min(280px,calc(100%-16px))] rounded-md border border-[#111110] bg-white px-2.5 py-2 text-[12px] leading-[1.45]"
        >
          <div className="flex justify-between gap-4">
            <span>
              {active.flow.month} {KIND_META[active.kind].label}
            </span>
            <span className="num font-bold">{won(active.amount)}원</span>
          </div>
          {shown.length ? (
            <ul className="mt-1.5 grid gap-0.5 border-t border-[#e8e8e4] pt-1.5">
              {shown.map((e, i) => (
                <li key={i} className="flex justify-between gap-4">
                  <span className="min-w-0">
                    {e.dateLabel} · {e.label}
                  </span>
                  <span className="num">{won(Math.abs(e.amount))}</span>
                </li>
              ))}
            </ul>
          ) : null}
          {rest > 0 ? <p className="mt-0.5 text-[#78736D]">외 {rest}건</p> : null}
        </div>
      ) : null}

      <details className="mt-2.5">
        <summary className="w-fit cursor-pointer text-[12.5px] text-[#615D59] hover:text-[#111110] hover:underline">표로 보기</summary>
        <div className={`${TABLE_BOX} mt-2`}>
          <table className="w-full min-w-[520px] text-left text-[13px]">
            <thead>
              <tr className="border-b border-[#e8e8e4] text-[11.5px] text-[#615D59]">
                <th scope="col" className="px-3 py-2 font-semibold">
                  월
                </th>
                <th scope="col" className="px-3 py-2 text-right font-semibold">
                  청구 (건수)
                </th>
                {kinds.map((k) => (
                  <th key={k} scope="col" className="px-3 py-2 text-right font-semibold">
                    {KIND_META[k].label}
                  </th>
                ))}
                <th scope="col" className="px-3 py-2 text-right font-semibold">
                  월말 잔액
                </th>
              </tr>
            </thead>
            <tbody>
              {flows.map((f) => (
                <tr key={f.month} className="border-b border-[#e8e8e4] last:border-0">
                  <th scope="row" className="px-3 py-2 text-left font-semibold">
                    {f.month}
                  </th>
                  <td className="num whitespace-nowrap px-3 py-2 text-right">
                    {won(f.charges)} <span className="text-[#78736D]">({f.chargeCount}건)</span>
                  </td>
                  {kinds.map((k) => (
                    <td key={k} className="num px-3 py-2 text-right">
                      {f[k] ? won(f[k]) : <span className="text-[#78736D]">—</span>}
                    </td>
                  ))}
                  <td className={`num px-3 py-2 text-right font-bold ${f.endBalance < 0 ? "text-[#31302E]" : ""}`}>{won(f.endBalance)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  )
}
