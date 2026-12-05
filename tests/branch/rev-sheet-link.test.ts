// 매출시트('2. 매출' 탭) 링크 — 콕핏 · 보드의 "시트에서 확인 ↗"(2026-12-04).
import { describe, expect, it } from "vitest"

import { CRM_CHECK_SHEET_TAB_GID, REV_SHEET_TAB_GID, revSheetRowUrl, revSheetTabUrl, sheetTabUrlWithGid } from "@/lib/branch/rev-sheet-link"
import { BRANCH_SHEET_GIDS } from "@/lib/branch/sheet-tabs"

const ID = "1AbCdEfGhIjKlMnOpQrStUvWxYz_0123456789-ab"

describe("revSheetTabUrl — 시트 ID → '2. 매출' 탭 URL", () => {
  it("gid 957802439 탭으로 간다", () => {
    expect(REV_SHEET_TAB_GID).toBe(957802439)
    expect(revSheetTabUrl(ID)).toBe(`https://docs.google.com/spreadsheets/d/${ID}/edit#gid=957802439`)
  })

  it("앞뒤 공백은 지운다", () => {
    expect(revSheetTabUrl(`  ${ID}\n`)).toBe(`https://docs.google.com/spreadsheets/d/${ID}/edit#gid=957802439`)
  })

  it("env 가 없거나 모양이 틀리면 null — 화면은 시트 링크를 숨긴다", () => {
    expect(revSheetTabUrl(undefined)).toBeNull()
    expect(revSheetTabUrl(null)).toBeNull()
    expect(revSheetTabUrl("")).toBeNull()
    expect(revSheetTabUrl("short")).toBeNull()
    expect(revSheetTabUrl("abc/def?x=1&y=2-xxxxxxxx")).toBeNull()
    expect(revSheetTabUrl('1AbCdEfGhIj"onmouseover=')).toBeNull()
  })
})

describe("탭 gid — 다른 탭(CRM 점검)으로", () => {
  it("revSheetTabUrl 에 tabGid 를 주면 그 탭", () => {
    expect(CRM_CHECK_SHEET_TAB_GID).toBe(BRANCH_SHEET_GIDS.crm)
    expect(revSheetTabUrl(ID, CRM_CHECK_SHEET_TAB_GID)).toBe(`https://docs.google.com/spreadsheets/d/${ID}/edit#gid=1900010`)
    expect(revSheetTabUrl(ID, 0)).toBe(`https://docs.google.com/spreadsheets/d/${ID}/edit#gid=0`)
    expect(revSheetTabUrl(ID, -1)).toBeNull()
    expect(revSheetTabUrl(ID, 1.5)).toBeNull()
  })

  it("sheetTabUrlWithGid — 서버가 넘긴 '2. 매출' 탭 URL 의 gid 만 바꾼다(화면은 시트 ID 를 모른다)", () => {
    const base = revSheetTabUrl(ID)
    expect(sheetTabUrlWithGid(base, CRM_CHECK_SHEET_TAB_GID)).toBe(revSheetTabUrl(ID, CRM_CHECK_SHEET_TAB_GID))
    // 행 링크도 같은 도우미로 — CRM 점검 탭의 그 줄.
    expect(revSheetRowUrl(sheetTabUrlWithGid(base, CRM_CHECK_SHEET_TAB_GID), 24)).toBe(`https://docs.google.com/spreadsheets/d/${ID}/edit#gid=1900010&range=A24`)
  })

  it("탭 URL 이 없거나 우리가 만든 모양이 아니면 null", () => {
    expect(sheetTabUrlWithGid(null, CRM_CHECK_SHEET_TAB_GID)).toBeNull()
    expect(sheetTabUrlWithGid("https://example.com/edit#gid=1", CRM_CHECK_SHEET_TAB_GID)).toBeNull()
    expect(sheetTabUrlWithGid(`${revSheetTabUrl(ID)}&range=A3`, CRM_CHECK_SHEET_TAB_GID)).toBeNull()
    expect(sheetTabUrlWithGid(revSheetTabUrl(ID), Number.NaN)).toBeNull()
  })
})

describe("revSheetRowUrl — 그 행으로", () => {
  const tab = revSheetTabUrl(ID)

  it("시트 행 번호가 있으면 range=A<행>", () => {
    expect(revSheetRowUrl(tab, 342)).toBe(`https://docs.google.com/spreadsheets/d/${ID}/edit#gid=957802439&range=A342`)
  })

  it("시트 행이 없는 장부 새 행은 탭으로만 간다", () => {
    expect(revSheetRowUrl(tab, null)).toBe(tab)
    expect(revSheetRowUrl(tab, undefined)).toBe(tab)
    expect(revSheetRowUrl(tab, 0)).toBe(tab)
    expect(revSheetRowUrl(tab, 12.5)).toBe(tab)
  })

  it("탭 URL 이 없으면 null", () => {
    expect(revSheetRowUrl(null, 342)).toBeNull()
    expect(revSheetRowUrl(undefined, null)).toBeNull()
  })
})

describe("페이지 배선 — env 는 서버에서만 읽어 URL 로만 넘긴다", () => {
  it("app/admin/branch/ledger/page.tsx 가 revSheetTabUrl(env) 결과만 워크벤치에 넘긴다", async () => {
    const { readFileSync } = await import("fs")
    const { join } = await import("path")
    const page = readFileSync(join(process.cwd(), "app/admin/branch/ledger/page.tsx"), "utf8")
    expect(page).toContain("revSheetTabUrl(process.env.GOOGLE_BRANCH_DASHBOARD_SHEET_ID)")
    expect(page).toContain("revSheetBaseUrl={revSheetBaseUrl}")
    // 링크 도우미는 env 를 읽지 않는다(클라이언트 번들에 들어가도 값이 새지 않는다).
    const helper = readFileSync(join(process.cwd(), "lib/branch/rev-sheet-link.ts"), "utf8")
    expect(helper).not.toMatch(/process\.env/)
  })
})
