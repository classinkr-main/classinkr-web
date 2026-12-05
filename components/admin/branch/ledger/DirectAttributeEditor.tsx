"use client"

// 바로 저장(T-D1) — 시트 행의 속성 칸(Remark · Importance · Location · Scale · Branch · Type · Product · First Payment)을
// 우측 레일 행 상세에서 고친다(양방향 싱크 기획 P2-2). 바뀐 칸만 모아 한 번에 시트로 보낸다(서버 직접 저장 경로).
// Status · Sum · 월 합계는 시트 수식이라 여기 없다(고치지 않는다). 펼치기 전에는 한 줄 버튼만 — 레일을 넓히지 않는다.

import { useId, useState } from "react"
import { ChevronDown, ChevronRight, ExternalLink } from "lucide-react"

import { DIRECT_OPEN_IN_SHEET_LABEL } from "./direct-save"

/** 시트 속성 칸 키 — 서버에 metadata.attributes 로 보낸다(값은 시트에 쓰는 글자 그대로). */
export const DIRECT_ATTRIBUTE_FIELDS = [
  { key: "remark", label: "Remark", placeholder: "비고" },
  { key: "importance", label: "Importance", placeholder: "KA 등" },
  { key: "location", label: "Location", placeholder: "지역" },
  { key: "scale", label: "Scale", placeholder: "규모" },
  { key: "branch", label: "Branch", placeholder: "지점 · 담당 지점" },
  { key: "type", label: "Type", placeholder: "Direct · Channel" },
  { key: "product", label: "Product", placeholder: "상품" },
  { key: "firstPayment", label: "First Payment", placeholder: "YYYY-MM-DD" },
] as const

export type DirectAttributeKey = (typeof DIRECT_ATTRIBUTE_FIELDS)[number]["key"]
export type DirectAttributes = Partial<Record<DirectAttributeKey, string>>

/** 처음 값과 다른 칸만(앞뒤 공백 무시). 바뀐 것이 없으면 null — 보낼 것이 없다. */
export function changedAttributes(initial: DirectAttributes, next: DirectAttributes): DirectAttributes | null {
  const out: DirectAttributes = {}
  for (const { key } of DIRECT_ATTRIBUTE_FIELDS) {
    const before = (initial[key] ?? "").trim()
    const after = (next[key] ?? "").trim()
    if (before !== after) out[key] = after
  }
  return Object.keys(out).length > 0 ? out : null
}

const FIRST_PAYMENT_RE = /^\d{4}-\d{2}-\d{2}$/

/** 보내기 전 확인 — 지금은 First Payment 날짜 모양만(빈 값은 비우기). 틀리면 문구, 맞으면 null. */
export function attributeInputProblem(attributes: DirectAttributes): string | null {
  const firstPayment = attributes.firstPayment?.trim()
  if (firstPayment && !FIRST_PAYMENT_RE.test(firstPayment)) return "First Payment 는 YYYY-MM-DD 로 적어 주세요"
  return null
}

export interface DirectAttributeEditorProps {
  /** 지금 시트 값(미러가 실어 주는 것만 — 모르는 칸은 빈 값). 행이 바뀌면 폼을 다시 채운다. */
  initial: DirectAttributes
  /** 고칠 수 없으면(남의 행 · 시트 행이 아님) 그 까닭. 있으면 입력을 잠근다. */
  lockedReason?: string | null
  sheetHref?: string | null
  /** 바뀐 칸만 넘긴다. 결과 문구(성공 · 서버 거절 문구 그대로)를 돌려준다. */
  onSave: (attributes: DirectAttributes) => Promise<{ ok: boolean; message: string }>
}

// 다른 행을 고르면 부모가 key 를 바꿔 새로 연다(진행 중 입력은 버린다 — 행마다 다른 시트 칸이다).
export function DirectAttributeEditor({ initial, lockedReason = null, sheetHref = null, onSave }: DirectAttributeEditorProps) {
  const [open, setOpen] = useState(false)
  const [values, setValues] = useState<DirectAttributes>(initial)
  const [saving, setSaving] = useState(false)
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null)
  const panelId = useId()

  const changed = changedAttributes(initial, values)
  const problem = changed ? attributeInputProblem(changed) : null

  const submit = async () => {
    if (!changed || problem || saving || lockedReason) return
    setSaving(true)
    setFeedback(null)
    try {
      const result = await onSave(changed)
      setFeedback({ ok: result.ok, text: result.message })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="mt-3 rounded-lg border border-[rgba(0,0,0,0.08)] bg-[#FAFAF8] p-3" data-direct-attributes="">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen((value) => !value)}
          className="inline-flex items-center gap-1 text-[12px] font-bold text-[#111110] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#084734]"
        >
          {open ? <ChevronDown aria-hidden className="h-3.5 w-3.5" /> : <ChevronRight aria-hidden className="h-3.5 w-3.5" />}
          시트 속성 고치기
        </button>
        {sheetHref ? (
          <a
            href={sheetHref}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#084734] underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#084734]"
          >
            <ExternalLink aria-hidden className="h-3 w-3" />
            {DIRECT_OPEN_IN_SHEET_LABEL}
          </a>
        ) : null}
      </div>
      {open ? (
        <div id={panelId} className="mt-2">
          {lockedReason ? <p className="mb-2 text-[11px] text-[#615D59]">{lockedReason}</p> : null}
          <p className="mb-2 text-[10.5px] text-[#615D59]">바뀐 칸만 시트에 바로 씁니다 · Status · Sum · 월 합계는 시트 수식이라 고치지 않습니다</p>
          <div className="grid grid-cols-2 gap-2">
            {DIRECT_ATTRIBUTE_FIELDS.map((field) => (
              <label key={field.key} className={`flex flex-col gap-0.5 text-[10.5px] font-bold text-[#615D59] ${field.key === "remark" ? "col-span-2" : ""}`}>
                {field.label}
                <input
                  type="text"
                  value={values[field.key] ?? ""}
                  placeholder={field.placeholder}
                  disabled={Boolean(lockedReason) || saving}
                  onChange={(event) => setValues((current) => ({ ...current, [field.key]: event.target.value }))}
                  className="h-8 rounded-md border border-[#8A857F] bg-white px-2 text-[12px] font-normal text-[#111110] outline-none placeholder:text-[#78736D] focus:border-[#084734] focus-visible:ring-2 focus-visible:ring-[#084734]/25 disabled:bg-[#F6F5F4]"
                />
              </label>
            ))}
          </div>
          <div className="mt-2 flex items-center justify-between gap-2">
            <p role="status" className={`min-w-0 text-[11px] ${problem || feedback?.ok === false ? "text-[#B43E3E]" : "text-[#084734]"}`}>
              {problem ?? feedback?.text ?? ""}
            </p>
            <button
              type="button"
              onClick={() => void submit()}
              disabled={!changed || Boolean(problem) || saving || Boolean(lockedReason)}
              className="inline-flex h-8 shrink-0 items-center rounded-md bg-[#084734] px-3 text-[12px] font-bold text-white transition hover:bg-[#065C41] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#084734]"
            >
              {saving ? "시트에 쓰는 중…" : "시트에 저장"}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
