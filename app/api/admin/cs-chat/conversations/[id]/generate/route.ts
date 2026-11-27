import { NextRequest, NextResponse } from "next/server"

import { CRM_STAFF_ADMIN_API_ROLES, requireVerifiedAdminContext } from "@/lib/admin-auth"
import { normalizeTopicTags } from "@/lib/chatbot/topic-crosswalk"
import { buildInternalCsCopilotContext } from "@/lib/internal-cs-chat/context"
import { ingestInternalCsGap } from "@/lib/internal-cs-chat/gap-ingest"
import {
  generateInternalCsAnswer,
  selectInternalCsModelMode,
  type InternalCsChatTurn,
  type InternalCsRequestedMode,
} from "@/lib/internal-cs-chat/gemini"
import { redactInternalCsText } from "@/lib/internal-cs-chat/privacy"
import { requiresInternalCsKnowledgeReview, selectInternalCsKnowledge } from "@/lib/internal-cs-chat/knowledge"
import { claimDeepGeneration, finishDeepGeneration, type DeepGenerationLease } from "@/lib/internal-cs-chat/deep-generation-lease"
import { RequestDeadlineError, withinRequestBudget } from "@/lib/request-budget"
import {
  createInternalCsMessage,
  getInternalCsConversation,
  isInternalCsChatNotReadyError,
  isInternalCsMessagePartialSaveError,
  type InternalCsAssetRow,
  type InternalCsMessageRow,
} from "@/lib/repositories/internal-cs-chat"

type Context = { params: Promise<{ id: string }> }
// The admin-only 40s deep model budget and bounded context leave time to persist.
// The distributed lease outlives this function by 30s for crash containment.
export const maxDuration = 90

const REQUESTED_MODES = new Set<InternalCsRequestedMode>(["auto", "fast", "deep"])
const MAX_QUESTION_LENGTH = 1_000
const REQUEST_BUDGET_MS = 80_000

function actorName(admin: { name?: string; userId?: string; role: string }) {
  return admin.name?.trim() || admin.userId || admin.role
}

function buildApprovedHistory(messages: InternalCsMessageRow[]): InternalCsChatTurn[] {
  return messages
    .filter((message) => {
      if (message.role === "user") return true
      return message.role === "assistant" && message.review_state === "approved"
    })
    .slice(-8)
    .map((message) => ({
      role: message.role === "assistant" ? "model" as const : "user" as const,
      text: message.role === "assistant" && message.corrected_content
        ? message.corrected_content
        : message.content,
    }))
}

function compactAssetList(value: unknown, limit = 12) {
  if (!Array.isArray(value)) return []
  return value
    .filter((item): item is string => typeof item === "string" && Boolean(item.trim()))
    .map((item) => redactInternalCsText(item.trim()).slice(0, 500))
    .slice(0, limit)
}

export function buildInternalCsAssetEvidence(assets: InternalCsAssetRow[]) {
  const usable = assets
    .filter((asset) => (
      asset.review_state === "approved" &&
      Boolean(asset.corrected_analysis?.trim() || asset.analysis_summary?.trim())
    ))
    .slice(-5)

  return {
    text: usable.map((asset, index) => {
      const correctedAnalysis = asset.corrected_analysis?.trim()
      // Once a reviewer corrects an image analysis, do not reintroduce contradicted OCR or
      // observations from the original model payload into factual generation context.
      const extractedText = correctedAnalysis
        ? []
        : compactAssetList(asset.analysis_payload?.extractedText)
      const observations = correctedAnalysis
        ? []
        : compactAssetList(asset.analysis_payload?.observations)
      const sensitiveWarnings = correctedAnalysis
        ? []
        : compactAssetList(asset.analysis_payload?.sensitiveDataWarnings, 6)
      const fileName = redactInternalCsText(asset.original_file_name)
      const summary = redactInternalCsText(correctedAnalysis || asset.analysis_summary)
      return [
        `[Attached image ${index + 1}: ${fileName}]`,
        "Review state: approved",
        `Analysis summary: ${summary}`,
        extractedText.length ? `Visible text: ${extractedText.join(" | ")}` : "",
        observations.length ? `Visible observations: ${observations.join(" | ")}` : "",
        sensitiveWarnings.length ? `Sensitive-data warnings: ${sensitiveWarnings.join(" | ")}` : "",
      ].filter(Boolean).join("\n")
    }).join("\n\n"),
    sourceRefs: usable.map((asset) => ({
      id: `internal-cs-asset:${asset.id}`,
      label: `Attached image: ${redactInternalCsText(asset.original_file_name)}`,
      kind: "internal_asset" as const,
      reviewState: "approved" as const,
    })),
    count: usable.length,
  }
}

function errorStatus(error: unknown) {
  return isInternalCsChatNotReadyError(error) ? 503 : 500
}

export async function POST(req: NextRequest, context: Context) {
  const requestDeadline = new Date(Date.now() + REQUEST_BUDGET_MS).toISOString()
  const signal = AbortSignal.any([req.signal, AbortSignal.timeout(REQUEST_BUDGET_MS)])
  let admin: Awaited<ReturnType<typeof requireVerifiedAdminContext>>
  try {
    admin = await withinRequestBudget(() => requireVerifiedAdminContext(req, CRM_STAFF_ADMIN_API_ROLES), signal)
  } catch {
    return NextResponse.json({ error: "인증을 확인하지 못했습니다. 다시 시도해 주세요." }, { status: signal.aborted ? 504 : 503 })
  }
  if (admin instanceof NextResponse) return admin

  const body = await withinRequestBudget(() => req.json(), signal).catch(() => null)
  if (signal.aborted) return NextResponse.json({ error: "요청 시간이 초과되었습니다." }, { status: 504 })
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 })
  }

  const raw = body as Record<string, unknown>
  const question = typeof raw.question === "string" ? raw.question.trim() : ""
  if (!question) {
    return NextResponse.json({ error: "question is required" }, { status: 400 })
  }
  if (question.length > MAX_QUESTION_LENGTH) {
    return NextResponse.json(
      { error: `question must be ${MAX_QUESTION_LENGTH} characters or fewer` },
      { status: 400 }
    )
  }

  const requestedMode = raw.requestedMode === undefined ? "auto" : raw.requestedMode
  if (typeof requestedMode !== "string" || !REQUESTED_MODES.has(requestedMode as InternalCsRequestedMode)) {
    return NextResponse.json({ error: "requestedMode must be auto, fast, or deep" }, { status: 400 })
  }
  if (
    raw.requiresEvidenceReview !== undefined &&
    typeof raw.requiresEvidenceReview !== "boolean"
  ) {
    return NextResponse.json({ error: "requiresEvidenceReview must be a boolean" }, { status: 400 })
  }

  let id: string
  try {
    ;({ id } = await withinRequestBudget(() => context.params, signal))
  } catch {
    return NextResponse.json({ error: "요청 시간이 초과되었습니다." }, { status: 504 })
  }
  const actor = actorName(admin)
  let userMessage: InternalCsMessageRow | null = null
  let assistantMessage: InternalCsMessageRow | null = null
  let phase: "lookup" | "user_write" | "context" | "generation" | "assistant_write" | "gap" = "lookup"
  let lease: DeepGenerationLease | null = null
  const deepVertexEnabled = process.env.INTERNAL_CS_VERTEX_DEEP_ENABLED?.trim() === "1"
  const requestId = typeof raw.requestId === "string" ? raw.requestId.trim() : ""

  try {
    const loaded = await withinRequestBudget(() => getInternalCsConversation(id), signal)
    if (!loaded) {
      return NextResponse.json(
        {
          error: "Conversation not found",
          result: {
            userMessageSaved: false,
            userMessageId: null,
            assistantMessageSaved: false,
          },
        },
        { status: 404 }
      )
    }

    const riskLevel = loaded.conversation.priority === "urgent" || loaded.conversation.priority === "high" ? "high" : "low"
    const preflightReview = raw.requiresEvidenceReview === true || (deepVertexEnabled && selectInternalCsKnowledge(question, loaded.conversation.tags).entries.some(requiresInternalCsKnowledgeReview))
    const selectedMode = selectInternalCsModelMode({ question, requestedMode: requestedMode as InternalCsRequestedMode, riskLevel, requiresEvidenceReview: preflightReview })
    const useDeepVertex = deepVertexEnabled && selectedMode === "deep"
    if (useDeepVertex && (loaded.assets?.length ?? 0) > 0) {
      return NextResponse.json({ error: "심층 검토는 텍스트 전용입니다. 첨부가 없는 대화에서 다시 시도해 주세요." }, { status: 400 })
    }

    if (useDeepVertex) {
      if (process.env.INTERNAL_CS_GENERATION_PROVIDER?.trim() !== "vertex" || process.env.INTERNAL_CS_VERTEX_DEEP_MODEL?.trim() !== "gemini-4-argon") {
        return NextResponse.json({ error: "심층 Vertex AI 모델 설정을 확인해 주세요." }, { status: 503 })
      }
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) {
        return NextResponse.json({ error: "요청 식별자가 필요합니다. 화면을 새로고침한 뒤 다시 시도해 주세요." }, { status: 400 })
      }
      const claim = await withinRequestBudget(() => claimDeepGeneration({ conversationId: id, requestId }), signal).catch(() => ({ status: "unavailable" as const }))
      if (claim.status !== "claimed") {
        return NextResponse.json({ error: claim.status === "unavailable" ? "중복 실행 방지 기능을 사용할 수 없어 생성을 시작하지 않았습니다." : "이미 처리 중이거나 처리된 요청입니다. 기존 결과를 확인해 주세요." }, { status: claim.status === "unavailable" ? 503 : 409 })
      }
      lease = claim.lease
    }

    phase = "context"
    const copilotContext = await withinRequestBudget(() => buildInternalCsCopilotContext(question, {
      queueTags: loaded.conversation.tags,
      // Deep mode uses keyword-only document lookup and skips consultation embeddings.
      includeInternalDocs: true,
      ...(useDeepVertex ? { keywordOnly: true } : {}),
    }), signal)
    const assetEvidence = buildInternalCsAssetEvidence(loaded.assets ?? [])
    const curatedEvidence = copilotContext.curatedEvidence
    const effectiveRequiresEvidenceReview = raw.requiresEvidenceReview === true || curatedEvidence?.reviewRequired === true
    if (deepVertexEnabled && selectInternalCsModelMode({ question, requestedMode: requestedMode as InternalCsRequestedMode, riskLevel, requiresEvidenceReview: effectiveRequiresEvidenceReview }) !== selectedMode) {
      throw new Error("CS routing changed after preflight")
    }

    // The generate endpoint owns user-message persistence. Clients must not pre-save the same
    // question through /messages before calling this route.
    phase = "user_write"
    userMessage = await withinRequestBudget(() => createInternalCsMessage({
      conversationId: id,
      role: "user",
      content: question,
      actor,
    }, { signal, ...(lease ? { fence: { ...lease, deadlineAt: requestDeadline } } : {}) }), signal)
    const savedUserMessage = userMessage

    const normalizedTopic = normalizeTopicTags([...loaded.conversation.tags])
    const queueContext = [
      "[현재 상담 큐]",
      `우선순위: ${loaded.conversation.priority}`,
      `태그: ${loaded.conversation.tags.join(", ") || "없음"}`,
      normalizedTopic ? `정규화 주제: ${normalizedTopic}` : "",
      curatedEvidence?.recommendedTags.length
        ? `권장 분류 태그(담당자 확인 전 미적용): ${curatedEvidence.recommendedTags.join(", ")}`
        : "",
    ].filter(Boolean).join("\n")
    phase = "generation"
    const generation = await withinRequestBudget(() => generateInternalCsAnswer({
      question,
      // This server-owned option cannot be supplied by the client. Image and
      // webhook pipelines keep their existing budgets and model selection.
      useVertexDeepModel: useDeepVertex,
      signal,
      requestedMode: requestedMode as InternalCsRequestedMode,
      riskLevel,
      requiresEvidenceReview: effectiveRequiresEvidenceReview,
      internalContext: [copilotContext.internalContext, queueContext, assetEvidence.text]
        .filter(Boolean)
        .join("\n\n"),
      sourceRefs: [...copilotContext.sourceRefs, ...assetEvidence.sourceRefs],
      history: buildApprovedHistory(loaded.messages),
      deterministicFallback: copilotContext.deterministicFallback,
    }), signal)

    phase = "assistant_write"
    const message = await withinRequestBudget(() => createInternalCsMessage({
      conversationId: id,
      role: "assistant",
      content: generation.answer,
      modelProvider: "google",
      modelName: generation.model,
      modelMode: generation.mode,
      sourceRefs: generation.citations,
      metadata: {
        origin: generation.origin,
        fallbackUsed: generation.fallbackUsed,
        attemptedModels: generation.attemptedModels,
        citations: generation.citations,
        guardrails: generation.guardrails,
        requestedMode,
        retrievalMode: useDeepVertex ? "keyword_only" : "standard",
        requiresEvidenceReview: effectiveRequiresEvidenceReview,
        requestedEvidenceReview: raw.requiresEvidenceReview === true,
        curatedKnowledgeIds: curatedEvidence?.entries.map((entry) => entry.id) ?? [],
        curatedKnowledgeStatuses: curatedEvidence?.entries.map((entry) => ({
          id: entry.id,
          status: entry.status,
          externalUse: entry.externalUse,
        })) ?? [],
        curatedEvidenceReviewReasons: curatedEvidence?.reviewReasons ?? [],
        recommendedTags: curatedEvidence?.recommendedTags ?? [],
        publicEvidenceSourceCount: copilotContext.publicEvidence.sources.length,
        internalAssetEvidenceCount: assetEvidence.count,
        userMessageId: savedUserMessage.id,
      },
      actor,
    }, { signal, ...(lease ? { fence: { ...lease, deadlineAt: requestDeadline } } : {}) }), signal)
    assistantMessage = message
    phase = "gap"

    // 모델이 전부 실패해 deterministic 폴백이 저장됐다 = 지식 공백 신호.
    // 공개 챗봇과 같은 보강 큐로 유입한다. ingestInternalCsGap 은 절대 throw 하지 않으므로
    // 본 응답 흐름을 막지 않는다.
    if (generation.origin === "deterministic" && !useDeepVertex) {
      await withinRequestBudget(() => ingestInternalCsGap({
        question,
        conversationId: id,
        messageId: message.id,
        source: "internal_cs_fallback",
      }), signal)
    }

    return NextResponse.json(
      {
        message,
        result: {
          ...generation,
          retrievalMode: useDeepVertex ? "keyword_only" : "standard",
          userMessageSaved: true,
          userMessageId: savedUserMessage.id,
          assistantMessageSaved: true,
          assistantMessageId: message.id,
        },
      },
      { status: 201 }
    )
  } catch (error) {
    if (isInternalCsMessagePartialSaveError(error)) {
      if (phase === "user_write") userMessage = error.savedMessage
      if (phase === "assistant_write") assistantMessage = error.savedMessage
    }
    const classification = error instanceof RequestDeadlineError ? "request_deadline" : isInternalCsMessagePartialSaveError(error) ? "message_saved_summary_failed"
      : isInternalCsChatNotReadyError(error) ? "database_not_ready" : "generation_failed"
    // Upstream errors can contain message content, URLs or credentials.
    console.error("[internal-cs-generate]", { phase, classification })
    const writeUncertain = (phase === "user_write" && !userMessage) || (phase === "assistant_write" && !assistantMessage)
    return NextResponse.json(
      {
        error: isInternalCsChatNotReadyError(error)
          ? error.message
          : writeUncertain || isInternalCsMessagePartialSaveError(error)
            ? "저장 상태를 확인해 주세요. 대화를 새로고침한 뒤 결과를 확인하세요."
            : error instanceof RequestDeadlineError ? "요청 시간이 초과되었습니다. 대화 결과를 확인해 주세요."
            : "Failed to generate internal CS draft",
        result: {
          userMessageSaved: userMessage ? true : phase === "user_write" ? null : false,
          userMessageId: userMessage?.id ?? null,
          assistantMessageSaved: assistantMessage ? true : phase === "assistant_write" ? null : false,
          assistantMessageId: assistantMessage?.id ?? null,
        },
      },
      { status: error instanceof RequestDeadlineError ? 504 : errorStatus(error) }
    )
  } finally {
    // An in-flight write can still commit after an abort. Retain the lease until
    // expiry when its outcome is unknown, instead of permitting an immediate retry.
    if (lease && !(signal.aborted && ["user_write", "assistant_write", "gap"].includes(phase))) {
      await finishDeepGeneration(lease).catch(() => false)
    }
  }
}
