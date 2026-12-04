import { NextRequest, NextResponse } from "next/server"

import { resolvePersonalBranchManager } from "@/lib/admin/personal-branch"
import { CRM_STAFF_ADMIN_API_ROLES, requireVerifiedAdminContext } from "@/lib/admin-auth"
import { isLedgerDraftBodyError, parseLedgerDraftCreateBody } from "@/lib/branch/ledger-draft-body"
import { applyLedgerDraftsWithSheetWrite } from "@/lib/branch/sheet-writeback/apply-service"
import { currentSheetWriteMode } from "@/lib/branch/sheet-writeback/config"
import { SHEET_WRITE_MESSAGES } from "@/lib/branch/sheet-writeback/messages"
import { isOwnManager, ownerScopeForRole } from "@/lib/branch/sheet-writeback/ownership"
import { getBranchRevDeal } from "@/lib/repositories/branch-deals"
import {
  createBranchSalesLedgerDraft,
  isBranchSalesLedgerDraftsNotReadyError,
  type BranchSalesLedgerDraftCreateInput,
} from "@/lib/repositories/branch-sales-ledger-drafts"

// 양방향 싱크 — 장부 칸 저장을 바로 시트에 쓴다(T-D1, P1-3). 초안 만들기 → 체크(만든 사람 자가 체크) → 반영을 한 요청에서 한다.
// 반영은 기존 진입점(applyLedgerDraftsWithSheetWrite) 하나를 그대로 쓴다 — 쓰기 규칙·감사·미러 갱신이 큐 반영과 같다.
//
// 요청 본문: POST /api/admin/branch/ledger-drafts 와 같다(parseLedgerDraftCreateBody — sourceSnapshot.sheetBaseline 포함).
//   status 는 무시한다(켜짐이면 checked, 꺼짐이면 보낸 값 — 기본 draft).
// 응답:
//   꺼짐(시트 쓰기 모드 off) → 201 { ok: true, queued: true, draft, sheet: { code: "disabled", message } } — 화면은 큐로 돌아간다.
//   켜짐 → { ok, status, draft?, sheet: { code, message }, deal?, error? } · HTTP 상태 = status(200 · 202 결과 모름 · 409 거절 …).
//     deal 은 쓴 뒤 되읽은 그 행(GET /api/admin/branch/pipeline rows 한 행과 같은 모양, id = 초안 sourceDealId).
// 권한(T-D2): CRM_STAFF_ADMIN_API_ROLES. 관리자(SUPER_ADMIN·ADMIN)는 전체 행, 그 밖은 자기 행(시트 Manager 칸)만 —
//   켜짐이면 서버가 라이브 시트 Manager 칸으로 판정하고(not_own_row), 꺼짐이면 미러 행(없으면 초안의 manager)으로 판정한다.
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

export async function POST(req: NextRequest) {
  const admin = await requireVerifiedAdminContext(req, CRM_STAFF_ADMIN_API_ROLES)
  if (admin instanceof NextResponse) return admin
  const actor = adminActorName(admin)

  try {
    const body = await req.json().catch(() => null)
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 })
    }
    const parsed = parseLedgerDraftCreateBody(body as Record<string, unknown>)
    if (isLedgerDraftBodyError(parsed)) return NextResponse.json({ error: parsed.error }, { status: parsed.status })

    const scope = ownerScopeForRole(admin.role)
    const ownerManager = scope === "all" ? null : await resolvePersonalBranchManager(admin)
    const mode = currentSheetWriteMode()

    if (mode === "off") {
      if (ownerManager != null && !isOwnManager(await draftRowManager(parsed), ownerManager)) return notOwnRow()
      const { draft } = await createBranchSalesLedgerDraft(parsed, actor)
      return NextResponse.json(
        { ok: true, queued: true, draft, sheet: { code: "disabled", message: SHEET_WRITE_MESSAGES.disabled } },
        { status: 201 },
      )
    }

    // 새 행은 아직 시트에 없으니 초안의 담당으로 본다(시트에 끼울 때 그 담당 구역 아래에 넣는다).
    if (ownerManager != null && parsed.kind === "new-row" && !isOwnManager(parsed.manager, ownerManager)) return notOwnRow()

    const { draft } = await createBranchSalesLedgerDraft({ ...parsed, status: "checked" }, actor)
    const { results } = await applyLedgerDraftsWithSheetWrite([draft.id], actor, { ownerManager })
    const result = results.find((item) => item.id === draft.id)
    if (!result) throw new Error("apply-service returned no result for the direct draft")

    // 반영되지 않았으면 초안은 체크 완료로 큐에 남는다(다시 반영·취소는 큐에서). 응답에는 만든 초안을 싣는다.
    return NextResponse.json(
      {
        ok: result.ok,
        status: result.status,
        draft: result.draft ?? draft,
        sheet: result.sheet,
        ...(result.deal ? { deal: result.deal } : {}),
        ...(result.ok ? {} : { error: result.error ?? result.sheet.message }),
      },
      { status: result.status },
    )
  } catch (error) {
    console.error("[POST /api/admin/branch/ledger-drafts/direct]", error)
    if (isBranchSalesLedgerDraftsNotReadyError(error)) {
      return NextResponse.json({ ok: false, status: 503, error: (error as Error).message }, { status: 503 })
    }
    return NextResponse.json({ ok: false, status: 500, error: "Failed to save sales ledger cell" }, { status: 500 })
  }
}
