// Offline export tag-source regression. Fixture derived from existing unified-last-contact-segment tests; all sources mocked.
import { afterEach, expect, it, vi } from "vitest"



import { createFakePostgrest } from "./unified-fake-postgrest"

const NOW = new Date("2026-09-25T03:00:00.000Z")
const DAY = 86_400_000
const ago = (days: number) => new Date(NOW.getTime() - days * DAY).toISOString()
const ahead = (days: number) => new Date(NOW.getTime() + days * DAY).toISOString()

function lead(id: string, phone: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    source: "contact_page",
    name: `리드 ${id}`,
    org: `학원 ${id}`,
    email: `${id}@example.com`,
    phone,
    timestamp: ago(40),
    status: "contacted",
    assigned_to: "김담당",
    confirmed_at: ago(40),
    ...extra,
  }
}

function account(accountId: string, phone: string | null, extra: Record<string, unknown> = {}) {
  return {
    accountId,
    name: `고객 ${accountId}`,
    ownerId: "neo-owner-1",
    ownerName: "박담당",
    phone,
    regionLabel: "부산",
    balance: 0,
    expireAt: ahead(400),
    lastClassAt: ago(3),
    uid: `uid-${accountId}`,
    orderAmount: 0,
    orderCount: 0,
    createdAt: ago(300),
    updatedAt: ago(90),
    riskLevel: "normal",
    riskReasons: [],
    depletionInDays: null,
    billingMode: "subscription",
    ...extra,
  }
}

interface LoadOptions {
  leads?: ReturnType<typeof lead>[]
  accounts?: ReturnType<typeof account>[]
  logs?: Array<Record<string, unknown>>
  events?: Array<Record<string, unknown>>
  homeContactFail?: boolean
  compassRows?: Array<Record<string, unknown>>
  compassDown?: boolean
  compassTruncated?: boolean
  neoLinks?: Map<string, string>
  leadsFail?: boolean
  portalFail?: boolean
  neoFail?: boolean
  tagsFail?: boolean
  tags?: Record<string, string[]>
}

async function loadRepository(options: LoadOptions = {}) {
  vi.resetModules()
  const compassMock = vi.fn().mockResolvedValue(
    options.compassDown
      ? { rows: [], down: true, error: "bridge down" }
      : { rows: options.compassRows ?? [], down: false, truncated: Boolean(options.compassTruncated) }
  )
  const fake = createFakePostgrest(
    {
      lead_contact_logs: (options.logs ?? []).map((row, index) => ({ id: `log-${index}`, ...row })),
      crm_customer_events: (options.events ?? []).map((row, index) => ({ id: `ev-${index}`, ...row })),
    },
    { failTables: options.homeContactFail ? new Set(["lead_contact_logs"]) : undefined }
  )
  vi.doMock("@/lib/supabase/admin", () => ({ createSupabaseAdminClient: () => fake.client }))
  vi.doMock("@/lib/compass/bridge", () => ({ getCompassLatestActivityByPhoneKeys: compassMock }))
  vi.doMock("@/lib/repositories/crm-customer-tags", () => ({
    getAllCustomerTagsMap: options.tagsFail ? vi.fn().mockRejectedValue(new Error("synthetic tags unavailable")) : vi.fn().mockResolvedValue(options.tags ?? {}),
  }))
  vi.doMock("@/lib/repositories/leads", () => ({ getLeads: options.leadsFail ? vi.fn().mockRejectedValue(new Error("synthetic lead failure")) : vi.fn().mockResolvedValue(options.leads ?? []) }))
  vi.doMock("@/lib/repositories/lead-activity", () => ({ getLeadsActivitySummary: vi.fn().mockResolvedValue({}) }))
  vi.doMock("@/lib/crm/compass-demo-source", () => ({
    loadCompassDemoSource: vi.fn().mockResolvedValue({ demos: [], phoneKeysByCompassLeadId: new Map(), down: false }),
  }))
  vi.doMock("@/lib/portal/repositories/customers", () => ({
    listAllCustomerListItemsLite: options.portalFail ? vi.fn().mockRejectedValue(new Error("synthetic portal failure")) : vi.fn().mockResolvedValue([]),
  }))
  vi.doMock("@/lib/repositories/crm-source-links", () => ({
    listConfirmedLeadCustomerLinks: vi.fn().mockResolvedValue(new Map()),
    listConfirmedLeadNeoLinkLeadIds: vi.fn().mockResolvedValue(new Set(options.neoLinks?.keys() ?? [])),
    listConfirmedLeadNeoAccountLinks: vi.fn().mockResolvedValue(options.neoLinks ?? new Map()),
  }))
  vi.doMock("@/lib/repositories/crm-events", () => ({
    crmContactTargetKey: (targetType: string, targetId: string) => `${targetType}:${targetId}`,
    getCrmCustomerContactMaps: vi.fn().mockResolvedValue({
      firstResponseByLead: new Map(),
      latestContactByTarget: new Map(
        (options.logs ?? []).map((row) => [`lead:${String(row.lead_id)}`, String(row.contacted_at)])
      ),
    }),
  }))
  vi.doMock("@/lib/admin-crm-customers-neo", () => ({
    getNeoCrmCustomers: vi.fn().mockResolvedValue({
      ok: !options.neoFail,
      error: null,
      latestSyncedAt: NOW.toISOString(),
      generatedAt: NOW.toISOString(),
      syncHealth: { shroffAccountSyncedAt: NOW.toISOString(), shroffAccountAgeHours: 1, staleAfterHours: 24, isShroffAccountStale: false },
      summary: { totalCount: 0, withEeoCount: 0, expiringSoonCount: 0, totalBalance: 0, totalOrderAmount: 0 },
      owners: [],
      rows: options.accounts ?? [],
    }),
  }))
  const repository = await import("@/lib/repositories/crm-unified-customers")
  return { repository, compassMock, fake }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.resetModules()
})


// Reproducer assertions describe CURRENT unresolved behavior, not desired completeness.
for (const failure of ["leadsFail", "portalFail", "neoFail"] as const) it(`documents silent export source failure: ${failure}`,async()=>{
 const {repository}=await loadRepository({[failure]:true,leads:[lead("synthetic-lead","")],accounts:[account("synthetic",null)]})
 const list=await repository.getCrmUnifiedCustomers({now:NOW})
 expect(Object.values(list.sources).includes(false)).toBe(true)
 const csv=await repository.getCrmUnifiedCustomersForExport({now:NOW})
 expect(csv.truncated).toBe(false)
 expect(csv.total).toBe(failure==="portalFail"?2:1)
 expect(csv).not.toHaveProperty("sources")
 expect(csv).not.toHaveProperty("warnings")
})
it("documents unrelated failed source with explicit healthy neo filter",async()=>{
 const {repository}=await loadRepository({leadsFail:true,accounts:[account("synthetic",null)]})
 const csv=await repository.getCrmUnifiedCustomersForExport({now:NOW,source:"neo_account"})
 expect(csv.total).toBe(1)
 expect(csv.rows[0].key).toBe("neo:synthetic")
})

it("actual neo-only export still depends on lead source for folded owner enrichment",async()=>{
 const fixture={leads:[lead("linked","synthetic-contact")],accounts:[account("synthetic",null)],neoLinks:new Map([["linked","synthetic"]])}
 const healthy=await loadRepository(fixture)
 const complete=await healthy.repository.getCrmUnifiedCustomersForExport({now:NOW,source:"neo_account"})
 expect(complete.rows).toHaveLength(1)
 expect(complete.rows[0].ownerKeys).toContain("김담당")
 expect((await healthy.repository.getCrmUnifiedCustomersForExport({now:NOW,source:"neo_account",owner:"김담당"})).total).toBe(1)
 const degraded=await loadRepository({...fixture,leadsFail:true})
 const partial=await degraded.repository.getCrmUnifiedCustomersForExport({now:NOW,source:"neo_account"})
 expect(partial.rows).toHaveLength(1)
 expect(partial.rows[0].ownerKeys).not.toContain("김담당")
 expect((await degraded.repository.getCrmUnifiedCustomersForExport({now:NOW,source:"neo_account",owner:"김담당"})).total).toBe(0)
})
it("tag guard still rejects even when missing source would produce zero rows",async()=>{
 const {repository}=await loadRepository({neoFail:true,tagsFail:true})
 await expect(repository.getCrmUnifiedCustomersForExport({now:NOW})).rejects.toThrow("라벨")
})
for(const status of ["down","partial"] as const) it(`preserves explicitly allowed Compass ${status} export warning`,async()=>{
 const {repository}=await loadRepository({leads:[lead("synthetic","010-1111-2002")],compassDown:status==="down",compassTruncated:status==="partial"})
 const csv=await repository.getCrmUnifiedCustomersForExport({now:NOW})
 expect(csv.meta.compass).toBe(status)
 vi.doMock("@/lib/admin-client",()=>({adminFetch:vi.fn()}))
 const {readCsvExportHeaders,describeCsvExport}=await import("@/components/admin/crm/unified/export-csv")
 const parsed=readCsvExportHeaders(new Headers({"X-Export-Compass":csv.meta.compass,"X-Export-Rows":String(csv.rows.length),"X-Export-Total":String(csv.total)}))
 expect(describeCsvExport(parsed)).toContain(status==="down"?"Home 기록만":"활동 일부만 반영")
})
