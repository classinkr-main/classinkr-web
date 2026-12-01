// 라운드 5 B3·S-6·S-9 — 매출시트 화면 순수 헬퍼(lib/crm/revenue-sheet-view.ts).
import { describe, expect, it } from "vitest"

import { parseSheetFilters } from "@/components/admin/branch/ledger/ledger-sheet-logic"
import type { AdminCrmRevenueSheetRow } from "@/lib/admin-crm-revenue-sheet-types"
import {
  DEFAULT_REVENUE_SHEET_URL_STATE,
  LEDGER_MANUAL_ENTRIES_HREF,
  buildLedgerEntryHref,
  buildRevenueSheetCsvRows,
  formatPendingTransition,
  isRevenueSheetSyncStale,
  revenueSheetFrozenNotice,
  parseRevenueSheetUrlState,
  serializeRevenueSheetUrlState,
} from "@/lib/crm/revenue-sheet-view"

function row(overrides: Partial<AdminCrmRevenueSheetRow> = {}): AdminCrmRevenueSheetRow {
  return {
    id: "deal-1",
    sheetRow: 12,
    sourceRecordKey: "rev:12",
    customerName: "한빛학원",
    branchContact: null,
    team: "BD",
    manager: "김담당",
    dealType: "Direct",
    status: "New",
    firstPayment: "2026-09-01",
    productVersion: "SW",
    region: "서울",
    importance: null,
    note: "=HYPERLINK(\"x\")",
    contractTarget: 0,
    scheduledAmount: 3_000_000,
    confirmedAmount: 1_000_000.4,
    highConfidenceAmount: 500_000,
    expectedAmount: 1_500_000,
    pendingAmount: 0,
    pendingNextWeek: null,
    pendingNextStart: null,
    pastUnconfirmedAmount: 0,
    monthCount: 3,
    linkId: null,
    linkStatus: null,
    targetType: null,
    targetId: null,
    targetLabel: null,
    confidence: 0.834,
    placeholder: false,
    syncedAt: "2026-09-23T08:00:00Z",
    ...overrides,
  }
}

describe("buildLedgerEntryHref — 매출시트 행 → 장부의 그 행(라운드 4 P2-10)", () => {
  it("REV 렌즈·월 기간·당월·고객명 검색·팀으로 착지한다 — 장부는 period=M일 때만 month를 쓴다", () => {
    const href = buildLedgerEntryHref(row(), "2026-09")
    const url = new URL(href, "https://classin.kr")
    expect(url.pathname).toBe("/admin/branch/ledger")
    expect(url.searchParams.get("lens")).toBe("rev")
    expect(url.searchParams.get("period")).toBe("M")
    expect(url.searchParams.get("month")).toBe("2026-09")
    expect(url.searchParams.get("q")).toBe("한빛학원")
    expect(url.searchParams.get("team")).toBe("BD")
  })

  it("임시명 행은 이름 대신 시트 행 번호로 찾는다", () => {
    const url = new URL(buildLedgerEntryHref(row({ placeholder: true, customerName: "(미정)" }), "2026-09"), "https://x")
    expect(url.searchParams.get("q")).toBe("12")
  })

  it("장부가 모르는 팀·형식이 틀린 월은 싣지 않는다(장부가 기본값으로 되돌리는 값)", () => {
    const url = new URL(buildLedgerEntryHref(row({ team: "HQ" }), "2026-9"), "https://x")
    expect(url.searchParams.has("team")).toBe(false)
    expect(url.searchParams.has("month")).toBe(false)
  })

  it("수기 입력 확인 링크는 적용 초안 원천·회계연도 전체", () => {
    const url = new URL(LEDGER_MANUAL_ENTRIES_HREF, "https://x")
    expect(url.searchParams.get("origin")).toBe("draft")
    expect(url.searchParams.get("period")).toBe("Y")
  })

  it("F-25: 수기 입력 확인 링크는 장부 기본 열 필터('이번 달 계 값 있음')를 끈다 — 회계연도 전체 N건이 다 보인다", () => {
    const url = new URL(LEDGER_MANUAL_ENTRIES_HREF, "https://x")
    expect(url.searchParams.get("cf")).toBe("none")
    expect(parseSheetFilters(url.searchParams.get("cf"))).toEqual({})
  })
})

describe("필터 URL 보존(S-9)", () => {
  it("기본값은 URL에 적지 않고, 바뀐 값만 왕복한다", () => {
    expect(serializeRevenueSheetUrlState(DEFAULT_REVENUE_SHEET_URL_STATE)).toBe("")
    const search = serializeRevenueSheetUrlState({ status: "unmatched", team: "MKT", q: " 한빛 " })
    expect(parseRevenueSheetUrlState(`?${search}`)).toEqual({ status: "unmatched", team: "MKT", q: "한빛" })
  })

  it("모르는 상태 값은 기본값(검토 필요)으로", () => {
    expect(parseRevenueSheetUrlState("?status=bogus").status).toBe("review")
  })
})

describe("buildRevenueSheetCsvRows(B3)", () => {
  it("머리글 + 행마다 ¥ 정수·링크 상태 라벨·신뢰도 %를 싣는다", () => {
    const rows = buildRevenueSheetCsvRows([row(), row({ id: "deal-2", linkStatus: "confirmed", targetLabel: "고객 · 한빛", confidence: null })])
    expect(rows).toHaveLength(3)
    expect(rows[0][0]).toBe("시트 행")
    expect(rows[1][9]).toBe(1_000_000) // 확정 표시 — 반올림 정수
    expect(rows[1][13]).toBe("미매칭")
    expect(rows[1][15]).toBe(83)
    expect(rows[2][13]).toBe("확정")
    expect(rows[2][15]).toBeNull()
  })
})

describe("isRevenueSheetSyncStale(S-6)", () => {
  const now = Date.parse("2026-09-23T10:00:00Z")
  it("26시간을 넘기거나 기록이 없으면 오래됨", () => {
    expect(isRevenueSheetSyncStale("2026-09-22T09:00:00Z", now)).toBe(false)
    expect(isRevenueSheetSyncStale("2026-09-22T07:59:00Z", now)).toBe(true)
    expect(isRevenueSheetSyncStale(null, now)).toBe(true)
  })
})

// R-10 — 시트 고정(12/1) 뒤에는 동기화를 일부러 하지 않으므로 '하루 넘게 동기화되지 않았습니다' 경고를 내지 않고
// 고정 문구를 보인다. 워크스페이스는 60초 캐시라 화면이 자기 now(KST 날짜)로 active 를 다시 판정한다.
describe("isRevenueSheetSyncStale·revenueSheetFrozenNotice — 시트 고정(R-10)", () => {
  const lockDay = Date.parse("2026-12-01T03:00:00Z") // 12/1 12시 KST
  const old = "2026-11-30T08:00:00Z"
  it("고정 중에는 오래돼도 경고하지 않고 고정 문구를 낸다", () => {
    const lock = { lockedAt: "2026-12-01", active: true }
    expect(isRevenueSheetSyncStale(old, lockDay + 3 * 86_400_000, lock)).toBe(false)
    expect(revenueSheetFrozenNotice(lock, lockDay)).toBe("시트는 12월 1일 기준으로 고정 — 이후 원본은 장부")
  })
  it("자정 직전에 만든 응답(active:false)도 화면의 KST 날짜로 다시 판정한다", () => {
    const lock = { lockedAt: "2026-12-01", active: false }
    expect(isRevenueSheetSyncStale(null, lockDay, lock)).toBe(false)
    expect(revenueSheetFrozenNotice(lock, lockDay)).not.toBeNull()
  })
  it("고정 날짜 전·고정 없음은 지금처럼 26시간 기준", () => {
    const scheduled = { lockedAt: "2026-12-01", active: false }
    const before = Date.parse("2026-11-30T10:00:00Z") // 11/30 19시 KST
    expect(isRevenueSheetSyncStale("2026-11-29T07:00:00Z", before, scheduled)).toBe(true)
    expect(revenueSheetFrozenNotice(scheduled, before)).toBeNull()
    expect(revenueSheetFrozenNotice(null, lockDay)).toBeNull()
    expect(isRevenueSheetSyncStale(old, lockDay + 3 * 86_400_000, null)).toBe(true)
  })
})

describe("확정 예정(ADR-0062) — 칩 툴팁·CSV", () => {
  it("주차 예정은 'w4 시작 10/22에 확정 전환', 월 합계 칸 예정은 날짜만, 없으면 null", () => {
    expect(formatPendingTransition({ pendingNextWeek: 4, pendingNextStart: "2026-10-22" })).toBe("w4 시작 10/22에 확정 전환")
    expect(formatPendingTransition({ pendingNextWeek: 0, pendingNextStart: "2026-11-01" })).toBe("11/01에 확정 전환")
    expect(formatPendingTransition({ pendingNextWeek: null, pendingNextStart: null })).toBeNull()
  })
  it("CSV 끝에 확정 예정(¥)·확정 전환일 열을 덧붙인다 — 기존 열 위치는 그대로", () => {
    const rows = buildRevenueSheetCsvRows([row({ pendingAmount: 46_970.4, pendingNextWeek: 4, pendingNextStart: "2026-10-22" })])
    const header = rows[0]
    expect(header.slice(-2)).toEqual(["확정 예정(¥)", "확정 전환일"])
    expect(header[9]).toBe("확정 표시(¥)")
    expect(rows[1].slice(-2)).toEqual([46_970, "2026-10-22"])
  })
})
