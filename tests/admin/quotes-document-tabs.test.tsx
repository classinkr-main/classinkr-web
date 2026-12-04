// 견적·문서 화면 안 탭 — 줄에는 견적서·히스토리·총판 미수금, 계약서·SW 견적 코드·영수증은 "숨긴 탭" 메뉴 (2026-12-01).
//
// 견적서 탭 = 템플릿 화면, 히스토리 탭 = 저장한 견적 목록·상세. 둘 다 HardwareQuotesPanel 이 그리고 view 만 다르다.
// 옛 딥링크 ?tab=hardware&quote=<id> 는 견적 상세가 있는 히스토리로 읽는다.
//
// 탭 줄에서만 거르고 DOCUMENT_TABS 는 그대로라 ?tab= 주소로는 숨긴 탭의 패널이 열린다.
import { readFileSync } from "node:fs"
import { join } from "node:path"

import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, describe, expect, it, vi } from "vitest"

// 패널은 각자 데이터를 불러오는 큰 화면이라 어느 것이 열렸는지만 보이는 대역으로 바꾼다.
vi.mock("@/components/admin/documents/HardwareQuotesPanel", () => ({
  default: ({ view }: { view?: string }) => <div data-panel={view === "history" ? "history" : "templates"} />,
}))
vi.mock("@/components/admin/documents/SoftwareQuoteCodesPanel", () => ({ default: () => <div data-panel="software" /> }))
vi.mock("@/components/admin/documents/ContractsPanel", () => ({ ContractsPanel: () => <div data-panel="contracts" /> }))
vi.mock("@/components/admin/documents/ReceiptsPanel", () => ({ ReceiptsPanel: () => <div data-panel="receipts" /> }))
vi.mock("@/components/admin/documents/DistributorReceivablesPanel", () => ({
  default: () => <div data-panel="receivables" />,
}))

vi.mock("@/components/admin/documents/partner-settlement/board", () => ({ default: () => null }))

// 서버·클라이언트가 같은 주소에서 같은 값을 받는 useSearchParams 를 흉내낸다.
let mockSearch = ""
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(mockSearch),
}))

import QuotesPage from "@/app/admin/quotes/page"
import {
  AdminNavPreferencesProvider,
  type AdminNavPreferencesValue,
} from "@/components/admin/admin-nav-preferences-context"

const SIMPLE: AdminNavPreferencesValue = { role: "ADMIN", navPreset: null, navOverrides: {} }
const FULL_BY_ROLE: AdminNavPreferencesValue = { role: "SUPER_ADMIN", navPreset: null, navOverrides: {} }
const FULL_BY_PRESET: AdminNavPreferencesValue = { role: "ADMIN", navPreset: "super", navOverrides: {} }

function render(value: AdminNavPreferencesValue | null, search = "") {
  // 페이지는 첫 렌더에 useSearchParams() 로 탭을 정한다 — window 가 없는 서버 렌더에서도 ?tab= 이 반영된다.
  mockSearch = search
  const html = renderToStaticMarkup(
    <AdminNavPreferencesProvider value={value}>
      <QuotesPage />
    </AdminNavPreferencesProvider>
  )
  const tabs = [...html.matchAll(/<button[^>]*role="tab"[^>]*aria-selected="(true|false)"[^>]*>.*?<\/button>/g)].map(
    (match) => ({
      label: match[0].replace(/<svg.*?<\/svg>/g, "").replace(/<[^>]+>/g, "").trim(),
      selected: match[1] === "true",
    })
  )
  const panels = [...html.matchAll(/data-panel="([a-z]+)"/g)].map((match) => match[1])
  return { tabs, labels: tabs.map((tab) => tab.label), selected: tabs.find((tab) => tab.selected)?.label, panels }
}

afterEach(() => {
  mockSearch = ""
  vi.unstubAllGlobals()
})

describe("견적·문서 탭 줄", () => {
  it("모든 계정이 견적서·히스토리·총판 미수금 셋을 이 순서로 보고, 첫 화면은 템플릿 화면이다", () => {
    for (const account of [SIMPLE, FULL_BY_ROLE, FULL_BY_PRESET, null]) {
      const view = render(account)
      expect(view.labels).toEqual(["견적서", "히스토리", "총판 미수금"])
      expect(view.selected).toBe("견적서")
      expect(view.panels).toEqual(["templates"])
    }
  })

  it("숨긴 탭 메뉴는 계약서가 맨 처음이다", () => {
    mockSearch = ""
    const menu = renderToStaticMarkup(<QuotesPage />).match(/<details.*?숨긴 탭.*?<\/details>/)?.[0] ?? ""
    const labels = [...menu.matchAll(/<button.*?<\/button>/g)].map((match) =>
      match[0].replace(/<svg.*?<\/svg>/g, "").replace(/<[^>]+>/g, "").trim()
    )
    expect(labels).toEqual(["계약서", "SW 견적 코드", "영수증"])
  })

  it("?tab=history 는 히스토리 탭(저장한 견적 목록)을 연다", () => {
    const view = render(SIMPLE, "?tab=history")
    expect(view.selected).toBe("히스토리")
    expect(view.panels).toEqual(["history"])
  })

  it.each(["?tab=hardware&quote=q-2", "?quote=q-2", "?type=hardware&quote=q-2"])(
    "옛 딥링크 %s 는 그 견적 상세가 있는 히스토리로 간다",
    (search) => {
      const view = render(SIMPLE, search)
      expect(view.selected).toBe("히스토리")
      expect(view.panels).toEqual(["history"])
    }
  )

  it.each(["?tab=hardware", "?tab=hardware&action=new", "?tab=hardware&action=recording_studio&dealId=d1", "?tab=links"])(
    "%s 는 견적서 탭(템플릿 화면)이다 — 작성 intent 는 같은 패널의 작성기가 받는다",
    (search) => {
      const view = render(SIMPLE, search)
      expect(view.selected).toBe("견적서")
      expect(view.panels).toEqual(["templates"])
    }
  )

  it("quote 가 붙어도 다른 탭 지정은 그대로다", () => {
    expect(render(SIMPLE, "?tab=contracts&quote=q-2").panels).toEqual(["contracts"])
  })

  it.each([
    ["?tab=contracts", "contracts", "계약서"],
    ["?tab=software", "software", "SW 견적 코드"],
    ["?tab=receipts", "receipts", "영수증"],
  ])("숨긴 탭 주소 %s 는 패널이 열리고, 그 탭만 줄 끝에 남는다", (search, panel, label) => {
    const view = render(SIMPLE, search)
    expect(view.panels).toEqual([panel])
    expect(view.selected).toBe(label)
    expect(view.labels).toEqual(["견적서", "히스토리", "총판 미수금", label])
  })

  it("?tab=distributor 는 총판 미수금 탭이다", () => {
    expect(render(SIMPLE, "?tab=distributor").panels).toEqual(["receivables"])
  })

  it("하이드레이션: window 가 없는 서버 렌더도 ?tab= 탭을 고르고, 같은 값을 클라이언트 첫 렌더가 받는다", () => {
    expect(typeof window).toBe("undefined")
    const server = render(FULL_BY_ROLE, "?tab=contracts")
    expect(server.selected).toBe("계약서")
    expect(server.panels).toEqual(["contracts"])
    // 클라이언트 첫 렌더: window.location 이 있어도 같은 주소에서 같은 마크업이어야 한다.
    vi.stubGlobal("window", { location: { search: "?tab=contracts" } })
    expect(render(FULL_BY_ROLE, "?tab=contracts")).toEqual(server)
    const source = readFileSync(join(process.cwd(), "app/admin/quotes/page.tsx"), "utf8")
    expect(source).not.toMatch(/useState[^\n]*FromSearch\(\)/)
  })

  it("탭 정의는 지우지 않고 탭 줄에서만 거른다", () => {
    const source = readFileSync(join(process.cwd(), "app/admin/quotes/page.tsx"), "utf8")
    for (const label of ["견적서", "SW 견적 코드", "계약서", "영수증", "총판 미수금", "히스토리"]) {
      expect(source).toContain(`label: "${label}"`)
    }
  })
})
