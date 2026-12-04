"use client"

import { useEffect, useRef, useState, type KeyboardEvent } from "react"

import { CONFIDENCE_TOKENS } from "@/lib/branch/confidence-tokens"
import { cny, cnyExact } from "@/lib/branch/money-format"
import { planBulkApply, planBulkCheck } from "./draft-bulk-plan"
import { productLabel } from "./ledger-simple-logic"
import type { DraftConfidence, LedgerDraft, LedgerRevenueRow } from "./shared"
import {
  APPLY_SKIPPED_IN_FLIGHT_MESSAGE,
  applyFailuresNeedDetail,
  summarizeApplyOutcomes,
  type ApplySheetOutcome,
  type SheetHint,
  type SheetWriteMode,
  DEFAULT_REV_TAB_TITLE,
} from "./sheet-write-view"

// 장부(A안) 입력·수정 — 칸 안에서 바로(금액 + 확도 글자 띠 예·고·확) + 시안 3(확인·반영을 하단 한 줄로).
// 저장은 워크벤치의 onCommitCell(매트릭스 칸 커밋과 같은 경로: 셀당 초안 1건, 같은 칸 재편집은 PATCH,
// 자가 체크)로, 확인·반영은 체크 큐의 checkDrafts/applyDrafts 로 간다 — 새 저장 경로를 만들지 않는다.
//
// 2026-11-25(F-34): 저장 결과는 셋 — 서버에 저장됨(닫는다) · 이 브라우저에만 임시 저장됨(아직 안 보냄 + 다시 시도) ·
// 거절(충돌·검증 — 편집기를 열어 두고 입력칸으로 포커스를 돌린다). 저장 중에도 입력칸은 disabled 가 아니라 readOnly 라
// 포커스를 잃지 않는다(Enter·Esc 가 계속 먹는다). 결재 바는 다른 곳의 반영이 진행 중이면 잠그고 "반영 중…"(F-20).

/**
 * 칸 저장 결과. true·"saved" 는 서버에 저장됨, "local" 은 서버에 못 보내 이 브라우저에만 임시 저장됨(로컬 초안),
 * false·"rejected" 는 저장되지 않음(충돌·검증 거부·행 없음). 불리언은 예전 호출부 호환.
 */
export type CellCommitResult = boolean | "saved" | "local" | "rejected"

export function cellCommitOutcome(result: CellCommitResult): "saved" | "local" | "rejected" {
  if (result === true || result === "saved") return "saved"
  if (result === "local") return "local"
  return "rejected"
}

/** 워크벤치가 넘기는 칸 편집 계약. rowId·month 는 매트릭스 좌표와 같다(주차 없음 = 월 칸). */
export interface LedgerCellEditApi {
  editable: (row: LedgerRevenueRow, month: string) => boolean
  value: (row: LedgerRevenueRow, month: string) => number
  confidence: (row: LedgerRevenueRow, month: string) => DraftConfidence
  pending: (row: LedgerRevenueRow, month: string) => { amount: number } | null
  /** confidenceTouched: 사용자가 확도 키·띠를 눌러 직접 골랐는지(REV 시트 쓰기 — 안 골랐으면 칸 색을 그대로 둔다). */
  commit: (rowId: string, month: string, amount: number, confidence: DraftConfidence, confidenceTouched: boolean) => Promise<CellCommitResult>
  /**
   * 아직 서버에 못 보낸 임시 초안을 지금 다시 보낸다(훅 retryUnsentDrafts) — 다 보냈으면 true. 있으면 "local" 저장 뒤 편집기가
   * "아직 안 보냄 · 다시 시도"를 보이고, 없으면 그냥 닫는다(F-34).
   */
  retryUnsent?: () => Promise<boolean>
  /**
   * REV 시트 쓰기가 켜져 있을 때만 — 칸 아래 한 줄(어느 주차에 쓰는지·왜 막히는지). block 이면 저장을 막는다.
   * 없으면(꺼짐) 힌트 없이 지금과 같다.
   */
  sheetHint?: (
    row: LedgerRevenueRow,
    month: string,
    amount: number | null,
    confidence: DraftConfidence,
    confidenceTouched: boolean,
  ) => SheetHint | null
}

const CONFIDENCE_KEYS: Array<{ id: DraftConfidence; key: string; label: string; keys: string[] }> = [
  { id: "expected", key: "E", label: "예정", keys: ["e", "ㄷ"] },
  { id: "high-confidence", key: "H", label: "고확도", keys: ["h", "ㅗ"] },
  { id: "confirmed", key: "C", label: "확정", keys: ["c", "ㅊ"] },
]

export function confidenceFromKey(key: string): DraftConfidence | null {
  const lower = key.toLowerCase()
  return CONFIDENCE_KEYS.find((item) => item.keys.includes(lower))?.id ?? null
}

/** 입력 문자열 → 원 단위 정수(¥·콤마·공백 무시). 숫자가 없으면 null. 음수는 받지 않는다(감액은 상세 입력). */
export function parseAmountInput(value: string): number | null {
  const digits = value.replace(/[^\d]/g, "")
  return digits ? Number(digits) : null
}


const formatInput = (value: number) => (value > 0 ? value.toLocaleString("en-US") : "")

// ── 칸 편집기 판정(렌더 없이 테스트) — InlineCellEditor 는 키·저장을 이 함수들로만 정한다. ──────────

/** 칸 편집기 입력 상태. confidenceTouched 는 확도 키(E·H·C)나 띠를 눌렀을 때만 true 가 된다. */
export interface InlineEditorDraft {
  amount: string
  confidence: DraftConfidence
  confidenceTouched: boolean
}

export function initialInlineEditorDraft(value: number, confidence: DraftConfidence): InlineEditorDraft {
  return { amount: formatInput(value), confidence, confidenceTouched: false }
}

/** 사용자가 확도를 직접 골랐다 — 같은 확도를 다시 눌러도 "직접 골랐다"로 본다. */
export function pickInlineConfidence(draft: InlineEditorDraft, next: DraftConfidence): InlineEditorDraft {
  return { ...draft, confidence: next, confidenceTouched: true }
}

export type InlineEditorKeyIntent =
  | { type: "close" }
  | { type: "save" }
  | { type: "confidence"; value: DraftConfidence }
  | null

/** keydown → 할 일. 확도 키는 금액 입력칸에서만(딜 선택 상자의 글자 찾기를 막지 않는다). */
export function inlineEditorKeyIntent(event: { key: string; onButton: boolean; onInput: boolean; modifier: boolean }): InlineEditorKeyIntent {
  if (event.key === "Escape") return { type: "close" }
  if (event.key === "Enter" && !event.onButton) return { type: "save" }
  if (!event.onInput || event.modifier) return null
  const next = confidenceFromKey(event.key)
  return next ? { type: "confidence", value: next } : null
}

export type InlineSaveDecision =
  | { type: "invalid" }
  | { type: "unchanged" }
  | { type: "blocked"; text: string }
  | { type: "commit"; amount: number; confidence: DraftConfidence; confidenceTouched: boolean }

/**
 * Enter·↵ 저장 판정. 바뀐 것이 없으면 닫기만, 시트 쓰기 힌트가 block 이면 저장하지 않는다 — 그 초안은 켜짐
 * 상태에서 반영할 수 없다(지난 주차·주차 여럿·행 ID 없음 등). 꺼짐이면 hint 가 null 이라 지금과 같다.
 */
export function decideInlineSave(
  draft: InlineEditorDraft,
  initial: { value: number; confidence: DraftConfidence },
  hint: SheetHint | null,
): InlineSaveDecision {
  const parsed = parseAmountInput(draft.amount)
  if (parsed === null) return { type: "invalid" }
  if (parsed === initial.value && draft.confidence === initial.confidence) return { type: "unchanged" }
  if (hint?.tone === "block") return { type: "blocked", text: hint.text }
  return { type: "commit", amount: parsed, confidence: draft.confidence, confidenceTouched: draft.confidenceTouched }
}

/** 칸 안에서 바로 고치는 입력 — 팝업 없이 금액 칸이 입력칸이 되고, 아래에 확도 세 칸짜리 작은 띠가 붙는다. */
export function InlineCellEditor({ label, month, candidates, edit, onClose, onMore }: {
  /** 스크린리더용 칸 이름(고객 · 월). */
  label: string
  month: string
  /** 이 칸에서 고칠 수 있는 딜 — 여럿이면 칸 위 작은 선택 상자로 고른다. */
  candidates: LedgerRevenueRow[]
  edit: LedgerCellEditApi
  /** returnFocus=false: 포커스가 이미 다른 곳으로 간 경우(칸 밖 클릭) — 칸으로 되돌리지 않는다. */
  onClose: (returnFocus?: boolean) => void
  onMore: (row: LedgerRevenueRow) => void
}) {
  const [row, setRow] = useState<LedgerRevenueRow>(candidates[0])
  const initialValue = edit.value(row, month)
  const initialConfidence = edit.confidence(row, month)
  const [draft, setDraft] = useState<InlineEditorDraft>(() => initialInlineEditorDraft(initialValue, initialConfidence))
  const [saving, setSaving] = useState(false)
  // F-34: 서버에 못 보내고 이 브라우저에만 임시 저장된 뒤의 상태 — idle(다시 시도 가능) · retrying · failed(다시 보내기도 실패).
  const [unsent, setUnsent] = useState<"idle" | "retrying" | "failed" | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const parsedAmount = parseAmountInput(draft.amount)
  // REV 시트 쓰기 켜짐일 때만 값이 있다 — 입력이 바뀔 때마다 서버 반영과 같은 판정으로 다시 계산한다.
  const hint = edit.sheetHint ? edit.sheetHint(row, month, parsedAmount, draft.confidence, draft.confidenceTouched) : null
  const blocked = hint?.tone === "block"

  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [row])

  const pick = (id: string) => {
    const next = candidates.find((candidate) => candidate.id === id)
    if (!next) return
    setRow(next)
    setUnsent(null)
    setDraft(initialInlineEditorDraft(edit.value(next, month), edit.confidence(next, month)))
  }

  const chooseConfidence = (next: DraftConfidence) => setDraft((current) => pickInlineConfidence(current, next))

  const save = async () => {
    if (saving || unsent === "retrying") return
    const decision = decideInlineSave(draft, { value: initialValue, confidence: initialConfidence }, hint)
    if (decision.type === "invalid" || decision.type === "blocked") return
    if (decision.type === "unchanged") {
      onClose()
      return
    }
    setSaving(true)
    const outcome = cellCommitOutcome(await edit.commit(row.id, month, decision.amount, decision.confidence, decision.confidenceTouched))
    setSaving(false)
    if (outcome === "saved") {
      onClose()
      return
    }
    if (outcome === "local" && !edit.retryUnsent) {
      // 값은 임시 초안으로 남았다(칸은 대기 표시, 화면 배너가 미전송을 알린다) — 다시 시도할 길이 없으면 닫는다.
      onClose()
      return
    }
    if (outcome === "local") setUnsent("idle")
    // 거절(충돌·검증)이거나 아직 안 보냄 — 편집기를 열어 두고 입력칸으로 포커스를 돌려 Enter·Esc 가 계속 먹게 한다.
    inputRef.current?.focus()
  }

  const retryUnsent = async () => {
    if (!edit.retryUnsent || unsent === "retrying") return
    setUnsent("retrying")
    const sent = await edit.retryUnsent()
    if (sent) {
      onClose()
      return
    }
    setUnsent("failed")
    inputRef.current?.focus()
  }

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const intent = inlineEditorKeyIntent({
      key: event.key,
      onButton: event.target instanceof HTMLButtonElement,
      onInput: event.target instanceof HTMLInputElement,
      modifier: event.metaKey || event.ctrlKey || event.altKey,
    })
    if (!intent) return
    event.preventDefault()
    if (intent.type === "close") onClose()
    else if (intent.type === "save") void save()
    else chooseConfidence(intent.value)
  }

  return (
    <div
      role="group"
      aria-label={`${label} 수정`}
      onKeyDown={onKeyDown}
      onBlur={(event) => {
        // 칸 밖으로 포커스가 나가면 저장하지 않고 닫는다(Enter·↵ 만 저장).
        if (!saving && unsent !== "retrying" && !event.currentTarget.contains(event.relatedTarget as Node | null)) onClose(false)
      }}
      className="flex min-w-[124px] flex-col gap-1"
    >
      {candidates.length > 1 ? (
        <select
          aria-label="고칠 딜"
          value={row.id}
          onChange={(event) => pick(event.target.value)}
          className="h-7 min-w-0 rounded-md border border-[rgba(0,0,0,0.15)] bg-white px-1 text-[11.5px] text-[#37352F] outline-none focus:border-[#084734]"
        >
          {candidates.map((candidate) => (
            <option key={candidate.id} value={candidate.id}>
              {productLabel(candidate)}{candidate.productVersion ? ` · ${candidate.productVersion}` : ""} — ¥{cny(edit.value(candidate, month))}
            </option>
          ))}
        </select>
      ) : null}
      <label className="flex h-8 items-center gap-1.5 rounded-md border border-[#084734] bg-white px-1.5 shadow-[0_0_0_3px_rgba(8,71,52,0.12)]">
        <span aria-hidden className="text-[11.5px] text-[#8A857D]">¥</span>
        <input
          ref={inputRef}
          inputMode="numeric"
          // 입력칸의 기본 폭(약 20자)이 표 자동 배치에서 그 열을 두 배 넘게 밀어낸다 — 폭은 칸이 정하게 최소로 둔다.
          size={1}
          aria-label={`${label} 금액${initialValue > 0 ? ` (지금 ¥${cnyExact(initialValue)})` : ""}`}
          value={draft.amount}
          onChange={(event) => {
            const amount = event.target.value
            setDraft((current) => ({ ...current, amount }))
          }}
          placeholder="0"
          // disabled 면 포커스가 문서 몸통으로 떨어져 실패 뒤 Enter 가 먹지 않는다 — 저장 중에는 읽기 전용으로만(F-34).
          readOnly={saving}
          aria-busy={saving || undefined}
          className="w-full min-w-0 bg-transparent text-right text-[13px] font-semibold tabular-nums text-[#111110] outline-none"
        />
      </label>
      <div className="flex items-center justify-end gap-0.5">
        <div role="group" aria-label="확도" className="flex items-center gap-0.5">
          {CONFIDENCE_KEYS.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={draft.confidence === item.id}
              aria-label={`${item.label} (${item.key})`}
              title={`${item.label} · ${item.key}`}
              // 누를 때 입력칸 포커스를 뺏지 않는다 — 이어서 숫자·Enter 를 칠 수 있게.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => chooseConfidence(item.id)}
              className={`grid h-6 min-w-6 place-items-center rounded px-1 text-[11.5px] font-bold transition ${CONFIDENCE_TOKENS[item.id].textStrongClass} ${draft.confidence === item.id ? "ring-1 ring-current" : "opacity-60 hover:opacity-100"}`}
              style={draft.confidence === item.id ? { backgroundColor: CONFIDENCE_TOKENS[item.id].tintBg } : undefined}
            >
              {item.label.slice(0, 1)}
            </button>
          ))}
        </div>
        <span aria-hidden className="mx-0.5 h-3.5 w-px bg-[rgba(0,0,0,0.12)]" />
        <button
          type="button"
          aria-label="주차·메모 더 보기"
          title="주차·메모"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onMore(row)}
          className="h-6 rounded px-1 text-[12px] leading-none text-[#615D59] hover:bg-[#F1EFEA] hover:text-[#111110]"
        >
          ⋯
        </button>
        <button
          type="button"
          aria-label="저장"
          title="저장 · Enter"
          disabled={saving || parsedAmount === null || blocked}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => void save()}
          className="h-6 rounded bg-[#084734] px-1.5 text-[11px] font-semibold text-white transition hover:bg-[#065c41] disabled:opacity-50"
        >
          {saving ? "…" : "↵"}
        </button>
      </div>
      {unsent ? (
        // F-34: 서버에 못 보낸 임시 저장 — 아직 장부에 적용할 수 없다. 다시 시도는 못 보낸 임시 초안을 서버로 다시 보낸다.
        <p role="status" data-cell-unsent={unsent} className="flex max-w-[220px] items-center gap-1.5 text-[11px] leading-snug text-[#7A520F]">
          <span className="min-w-0 flex-1">
            {unsent === "failed" ? "아직 안 보냄 — 다시 보내지 못했습니다" : "아직 안 보냄 — 이 브라우저에만 임시 저장됨"}
          </span>
          <button
            type="button"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => void retryUnsent()}
            disabled={unsent === "retrying"}
            className="shrink-0 rounded px-1 font-semibold underline underline-offset-2 hover:text-[#111110] disabled:opacity-50"
          >
            {unsent === "retrying" ? "보내는 중…" : "다시 시도"}
          </button>
        </p>
      ) : null}
      {hint ? (
        // 시트 쓰기 힌트(켜짐일 때만) — block 이면 저장이 막힌 이유라 alert 로 읽힌다.
        <p
          data-sheet-hint={hint.tone}
          role={blocked ? "alert" : undefined}
          className={`max-w-[220px] text-[11px] leading-snug ${blocked ? "font-semibold text-[#8F2C2C]" : "text-[#615D59]"}`}
        >
          {hint.text}
        </p>
      ) : null}
    </div>
  )
}

/** 일괄 체크·반영 결과(반영은 항목별 시트 쓰기 결과 sheetResults 를 함께 받는다). */
export interface ApprovalOutcome {
  done: number
  failed: number
  sheetResults?: ApplySheetOutcome[]
}

/** 반영 확인 문구 — 시트 쓰기가 켜져 있으면 시트와 장부에 함께 쓴다고 말한다. */
export function approvalConfirmText(count: number, total: number, sheetWriteMode: SheetWriteMode, tabTitle: string = DEFAULT_REV_TAB_TITLE): string {
  return sheetWriteMode === "on"
    ? `${count}건 · ¥${cnyExact(total)}을 시트(${tabTitle})와 장부에 반영합니다`
    : `${count}건 · ¥${cnyExact(total)}을 장부에 반영합니다`
}

/**
 * 결과 줄. 반영은 시트 쓰기 결과가 있으면 코드별 건수("3건 시트에 반영 · 1건 충돌 — 시트가 바뀌었습니다 · 1건
 * 장부에만(새 행)"), 꺼짐이면 지금 문구. 실패가 하나라도 있으면 alert(부분 성공을 성공처럼 말하지 않는다).
 * " — 모두 보기에서 사유 확인"은 행마다 볼 사유가 있을 때만 — 응답 없음(새로고침 안내)·시트 잠김·권한(관리자 안내)뿐이면
 * 문구가 이미 할 일을 말한다(F-07·F-33). 보낸 것이 없으면(전부 다른 곳에서 반영 중, F-20) 그렇게 말한다.
 */
export function approvalResultLine(action: "check" | "apply", outcome: ApprovalOutcome): { text: string; alert: boolean } {
  const verb = action === "check" ? "확인" : "반영"
  const results = outcome.sheetResults ?? []
  if (action === "apply" && outcome.done === 0 && outcome.failed === 0 && results.length === 0) {
    return { text: APPLY_SKIPPED_IN_FLIGHT_MESSAGE, alert: false }
  }
  const sheet = action === "apply" ? summarizeApplyOutcomes(results) : null
  if (sheet) {
    const detail = sheet.failed && applyFailuresNeedDetail(results)
    return { text: detail ? `${sheet.text} — 모두 보기에서 사유 확인` : sheet.text, alert: sheet.failed || outcome.failed > 0 }
  }
  if (outcome.failed > 0) return { text: `${outcome.done}건 ${verb}, ${outcome.failed}건 실패 — 모두 보기에서 사유 확인`, alert: true }
  return { text: `${outcome.done}건 ${verb}됨`, alert: false }
}

/** 변경 대기 줄을 접어 둔 상태 — 사람마다 브라우저에 남는다(남의 화면에는 영향 없음). */
export const APPROVAL_BAR_COLLAPSED_STORAGE_KEY = "ledger.approval-bar.collapsed"

function readApprovalBarCollapsed(): boolean {
  try {
    return window.localStorage.getItem(APPROVAL_BAR_COLLAPSED_STORAGE_KEY) === "1"
  } catch {
    return false
  }
}

function writeApprovalBarCollapsed(collapsed: boolean) {
  try {
    if (collapsed) window.localStorage.setItem(APPROVAL_BAR_COLLAPSED_STORAGE_KEY, "1")
    else window.localStorage.removeItem(APPROVAL_BAR_COLLAPSED_STORAGE_KEY)
  } catch {
    // 저장소를 못 쓰면 이번 화면에서만 접힌다.
  }
}

/** 시안 3 — 대기 중인 변경을 화면 아래 한 줄(어두운 바)로. 확인·반영은 체크 큐와 같은 일괄 함수, 반영은 한 번 더 묻는다.
 *  × 로 접으면 작은 알약 하나("변경 대기 N건")만 남는다 — 대기 건을 잊지 않게 완전히 숨기지는 않는다. 다시 누르면 펼친다. */
export function ApprovalBar({ drafts, serverQueue, sheetWriteMode = "off", applyBusy = false, onCheck, onApply, onShowAll }: {
  drafts: LedgerDraft[]
  serverQueue: boolean
  /** REV 시트 쓰기 스위치 — on 이면 확인 문구가 시트(매출 탭)와 장부에 반영한다고 말한다. */
  sheetWriteMode?: SheetWriteMode
  /** F-20: 다른 곳(큐 일괄·줄 적용)에서 반영 요청이 나가 있다(훅 applyBusy) — 버튼을 잠그고 "반영 중…"으로 보인다. */
  applyBusy?: boolean
  onCheck: (ids: string[]) => Promise<ApprovalOutcome>
  onApply: (ids: string[]) => Promise<ApprovalOutcome>
  onShowAll: () => void
}) {
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ text: string; alert: boolean } | null>(null)
  // SSR 하이드레이션 안전: 펼친 상태로 시작하고 마운트 뒤 저장값을 읽는다.
  const [collapsed, setCollapsed] = useState(false)
  useEffect(() => {
    setCollapsed(readApprovalBarCollapsed())
  }, [])
  const toggleCollapsed = (next: boolean) => {
    setCollapsed(next)
    setConfirming(false)
    writeApprovalBarCollapsed(next)
  }
  const checkPlan = planBulkCheck(drafts)
  const applyPlan = planBulkApply(drafts)
  const total = drafts.reduce((sum, draft) => sum + (Number.isFinite(draft.amount) ? draft.amount : 0), 0)

  if (drafts.length === 0 && !result) return null

  const run = async (action: "check" | "apply") => {
    setBusy(true)
    try {
      const outcome = action === "check" ? await onCheck(checkPlan.ids) : await onApply(applyPlan.ids)
      setResult(approvalResultLine(action, outcome))
    } finally {
      setBusy(false)
      setConfirming(false)
    }
  }

  if (collapsed) {
    if (drafts.length === 0) return null
    return (
      <button
        type="button"
        onClick={() => toggleCollapsed(false)}
        aria-expanded={false}
        aria-label={`변경 대기 ${drafts.length}건 — 펼치기`}
        className="sticky bottom-4 z-30 inline-flex min-h-8 items-center gap-1.5 rounded-full bg-[#1F1D1A] px-3 text-[12.5px] font-semibold tabular-nums text-white shadow-[0_8px_20px_rgba(17,17,16,0.16)] hover:bg-[#31302E]"
      >
        변경 대기 {drafts.length}건 · ¥{cny(total)}
        <span aria-hidden className="text-[#A39E98]">▴</span>
      </button>
    )
  }

  return (
    <div className="sticky bottom-4 z-30 flex flex-wrap items-center gap-x-5 gap-y-2 rounded-xl bg-[#1F1D1A] px-4 py-2.5 text-white shadow-[0_12px_32px_rgba(17,17,16,0.18)] sm:pl-5" role="region" aria-label="변경 대기">
      {drafts.length > 0 ? (
        <ol aria-label="결재 단계" className="flex items-center gap-2 text-[13.5px]">
          <li className="font-bold">초안 {checkPlan.count}</li>
          <li aria-hidden className="text-[#A39E98]">→</li>
          <li className="font-bold">확인됨 {applyPlan.count + applyPlan.skippedLocal}</li>
          <li aria-hidden className="text-[#A39E98]">→</li>
          <li className="text-[#D9D4CB]">반영</li>
        </ol>
      ) : null}
      {drafts.length > 0 ? (
        <span className="text-[12.5px] tabular-nums text-[#D9D4CB]">
          변경 대기 {drafts.length}건 · <span className="font-semibold text-white">¥{cny(total)}</span>
        </span>
      ) : null}
      {result ? (
        <span role={result.alert ? "alert" : "status"} className={`text-[12.5px] ${result.alert ? "font-semibold text-[#F2B8B8]" : "text-[#BDEFD8]"}`}>
          {result.text}
        </span>
      ) : null}
      {!serverQueue ? <span className="text-[12px] text-[#F3D9A4]">서버 연결이 끊겨 반영할 수 없습니다</span> : null}
      <span className="flex-1" />
      {confirming ? (
        <>
          <span className="text-[12.5px]">{approvalConfirmText(applyPlan.count, applyPlan.total, sheetWriteMode)}</span>
          <button type="button" disabled={busy} onClick={() => setConfirming(false)} className="min-h-10 rounded-lg border border-[rgba(255,255,255,0.4)] px-3 text-[13px] font-semibold text-white">취소</button>
          <button type="button" disabled={busy || applyBusy} onClick={() => void run("apply")} className="min-h-10 rounded-lg bg-white px-4 text-[13px] font-semibold text-[#084734] disabled:opacity-50">{busy || applyBusy ? "반영 중…" : "반영"}</button>
        </>
      ) : (
        <>
          <button type="button" onClick={onShowAll} className="min-h-10 px-2 text-[12.5px] text-[#D9D4CB] underline-offset-2 hover:text-white hover:underline">모두 보기</button>
          {checkPlan.count > 0 ? (
            <button type="button" disabled={busy || applyBusy} onClick={() => void run("check")} className="min-h-10 rounded-lg border border-white px-3 text-[13px] font-semibold text-white disabled:opacity-50">{checkPlan.count}건 확인</button>
          ) : null}
          {applyPlan.count > 0 && serverQueue ? (
            <button type="button" disabled={busy || applyBusy} onClick={() => { setResult(null); setConfirming(true) }} className="min-h-10 rounded-lg bg-white px-4 text-[13px] font-semibold text-[#084734] disabled:opacity-50">
              {applyBusy ? "반영 중…" : `${applyPlan.count}건 ${sheetWriteMode === "on" ? "시트·장부에" : "장부에"} 반영`}
            </button>
          ) : null}
        </>
      )}
      <button
        type="button"
        onClick={() => toggleCollapsed(true)}
        aria-expanded
        aria-label="변경 대기 줄 접기"
        title="접기 — 작은 알약으로 남고, 누르면 다시 펼칩니다"
        className="-mr-1 inline-flex size-8 items-center justify-center rounded-lg text-[16px] leading-none text-[#A39E98] hover:bg-[rgba(255,255,255,0.08)] hover:text-white"
      >
        <span aria-hidden>×</span>
      </button>
    </div>
  )
}
