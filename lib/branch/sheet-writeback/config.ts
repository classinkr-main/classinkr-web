// REV 시트 쓰기(장부 반영 → '2. 매출', 옛 이름 '2. REV') 설정 — 순수 모듈.
//
// 쓰는 대상은 이 상수 한 벌뿐이다. sheets-client.ts 는 spreadsheetId 가 이 값과 env
// GOOGLE_BRANCH_DASHBOARD_SHEET_ID 둘 다와 같을 때만 쓰고, plan.ts 는 다시 읽은 탭의
// sheetId(gid)가 이 값과 다르면 전부 거절한다(not_allowed).
// 탭 이름은 고정하지 않는다(2026-12-04 '2. REV' → '2. 매출' 개명). 이름은 쓰기 직전 gid 로 라이브 시트에서 찾는다
// (sheets-client.ts resolveRevTabTitle) — 시트 관리자와의 합의는 "gid 유지, 이름은 자유"다.
//
// 스위치는 기본 꺼짐이다. env BRANCH_REV_SHEET_WRITE_ENABLED 가 글자 그대로 "1" 이고
// VERCEL_ENV 가 글자 그대로 "production" 일 때만 켜진다 — Preview·로컬에서는 어떤 값을
// 넣어도 원본 시트에 쓰지 않는다. 꺼져 있으면 반영은 지금과 똑같이 장부(DB)에만 남는다.
// 시트 고정(BRANCH_REV_SHEET_LOCKED_AT — lib/branch/rev-sheet-lock.ts) 날짜가 되면 플래그와 상관없이 꺼진다.

import { getBusinessDateParts } from "@/lib/business-time"
import { isRevSheetLockActive, resolveRevSheetLock } from "@/lib/branch/rev-sheet-lock"
import { a1Range, BRANCH_SHEET_GIDS, BRANCH_SHEET_TABS } from "@/lib/branch/sheet-tabs"

export const REV_WRITE_TARGET = {
  spreadsheetId: "1vBYyKc_pd5Kb2xyhDWG8lWMAd7fGsRcBoF_wK1wUc7Q",
  /** gid — lib/branch/sheet-tabs.ts BRANCH_SHEET_GIDS.rev 와 같은 값. 쓰기 허용 목록이라 env(BRANCH_REV_SHEET_GID)로 바꾸지 않는다. */
  sheetId: BRANCH_SHEET_GIDS.rev,
} as const

export const REV_ROW_ID_HEADER = "Row ID"
/**
 * 쓰기 직전 다시 읽기·되읽기 칸 범위(탭 이름 없이). v2 는 마지막 ✓ 가 CY, 숨김 Row ID 가 CZ 다 — 오른쪽에 열이 몇 개
 * 늘어도 Row ID 를 놓치지 않게 DF 까지 읽는다. 탭 이름을 붙인 범위는 revWriteReadRange(title).
 */
export const REV_WRITE_READ_RANGE: string = BRANCH_SHEET_TABS.rev.cells // "A1:DF1000" — 동기화 읽기(A1)와 같은 경계
/** REV_WRITE_READ_RANGE 의 마지막 열(0-based) — DF. 행 ID 스크립트도 이 열까지만 본다. */
export const REV_WRITE_READ_LAST_COL = 109
export const REV_WRITE_READ_MAX_ROWS = 1000

/** '탭 이름'!A1:DF1000 — 작은따옴표는 두 번 쓴다(A1 표기 규칙). */
export function revWriteReadRange(tabTitle: string): string {
  return a1Range(tabTitle, REV_WRITE_READ_RANGE)
}

/** 시트 바로가기(gid 고정 — 탭 이름이 바뀌어도 같은 탭). */
export const REV_SHEET_URL = `https://docs.google.com/spreadsheets/d/${REV_WRITE_TARGET.spreadsheetId}/edit#gid=${REV_WRITE_TARGET.sheetId}`
/** 한 번에 시트로 보내는 초안 수. 넘는 몫은 400 으로 돌려주고 클라이언트가 나눠 보낸다. */
export const REV_WRITE_MAX_DRAFTS = 50
/** 시트 호출 하나의 마감. 읽기 8s + 쓰기 8s(+ 되돌리기 8s) + DB 가 라우트 maxDuration 60 안에 든다. */
export const REV_WRITE_TIMEOUT_MS = 8_000

export type SheetWriteMode = "on" | "off"

/**
 * @param today 오늘(KST YYYY-MM-DD) — 시트 고정 판정에만 쓴다. 테스트는 날짜를 직접 넘긴다.
 */
export function resolveSheetWriteMode(
  env: {
    BRANCH_REV_SHEET_WRITE_ENABLED?: string
    VERCEL_ENV?: string
    BRANCH_REV_SHEET_LOCKED_AT?: string
  },
  today: string = getBusinessDateParts().date,
): SheetWriteMode {
  // 시트가 고정됐으면(그날 0시 KST부터) 쓰기 플래그가 남아 있어도 끈다 — 잠긴 시트에 쓰다 매번 실패하지 않게(F-07).
  if (isRevSheetLockActive(resolveRevSheetLock(env.BRANCH_REV_SHEET_LOCKED_AT, today))) return "off"
  // 글자 그대로만 비교한다 — " 1"·"true"·"01"·"preview" 는 모두 꺼짐.
  return env.BRANCH_REV_SHEET_WRITE_ENABLED === "1" && env.VERCEL_ENV === "production" ? "on" : "off"
}

export function currentSheetWriteMode(): SheetWriteMode {
  // process.env.X 를 리터럴로 읽는다 — 변수 키로 바꾸면 번들러가 env 를 못 찾아 조용히 꺼진다.
  return resolveSheetWriteMode(
    {
      BRANCH_REV_SHEET_WRITE_ENABLED: process.env.BRANCH_REV_SHEET_WRITE_ENABLED,
      VERCEL_ENV: process.env.VERCEL_ENV,
      BRANCH_REV_SHEET_LOCKED_AT: process.env.BRANCH_REV_SHEET_LOCKED_AT,
    },
    getBusinessDateParts().date,
  )
}
