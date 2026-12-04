import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

// useLedgerDraftQueue — 바로 저장(T-D1) · 신선도(P0-4) · 큐 재전송 회귀(R-17 · R-18 · R-19). 서버는 가짜(실제 API 호출 없음).
//  - saveDirect: POST .../ledger-drafts/direct 한 번. 받은 미러 행을 savedDeals 에, 칸 상태(저장 중 → 저장됨 · 거절)를 directCells 에.
//    같은 (딜, 달)은 차례로 보내고, 이어지는 저장의 baseline 을 앞 저장이 받은 행으로 바꾼다. 앞 저장이 거절되면 잇지 않는다.
//    응답을 못 받아도 로컬 임시 초안을 만들지 않는다 — R-17 · R-18 의 재전송 경로가 바로 저장에는 없다. 초안 PATCH 도 없다(R-19).
//  - 신선도: onSheetChanged 를 넘기면 마운트 때 한 번 묻고(60초 간격), ran · synced 면 콜백 + 목록 다시 읽기.

type Json = Record<string, unknown>
type FakeResult = { status: number; body?: unknown } | "network"
interface FakeRequest {
  method: string
  url: string
  body: Json | undefined
}

const fake = vi.hoisted(() => ({
  handler: null as null | ((request: FakeRequest) => FakeResult | Promise<FakeResult>),
  calls: [] as FakeRequest[],
}))

async function fakeFetch(url: string, init?: { method?: string; body?: unknown }) {
  const method = (init?.method ?? "GET").toUpperCase()
  const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Json) : undefined
  const request = { method, url, body }
  fake.calls.push(request)
  if (!fake.handler) throw new Error("fake handler 없음")
  const result = await fake.handler(request)
  if (result === "network") throw new TypeError("Failed to fetch")
  return { ok: result.status >= 200 && result.status < 300, status: result.status, statusText: "", json: async () => result.body ?? null }
}

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>()
  const { hookImplsWithFallback } = await import("@/tests/branch/helpers/hook-runner")
  return { ...actual, ...hookImplsWithFallback(actual as unknown as Record<string, unknown>) }
})

vi.mock("@/components/admin/branch/client-api", () => ({
  adminFetch: (url: string, init?: { method?: string; body?: unknown }) => fakeFetch(url, init),
  adminFetchJson: async (url: string, init?: { method?: string; body?: unknown }) => {
    const response = await fakeFetch(url, init)
    const data = (await response.json()) as Json | null
    if (!response.ok) throw new Error((data?.error as string | undefined) ?? `${response.status}`)
    return data
  },
}))

import { renderHook } from "@/tests/branch/helpers/hook-runner"
import type { LedgerDraft } from "@/components/admin/branch/ledger/shared"
import { DIRECT_SAVE_PATH } from "@/components/admin/branch/ledger/direct-save"
import { REV_IF_CHANGED_PATH } from "@/components/admin/branch/ledger/rev-freshness"
import {
  claimLocalDraftsForResend,
  DIRECT_SAVE_CHAIN_REFUSED_MESSAGE,
  DRAFT_SEND_CLAIM_TTL_MS,
  draftMonthCellKey,
  findPendingCellDraft,
  ledgerCellKey,
  useLedgerDraftQueue,
  type LedgerDraftInput,
} from "@/components/admin/branch/ledger/useLedgerDraftQueue"

const DEC = "2026-12"
let drafts: LedgerDraft[] = []
let override: ((request: FakeRequest) => FakeResult | undefined | Promise<FakeResult | undefined>) | null = null
const storage = new Map<string, string>()
let seq = 0

function stamp() {
  seq += 1
  return `2026-12-04T00:00:${String(seq).padStart(2, "0")}.000Z`
}

function deal(revenue: number, weeks: number[], syncedAt = stamp()) {
  return {
    id: "deal-1",
    sheetRow: 42,
    customer: "예시학원",
    manager: "예시A",
    team: "BD",
    region: null,
    revenue,
    rowId: "R-000042",
    weeklyPayments: { [DEC]: weeks },
    weeklyColors: { [DEC]: weeks.map((value) => (value ? "b" : "-")).join("") },
    syncedAt,
  }
}

async function defaultHandle(request: FakeRequest): Promise<FakeResult> {
  const overridden = override ? await override(request) : undefined
  if (overridden !== undefined) return overridden
  if (request.method === "GET" && request.url.startsWith("/api/admin/branch/ledger-drafts?")) {
    return { status: 200, body: { drafts: [...drafts], entries: [], sheetWrite: { mode: "on", directSave: true }, sheetWrites: {} } }
  }
  if (request.method === "POST" && request.url === DIRECT_SAVE_PATH) {
    const weekly = ((request.body?.metadata as Json | undefined)?.weekly as number[] | undefined) ?? [0, 0, 0, 0, 0]
    return { status: 200, body: { ok: true, status: 200, sheet: { code: "written", message: "시트에 반영됨" }, deal: deal(Number(request.body?.amount ?? 0), weekly) } }
  }
  if (request.method === "POST" && request.url === REV_IF_CHANGED_PATH) {
    return { status: 200, body: { ran: false, reason: "unchanged", sheetModifiedAt: null, lastSyncedAt: "2026-12-04T05:00:00.000Z" } }
  }
  if (request.method === "POST" && request.url === "/api/admin/branch/ledger-drafts") {
    const now = stamp()
    const created = { ...(request.body as unknown as LedgerDraft), id: `srv-${drafts.length + 1}`, status: "checked", createdAt: now, updatedAt: now } as LedgerDraft
    drafts.push(created)
    return { status: 201, body: { draft: created } }
  }
  const single = /^\/api\/admin\/branch\/ledger-drafts\/([^/?]+)$/.exec(request.url)
  if (single && request.method === "PATCH") {
    const id = decodeURIComponent(single[1])
    const index = drafts.findIndex((draft) => draft.id === id)
    if (index < 0) return { status: 404, body: { error: "Draft not found" } }
    const existing = drafts[index]
    if (typeof request.body?.expectedUpdatedAt === "string" && request.body.expectedUpdatedAt !== existing.updatedAt) {
      return { status: 409, body: { error: "다른 곳에서 먼저 수정되었습니다.", draft: existing } }
    }
    const { expectedUpdatedAt: _ignored, ...fields } = request.body ?? {}
    void _ignored
    drafts[index] = { ...existing, ...(fields as Partial<LedgerDraft>), updatedAt: stamp() }
    return { status: 200, body: { draft: drafts[index] } }
  }
  return { status: 500, body: { error: "unexpected" } }
}

function cellInput(week: string, amount: number, weekly: number[], overrides: Partial<LedgerDraftInput> = {}): LedgerDraftInput {
  return {
    kind: "edit-row",
    sourceDealId: "deal-1",
    sourceSheetRow: 42,
    sourceSnapshot: { origin: "rev-matrix-cell", week, sheetBaseline: { v: 1, month: DEC, weeks: [] } },
    customer: "예시학원",
    manager: "예시A",
    team: "BD",
    month: DEC,
    amount,
    note: "",
    status: "checked",
    metadata: { origin: "rev-matrix-cell", week, weekly, sourceDealId: "deal-1", saveMode: "direct" },
    ...overrides,
  }
}

const KEY_W1 = ledgerCellKey({ kind: "edit-row", sourceDealId: "deal-1", month: DEC, week: "w1" }) as string
const KEY_W2 = ledgerCellKey({ kind: "edit-row", sourceDealId: "deal-1", month: DEC, week: "w2" }) as string

function callsTo(url: string) {
  return fake.calls.filter((call) => call.url === url)
}

beforeEach(() => {
  drafts = []
  override = null
  seq = 0
  fake.calls = []
  fake.handler = defaultHandle
  storage.clear()
  vi.stubGlobal("window", globalThis)
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => void storage.set(key, value),
    removeItem: (key: string) => void storage.delete(key),
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

async function mount(options: Parameters<typeof useLedgerDraftQueue>[0] = {}) {
  const view = renderHook(() => useLedgerDraftQueue(options))
  await view.settle()
  return view
}

describe("saveDirect — 시트에 바로 쓰고 미러 행을 받는다", () => {
  it("성공: 한 번의 POST, 받은 행이 savedDeals 에, 칸은 저장됨 — 초안 목록에는 얹지 않는다", async () => {
    const view = await mount()
    const result = await view.current.saveDirect(cellInput("w1", 100, [100, 0, 0, 0, 0]), { attemptedAmount: 100 })
    await view.settle()
    expect(result.ok).toBe(true)
    expect(callsTo(DIRECT_SAVE_PATH)).toHaveLength(1)
    expect(callsTo("/api/admin/branch/ledger-drafts")).toHaveLength(0)
    expect(view.current.savedDeals.get("deal-1")?.revenue).toBe(100)
    expect(view.current.directCells.get(KEY_W1)).toMatchObject({ phase: "saved", attemptedAmount: 100 })
    expect(view.current.drafts).toHaveLength(0)
  })

  it("거절: 서버 문구 그대로, 친 금액을 칸 상태에 남긴다", async () => {
    override = (request) => request.url === DIRECT_SAVE_PATH
      ? { status: 409, body: { ok: false, status: 409, sheet: { code: "confirmed_cell", message: "확정 칸은 시트에서 ✓ 를 풀고 고칩니다" } } }
      : undefined
    const view = await mount()
    const result = await view.current.saveDirect(cellInput("w1", 100, [100, 0, 0, 0, 0]), { attemptedAmount: 100 })
    await view.settle()
    expect(result).toMatchObject({ ok: false, code: "confirmed_cell" })
    expect(view.current.directCells.get(KEY_W1)).toMatchObject({ phase: "refused", message: "확정 칸은 시트에서 ✓ 를 풀고 고칩니다", attemptedAmount: 100 })
    view.current.clearDirectCell(KEY_W1)
    await view.settle()
    expect(view.current.directCells.has(KEY_W1)).toBe(false)
  })

  it("conflict: 새 시트 값(deal)을 받아 칸을 바꾸고, 다시 입력을 기다린다", async () => {
    override = (request) => request.url === DIRECT_SAVE_PATH
      ? { status: 409, body: { ok: false, status: 409, sheet: { code: "conflict", message: "시트가 바뀌었습니다" }, deal: deal(777, [777, 0, 0, 0, 0]) } }
      : undefined
    const view = await mount()
    const result = await view.current.saveDirect(cellInput("w1", 100, [100, 0, 0, 0, 0]), { attemptedAmount: 100 })
    await view.settle()
    expect(result.conflict).toBe(true)
    expect(view.current.savedDeals.get("deal-1")?.revenue).toBe(777)
    expect(view.current.directCells.get(KEY_W1)).toMatchObject({ phase: "refused", conflict: true })
  })

  it("시트 쓰기 꺼짐(queued · disabled): 초안이 예전 큐에 들어갔다 — 목록에 넣고 칸 상태는 남기지 않는다", async () => {
    override = (request) => request.url === DIRECT_SAVE_PATH
      ? { status: 200, body: { ok: true, status: 200, queued: true, sheet: { code: "disabled", message: "시트 쓰기 꺼짐" }, draft: { id: "srv-9", status: "checked", customer: "예시학원", month: DEC, amount: 100, kind: "edit-row" } } }
      : undefined
    const view = await mount()
    const result = await view.current.saveDirect(cellInput("w1", 100, [100, 0, 0, 0, 0]))
    await view.settle()
    expect(result.queued).toBe(true)
    expect(view.current.drafts.map((draft) => draft.id)).toEqual(["srv-9"])
    expect(view.current.directCells.has(KEY_W1)).toBe(false)
  })

  it("같은 (딜, 달)은 차례로 — 두 번째 저장은 첫 저장이 받은 행을 baseline 으로 보낸다", async () => {
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let first = true
    override = async (request) => {
      if (request.url !== DIRECT_SAVE_PATH || !first) return undefined
      first = false
      await gate
      return undefined
    }
    const view = await mount()
    const one = view.current.saveDirect(cellInput("w1", 100, [100, 0, 0, 0, 0]))
    const two = view.current.saveDirect(cellInput("w2", 300, [100, 200, 0, 0, 0]))
    await view.settle(5)
    expect(callsTo(DIRECT_SAVE_PATH)).toHaveLength(1)
    release()
    await Promise.all([one, two])
    const posts = callsTo(DIRECT_SAVE_PATH)
    expect(posts).toHaveLength(2)
    const baseline = (posts[1].body?.sourceSnapshot as Json).sheetBaseline as { weeks: Array<{ value: number }> }
    // 첫 저장 뒤 시트 W1 = 100 — 그 값을 본 것으로 보낸다(처음 본 빈 값으로 보내면 서버가 자기 쓰기를 conflict 로 본다).
    expect(baseline.weeks[0].value).toBe(100)
  })

  it("앞 저장이 거절되면 같은 달의 이어지는 저장은 보내지 않는다(거절된 주차 값이 섞여 있다)", async () => {
    override = (request) => request.url === DIRECT_SAVE_PATH && (request.body?.metadata as Json).week === "w1"
      ? { status: 409, body: { ok: false, sheet: { code: "conflict", message: "시트가 바뀌었습니다" } } }
      : undefined
    const view = await mount()
    const [, second] = await Promise.all([
      view.current.saveDirect(cellInput("w1", 100, [100, 0, 0, 0, 0])),
      view.current.saveDirect(cellInput("w2", 300, [100, 200, 0, 0, 0])),
    ])
    await view.settle()
    expect(callsTo(DIRECT_SAVE_PATH)).toHaveLength(1)
    expect(second.ok).toBe(false)
    expect(second.message).toBe(DIRECT_SAVE_CHAIN_REFUSED_MESSAGE)
    expect(view.current.directCells.get(KEY_W2)).toMatchObject({ phase: "refused" })
  })

  it("응답을 못 받아도 로컬 임시 초안 · 재전송이 없다(R-17 · R-18 경로가 바로 저장에는 없다) — 저장소도 비어 있다", async () => {
    override = (request) => (request.url === DIRECT_SAVE_PATH ? "network" : undefined)
    const view = await mount()
    const result = await view.current.saveDirect(cellInput("w1", 100, [100, 0, 0, 0, 0]))
    await view.settle()
    expect(result).toMatchObject({ ok: false, noResponse: true })
    expect(view.current.drafts).toHaveLength(0)
    expect(storage.get("classin:sales-ledger-drafts:v1") ?? "[]").toBe("[]")
    await view.current.reloadDrafts()
    expect(callsTo(DIRECT_SAVE_PATH)).toHaveLength(1)
    expect(callsTo("/api/admin/branch/ledger-drafts")).toHaveLength(0)
  })
})

describe("신선도 — 마운트 때 한 번, 60초 간격, synced 면 다시 읽기", () => {
  it("onSheetChanged 가 없으면 묻지 않는다(큐만 쓰는 화면)", async () => {
    await mount()
    expect(callsTo(REV_IF_CHANGED_PATH)).toHaveLength(0)
  })

  it("마운트 때 한 번 묻고 sheetReadAt 을 갱신 — 60초 안의 두 번째는 건너뛰고, 강제(새로 읽기)는 보낸다", async () => {
    const onSheetChanged = vi.fn()
    const view = await mount({ onSheetChanged })
    expect(callsTo(REV_IF_CHANGED_PATH)).toHaveLength(1)
    expect(view.current.sheetReadAt).toBe("2026-12-04T05:00:00.000Z")
    expect(await view.current.checkRevFreshness()).toBeNull()
    expect(callsTo(REV_IF_CHANGED_PATH)).toHaveLength(1)
    await view.current.checkRevFreshness(true)
    expect(callsTo(REV_IF_CHANGED_PATH)).toHaveLength(2)
    expect(onSheetChanged).not.toHaveBeenCalled()
  })

  it("ran · synced 면 장부 데이터 콜백 + 초안 목록 다시 읽기", async () => {
    override = (request) => request.url === REV_IF_CHANGED_PATH
      ? { status: 200, body: { ran: true, reason: "synced", sheetModifiedAt: "2026-12-04T05:10:00Z", lastSyncedAt: "2026-12-04T05:11:00Z" } }
      : undefined
    const onSheetChanged = vi.fn()
    await mount({ onSheetChanged })
    expect(onSheetChanged).toHaveBeenCalledTimes(1)
    expect(fake.calls.filter((call) => call.method === "GET").length).toBeGreaterThanOrEqual(2)
  })
})

describe("R-17 — 응답 잃은 저장 뒤 다른 주차를 고쳐도 같은 (딜, 달)에 두 번째 초안을 만들지 않는다", () => {
  it("달 칸 키로 같은 달의 대기 셀 초안을 찾는다", () => {
    const w1 = { id: "srv-1", status: "checked", kind: "edit-row", sourceDealId: "deal-1", customer: "예시학원", month: DEC, amount: 100, metadata: { origin: "rev-matrix-cell", week: "w1" } } as unknown as LedgerDraft
    const input = cellInput("w2", 300, [100, 200, 0, 0, 0])
    expect(draftMonthCellKey(input)).toBe(KEY_W1.slice(0, KEY_W1.lastIndexOf("|")))
    expect(findPendingCellDraft([w1], KEY_W2)).toBeNull()
    expect(findPendingCellDraft([w1], KEY_W2, draftMonthCellKey(input))?.id).toBe("srv-1")
  })

  it("로컬 사본(W2)을 다시 보낼 때 서버의 W1 초안을 PATCH 한다(POST 없음)", async () => {
    const now = stamp()
    drafts.push({ ...(cellInput("w1", 100, [100, 0, 0, 0, 0]) as unknown as LedgerDraft), id: "srv-1", status: "checked", createdAt: now, updatedAt: now })
    const local = { ...(cellInput("w2", 300, [100, 200, 0, 0, 0]) as unknown as LedgerDraft), id: "local-1", status: "draft", createdAt: "", updatedAt: "" }
    storage.set("classin:sales-ledger-drafts:v1", JSON.stringify([local]))
    const view = await mount()
    expect(fake.calls.filter((call) => call.method === "POST" && call.url === "/api/admin/branch/ledger-drafts")).toHaveLength(0)
    expect(fake.calls.filter((call) => call.method === "PATCH" && call.url.endsWith("/srv-1"))).toHaveLength(1)
    expect(view.current.drafts.filter((draft) => draft.status === "checked" || draft.status === "draft")).toHaveLength(1)
  })
})

describe("R-18 — 두 탭이 같은 로컬 초안을 함께 다시 보내지 않는다", () => {
  const local = { id: "local-rail", kind: "new-row", status: "draft", customer: "새학원", month: DEC, amount: 5, createdAt: "", updatedAt: "" } as unknown as LedgerDraft

  it("표식: 다른 탭이 보냈으면 지우고, 보내는 중이면 건너뛰고, 오래된 표식은 다시 잡는다", () => {
    const now = 1_000_000
    expect(claimLocalDraftsForResend([local], {}, "tab-a", now).send).toEqual([local])
    expect(claimLocalDraftsForResend([local], { "local-rail": { serverId: "srv-5", at: now, tab: "tab-b" } }, "tab-a", now).sentElsewhere).toEqual([local])
    expect(claimLocalDraftsForResend([local], { "local-rail": { serverId: null, at: now - 10, tab: "tab-b" } }, "tab-a", now).claimedElsewhere).toEqual([local])
    expect(claimLocalDraftsForResend([local], { "local-rail": { serverId: null, at: now - DRAFT_SEND_CLAIM_TTL_MS, tab: "tab-b" } }, "tab-a", now).send).toEqual([local])
  })

  it("다른 탭이 이미 서버에 보낸 로컬 초안은 POST 하지 않고 저장소에서 지운다", async () => {
    storage.set("classin:sales-ledger-drafts:v1", JSON.stringify([local]))
    storage.set("classin:sales-ledger-drafts:sent:v1", JSON.stringify({ "local-rail": { serverId: "srv-5", at: Date.now(), tab: "tab-other" } }))
    await mount()
    expect(fake.calls.filter((call) => call.method === "POST" && call.url === "/api/admin/branch/ledger-drafts")).toHaveLength(0)
    expect(storage.get("classin:sales-ledger-drafts:v1")).toBe("[]")
  })

  it("이 탭이 보낸 뒤에는 표식에 서버 id 를 남긴다(다른 탭이 보고 건너뛴다)", async () => {
    storage.set("classin:sales-ledger-drafts:v1", JSON.stringify([local]))
    await mount()
    expect(fake.calls.filter((call) => call.method === "POST" && call.url === "/api/admin/branch/ledger-drafts")).toHaveLength(1)
    const markers = JSON.parse(storage.get("classin:sales-ledger-drafts:sent:v1") ?? "{}") as Record<string, { serverId: string | null }>
    expect(markers["local-rail"]?.serverId).toMatch(/^srv-/)
  })
})

describe("R-19 — 진짜 409 뒤에는 그 전에 줄 선 같은 초안의 PATCH 를 보내지 않는다", () => {
  it("첫 PATCH 가 409 면 줄 서 있던 두 번째 PATCH 는 충돌로 돌려주고 서버에 가지 않는다", async () => {
    const now = stamp()
    drafts.push({ ...(cellInput("w1", 100, [100, 0, 0, 0, 0]) as unknown as LedgerDraft), id: "srv-1", status: "checked", createdAt: now, updatedAt: now })
    const view = await mount()
    // 남이 먼저 고쳤다 — 화면이 가진 updatedAt 은 낡았다.
    drafts[0] = { ...drafts[0], amount: 999, updatedAt: stamp() }
    const [first, second] = await Promise.all([
      view.current.updateDraft("srv-1", cellInput("w1", 200, [200, 0, 0, 0, 0])),
      view.current.updateDraft("srv-1", cellInput("w1", 300, [300, 0, 0, 0, 0])),
    ])
    expect(first.conflict).toBe(true)
    expect(second.conflict).toBe(true)
    expect(fake.calls.filter((call) => call.method === "PATCH" && call.url.endsWith("/srv-1"))).toHaveLength(1)
    expect(drafts[0].amount).toBe(999)
    // 충돌을 본 뒤 다시 고친 수정은 서버 현재본 updatedAt 으로 보낸다.
    const retry = await view.current.updateDraft("srv-1", cellInput("w1", 400, [400, 0, 0, 0, 0]))
    expect(retry.draft?.amount).toBe(400)
  })
})
