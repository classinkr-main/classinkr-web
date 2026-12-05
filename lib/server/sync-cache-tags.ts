import "server-only"
import { revalidateTag } from "next/cache"
import {
  ADMIN_CRM_ACCOUNT_MASTER_CACHE_TAG,
  ADMIN_CRM_COVERAGE_CACHE_TAG,
  ADMIN_CRM_NEO_CUSTOMERS_CACHE_TAG,
  ADMIN_CRM_OVERVIEW_CACHE_TAG,
  ADMIN_CRM_PRIORITY_QUEUE_SNAPSHOT_CACHE_TAG,
  ADMIN_CRM_REGION_MAP_CACHE_TAG,
  ADMIN_CRM_UNIFIED_SNAPSHOT_CACHE_TAG,
  ADMIN_OS_SUMMARY_CACHE_TAG,
} from "@/lib/admin/crm/cache-tags"
import { ADMIN_CRM_REVENUE_CACHE_TAG } from "@/lib/admin-crm-revenue"
import { ADMIN_CRM_REVENUE_SHEET_CACHE_TAG } from "@/lib/admin-crm-revenue-sheet"
import { BRANCH_SHEET_CRM_CHECK_CACHE_TAG } from "@/lib/branch/sheet-tabs"
import { BRANCH_REV_DEALS_CACHE_TAG } from "@/lib/repositories/branch-deals"
import { BRANCH_DSH_CACHE_TAG, BRANCH_KPI_CACHE_TAG } from "@/lib/repositories/branch-dsh-kpi-mirror"
import { BRANCH_HW_CACHE_TAG } from "@/lib/repositories/branch-hw"
import { BRANCH_SYNC_RUNS_CACHE_TAG } from "@/lib/repositories/branch-sync"
import { HARDWARE_INVENTORY_CACHE_TAG } from "@/lib/repositories/hardware-inventory"
import { SALES_LEDGER_IMPORTS_CACHE_TAG } from "@/lib/repositories/sales-ledger-imports"

// 동기화가 끝나면 다음 조회가 새 데이터를 받게 하는 캐시 즉시 만료
// (docs/superpowers/specs/2026-09-14-vercel-pro-cron-freshness-design.md §7.1).
//
// 왜: 예전 동기화 경로는 revalidateTag(tag, "max")를 불렀다. Next 16에서 이 호출은 캐시에 "오래됨"
// 표시만 하고, 바로 다음 조회는 옛 값을 받은 채 뒤에서 새로 만든다. 그래서 동기화 버튼을 누르고
// 화면을 다시 불러와도 숫자가 그대로였다("동기화가 안 된다"). 바깥 캐시(지사 KPI 묶음)가 안쪽의
// 옛 미러 값으로 다시 채워지는 일도 있었다. { expire: 0 }은 다음 조회에서 새로 만들게 한다.
//
// 2026-09-14 범위는 매출·HW 시트 동기화 묶음뿐이었다. 2026-11-23 NEO(외부 CRM) 동기화와 소스 링크
// 확정·해제·생성 묶음을 더했다(아래 neoSync·crmSourceLinks). Meta 등 나머지 원천은 아직이다.

/** KR Team 지역(SEG) 탭 캐시 — data-quality 라우트가 문자열 그대로 쓴다. */
export const BRANCH_SEG_CACHE_TAG = "branch-seg"

export const SYNC_CACHE_TAG_BUNDLES = {
  /** 동기화를 시도한 런이면(성공·실패 무관) 바뀌는 것 — 실행 기록과 SEG. */
  branchSyncRun: [BRANCH_SEG_CACHE_TAG, BRANCH_SYNC_RUNS_CACHE_TAG],
  /** REV 시트(REV·DSH·KPI 미러)와 그 미러를 읽는 장부 임포트·CRM 매출 조립. */
  branchRev: [
    BRANCH_SEG_CACHE_TAG,
    BRANCH_DSH_CACHE_TAG,
    BRANCH_KPI_CACHE_TAG,
    BRANCH_REV_DEALS_CACHE_TAG,
    ADMIN_CRM_REVENUE_CACHE_TAG,
    ADMIN_CRM_REVENUE_SHEET_CACHE_TAG,
    SALES_LEDGER_IMPORTS_CACHE_TAG,
    BRANCH_SYNC_RUNS_CACHE_TAG,
    // 같은 스프레드시트의 CRM 대조 탭(장부 "알림" 탭) — 시트를 읽은 런 뒤에는 10분을 기다리지 않고 다시 읽는다.
    BRANCH_SHEET_CRM_CHECK_CACHE_TAG,
  ],
  /** REV 링크 유지보수(crm_source_links)가 바꾸는 CRM 매출 조립. */
  branchRevLinks: [ADMIN_CRM_REVENUE_CACHE_TAG, ADMIN_CRM_REVENUE_SHEET_CACHE_TAG],
  /**
   * 시트 고정(lib/branch/rev-sheet-lock.ts) 뒤 DSH·KPI 만 읽은 런 — REV 미러·장부 임포트·CRM 매출은 바뀌지 않았으므로
   * 만료하지 않는다(branchRev 와 달리).
   */
  branchDsh: [BRANCH_SEG_CACHE_TAG, BRANCH_DSH_CACHE_TAG, BRANCH_KPI_CACHE_TAG, BRANCH_SYNC_RUNS_CACHE_TAG, BRANCH_SHEET_CRM_CHECK_CACHE_TAG],
  /** HW 시트 미러(branch_hw_*)와 그것을 함께 읽는 하드웨어 조립. */
  branchHw: [BRANCH_SEG_CACHE_TAG, BRANCH_HW_CACHE_TAG, HARDWARE_INVENTORY_CACHE_TAG, BRANCH_SYNC_RUNS_CACHE_TAG],
  /**
   * NEO(샤오쇼우이) 동기화가 crm_neo_customer_snapshots·external_crm_records 를 다시 쓴 뒤 낡는 것.
   * NEO 고객 캐시만 만료하면 그 값을 품은 바깥 캐시(통합 고객·우선순위 큐 소스 스냅샷, os-summary 재연락 원천 300초,
   * CRM 개요)가 옛 NEO 값을 계속 돌려준다(겹친 캐시 — 위 설명과 같은 사고). 그래서 바깥 캐시까지 한 묶음으로 만료한다.
   */
  neoSync: [
    ADMIN_CRM_NEO_CUSTOMERS_CACHE_TAG,
    ADMIN_CRM_REGION_MAP_CACHE_TAG,
    ADMIN_CRM_REVENUE_CACHE_TAG,
    ADMIN_CRM_UNIFIED_SNAPSHOT_CACHE_TAG,
    ADMIN_CRM_PRIORITY_QUEUE_SNAPSHOT_CACHE_TAG,
    ADMIN_OS_SUMMARY_CACHE_TAG,
    ADMIN_CRM_OVERVIEW_CACHE_TAG,
  ],
  /** crm_source_links 확정·해제·생성(사람 손 또는 동기화 체인의 후보 생성·자동 확정)이 바꾸는 집계. */
  crmSourceLinks: [
    ADMIN_CRM_REVENUE_CACHE_TAG,
    ADMIN_CRM_REVENUE_SHEET_CACHE_TAG,
    ADMIN_CRM_COVERAGE_CACHE_TAG,
    ADMIN_OS_SUMMARY_CACHE_TAG,
    ADMIN_CRM_UNIFIED_SNAPSHOT_CACHE_TAG,
    ADMIN_CRM_ACCOUNT_MASTER_CACHE_TAG,
  ],
} as const

export type SyncCacheTagBundle = keyof typeof SYNC_CACHE_TAG_BUNDLES

/** 묶음들의 태그를 한 번씩만 즉시 만료한다. 만료한 태그 목록을 돌려준다(테스트·로그용). */
export function expireSyncCacheTags(...bundles: SyncCacheTagBundle[]): string[] {
  const tags = Array.from(new Set(bundles.flatMap((bundle) => SYNC_CACHE_TAG_BUNDLES[bundle])))
  for (const tag of tags) revalidateTag(tag, { expire: 0 })
  return tags
}
