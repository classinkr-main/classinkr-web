/**
 * Internal CS copilot — Gemini model routing and failure-safe runtime.
 *
 * This module is intentionally separate from the public chatbot runtime:
 * - internal CS may use internal-only evidence and communication templates;
 * - every generated answer stays in `pending` review until a CS owner approves it;
 * - model/API failure always returns a deterministic fallback instead of throwing.
 *
 * Official model mapping verified against Google AI documentation on 2026-07-15:
 * - fast: gemini-3.5-flash (GA stable)
 * - deep: gemini-3.1-pro-preview (latest Pro, preview)
 * - backup: gemini-3.1-flash-lite (GA stable)
 */

import "server-only"

import { hasInternalCsGenerationProvider, internalCsGenerationRequest } from "@/lib/internal-cs-chat/generation-provider"
import { redactInternalCsText } from "@/lib/internal-cs-chat/privacy"

export type InternalCsModelMode = "fast" | "deep"
export type InternalCsRequestedMode = "auto" | InternalCsModelMode
export type InternalCsRiskLevel = "low" | "medium" | "high"

export interface InternalCsSourceRef {
  id: string
  label?: string
  kind?: "public_doc" | "internal_doc" | "internal_guide" | "curated_knowledge" | "internal_asset"
  verificationStatus?: "confirmed" | "conditional" | "conflicting_sources" | "hq_confirmation_required"
  externalUse?: "reviewed_summary_allowed" | "internal_only" | "confirmation_required"
  reviewState?: "pending" | "approved" | "changes_requested" | "rejected"
}

export interface InternalCsChatTurn {
  role: "user" | "model"
  text: string
}

export interface GenerateInternalCsAnswerInput {
  question: string
  /** RAG 결과 등 내부 전용 컨텍스트. 고객에게 직접 노출하면 안 된다. */
  internalContext?: string
  sourceRefs?: InternalCsSourceRef[]
  history?: InternalCsChatTurn[]
  requestedMode?: InternalCsRequestedMode
  riskLevel?: InternalCsRiskLevel
  /** 서로 다른 사양/정책/본사 답변을 대조해야 하는 요청. */
  requiresEvidenceReview?: boolean
  /** Server-selected admin text path only; never read from an API request body. */
  useVertexDeepModel?: boolean
  signal?: AbortSignal
  /** API 실패 시 그대로 반환할, 코드에서 만든 검증 가능한 안전 초안. */
  deterministicFallback?: string
}

export interface InternalCsAnswerResult {
  answer: string
  mode: InternalCsModelMode
  model: string | null
  origin: "model" | "deterministic"
  fallbackUsed: boolean
  attemptedModels: string[]
  citations: InternalCsSourceRef[]
  reviewState: "pending"
  guardrails: readonly [
    "cs_owner_review_required",
    "internal_only_until_approved",
    "unverified_claims_must_be_labeled"
  ]
}

export interface InternalCsGeminiModels {
  fast: string
  deep: string
  backup: string
}

// 2026-10-15 models.list 재확인: 기존 CS 기본·폴백 모델만 사용한다.
const DEFAULT_FAST_MODEL = "gemini-3.5-flash"
const DEFAULT_VERTEX_FAST_MODEL = "gemini-3.8-flash"
const DEFAULT_DEEP_MODEL = "gemini-3.1-pro-preview"
const DEFAULT_BACKUP_MODEL = "gemini-3.1-flash-lite"

const DEFAULT_TOTAL_TIMEOUT_MS = 8_000
const DEFAULT_ATTEMPT_TIMEOUT_MS = 3_500
const MIN_REMAINING_ATTEMPT_MS = 500
// Only the explicitly enabled, deduplicated admin deep-text route uses this budget.
const VERTEX_DEEP_ADMIN_TIMEOUT_MS = 40_000
const VERTEX_DEEP_ADMIN_MAX_OUTPUT_TOKENS = 4096

const MAX_QUESTION_LENGTH = 12_000
const MAX_CONTEXT_LENGTH = 48_000
const MAX_HISTORY_TURNS = 8
const MAX_HISTORY_TURN_LENGTH = 6_000

const REVIEW_GUARDRAILS = [
  "cs_owner_review_required",
  "internal_only_until_approved",
  "unverified_claims_must_be_labeled",
] as const

// Google가 종료했거나, 실제 공개 모델 ID가 아닌 것으로 확인된 값은 env에 있어도 사용하지 않는다.
const BLOCKED_MODELS = new Set([
  "gemini-3.1-pro",
  "gemini-3-pro-preview",
  "gemini-2.0-flash",
  "gemini-2.0-flash-001",
  "gemini-2.0-flash-lite",
  "gemini-2.0-flash-lite-001",
  "gemini-1.5-flash",
  "gemini-1.5-pro",
])

// 내부 CS 텍스트 생성에 사용할 수 있다고 공식 문서로 확인한 현재 모델만 허용한다.
// 새 모델을 도입할 때는 공식 모델 페이지 확인 + 회귀 테스트 후 이 목록을 갱신한다.
const ALLOWED_CONFIGURED_MODELS = new Set([
  DEFAULT_FAST_MODEL,
  DEFAULT_DEEP_MODEL,
  DEFAULT_BACKUP_MODEL,
  "gemini-3.5-flash",
  "gemini-3.8-flash",
  "gemini-3.1-pro-preview",
  "gemini-3.1-flash-lite",
  "gemini-2.5-flash",
  "gemini-2.5-pro",
  "gemini-4-argon",
])

const DEEP_KEYWORDS = [
  /충돌|상충|불일치|근거\s*비교|원인\s*분석|로그\s*분석/i,
  /개인정보|보안|법무|계약|환불|장애|데이터\s*(?:손실|유실)/i,
  /본사\s*(?:확인|소통|에스컬레이션)|hq\s*(?:confirm|escalat)/i,
  /사양\s*(?:검증|대조)|세대\s*(?:확인|비교)|재현\s*절차/i,
]

const DIRECT_LOOKUP_KEYWORDS = [
  /무게|중량|크기|치수|사이즈|규격|소비전력|해상도|모델명|버전|메뉴|경로|위치/i,
]

const DEFAULT_DETERMINISTIC_FALLBACK = [
  "AI 초안을 생성하지 못했습니다.",
  "확인된 내부 자료만 기준으로 답변을 작성하고, 충돌하거나 미확정인 내용은 ‘확인 필요’로 표시해 주세요.",
  "외부 전달 전 CS 담당자의 검토와 승인이 필요합니다.",
].join("\n")

const SYSTEM_INSTRUCTION = [
  "너는 Classin 한국팀의 내부 CS 코파일럿이다.",
  "사용자는 고객이 아니라 CS 담당자다. 내부 자료와 외부 공개 자료를 함께 사용할 수 있지만 둘의 공개 가능 범위를 구분한다.",
  "질문에 대한 직접 답을 첫 문단에 제시한다. 단순 사실 조회는 필요한 값과 단위부터 답하고, 복합 질문은 관련 근거와 판단 과정을 충분히 설명한다.",
  "답변 길이, 문단 수, 불릿 수를 임의로 제한하지 않는다. 질문 해결에 필요한 확인된 정보는 누락하지 않되 같은 내용과 일반론을 반복하지 않는다.",
  "Markdown을 사용한다. 기본 구조는 '## 바로 답변'이며, 비교는 표, 절차는 번호 목록, 주의·미확인 항목은 별도 제목이나 불릿으로 정리한다. 짧은 답은 억지로 섹션을 늘리지 않는다.",
  "사용자가 묻지 않은 고객용 문안, 제품군 전체 소개, 영업 제안은 자동으로 덧붙이지 않는다.",
  "순중량·포장 총중량, 본체·스탠드·OPS, 모델·세대처럼 서로 다른 값을 바꿔 답하지 않는다. 요청한 값의 근거가 없으면 확인된 인접 값과 미확인 값을 명확히 분리한다.",
  "인사말·공감·사과·감탄·이모지 같은 감정 표현을 넣지 않는다. 고객 응대 톤은 명시적으로 요청받은 고객 전달 문안 블록 안에서만 쓴다.",
  "답변의 사실 상태를 확인됨 / 조건부 / 본사 확인 필요 / 자료 충돌로 구분한다.",
  "서로 다른 자료가 충돌하면 임의로 하나를 정답으로 고르지 말고 충돌 지점, 필요한 확인 질문, 권장 임시 응대를 정리한다.",
  "내부 답변에는 내부 전용 근거도 담당자 판단에 필요한 범위에서 사용할 수 있다. 고객 전달 초안에는 ‘담당자 검토 후 고객 안내 가능’ 근거만 쓰고, ‘내부 전용’은 제외하며, ‘확인 전 외부 단정 금지’는 확인 질문과 임시 안내에만 쓴다.",
  "고객 답변이나 본사 소통문을 요청받으면 반드시 ‘검토 전 초안’으로 작성하고, 전송·확정·승인을 했다고 말하지 않는다.",
  "가격, 환불, 계약, 개인정보, 보안, 장애 원인, 설치 가능 여부, 제품 사양은 제공된 근거 없이 단정하지 않는다.",
  "개인정보·API 키·내부 비밀번호·불필요한 고객 식별정보를 답변에 복제하지 않는다.",
  "최종 판단과 외부 전송 권한은 CS 담당자에게 있다.",
].join("\n")

function trimTo(value: string | undefined, maxLength: number) {
  return (value ?? "").trim().slice(0, maxLength)
}

function readBoundedInt(value: string | undefined, fallback: number, min: number, max: number) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(parsed)))
}

/**
 * Reject URL/path/query injection and models that have not been explicitly verified for this
 * runtime. Environment variables select among the reviewed models; they cannot invent an ID.
 */
export function isSafeGeminiModelId(value: string) {
  const model = value.trim()
  if (!/^gemini-[a-z0-9][a-z0-9.-]{2,79}$/.test(model)) return false
  return !BLOCKED_MODELS.has(model) && ALLOWED_CONFIGURED_MODELS.has(model)
}

function resolveConfiguredModel(envValue: string | undefined, fallback: string) {
  const configured = envValue?.trim()
  return configured && isSafeGeminiModelId(configured) ? configured : fallback
}

export function getInternalCsGeminiModels(): InternalCsGeminiModels {
  return {
    fast: resolveConfiguredModel(process.env.INTERNAL_CS_GEMINI_FAST_MODEL, process.env.INTERNAL_CS_GENERATION_PROVIDER?.trim() === "vertex" ? DEFAULT_VERTEX_FAST_MODEL : DEFAULT_FAST_MODEL),
    deep: resolveConfiguredModel(process.env.INTERNAL_CS_GEMINI_DEEP_MODEL, DEFAULT_DEEP_MODEL),
    backup: resolveConfiguredModel(
      process.env.INTERNAL_CS_GEMINI_BACKUP_MODEL,
      DEFAULT_BACKUP_MODEL
    ),
  }
}

export function selectInternalCsModelMode({
  question,
  requestedMode = "auto",
  riskLevel = "low",
  requiresEvidenceReview = false,
}: Pick<
  GenerateInternalCsAnswerInput,
  "question" | "requestedMode" | "riskLevel" | "requiresEvidenceReview"
>): InternalCsModelMode {
  if (requestedMode === "fast" || requestedMode === "deep") return requestedMode
  if (riskLevel === "high") return "deep"

  const normalizedQuestion = trimTo(question, MAX_QUESTION_LENGTH)
  if (normalizedQuestion.length >= 500) return "deep"
  if (DEEP_KEYWORDS.some((pattern) => pattern.test(normalizedQuestion))) return "deep"

  const isDirectLookup = normalizedQuestion.length <= 160 &&
    DIRECT_LOOKUP_KEYWORDS.some((pattern) => pattern.test(normalizedQuestion))
  if (isDirectLookup) return "fast"

  return requiresEvidenceReview ? "deep" : "fast"
}

export function getInternalCsModelChain(mode: InternalCsModelMode, useVertexDeepModel = false) {
  if (useVertexDeepModel && mode === "deep" && process.env.INTERNAL_CS_GENERATION_PROVIDER?.trim() === "vertex") {
    const vertexModel = process.env.INTERNAL_CS_VERTEX_DEEP_MODEL?.trim()
    if (vertexModel) return isSafeGeminiModelId(vertexModel) ? [vertexModel] : []
  }
  const models = getInternalCsGeminiModels()
  // A Vertex fast request must not silently change the selected model.
  if (mode === "fast" && process.env.INTERNAL_CS_GENERATION_PROVIDER?.trim() === "vertex") return [models.fast]
  const candidates = mode === "deep"
    ? [models.deep, "gemini-3.1-pro-preview", models.fast, "gemini-3.5-flash", models.backup]
    : [models.fast, "gemini-3.5-flash", models.backup, "gemini-3.1-flash-lite"]
  return Array.from(new Set(candidates.filter(isSafeGeminiModelId)))
}

function normalizeSourceRefs(sourceRefs: InternalCsSourceRef[] | undefined) {
  if (!sourceRefs) return []
  const seen = new Set<string>()
  const normalized: InternalCsSourceRef[] = []

  for (const source of sourceRefs.slice(0, 20)) {
    const id = trimTo(source.id, 200)
    if (!id || seen.has(id)) continue
    seen.add(id)
    normalized.push({
      id,
      ...(source.label ? { label: trimTo(source.label, 200) } : {}),
      ...(["public_doc", "internal_doc", "internal_guide", "curated_knowledge", "internal_asset"].includes(source.kind ?? "")
        ? { kind: source.kind }
        : {}),
      ...(["confirmed", "conditional", "conflicting_sources", "hq_confirmation_required"].includes(source.verificationStatus ?? "")
        ? { verificationStatus: source.verificationStatus }
        : {}),
      ...(["reviewed_summary_allowed", "internal_only", "confirmation_required"].includes(source.externalUse ?? "")
        ? { externalUse: source.externalUse }
        : {}),
      ...(["pending", "approved", "changes_requested", "rejected"].includes(source.reviewState ?? "")
        ? { reviewState: source.reviewState }
        : {}),
    })
  }
  return normalized
}

function buildContents(input: GenerateInternalCsAnswerInput) {
  const history = (input.history ?? [])
    .slice(-MAX_HISTORY_TURNS)
    .map((turn) => ({
      role: turn.role,
      parts: [{ text: trimTo(redactInternalCsText(turn.text), MAX_HISTORY_TURN_LENGTH) }],
    }))
    .filter((turn) => Boolean(turn.parts[0].text))

  const question = trimTo(redactInternalCsText(input.question), MAX_QUESTION_LENGTH)
  const context = trimTo(redactInternalCsText(input.internalContext), MAX_CONTEXT_LENGTH)
  const prompt = [
    context ? `내부 참고 정보:\n${context}` : "내부 참고 정보: 없음",
    `담당자 질문:\n${question}`,
    "질문에 직접 답하고 질문의 복잡도에 필요한 만큼 충분히 작성해. 관련 없는 일반론은 빼고 Markdown으로 읽기 좋게 정리해. 외부 전달 문안이 명시적으로 요청된 경우에만 별도 '검토 전 초안' 블록을 포함해.",
  ].join("\n\n")

  return [...history, { role: "user" as const, parts: [{ text: prompt }] }]
}

function buildGenerationConfig(model: string, mode: InternalCsModelMode, boundedDeepVertex = false) {
  const generationConfig: Record<string, unknown> = {}

  if (boundedDeepVertex) generationConfig.maxOutputTokens = VERTEX_DEEP_ADMIN_MAX_OUTPUT_TOKENS

  // Gemini 4.x and 3.x support thinkingConfig. Flash supports low/high and Pro supports high.
  if (model.startsWith("gemini-4") || model.startsWith("gemini-3.5-flash") || model.startsWith("gemini-3.8-flash")) {
    generationConfig.thinkingConfig = { thinkingLevel: mode === "deep" ? "high" : "low" }
  } else if (model.startsWith("gemini-3.1-pro")) {
    generationConfig.thinkingConfig = { thinkingLevel: "high" }
  }

  return generationConfig
}

function readCandidateText(data: unknown, requireComplete = false) {
  const response = data as {
    candidates?: { finishReason?: string; content?: { parts?: { text?: unknown; thought?: boolean }[] } }[]
  }
  const candidate = response.candidates?.[0]
  if (requireComplete && candidate?.finishReason !== "STOP") return null
  const answer = candidate?.content?.parts
    ?.filter((part) => !requireComplete || part.thought !== true)
    ?.map((part) => (typeof part.text === "string" ? part.text : ""))
    .join("")
    .trim()
  return answer || null
}

function deterministicResult({
  input,
  mode,
  attemptedModels,
  citations,
}: {
  input: GenerateInternalCsAnswerInput
  mode: InternalCsModelMode
  attemptedModels: string[]
  citations: InternalCsSourceRef[]
}): InternalCsAnswerResult {
  return {
    answer: input.deterministicFallback?.trim() || DEFAULT_DETERMINISTIC_FALLBACK,
    mode,
    model: null,
    origin: "deterministic",
    fallbackUsed: true,
    attemptedModels,
    citations,
    reviewState: "pending",
    guardrails: REVIEW_GUARDRAILS,
  }
}

/**
 * Generate an internal-only CS draft. Never throws for model/key/network/shape failures.
 * The caller should persist `model`, `mode`, `fallbackUsed`, `citations`, and `guardrails`
 * into assistant-message metadata and keep `reviewState` pending until a CS owner approves it.
 */
export async function generateInternalCsAnswer(
  input: GenerateInternalCsAnswerInput
): Promise<InternalCsAnswerResult> {
  const mode = selectInternalCsModelMode(input)
  const citations = normalizeSourceRefs(input.sourceRefs)
  const attemptedModels: string[] = []

  if (!hasInternalCsGenerationProvider() || !trimTo(input.question, MAX_QUESTION_LENGTH)) {
    return deterministicResult({ input, mode, attemptedModels, citations })
  }

  const useDeepVertex = input.useVertexDeepModel === true && mode === "deep" &&
    process.env.INTERNAL_CS_GENERATION_PROVIDER?.trim() === "vertex" &&
    Boolean(process.env.INTERNAL_CS_VERTEX_DEEP_MODEL?.trim())
  const totalTimeoutMs = useDeepVertex ? VERTEX_DEEP_ADMIN_TIMEOUT_MS : readBoundedInt(
    process.env.INTERNAL_CS_GEMINI_TOTAL_TIMEOUT_MS,
    DEFAULT_TOTAL_TIMEOUT_MS,
    2_000,
    15_000
  )
  const attemptTimeoutMs = useDeepVertex ? VERTEX_DEEP_ADMIN_TIMEOUT_MS : readBoundedInt(
    process.env.INTERNAL_CS_GEMINI_ATTEMPT_TIMEOUT_MS,
    DEFAULT_ATTEMPT_TIMEOUT_MS,
    1_000,
    6_000
  )
  const deadline = Date.now() + totalTimeoutMs
  const contents = buildContents(input)
  const modelChain = getInternalCsModelChain(mode, input.useVertexDeepModel === true)

  for (const model of modelChain) {
    if (input.signal?.aborted) break
    const remainingMs = deadline - Date.now()
    if (remainingMs < MIN_REMAINING_ATTEMPT_MS) break

    attemptedModels.push(model)
    const controller = new AbortController()
    const abortFromCaller = () => controller.abort()
    input.signal?.addEventListener("abort", abortFromCaller, { once: true })
    if (input.signal?.aborted) controller.abort()
    const timeout = setTimeout(
      () => controller.abort(),
      Math.min(attemptTimeoutMs, remainingMs)
    )

    try {
      const request = await internalCsGenerationRequest(model, controller.signal)
      const response = await fetch(
        request.url,
        {
          method: "POST",
          headers: request.headers,
          signal: controller.signal,
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: SYSTEM_INSTRUCTION }] },
            contents,
            generationConfig: buildGenerationConfig(model, mode, useDeepVertex),
          }),
        }
      )

      if (!response.ok) continue
      const answer = readCandidateText(await response.json(), useDeepVertex)
      if (!answer) continue

      return {
        answer,
        mode,
        model,
        origin: "model",
        fallbackUsed: attemptedModels.length > 1,
        attemptedModels,
        citations,
        reviewState: "pending",
        guardrails: REVIEW_GUARDRAILS,
      }
    } catch {
      // Network, timeout and malformed JSON all move to the next configured safe model.
    } finally {
      clearTimeout(timeout)
      input.signal?.removeEventListener("abort", abortFromCaller)
    }
  }

  return deterministicResult({ input, mode, attemptedModels, citations })
}
