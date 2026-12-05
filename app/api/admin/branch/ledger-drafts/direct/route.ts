import { NextRequest, NextResponse } from "next/server"

import { resolvePersonalBranchManager } from "@/lib/admin/personal-branch"
import { CRM_STAFF_ADMIN_API_ROLES, requireVerifiedAdminContext } from "@/lib/admin-auth"
import { isLedgerDraftBodyError, parseLedgerDraftCreateBody } from "@/lib/branch/ledger-draft-body"
import { DIRECT_SAVE_MODE } from "@/lib/branch/ledger-overlay"
import { applyLedgerDraftsWithSheetWrite } from "@/lib/branch/sheet-writeback/apply-service"
import { isAttributeEditDraft } from "@/lib/branch/sheet-writeback/attributes"
import { currentSheetWriteMode } from "@/lib/branch/sheet-writeback/config"
import { SHEET_WRITE_MESSAGES } from "@/lib/branch/sheet-writeback/messages"
import { isOwnManager, ownerScopeForRole } from "@/lib/branch/sheet-writeback/ownership"
import { getBranchRevDeal } from "@/lib/repositories/branch-deals"
import {
  createBranchSalesLedgerDraft,
  isBranchSalesLedgerDraftsNotReadyError,
  updateBranchSalesLedgerDraft,
  type BranchSalesLedgerDraft,
  type BranchSalesLedgerDraftCreateInput,
} from "@/lib/repositories/branch-sales-ledger-drafts"

// 양방향 싱크 — 장부 칸 저장을 바로 시트에 쓴다(T-D1, P1-3). 초안 만들기 → 체크(만든 사람 자가 체크) → 반영을 한 요청에서 한다.
// 반영은 기존 진입점(applyLedgerDraftsWithSheetWrite) 하나를 그대로 쓴다 — 쓰기 규칙·감사·미러 갱신이 큐 반영과 같다.
//
// 요청 본문: POST /api/admin/branch/ledger-drafts 와 같다(parseLedgerDraftCreateBody — sourceSnapshot.sheetBaseline 포함).
//   status 는 무시한다. 이 경로만 금액 0 을 받는다 — 칸 비우기(edit-row + metadata.clear "month"|"w1".."w5")와
//   속성 칸(edit-row + metadata.operation "attribute-edit" + metadata.attributes + sourceSnapshot.attributesBefore).
//   이 둘은 장부에 금액을 적지 않는 감사 전용 저장이다(시트 + 감사 행, 초안은 cancelled + metadata.directResult 로 닫힌다).
// 응답:
//   꺼짐(시트 쓰기 모드 off) → 201 { ok: true, queued: true, draft, sheet: disabled } — 초안이 큐로 들어갔다(바로 저장 표지는 뗀다).
//     감사 전용 저장은 큐로 갈 수 없어 초안 없이 { ok: false, queued: true, sheet: disabled } — "시트에서 직접".
//   켜짐 → { ok, status, draft?, sheet: { code, message }, deal?, error? } · HTTP 상태 = status(200 · 202 결과 모름 · 403 남의 행 ·
//     409 거절 …). deal 은 되읽은 그 행(GET /api/admin/branch/pipeline rows 한 행 + sheetAttributes, id = 초안 sourceDealId).
//     conflict 거절이면 deal 은 지금 시트 값의 행이다. 거절·실패한 초안은 큐에 남지 않게 cancelled 로 닫는다.
// 권한(T-D2): CRM_STAFF_ADMIN_API_ROLES. 관리자(SUPER_ADMIN·ADMIN)는 전체 행, 그 밖은 자기 행(시트 Manager 칸)만 —
//   켜짐이면 서버가 라이브 시트 Manager 칸으로 판정하고, 꺼짐이면 미러 행(없으면 초안의 manager)으로 판정한다(둘 다 403 not_own_row).
// 만든 초안·장부 항목은 metadata.saveMode "direct" 를 싣는다 — 서버(ledger-overlay)·화면 오버레이가 시트 값 위에 얹지 않는다.
// 시트 다시 읽기(8s) + 쓰기·되읽기(8s) + 되돌리기(8s) + DB 가 maxDuration 안에 든다(ADR-011).
export const maxDuration = 60

function adminActorName(admin: { name?: string; userId?: string; role: string }) {
  return admin.name?.trim() || admin.userId || admin.role
}

function notOwnRow() {
  return NextResponse.json(
    { ok: false, status: 403, error: SHEET_WRITE_MESSAGES.not_own_row, sheet: { code: "not_own_row", message: SHEET_WRITE_MESSAGES.not_own_row } },
    { status: 403 },
  )
}

/** 꺼짐(큐)·새 행에서 쓰는 담당 판정 — 미러 행이 있으면 그 담당, 없으면 초안의 manager. */
async function draftRowManager(input: BranchSalesLedgerDraftCreateInput): Promise<string | null> {
  if (input.kind === "edit-row" && input.sourceDealId) {
    try {
      const deal = await getBranchRevDeal(input.sourceDealId)
      if (deal) return deal.manager
    } catch (error) {
      // 액티브 임포트 행 id(uuid 형식 아님 포함)는 미러에 없다 — 초안의 manager 로 본다.
      console.warn("[POST /api/admin/branch/ledger-drafts/direct] 미러 행 조회 실패 — 초안 담당으로 판정", error)
    }
  }
  return input.manager ?? null
}

/** 칸 비우기(metadata.clear — 금액 0)·속성 칸(metadata.operation "attribute-edit") — 장부에 금액을 적지 않는 감사 전용 저장. */
function isAuditOnlyBody(raw: Record<string, unknown>): boolean {
  const metadata = raw.metadata && typeof raw.metadata === "object" && !Array.isArray(raw.metadata) ? (raw.metadata as Record<string, unknown>) : null
  if (raw.kind !== "edit-row" || !metadata) return false
  return isAttributeEditDraft(metadata) || (metadata.clear != null && Number(raw.amount) === 0)
}

function withoutDirectMarker(metadata: Record<string, unknown> | null | undefined): Record<string, unknown> | null | undefined {
  if (!metadata || metadata.saveMode !== DIRECT_SAVE_MODE) return metadata
  const rest = { ...metadata }
  delete rest.saveMode
  return rest
}

async function cancelDirectDraft(id: string, actor: string): Promise<BranchSalesLedgerDraft | null> {
  try {
    const result = await updateBranchSalesLedgerDraft(id, { status: "cancelled" }, actor)
    return result.outcome === "updated" ? result.draft : null
  } catch (error) {
    console.warn("[POST /api/admin/branch/ledger-drafts/direct] 거절된 초안 취소 실패", id, error)
    return null
  }
}

export async function POST(req: NextRequest) {
  const admin = await requireVerifiedAdminContext(req, CRM_STAFF_ADMIN_API_ROLES)
  if (admin instanceof NextResponse) return admin
  const actor = adminActorName(admin)

  try {
    const body = await req.json().catch(() => null)
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 })
    }
    const raw = body as Record<string, unknown>
    const auditOnly = isAuditOnlyBody(raw)
    // 칸 비우기·속성 칸은 금액 0 을 받는다(이 경로에서만 — 큐 초안 POST 는 그대로 0 이하를 막는다). 파서는 양수 금액을 요구하므로
    // 검사만 1 로 통과시키고 원래 금액(0 이상)을 되돌린다.
    const rawAmount = Number(raw.amount)
    if (auditOnly && !(Number.isFinite(rawAmount) && rawAmount >= 0)) {
      return NextResponse.json({ error: "금액은 0 이상 숫자여야 합니다." }, { status: 400 })
    }
    const parsedBody = parseLedgerDraftCreateBody(auditOnly && rawAmount === 0 ? { ...raw, amount: 1 } : raw)
    if (isLedgerDraftBodyError(parsedBody)) return NextResponse.json({ error: parsedBody.error }, { status: parsedBody.status })
    const parsed: BranchSalesLedgerDraftCreateInput = auditOnly ? { ...parsedBody, amount: rawAmount } : parsedBody

    const scope = ownerScopeForRole(admin.role)
    const ownerManager = scope === "all" ? null : await resolvePersonalBranchManager(admin)
    const mode = currentSheetWriteMode()

    if (mode === "off") {
      if (ownerManager != null && !isOwnManager(await draftRowManager(parsed), ownerManager)) return notOwnRow()
      // 칸 비우기·속성 칸은 큐(체크 → 장부 반영)로 보낼 수 없다 — 초안을 만들지 않고 "시트에서 직접"으로 돌려준다.
      if (auditOnly) {
        return NextResponse.json({ ok: false, queued: true, status: 200, sheet: { code: "disabled", message: SHEET_WRITE_MESSAGES.disabled } })
      }
      // 큐로 가는 초안은 나중에 장부에 반영되어 합계에 얹혀야 하므로 바로 저장 표지를 떼고 만든다.
      const { draft } = await createBranchSalesLedgerDraft({ ...parsed, metadata: withoutDirectMarker(parsed.metadata) }, actor)
      return NextResponse.json(
        { ok: true, queued: true, draft, sheet: { code: "disabled", message: SHEET_WRITE_MESSAGES.disabled } },
        { status: 201 },
      )
    }

    // 새 행은 아직 시트에 없으니 초안의 담당으로 본다(시트에 끼울 때 그 담당 구역 아래에 넣는다).
    if (ownerManager != null && parsed.kind === "new-row" && !isOwnManager(parsed.manager, ownerManager)) return notOwnRow()

    // 금액을 장부에 적는 저장은 자가 체크(checked), 감사 전용(비우기·속성)은 draft 로 만든다(금액 0 은 DB 가 checked 를 막는다).
    const { draft } = await createBranchSalesLedgerDraft(
      { ...parsed, status: auditOnly ? "draft" : "checked", metadata: { ...(parsed.metadata ?? {}), saveMode: DIRECT_SAVE_MODE } },
      actor,
    )
    const { results } = await applyLedgerDraftsWithSheetWrite([draft.id], actor, { ownerManager })
    const result = results.find((item) => item.id === draft.id)
    if (!result) throw new Error("apply-service returned no result for the direct draft")

    // 거절·실패한 바로 저장은 큐에 남기지 않는다 — 초안을 취소로 닫는다(감사 행은 그대로 남는다).
    let responseDraft = result.draft ?? draft
    if (!result.ok) responseDraft = (await cancelDirectDraft(draft.id, actor)) ?? responseDraft
    const status = !result.ok && result.sheet.code === "not_own_row" ? 403 : result.status

    return NextResponse.json(
      {
        ok: result.ok,
        status,
        draft: responseDraft,
        sheet: result.sheet,
        ...(result.deal ? { deal: result.deal } : {}),
        ...(result.ok ? {} : { error: result.error ?? result.sheet.message }),
      },
      { status },
    )
  } catch (error) {
    console.error("[POST /api/admin/branch/ledger-drafts/direct]", error)
    if (isBranchSalesLedgerDraftsNotReadyError(error)) {
      return NextResponse.json({ ok: false, status: 503, error: (error as Error).message }, { status: 503 })
    }
    return NextResponse.json({ ok: false, status: 500, error: "Failed to save sales ledger cell" }, { status: 500 })
  }
}
