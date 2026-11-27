import { after, NextRequest, NextResponse } from "next/server"
import { revalidateTag } from "next/cache"

import { CRM_STAFF_ADMIN_API_ROLES, requireVerifiedAdminContext, verifyAdmin } from "@/lib/admin-auth"
import { ADMIN_CRM_REVENUE_CACHE_TAG } from "@/lib/admin-crm-revenue"
import { invalidateNeoCrmCustomersCache } from "@/lib/admin-crm-customers-neo"
import { invalidateCrmRegionMapCache } from "@/lib/repositories/crm-region-map"
import {
  notifyExternalCrmSyncOutcome,
  runExternalCrmSyncChain,
  type ExternalCrmSyncMode,
} from "@/lib/external-crm/sync-chain"
import {
  getExternalCrmSyncHttpStatus,
  hasFreshExternalCrmSyncData,
} from "@/lib/external-crm/sync-result"
import { getXiaoshouyiSyncRuntimePreflight } from "@/lib/external-crm/xiaoshouyi-sync"
import { refreshCrmNeoCustomerSnapshotsFromExternalRecords } from "@/lib/repositories/crm-neo-customer-snapshots"

// 읽기(GET preflight)는 CRM 스태프 롤 매트릭스, 쓰기(POST sync 트리거)는 기본롤 유지.
export async function GET(req: NextRequest) {
  const admin = await requireVerifiedAdminContext(req, CRM_STAFF_ADMIN_API_ROLES)
  if (admin instanceof NextResponse) return admin

  return NextResponse.json(await getXiaoshouyiSyncRuntimePreflight())
}

export async function POST(req: NextRequest) {
  const err = await verifyAdmin(req)
  if (err) return err

  try {
    const startedAt = Date.now()
    let mode: ExternalCrmSyncMode = "full"
    let force = false
    let refreshSnapshotsOnly = false
    let recentSyncTtlMs = 60_000
    const rawBody = await req.text()
    if (rawBody.trim()) {
      let body: Record<string, unknown>
      try {
        const parsed = JSON.parse(rawBody) as unknown
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          return NextResponse.json({ ok: false, error: "요청 본문은 JSON 객체여야 합니다." }, { status: 400 })
        }
        body = parsed as Record<string, unknown>
      } catch {
        return NextResponse.json({ ok: false, error: "올바른 JSON 본문이 필요합니다." }, { status: 400 })
      }

      if (body.force !== undefined && typeof body.force !== "boolean") {
        return NextResponse.json({ ok: false, error: "force는 boolean이어야 합니다." }, { status: 400 })
      }
      if (
        body.recentSyncTtlMs !== undefined &&
        (typeof body.recentSyncTtlMs !== "number" || !Number.isFinite(body.recentSyncTtlMs))
      ) {
        return NextResponse.json({ ok: false, error: "recentSyncTtlMs는 유효한 숫자여야 합니다." }, { status: 400 })
      }

      if (body.refreshSnapshotsOnly !== undefined && typeof body.refreshSnapshotsOnly !== "boolean") {
        return NextResponse.json({ ok: false, error: "refreshSnapshotsOnly는 boolean이어야 합니다." }, { status: 400 })
      }
      if (body.mode !== undefined && body.mode !== "full" && body.mode !== "snapshots-only") {
        return NextResponse.json({ ok: false, error: "mode는 full 또는 snapshots-only여야 합니다." }, { status: 400 })
      }
      if (body.refreshSnapshotsOnly === true && body.mode !== undefined) {
        return NextResponse.json({ ok: false, error: "refreshSnapshotsOnly와 mode는 함께 지정할 수 없습니다." }, { status: 400 })
      }
      mode = body.mode === "snapshots-only" ? "snapshots-only" : "full"
      refreshSnapshotsOnly = body.refreshSnapshotsOnly === true
      force = body.force === true
      if (typeof body.recentSyncTtlMs === "number") {
        recentSyncTtlMs = Math.min(Math.max(Math.trunc(body.recentSyncTtlMs), 0), 30 * 60_000)
      }
    }

    // 외부 동기화 없이 스냅샷만 다시 계산한다.
    // 파생 로직(잔액 필드·과금 유형·소진 예상일)을 고쳤을 때, 동기화가 막혀 있어도
    // external_crm_records 에 이미 있는 원본으로 읽기모델을 최신화하기 위한 경로다.
    if (refreshSnapshotsOnly) {
      const snapshots = await refreshCrmNeoCustomerSnapshotsFromExternalRecords()
      revalidateTag(ADMIN_CRM_REVENUE_CACHE_TAG, "max")
      // NEO 고객 스냅샷(crm_neo_customer_snapshots)을 다시 계산했다 — admin-crm-customers-neo.ts의
      // Data Cache와 region-map의 "고객" 레이어(region_label 원천)가 이 값을 물고 있다(§3.2·§3.3).
      invalidateNeoCrmCustomersCache()
      invalidateCrmRegionMapCache()
      return NextResponse.json({
        ok: true,
        refreshSnapshotsOnly: true,
        completedAt: new Date().toISOString(),
        durationMs: Date.now() - startedAt,
        neoCustomerSnapshots: snapshots,
      })
    }

    const chain = await runExternalCrmSyncChain("manual", { force, recentSyncTtlMs, mode })
    const completedAt = new Date().toISOString()
    const result = {
      ...chain.sync,
      mode,
      completedAt,
      durationMs: Date.now() - startedAt,
      neoCustomerSnapshots: chain.neoCustomerSnapshots ?? null,
      neoCustomerSnapshotsError: chain.neoCustomerSnapshotsError ?? null,
      candidates: chain.candidates ?? null,
      candidatesError: chain.candidatesError ?? null,
    }
    if (hasFreshExternalCrmSyncData(chain.sync)) {
      revalidateTag(ADMIN_CRM_REVENUE_CACHE_TAG, "max")
    }
    // chain.neoCustomerSnapshots는 체인 내부에서 refreshCrmNeoCustomerSnapshotsFromExternalRecords가
    // 성공했을 때만 채워진다(lib/external-crm/sync-chain.ts) — 그때만 무효화한다.
    if (chain.neoCustomerSnapshots) {
      invalidateNeoCrmCustomersCache()
      invalidateCrmRegionMapCache()
    }
    if (mode === "full") {
      after(() => notifyExternalCrmSyncOutcome(chain, "manual"))
    }
    return NextResponse.json(result, { status: getExternalCrmSyncHttpStatus(chain.sync) })
  } catch (error) {
    console.error("[POST /api/admin/crm/external-sync]", error)
    const message = error instanceof Error ? error.message : "Failed to sync external CRM"
    return NextResponse.json({ ok: false, error: message }, { status: 500 })
  }
}
