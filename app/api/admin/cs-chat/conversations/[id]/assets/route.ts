import { NextRequest, NextResponse } from "next/server"

import { CRM_STAFF_ADMIN_API_ROLES, requireVerifiedAdminContext } from "@/lib/admin-auth"
import {
  analyzeInternalCsImage,
  type InternalCsVisionMimeType,
} from "@/lib/internal-cs-chat/vision"
import {
  createInternalCsAsset,
  findInternalCsAssetByHash,
  getInternalCsAsset,
  getInternalCsConversation,
  isInternalCsChatNotReadyError,
  updateInternalCsAssetAnalysis,
} from "@/lib/repositories/internal-cs-chat"
import { checkRateLimitDistributed, getClientIp } from "@/lib/server/rate-limit"
import { RequestDeadlineError, withinRequestBudget } from "@/lib/request-budget"
import {
  INTERNAL_CS_ASSET_MAX_BYTES,
  uploadInternalCsAsset,
} from "@/lib/storage/internal-cs-assets"

type Context = { params: Promise<{ id: string }> }
export const maxDuration = 90
const REQUEST_BUDGET_MS = 80_000

const MAX_MULTIPART_BYTES = INTERNAL_CS_ASSET_MAX_BYTES + 512 * 1024
const REQUESTED_MODES = new Set(["auto", "fast", "deep"])

function actorName(admin: { name?: string; userId?: string; role: string }) {
  return admin.name?.trim() || admin.userId || admin.role
}

function uploadErrorResponse(error: { kind: string; maxBytes?: number; message?: string }) {
  if (error.kind === "too_large") {
    return NextResponse.json(
      { error: `image must be ${error.maxBytes ?? INTERNAL_CS_ASSET_MAX_BYTES} bytes or fewer` },
      { status: 413 }
    )
  }
  if (error.kind === "storage_error") {
    console.error("[internal-cs asset upload]", { classification: "storage_error" })
    return NextResponse.json({ error: "Failed to store image" }, { status: 502 })
  }
  if (error.kind === "bad_conversation_id") {
    return NextResponse.json({ error: "Invalid conversation id" }, { status: 400 })
  }
  return NextResponse.json(
    { error: "file must be a valid JPEG, PNG, or WebP image" },
    { status: 400 }
  )
}

function errorStatus(error: unknown) {
  return isInternalCsChatNotReadyError(error) ? 503 : 500
}

export async function POST(req: NextRequest, context: Context) {
  const signal = AbortSignal.any([req.signal, AbortSignal.timeout(REQUEST_BUDGET_MS)])
  let admin: Awaited<ReturnType<typeof requireVerifiedAdminContext>>
  try {
    admin = await withinRequestBudget(() => requireVerifiedAdminContext(req, CRM_STAFF_ADMIN_API_ROLES), signal)
  } catch {
    return NextResponse.json({ error: "인증을 확인하지 못했습니다. 다시 시도해 주세요." }, { status: signal.aborted ? 504 : 503 })
  }
  if (admin instanceof NextResponse) return admin

  const { allowed } = await withinRequestBudget(() => checkRateLimitDistributed(
    getClientIp(req),
    "admin-internal-cs-asset-upload",
    { windowMs: 60_000, max: 20 }
  ), signal).catch(() => ({ allowed: false }))
  if (signal.aborted) return NextResponse.json({ error: "요청 시간이 초과되었습니다." }, { status: 504 })
  if (!allowed) return NextResponse.json({ error: "Too many requests" }, { status: 429 })

  const contentLength = Number(req.headers.get("content-length") ?? 0)
  if (Number.isFinite(contentLength) && contentLength > MAX_MULTIPART_BYTES) {
    return NextResponse.json({ error: "Upload is too large" }, { status: 413 })
  }

  let id: string
  try {
    ;({ id } = await withinRequestBudget(() => context.params, signal))
  } catch {
    return NextResponse.json({ error: "요청 시간이 초과되었습니다." }, { status: 504 })
  }
  const actor = actorName(admin)

  try {
    const loaded = await withinRequestBudget(() => getInternalCsConversation(id), signal)
    if (!loaded) return NextResponse.json({ error: "Conversation not found" }, { status: 404 })

    const formData = await withinRequestBudget(() => req.formData(), signal).catch((error) => {
      if (error instanceof RequestDeadlineError) throw error
      return null
    })
    if (!formData) return NextResponse.json({ error: "Invalid multipart body" }, { status: 400 })
    const fileValue = formData.get("file")
    const file = fileValue instanceof File ? fileValue : null
    if (!file) return NextResponse.json({ error: "file is required" }, { status: 400 })

    const instructionValue = formData.get("instruction")
    const instruction = typeof instructionValue === "string" ? instructionValue.trim().slice(0, 2_000) : ""
    const requestedModeValue = formData.get("requestedMode")
    const requestedMode = typeof requestedModeValue === "string" && requestedModeValue
      ? requestedModeValue
      : "auto"
    if (!REQUESTED_MODES.has(requestedMode)) {
      return NextResponse.json(
        { error: "requestedMode must be auto, fast, or deep" },
        { status: 400 }
      )
    }

    const upload = await withinRequestBudget(() => uploadInternalCsAsset(file, { conversationId: id, signal }), signal)
    if (!upload.ok) return uploadErrorResponse(upload.error)

    const duplicate = await withinRequestBudget(() => findInternalCsAssetByHash(id, upload.sha256), signal)
    if (duplicate) {
      const asset = await withinRequestBudget(() => getInternalCsAsset(duplicate.id, id), signal)
      return NextResponse.json({ asset: asset ?? duplicate, duplicate: true }, { status: 200 })
    }

    const asset = await withinRequestBudget(() => createInternalCsAsset({
      conversationId: id,
      kind: "screenshot",
      source: "admin_upload",
      storagePath: upload.path,
      originalFileName: upload.fileName,
      mimeType: upload.mimeType,
      sizeBytes: upload.sizeBytes,
      sha256: upload.sha256,
      metadata: { uploadReused: upload.reused },
      actor,
    }), signal)
    await withinRequestBudget(() => updateInternalCsAssetAnalysis({
      conversationId: id,
      assetId: asset.id,
      status: "analyzing",
      actor,
    }), signal)

    const bytes = new Uint8Array(await withinRequestBudget(() => file.arrayBuffer(), signal))
    const analysis = await withinRequestBudget(() => analyzeInternalCsImage({
      bytes,
      mimeType: upload.mimeType as InternalCsVisionMimeType,
      fileName: upload.fileName,
      instruction,
      requestedMode: requestedMode as "auto" | "fast" | "deep",
      signal,
    }), signal)
    const updated = await withinRequestBudget(() => updateInternalCsAssetAnalysis({
      conversationId: id,
      assetId: asset.id,
      status: analysis.origin === "model" ? "ready" : "failed",
      analysisSummary: analysis.summary,
      analysisPayload: {
        extractedText: analysis.extractedText,
        observations: analysis.observations,
        sensitiveDataWarnings: analysis.sensitiveDataWarnings,
        suggestedTags: analysis.suggestedTags,
        followUpQuestions: analysis.followUpQuestions,
        origin: analysis.origin,
        fallbackUsed: analysis.fallbackUsed,
        attemptedModels: analysis.attemptedModels,
        guardrails: analysis.guardrails,
      },
      modelProvider: analysis.model ? "google" : null,
      modelName: analysis.model,
      errorMessage: analysis.origin === "deterministic" ? "Automatic image analysis unavailable" : null,
      actor,
    }), signal)
    const responseAsset = await withinRequestBudget(() => getInternalCsAsset(updated?.id ?? asset.id, id), signal)

    return NextResponse.json(
      {
        asset: responseAsset ?? updated ?? asset,
        analysis,
        duplicate: false,
        customerDeliveryAllowed: false,
        reviewRequired: true,
      },
      { status: 201 }
    )
  } catch (error) {
    console.error("[internal-cs-asset]", { classification: error instanceof RequestDeadlineError ? "request_deadline" : isInternalCsChatNotReadyError(error) ? "database_not_ready" : "asset_failed" })
    return NextResponse.json(
      {
        error: isInternalCsChatNotReadyError(error)
          ? error.message
          : error instanceof RequestDeadlineError ? "이미지 처리 시간이 초과되었습니다. 대화에서 저장 상태를 확인해 주세요." : "Failed to store and analyze image",
      },
      { status: error instanceof RequestDeadlineError ? 504 : errorStatus(error) }
    )
  }
}
