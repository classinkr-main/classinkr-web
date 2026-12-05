// 갈매봇 대화 API 본문 검사 — { messages: [{ role, text }], pageContext?: { path, label, entity? }, customer?: { recentKey?, pickedKey? } }.
// 순수 함수다. 화면 맥락은 어드민 경로만 받는다(그 밖은 버린다).
import type { AdminAiEntity, AdminAiPageContext } from "../types"

export const MAX_MESSAGES = 12
export const MAX_TEXT = 1000
/** 본문 상한 — 메시지 12개 × 1000자에 화면 맥락을 더해도 넉넉하다. 넘으면 읽기 전에 413(검토 안전-5). */
export const MAX_BODY_BYTES = 64 * 1024

export interface ChatRequestBody {
  text: string
  history: string[]
  context: AdminAiPageContext | null
  /** 대화 상태 고객 키(앞 턴에서 정해진 고객·이번에 후보에서 고른 고객). 꼴이 틀린 키는 버린다(색인에 없는 키도 해석기가 버린다). */
  customer?: { recentKey?: string; pickedKey?: string }
}

/** 통합 고객 키 꼴 — lead:… · neo:… · customer:…(영숫자와 :_%.- 만). */
const CUSTOMER_KEY = /^(?:lead|neo|customer):[A-Za-z0-9:_%.-]{1,120}$/

function parseCustomerState(raw: unknown): ChatRequestBody["customer"] {
  if (!isRecord(raw)) return undefined
  const recentKey = typeof raw.recentKey === "string" && CUSTOMER_KEY.test(raw.recentKey) ? raw.recentKey : undefined
  const pickedKey = typeof raw.pickedKey === "string" && CUSTOMER_KEY.test(raw.pickedKey) ? raw.pickedKey : undefined
  return recentKey || pickedKey ? { ...(recentKey ? { recentKey } : {}), ...(pickedKey ? { pickedKey } : {}) } : undefined
}

const ENTITY_TYPES = new Set<AdminAiEntity["type"]>(["lead", "customer", "deal", "quote", "hardware_item", "hardware_movement"])

const isRecord = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v)

/** 연락처 꼴(전화·이메일) — 화면 맥락 이름표에 들어 있으면 버린다. 이름표는 배송 예정의 받는 곳으로 저장될 수 있다. */
const CONTACT_LIKE = /\d{2,4}[-.\s]?\d{3,4}[-.\s]?\d{4}|[^\s@]+@[^\s@]+\.[^\s@]+/
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/g

/** 어드민 경로만 받는다. 상위 경로(..)·빈 마디(//)·역슬래시는 거절한다(검토 안전-5). */
function safeAdminPath(raw: unknown): string | null {
  const path = typeof raw === "string" ? raw.trim() : ""
  if (!/^\/admin(?:\/|$|\?)/.test(path) || path.length > 300) return null
  const pathname = path.split(/[?#]/)[0]
  if (pathname.includes("//") || pathname.includes("\\") || /(?:^|\/)\.{1,2}(?:\/|$)/.test(pathname) || /%2e|%2f|%5c/i.test(pathname)) return null
  return path
}

function cleanLabel(raw: unknown): string {
  const label = typeof raw === "string" ? raw.replace(CONTROL_CHARS, " ").trim().slice(0, 80) : ""
  return CONTACT_LIKE.test(label) ? "" : label
}

function parseContext(raw: unknown): AdminAiPageContext | null {
  if (!isRecord(raw)) return null
  const path = safeAdminPath(raw.path)
  if (!path) return null
  const label = cleanLabel(raw.label)
  let entity: AdminAiEntity | undefined
  if (isRecord(raw.entity)) {
    const { type, id, label: entityLabel } = raw.entity
    if (typeof type === "string" && ENTITY_TYPES.has(type as AdminAiEntity["type"]) && typeof id === "string" && /^[A-Za-z0-9:_-]{1,80}$/.test(id)) {
      entity = { type: type as AdminAiEntity["type"], id, label: cleanLabel(entityLabel) }
    }
  }
  return { path, label, ...(entity ? { entity } : {}) }
}

export function parseChatBody(raw: unknown): { ok: true; value: ChatRequestBody } | { ok: false; error: string } {
  if (!isRecord(raw)) return { ok: false, error: "본문은 JSON 객체여야 합니다." }
  if (!Array.isArray(raw.messages) || raw.messages.length === 0) return { ok: false, error: "messages 가 필요합니다." }
  const messages = raw.messages.slice(-MAX_MESSAGES)
  const parsed: Array<{ role: "user" | "assistant"; text: string }> = []
  for (const message of messages) {
    if (!isRecord(message) || (message.role !== "user" && message.role !== "assistant") || typeof message.text !== "string") {
      return { ok: false, error: "messages 의 각 항목은 { role: user|assistant, text } 입니다." }
    }
    parsed.push({ role: message.role, text: message.text })
  }
  const last = parsed.at(-1)
  if (!last || last.role !== "user") return { ok: false, error: "마지막 메시지는 사용자 질문이어야 합니다." }
  const text = last.text.trim()
  if (!text) return { ok: false, error: "질문이 비어 있습니다." }
  if (text.length > MAX_TEXT) return { ok: false, error: `질문은 ${MAX_TEXT}자까지입니다.` }
  const history = parsed
    .slice(0, -1)
    .filter((m) => m.role === "user")
    .map((m) => m.text.trim().slice(0, MAX_TEXT))
    .filter(Boolean)
    .slice(-4)
  const customer = parseCustomerState(raw.customer)
  return { ok: true, value: { text, history, context: parseContext(raw.pageContext), ...(customer ? { customer } : {}) } }
}
