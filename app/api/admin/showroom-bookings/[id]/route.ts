import { NextRequest, NextResponse } from "next/server"
import { revalidateTag } from "next/cache"

import { verifyAdmin } from "@/lib/admin-auth"
import {
  SHOWROOM_BOOKING_STATUSES,
  isShowroomBookingStatus,
  updateShowroomBookingStatus,
} from "@/lib/repositories/showroom-bookings"
import { sendShowroomConfirmationOnce } from "@/lib/server/showroom-compass-confirm"
import { SHOWROOM_BOOKINGS_LIST_CACHE_TAG } from "../_cache"

const MAX_ASSIGNED_TO_LENGTH = 100

/**
 * PATCH /api/admin/showroom-bookings/[id] — 접수 상태 전이
 *
 * 이 라우트가 없으면 접수는 영원히 `requested` 에 머문다. 상태 전이는 여기 한 곳에서만
 * 일어난다(캘린더 이벤트는 readonly 다 — lib/showroom/calendar-source.ts).
 *
 * body: { status: requested|confirmed|completed|no_show|canceled, assignedTo?: string|null }
 *  - 미등록 상태값 → 400 (조용히 삼키지 않는다)
 *  - 없는 id → 404
 *
 * confirmed 로 올리면 확정 문자를 한 번 보낸다(2026-11-06) — Compass 「쇼룸 데모」 확정 크론과 같은 함수·같은 선점
 * (confirmation_sent_at)이라 두 경로가 겹쳐도 한 번이다. 지난 방문·스위치(SHOWROOM_CONFIRM_ENABLED) 꺼짐이면 보내지 않는다.
 * 결과는 응답의 `confirmationMessage`(sent·simulated·failed·skipped).
 * 운영 위컴 방의 확정 알림(showroom.booking_confirmed)은 보내지 않는다 — 그 알림은 Compass 로 확정된 건을 팀에 알리는 것이고,
 * 여기서는 관리자가 어드민에서 직접 확정하고 있다.
 */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const err = await verifyAdmin(req)
  if (err) return err

  const { id } = await params
  const body = await req.json().catch(() => null)
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 })
  }

  const raw = body as Record<string, unknown>
  if (!isShowroomBookingStatus(raw.status)) {
    return NextResponse.json(
      { error: `status 는 ${SHOWROOM_BOOKING_STATUSES.join(", ")} 중 하나여야 합니다.` },
      { status: 400 }
    )
  }

  // 미지정이면 기존 담당자를 그대로 두고, null 은 "지운다"는 명시적 의사다.
  let assignedTo: string | null | undefined
  if (raw.assignedTo !== undefined) {
    if (raw.assignedTo === null) {
      assignedTo = null
    } else if (typeof raw.assignedTo === "string") {
      const trimmed = raw.assignedTo.trim().slice(0, MAX_ASSIGNED_TO_LENGTH)
      assignedTo = trimmed.length > 0 ? trimmed : null
    } else {
      return NextResponse.json(
        { error: "assignedTo 는 문자열이거나 null 이어야 합니다." },
        { status: 400 }
      )
    }
  }

  try {
    const updated = await updateShowroomBookingStatus(id, { status: raw.status, assignedTo })
    if (!updated) return NextResponse.json({ error: "not found" }, { status: 404 })
    const confirmationMessage =
      updated.status === "confirmed" ? await sendShowroomConfirmationOnce(updated) : undefined
    // admin-performance-round3-2026-09-10.md §3.3 — 담당자가 상태를 바꾼 직후 같은 화면이
    // 목록을 다시 그린다. {expire:0}으로 다음 조회가 반드시 새 상태를 보게 한다.
    let cacheRefreshFailed = false
    try {
      revalidateTag(SHOWROOM_BOOKINGS_LIST_CACHE_TAG, { expire: 0 })
    } catch {
      // 저장·문자 결과는 이미 확정됐다. 캐시 오류로 전체 실패/재전송을 유도하지 않는다.
      cacheRefreshFailed = true
    }
    return NextResponse.json({
      ...updated,
      ...(confirmationMessage ? { confirmationMessage } : {}),
      ...(cacheRefreshFailed ? { cacheRefreshFailed: true } : {}),
    })
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "쇼룸 예약 상태 변경에 실패했습니다." },
      { status: 500 }
    )
  }
}
