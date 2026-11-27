import { revalidateTag } from "next/cache"
import { after, NextRequest, NextResponse } from "next/server"
import { checkCronAuth } from "@/lib/server/cron-auth"

import { ADMIN_CRM_REVENUE_CACHE_TAG } from "@/lib/admin-crm-revenue"
import { invalidateNeoCrmCustomersCache } from "@/lib/admin-crm-customers-neo"
import { invalidateCrmRegionMapCache } from "@/lib/repositories/crm-region-map"
import {
  notifyExternalCrmSyncOutcome,
  runExternalCrmSyncChain,
} from "@/lib/external-crm/sync-chain"
import {
  getExternalCrmSyncHttpStatus,
  hasFreshExternalCrmSyncData,
} from "@/lib/external-crm/sync-result"

export async function GET(req: NextRequest) {
  // 인증은 아래 CRON_SECRET Bearer 하나뿐이다 — Vercel 이 크론에 붙이는 건 그 헤더이지
  // x-vercel-cron 이 아니다. 근거는 app/api/cron/sync-branch/route.ts 주석 참조. (2026-08-28)
  // 비교는 lib/server/cron-auth 의 timing-safe 헬퍼로 한다.
  const authResult = checkCronAuth(req)
  if (authResult !== "ok") {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 })
  }

  const startedAt = Date.now()
  const chain = await runExternalCrmSyncChain("cron")
  const result = {
    ...chain.sync,
    completedAt: new Date().toISOString(),
    durationMs: Date.now() - startedAt,
    neoCustomerSnapshots: chain.neoCustomerSnapshots ?? null,
    neoCustomerSnapshotsError: chain.neoCustomerSnapshotsError ?? null,
    candidates: chain.candidates ?? null,
    candidatesError: chain.candidatesError ?? null,
  }
  if (hasFreshExternalCrmSyncData(chain.sync)) {
    revalidateTag(ADMIN_CRM_REVENUE_CACHE_TAG, "max")
  }
  // Derived snapshots may refresh even when the raw sync was reused from cache.
  if (chain.neoCustomerSnapshots) {
    invalidateNeoCrmCustomersCache()
    invalidateCrmRegionMapCache()
  }
  after(() => notifyExternalCrmSyncOutcome(chain, "cron"))
  return NextResponse.json(result, { status: getExternalCrmSyncHttpStatus(chain.sync) })
}
