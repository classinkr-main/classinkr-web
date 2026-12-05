import "server-only"

import { unstable_cache } from "next/cache"
import { envSheetId, readBranchTab } from "@/lib/branch/google-sheets"
import { parseCrmCheckTab, type BranchAlertsResponse, type CrmCheckParsed } from "@/lib/branch/parsers/crm-check"
import { BRANCH_SHEET_CRM_CHECK_CACHE_TAG, isBranchSheetTabMissingError } from "@/lib/branch/sheet-tabs"
import { isPermissionError } from "@/lib/branch/sync/failure-streak"

// 매출 스프레드시트 CRM 대조 탭(gid 1900010) 읽기 — 장부 "알림" 탭의 "CRM과 달라요"(rev-sheet-sync-alerts-plan §3.5 D).
// 읽기 전용이다: 시트 · DB 어디에도 쓰지 않는다. "무조건 매출시트가 우선" — 시트가 이미 한 대조 결과를 그대로 싣는다.
// 탭은 이름이 아니라 gid 로 찾는다(readBranchTab · lib/branch/sheet-tabs.ts) — 이름은 자주 바뀐다('4. CRM' → '4 CRM점검').
//
// 캐시: 10분 + 태그. 동기화가 시트를 읽고 끝나면(completeBranchSync → branchRev · branchDsh 묶음) 즉시 만료된다
// (lib/server/sync-cache-tags.ts). 읽기 실패는 캐시하지 않는다 — 다음 요청이 다시 읽는다.

const CACHE_SECONDS = 10 * 60

interface CachedCrmCheck extends CrmCheckParsed {
  readAt: string
}

async function loadCrmCheck(): Promise<CachedCrmCheck> {
  const tab = await readBranchTab(envSheetId("dashboard"), "crm")
  return { ...parseCrmCheckTab(tab.grid), readAt: new Date().toISOString() }
}

const readCachedCrmCheck = unstable_cache(loadCrmCheck, ["branch-sheet-crm-check-v1"], {
  revalidate: CACHE_SECONDS,
  tags: [BRANCH_SHEET_CRM_CHECK_CACHE_TAG],
})

/** 화면에 보일 한 줄 — 시트 ID · 원문 스택은 싣지 않는다. */
export function crmCheckErrorMessage(error: unknown): string {
  if (isBranchSheetTabMissingError(error)) return "탭을 찾지 못했습니다(gid 1900010) — 탭이 지워졌거나 다른 파일로 옮겨졌는지 확인하세요."
  const message = error instanceof Error ? error.message : String(error)
  if ((error as { code?: unknown } | null)?.code === "crm_check_layout") return message
  if (/Missing env: GOOGLE_BRANCH_DASHBOARD_SHEET_ID/.test(message)) return "매출 스프레드시트 ID 설정이 없습니다."
  if (isPermissionError(message)) return "서비스 계정에 시트 읽기 권한이 없습니다 — 공유 설정을 확인하세요."
  return "시트를 읽는 중 오류가 났습니다 — 잠시 뒤 다시 열어 주세요."
}

/** 라우트 응답 — 실패해도 던지지 않고 error 문구 + 빈 목록(주차 확정 묶음은 화면에서 그대로 돈다). */
export async function readBranchAlertsPayload(read: () => Promise<CachedCrmCheck> = readCachedCrmCheck): Promise<BranchAlertsResponse> {
  try {
    const parsed = await read()
    return {
      crm: { baseAt: parsed.baseAt, monthTotals: parsed.monthTotals, diffs: parsed.diffs, warnings: parsed.warnings },
      readAt: parsed.readAt,
    }
  } catch (error) {
    console.warn("[branch/alerts] CRM 점검 탭 읽기 실패", error instanceof Error ? error.message : String(error))
    return { crm: { baseAt: null, monthTotals: [], diffs: [], error: crmCheckErrorMessage(error) }, readAt: null }
  }
}
