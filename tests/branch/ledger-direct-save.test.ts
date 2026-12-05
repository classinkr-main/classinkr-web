// 바로 저장(T-D1 — 매출 장부 ↔ 시트 양방향 싱크 기획 2026-12-04) 화면 쪽 순수 판정.
//  - GET sheetWrite 의 새 필드(directSave · tabTitle · sheetUrl · lockedConfirmedCells)와 딥링크.
//  - POST .../ledger-drafts/direct 응답 해석(성공 · 꺼짐 queued · conflict · confirmed_cell · 403 · 응답 없음).
//  - 받은 미러 행 바꿔 끼우기 · 바로 저장 감사 기록을 오버레이에서 빼기.
//  - 잠금: 지난 달 · 남의 행 · 빨간 칸(R-25 읽는 시점 확정 포함) · 주차 칸 시작값(R-16).
//  - 신선도(rev-if-changed) 60초 간격.
import { describe, expect, it } from "vitest"

import {
  directCellStatusFrom,
  excludeDirectSavedFromOverlay,
  mergeSavedDeals,
  parseDirectSaveResponse,
  sheetReadAtLabel,
  DIRECT_SAVE_NO_RESPONSE_MESSAGE,
  DIRECT_SAVE_FORBIDDEN_MESSAGE,
} from "@/components/admin/branch/ledger/direct-save"
import { attachDirectLocks, ledgerEditPolicy, redWeekMask, rowDirectLocks } from "@/components/admin/branch/ledger/ledger-direct-locks"
import { buildSheetColumns, buildSheetRowView, sheetCellEditable, sheetRowNumberCell } from "@/components/admin/branch/ledger/ledger-sheet-logic"
import {
  effectiveMonthConfirmed,
  isMatrixCellEditable,
  isWeekValueLock,
  isWholeMonthLock,
  matrixCellLockKind,
  pendingWeekAmount,
  pendingWeekConfidence,
  type MatrixPendingDraft,
} from "@/components/admin/branch/ledger/rev-matrix-logic"
import {
  laterIso,
  parseRevIfChanged,
  revFreshnessNeedsRefetch,
  shouldCheckRevFreshness,
  REV_FRESHNESS_MIN_INTERVAL_MS,
} from "@/components/admin/branch/ledger/rev-freshness"
import type { LedgerRevenueRow } from "@/components/admin/branch/ledger/shared"
import {
  DEFAULT_REV_TAB_TITLE,
  parseSheetWriteState,
  revTabTitle,
  sheetCellHref,
} from "@/components/admin/branch/ledger/sheet-write-view"
import type { BranchPipelineRow } from "@/components/admin/branch/types"
import { ledgerTopBarLockView } from "@/components/admin/branch/ledger/LedgerTopBar"
import { dataQualitySourceNotes } from "@/components/admin/branch/sections/DataQualityPanel"

const NOV = "2026-11"
const DEC = "2026-12"
const MONTHS = ["2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10", NOV, DEC, "2027-01", "2027-02", "2027-03"]
const SHEET_URL = "https://docs.google.com/spreadsheets/d/abc_DEF-123/edit#gid=957802439"

function sheetRow(partial: Partial<LedgerRevenueRow> = {}): LedgerRevenueRow {
  return {
    id: "deal-1",
    sheetRow: 42,
    customer: "예시학원",
    manager: "예시A",
    team: "BD",
    region: null,
    revenue: 600,
    ledgerOrigin: "sheet",
    monthlyPayments: { [DEC]: 600 },
    monthlyConfirmed: { [DEC]: 100 },
    monthlyHighConfidence: { [DEC]: 0 },
    weeklyPayments: { [DEC]: [100, 200, 300, 0, 0] },
    weeklyColors: { [DEC]: "rbk--" },
    ...partial,
  } as LedgerRevenueRow
}

const POLICY = ledgerEditPolicy({ currentMonth: DEC, defaultManager: "예시A", isAdmin: false, lockedConfirmedCells: true })

describe("sheetWrite — 바로 저장 필드와 딥링크", () => {
  it("directSave · tabTitle · sheetUrl · lockedConfirmedCells 를 읽고, 모양이 틀리면 꺼짐 · 기본값", () => {
    const state = parseSheetWriteState({ mode: "on", directSave: true, tabTitle: " 2. 매출 ", sheetUrl: SHEET_URL, lockedConfirmedCells: true })
    expect(state).toMatchObject({ directSave: true, tabTitle: "2. 매출", sheetUrl: SHEET_URL, lockedConfirmedCells: true })
    expect(parseSheetWriteState({ mode: "on", directSave: "yes" }).directSave).toBe(false)
    expect(parseSheetWriteState(null)).toMatchObject({ directSave: false, tabTitle: null, sheetUrl: null, lockedConfirmedCells: false })
    // 시트 고정 중에는 바로 저장도 끈다.
    expect(parseSheetWriteState({ mode: "on", directSave: true, lock: { lockedAt: "2026-12-01", active: true } }).directSave).toBe(false)
  })

  it("시트 주소는 구글 시트 https 만 받는다(href 에 들어간다)", () => {
    expect(parseSheetWriteState({ sheetUrl: "javascript:alert(1)" }).sheetUrl).toBeNull()
    expect(parseSheetWriteState({ sheetUrl: "https://evil.example/spreadsheets/d/x/edit" }).sheetUrl).toBeNull()
  })

  it("탭 이름은 서버 값, 없으면 '2. 매출'", () => {
    expect(DEFAULT_REV_TAB_TITLE).toBe("2. 매출")
    expect(revTabTitle({ tabTitle: null })).toBe("2. 매출")
    expect(revTabTitle({ tabTitle: "2. 매출" })).toBe("2. 매출")
    expect(sheetRowNumberCell({ id: "s", sheetRow: 7, ledgerOrigin: "sheet" }).title).toBe("시트 '2. 매출' 7행(동기화 시점)")
  })

  it("딥링크 = `${sheetUrl}&range=<열><행>` — 열을 모르면 A 열, 행이 없으면 null", () => {
    expect(sheetCellHref(SHEET_URL, 42)).toBe(`${SHEET_URL}&range=A42`)
    expect(sheetCellHref(SHEET_URL, 42, "CZ")).toBe(`${SHEET_URL}&range=CZ42`)
    expect(sheetCellHref(SHEET_URL, 42, "a1;")).toBe(`${SHEET_URL}&range=A42`)
    expect(sheetCellHref("https://docs.google.com/spreadsheets/d/x/edit", 3)).toBe("https://docs.google.com/spreadsheets/d/x/edit#range=A3")
    expect(sheetCellHref(SHEET_URL, null)).toBeNull()
    expect(sheetCellHref(null, 42)).toBeNull()
  })
})

describe("바로 저장 응답 해석", () => {
  const deal = { id: "deal-1", customer: "예시학원", revenue: 700, sheetRow: 42, syncedAt: "2026-12-04T03:00:00.000Z" }

  it("성공 — 미러 행을 싣고 칸 상태는 저장됨", () => {
    const result = parseDirectSaveResponse({ ok: true, status: 200, sheet: { code: "written", message: "시트에 반영됨" }, deal }, 200)
    expect(result).toMatchObject({ ok: true, code: "written", queued: false, conflict: false, noResponse: false })
    expect(result.deal?.id).toBe("deal-1")
    expect(directCellStatusFrom(result, 300, 1)).toMatchObject({ phase: "saved", attemptedAmount: 300 })
  })

  it("queued + disabled — 예전 큐로 들어갔다(성공 아님, 칸 상태 없음)", () => {
    const result = parseDirectSaveResponse({ ok: true, status: 200, queued: true, sheet: { code: "disabled", message: "시트 쓰기 꺼짐" }, draft: { id: "srv-1", customer: "예시학원", month: DEC } }, 200)
    expect(result).toMatchObject({ ok: false, queued: true, code: "disabled" })
    expect(result.draft?.id).toBe("srv-1")
    expect(directCellStatusFrom(result, 300, 1)).toBeNull()
  })

  it("conflict — 서버 문구 그대로, 새 시트 값(deal)을 싣는다", () => {
    const result = parseDirectSaveResponse({ ok: false, status: 409, sheet: { code: "conflict", message: "시트가 바뀌었습니다" }, deal }, 409)
    expect(result).toMatchObject({ ok: false, conflict: true, message: "시트가 바뀌었습니다" })
    expect(directCellStatusFrom(result, 300, 1)).toMatchObject({ phase: "refused", conflict: true, attemptedAmount: 300 })
  })

  it("confirmed_cell(빨간 칸) · 모르는 코드도 문구를 그대로 보인다", () => {
    const result = parseDirectSaveResponse({ ok: false, status: 409, sheet: { code: "confirmed_cell", message: "확정 칸은 시트에서" } }, 409)
    expect(result).toMatchObject({ ok: false, code: "confirmed_cell", message: "확정 칸은 시트에서", noResponse: false })
  })

  it("403(남의 행) — 서버 문구가 없으면 기본 문구", () => {
    expect(parseDirectSaveResponse({ error: "내 행만" }, 403).message).toBe("내 행만")
    expect(parseDirectSaveResponse(null, 403).message).toBe(DIRECT_SAVE_FORBIDDEN_MESSAGE)
  })

  it("5xx 인데 시트 결과가 없으면 응답 없음과 같다(시트에 썼는지 모른다)", () => {
    const result = parseDirectSaveResponse(null, 504)
    expect(result).toMatchObject({ ok: false, noResponse: true, message: DIRECT_SAVE_NO_RESPONSE_MESSAGE })
  })

  it("깨진 deal 은 받지 않는다", () => {
    expect(parseDirectSaveResponse({ ok: true, deal: { id: 3 } }, 200).deal).toBeNull()
  })
})

describe("미러 행 바꿔 끼우기 · 오버레이 제외", () => {
  const base = (partial: Partial<BranchPipelineRow>): BranchPipelineRow => ({ id: "deal-1", customer: "예시학원", manager: null, team: null, region: null, revenue: 100, ...partial })

  it("받은 행이 목록보다 새로우면 바꾸고, 목록이 더 새로우면(다시 읽음) 목록이 이긴다", () => {
    const rows = [base({ syncedAt: "2026-12-04T01:00:00.000Z" }), base({ id: "deal-2" })]
    const saved = new Map([["deal-1", base({ revenue: 999, syncedAt: "2026-12-04T02:00:00.000Z" })]])
    expect(mergeSavedDeals(rows, saved)[0].revenue).toBe(999)
    const newer = [base({ revenue: 5, syncedAt: "2026-12-04T03:00:00.000Z" })]
    expect(mergeSavedDeals(newer, saved)[0].revenue).toBe(5)
    expect(mergeSavedDeals(rows, new Map())).toBe(rows)
  })

  it("딜 id 가 바뀌었으면 Row ID 로 찾는다 — 화면 행 id 는 그대로", () => {
    const rows = [base({ id: "deal-old", rowId: "R-1" })]
    const merged = mergeSavedDeals(rows, new Map([["deal-new", base({ id: "deal-new", rowId: "R-1", revenue: 7 })]]))
    expect(merged[0]).toMatchObject({ id: "deal-old", revenue: 7 })
  })

  it("바로 저장으로 반영된 초안 · 항목은 빼고(값은 시트에 있다), 큐로 들어간 열린 초안은 둔다", () => {
    const drafts = [
      { id: "d-direct", status: "applied", metadata: { saveMode: "direct" } },
      { id: "d-queued", status: "checked", metadata: { saveMode: "direct" } },
      { id: "d-old", status: "applied", metadata: {} },
    ]
    const entries = [{ draftId: "d-direct" }, { draftId: "d-old" }, { draftId: "d-gone", metadata: { saveMode: "direct" } }]
    const out = excludeDirectSavedFromOverlay(entries, drafts)
    expect(out.drafts.map((draft) => draft.id)).toEqual(["d-queued", "d-old"])
    expect(out.entries.map((entry) => entry.draftId)).toEqual(["d-old"])
    const plain = excludeDirectSavedFromOverlay([{ draftId: "x" }], [{ id: "x", status: "applied" }])
    expect(plain.entries).toHaveLength(1)
  })
})

describe("잠금 — 지난 달 · 남의 행 · 빨간 칸(T-D2 · T-D3 · T-D4)", () => {
  it("정책: 관리자 · 담당 연결 없음이면 남의 행 잠금 없음(서버 403 에 맡긴다)", () => {
    expect(ledgerEditPolicy({ currentMonth: DEC, defaultManager: "예시A", isAdmin: true, lockedConfirmedCells: true }).ownManager).toBeNull()
    expect(ledgerEditPolicy({ currentMonth: DEC, defaultManager: "__unmapped_current_user__", isAdmin: false, lockedConfirmedCells: true }).ownManager).toBeNull()
    expect(rowDirectLocks(sheetRow({ manager: "예시B" }), POLICY).otherManager).toBe(true)
    expect(rowDirectLocks(sheetRow({ manager: " 예시A " }), POLICY).otherManager).toBe(false)
    expect(rowDirectLocks(sheetRow({ manager: null }), POLICY).otherManager).toBe(false)
  })

  it("바로 저장이 꺼져 있으면(정책 없음) 행 그대로 — 예전 잠금 규칙", () => {
    const rows = [sheetRow()]
    expect(attachDirectLocks(rows, null)).toBe(rows)
    expect(matrixCellLockKind(rows[0], NOV)).toBeNull()
  })

  it("지난 달은 빈 칸까지 전부, 이번 달은 열린다(이번 달의 지난 주 포함)", () => {
    const [row] = attachDirectLocks([sheetRow({ monthlyPayments: { [DEC]: 600 } })], POLICY)
    expect(matrixCellLockKind(row, NOV)).toBe("past-month")
    expect(isWholeMonthLock("past-month")).toBe(true)
    const columns = buildSheetColumns(MONTHS, NOV)
    const view = buildSheetRowView(row, columns, null, "2026-12-04")
    const nov = view.blocks.find((block) => block.month === NOV)!
    expect(nov.weeks.every((cell) => !cell.editable)).toBe(true)
    expect(nov.weeks[0].lock).toBe("past-month")
    const dec = view.blocks.find((block) => block.month === DEC)!
    // W1 빨강 잠금, W2 파랑 · W3 검정 · 빈 W4 는 연다.
    expect(dec.weeks.map((cell) => cell.editable)).toEqual([false, true, true, true, true])
    expect(dec.weeks[0].lock).toBe("red")
  })

  it("남의 행은 이번 달도 전부 잠근다", () => {
    const [row] = attachDirectLocks([sheetRow({ manager: "예시B" })], POLICY)
    expect(matrixCellLockKind(row, DEC)).toBe("other-manager")
    expect(isMatrixCellEditable(row, DEC)).toBe(false)
    const view = buildSheetRowView(row, buildSheetColumns(MONTHS, DEC), null, "2026-12-04")
    expect(sheetCellEditable(view, DEC, 3)).toBe(false)
  })

  it("일부 주차만 빨간 달은 월 칸만 잠그고('red'), 주차 칸은 빨간 칸만 잠근다(값 잠금 아님)", () => {
    const [row] = attachDirectLocks([sheetRow()], POLICY)
    expect(matrixCellLockKind(row, DEC, null, "2026-12-04")).toBe("red")
    expect(isWeekValueLock("red")).toBe(false)
    expect(redWeekMask(row, DEC)).toEqual([true, false, false, false, false])
  })

  it("빨간 칸 잠금이 꺼져 있으면(서버 lockedConfirmedCells false) 빨강도 예전 규칙", () => {
    const policy = ledgerEditPolicy({ currentMonth: DEC, defaultManager: "예시A", isAdmin: false, lockedConfirmedCells: false })
    const [row] = attachDirectLocks([sheetRow()], policy)
    expect(redWeekMask(row, DEC)).toEqual([false, false, false, false, false])
    expect(matrixCellLockKind(row, DEC, null, "2026-12-04")).toBeNull()
  })
})

describe("R-25 — 확정 잠금이 읽는 시점 확정(빨간 예정 칸 시작)을 본다", () => {
  // 파싱 때는 W3(12/15 시작) 빨강 500 이 예정이었다. 그 주가 오면 캐논이 확정으로 읽는다 — 잠금도 같이 따라야 한다.
  const row = sheetRow({
    monthlyPayments: { [DEC]: 500 },
    monthlyConfirmed: { [DEC]: 0 },
    weeklyPayments: { [DEC]: [0, 0, 500, 0, 0] },
    weeklyColors: { [DEC]: "--r--" },
    pendingCells: { [DEC]: [{ week: 3, start: "2026-12-15", amount: 500 }] },
  })

  it("시작 전에는 잠그지 않고, 시작한 날부터 확정 잠금", () => {
    expect(effectiveMonthConfirmed(row, DEC, "2026-12-14")).toBe(0)
    expect(matrixCellLockKind(row, DEC, null, "2026-12-14")).toBeNull()
    expect(effectiveMonthConfirmed(row, DEC, "2026-12-15")).toBe(500)
    expect(matrixCellLockKind(row, DEC, null, "2026-12-15")).toBe("confirmed")
  })

  it("확정 맵에 그 달 키가 없으면(정정이 달을 갈아 끼움) 예정 칸을 올리지 않는다 — 캐논과 같다", () => {
    expect(effectiveMonthConfirmed({ ...row, monthlyConfirmed: {} }, DEC, "2026-12-31")).toBe(0)
  })
})

describe("R-16 — 월 금액 대기 초안은 주차 칸의 시작값 · 확도가 아니다", () => {
  const monthDraft: MatrixPendingDraft = { id: "d", amount: 900, confidence: "high-confidence", weekly: null, weeklyConfidence: null, week: null }
  const weekDraft: MatrixPendingDraft = { ...monthDraft, amount: 200, week: 1 }
  const merged: MatrixPendingDraft = { ...monthDraft, amount: 300, weekly: [100, 0, 200, 0, 0], weeklyConfidence: ["confirmed", null, "expected", null, null] }

  it("월 초안은 어느 주차도 싣지 않는다 — 빈 주차 칸에 E/H/C · Ctrl+D 가 월 금액을 다시 싣지 않는다", () => {
    for (let week = 0; week < 5; week += 1) {
      expect(pendingWeekAmount(monthDraft, week)).toBeNull()
      expect(pendingWeekConfidence(monthDraft, week)).toBeNull()
    }
  })

  it("한 주차 초안은 그 주차만, 주차 병합 초안은 주차마다", () => {
    expect(pendingWeekAmount(weekDraft, 1)).toBe(200)
    expect(pendingWeekAmount(weekDraft, 0)).toBeNull()
    expect(pendingWeekConfidence(weekDraft, 1)).toBe("high-confidence")
    expect(pendingWeekAmount(merged, 1)).toBe(0)
    expect(pendingWeekAmount(merged, 2)).toBe(200)
    expect(pendingWeekConfidence(merged, 0)).toBe("confirmed")
    expect(pendingWeekConfidence(merged, 1)).toBeNull()
  })
})

describe("신선도(rev-if-changed) — 60초에 한 번, synced 일 때만 다시 읽기", () => {
  it("간격 · 진행 중", () => {
    expect(shouldCheckRevFreshness(null, 0, false)).toBe(true)
    expect(shouldCheckRevFreshness(1_000, 1_000 + REV_FRESHNESS_MIN_INTERVAL_MS - 1, false)).toBe(false)
    expect(shouldCheckRevFreshness(1_000, 1_000 + REV_FRESHNESS_MIN_INTERVAL_MS, false)).toBe(true)
    expect(shouldCheckRevFreshness(null, 0, true)).toBe(false)
  })

  it("응답 해석 — ran && synced 만 다시 읽는다", () => {
    expect(revFreshnessNeedsRefetch(parseRevIfChanged({ ran: true, reason: "synced", lastSyncedAt: "2026-12-04T05:00:00Z" }))).toBe(true)
    expect(revFreshnessNeedsRefetch(parseRevIfChanged({ ran: false, reason: "unchanged" }))).toBe(false)
    expect(revFreshnessNeedsRefetch(parseRevIfChanged({ ran: true, reason: "failed" }))).toBe(false)
    expect(parseRevIfChanged({ reason: "weird" })).toBeNull()
    expect(laterIso("2026-12-04T01:00:00Z", "2026-12-04T02:00:00Z")).toBe("2026-12-04T02:00:00Z")
    expect(laterIso(null, "2026-12-04T02:00:00Z")).toBe("2026-12-04T02:00:00Z")
  })

  it("고정이 없으면 머리 줄의 조용한 한 줄이 '시트 기준 HH:mm'(고정 문구 대신), 고정 중이면 예전 고정 줄", () => {
    const fresh = ledgerTopBarLockView(null, { canRereadSnapshot: false, sheetReadLabel: "시트 기준 14:07", tabTitle: "2. 매출" })
    expect(fresh.sheetLock).toMatchObject({ kind: "fresh", text: "시트 기준 14:07" })
    expect(fresh.sheetLock?.title).toContain("'2. 매출' 시트를 마지막으로 읽은 시각")
    expect(ledgerTopBarLockView(null, { canRereadSnapshot: false }).sheetLock).toBeNull()
    const locked = ledgerTopBarLockView({ lockedAt: "2026-12-01", active: true }, { canRereadSnapshot: false, sheetReadLabel: "시트 기준 14:07" })
    expect(locked.sheetLock?.kind).toBeUndefined()
    expect(locked.sheetLock?.text).toContain("고정")
  })

  it("데이터 품질 원천 안내 — 서버 warnings 그대로, 없으면 SEG 상태로 한 줄", () => {
    expect(dataQualitySourceNotes({ seg: "missing" }, ["지역 탭 없음"])).toEqual(["지역 탭 없음"])
    expect(dataQualitySourceNotes({ seg: "missing" }, undefined)[0]).toContain("지역(SEG) 탭이 시트에 없어")
    expect(dataQualitySourceNotes({ seg: "unavailable" }, [])[0]).toContain("읽지 못해")
    expect(dataQualitySourceNotes({ seg: "ready" }, undefined)).toEqual([])
  })

  it("'시트 기준 HH:mm'(KST)", () => {
    expect(sheetReadAtLabel("2026-12-04T05:07:00.000Z")).toBe("시트 기준 14:07")
    expect(sheetReadAtLabel(null)).toBeNull()
    expect(sheetReadAtLabel("nope")).toBeNull()
  })
})
