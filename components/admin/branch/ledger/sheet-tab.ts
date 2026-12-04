// 매출 탭 이름 — 화면 문구용 작은 모듈(KR Team 화면처럼 시트 쓰기 헬퍼가 필요 없는 곳도 가볍게 가져다 쓴다).
// 2026-12-04 시트 탭 이름이 '2. REV' → '2. 매출'로 바뀌었다(gid 957802439 는 그대로). 장부 화면은 서버가 주는
// sheetWrite.tabTitle 을 먼저 쓰고(sheet-write-view.ts revTabTitle), 없으면 이 값.

export const DEFAULT_REV_TAB_TITLE = "2. 매출"
