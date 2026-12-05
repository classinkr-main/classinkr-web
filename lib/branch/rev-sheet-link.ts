// 매출시트('2. 매출' 탭) 링크 — 장부 콕핏·보드의 "시트에서 확인 ↗"가 쓰는 순수 함수.
// "무조건 매출시트가 우선"이라, 장부에서 옮기거나 고친 것을 사람이 시트에서 바로 대조할 수 있어야 한다.
// 시트 ID 는 서버(app/admin/branch/ledger/page.tsx)가 env GOOGLE_BRANCH_DASHBOARD_SHEET_ID 에서 읽어 탭 URL 로만 넘긴다 —
// 이 파일은 env 를 읽지 않는다(클라이언트 번들에 들어가도 env 값이 새지 않는다).
// 탭 gid 는 시트 v2 정본(docs/active/revenue-single-input-dev-plan-2026-12-04.md V-2): '2. 매출' = 957802439. 다른 탭은 tabGid 로.

export const REV_SHEET_TAB_GID = 957802439
/** CRM 대조 탭('4 CRM점검', 옛 '4. CRM') gid — lib/branch/sheet-tabs.ts BRANCH_SHEET_GIDS.crm 과 같은 값. 장부 "알림" 탭이 링크한다. */
export const CRM_CHECK_SHEET_TAB_GID = 1900010

// 구글 스프레드시트 ID 모양(영문 · 숫자 · - · _). 다른 값(공백 · 경로 · 따옴표)이면 링크를 만들지 않는다.
const SHEET_ID_PATTERN = /^[A-Za-z0-9_-]{10,200}$/

function isTabGid(gid: number): boolean {
  return Number.isInteger(gid) && gid >= 0 && gid <= 999_999_999_999
}

/**
 * 탭 URL — 기본은 '2. 매출'(gid 957802439), tabGid 를 주면 그 탭. 시트 ID 가 없거나 모양이 틀리면 null(화면은 시트 링크를 숨긴다).
 * gid 가 정수(0 이상)가 아니면 null.
 */
export function revSheetTabUrl(sheetId: string | null | undefined, tabGid: number = REV_SHEET_TAB_GID): string | null {
  const id = sheetId?.trim()
  if (!id || !SHEET_ID_PATTERN.test(id) || !isTabGid(tabGid)) return null
  return `https://docs.google.com/spreadsheets/d/${id}/edit#gid=${tabGid}`
}

/**
 * 이미 만든 탭 URL(revSheetTabUrl 결과 — 서버가 넘긴 revSheetBaseUrl)의 gid 만 바꾼다. 화면은 시트 ID 를 모르고 탭 URL 만 받으므로
 * 다른 탭(CRM 점검 등)으로 가는 링크는 이 함수로 만든다. 모양이 다르거나(우리가 만든 URL 이 아님) gid 가 틀리면 null.
 */
export function sheetTabUrlWithGid(tabUrl: string | null | undefined, tabGid: number): string | null {
  if (!tabUrl || !isTabGid(tabGid)) return null
  const match = /^(https:\/\/docs\.google\.com\/spreadsheets\/d\/[A-Za-z0-9_-]{10,200}\/edit)#gid=\d+$/.exec(tabUrl)
  return match ? `${match[1]}#gid=${tabGid}` : null
}

/**
 * 그 행으로 가는 URL — 탭 URL(revSheetTabUrl 결과) 뒤에 `&range=A<행>`을 붙인다. 시트 행 번호가 없으면(장부에만 있는 새 행)
 * 탭 URL 그대로. 탭 URL 이 없으면 null.
 */
export function revSheetRowUrl(tabUrl: string | null | undefined, sheetRow?: number | null): string | null {
  if (!tabUrl) return null
  if (sheetRow == null || !Number.isInteger(sheetRow) || sheetRow < 1) return tabUrl
  return `${tabUrl}&range=A${sheetRow}`
}
