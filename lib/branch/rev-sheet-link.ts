// 매출시트('2. 매출' 탭) 링크 — 장부 콕핏·보드의 "시트에서 확인 ↗"가 쓰는 순수 함수.
// "무조건 매출시트가 우선"이라, 장부에서 옮기거나 고친 것을 사람이 시트에서 바로 대조할 수 있어야 한다.
// 시트 ID 는 서버(app/admin/branch/ledger/page.tsx)가 env GOOGLE_BRANCH_DASHBOARD_SHEET_ID 에서 읽어 탭 URL 로만 넘긴다 —
// 이 파일은 env 를 읽지 않는다(클라이언트 번들에 들어가도 env 값이 새지 않는다).
// 탭 gid 는 시트 v2 정본(docs/active/revenue-single-input-dev-plan-2026-12-04.md V-2): '2. 매출' = 957802439.

export const REV_SHEET_TAB_GID = 957802439

// 구글 스프레드시트 ID 모양(영문 · 숫자 · - · _). 다른 값(공백 · 경로 · 따옴표)이면 링크를 만들지 않는다.
const SHEET_ID_PATTERN = /^[A-Za-z0-9_-]{10,200}$/

/** '2. 매출' 탭 URL. 시트 ID 가 없거나 모양이 틀리면 null(화면은 시트 링크를 숨긴다). */
export function revSheetTabUrl(sheetId: string | null | undefined): string | null {
  const id = sheetId?.trim()
  if (!id || !SHEET_ID_PATTERN.test(id)) return null
  return `https://docs.google.com/spreadsheets/d/${id}/edit#gid=${REV_SHEET_TAB_GID}`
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
