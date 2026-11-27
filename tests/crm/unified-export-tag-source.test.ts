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
  vi.doMock("@/lib/repositories/leads", () => ({ getLeads: vi.fn().mockResolvedValue(options.leads ?? []) }))
  vi.doMock("@/lib/repositories/lead-activity", () => ({ getLeadsActivitySummary: vi.fn().mockResolvedValue({}) }))
  vi.doMock("@/lib/crm/compass-demo-source", () => ({
    loadCompassDemoSource: vi.fn().mockResolvedValue({ demos: [], phoneKeysByCompassLeadId: new Map(), down: false }),
  }))
  vi.doMock("@/lib/portal/repositories/customers", () => ({
    listAllCustomerListItemsLite: vi.fn().mockResolvedValue([]),
  }))
  vi.doMock("@/lib/repositories/crm-source-links", () => ({
    listConfirmedLeadCustomerLinks: vi.fn().mockResolvedValue(new Map()),
    listConfirmedLeadNeoLinkLeadIds: vi.fn().mockResolvedValue(new Set()),
    listConfirmedLeadNeoAccountLinks: vi.fn().mockResolvedValue(new Map()),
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
      ok: true,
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


for (const tag of [undefined, "VIP"]) it(`export refuses missing tag source even with filter=${tag}`, async () => {
 const {repository}=await loadRepository({leads:[lead("synthetic","")],tagsFail:true})
 await expect(repository.getCrmUnifiedCustomersForExport({now:NOW,tag})).rejects.toThrow("라벨")
})
it("genuine empty tag source remains a valid export and a valid zero tag match",async()=>{
 const {repository}=await loadRepository({accounts:[account("synthetic",null)]})
 expect((await repository.getCrmUnifiedCustomersForExport({now:NOW})).rows).toHaveLength(1)
 expect((await repository.getCrmUnifiedCustomersForExport({now:NOW,tag:"VIP"})).rows).toHaveLength(0)
})
it("successful labels remain in export and match filters",async()=>{
 const {repository}=await loadRepository({accounts:[account("synthetic",null)],tags:{"neo_account:synthetic":["VIP"]}})
 const result=await repository.getCrmUnifiedCustomersForExport({now:NOW,tag:"VIP"})
 expect(result.rows).toHaveLength(1);expect(result.rows[0].tags).toEqual(["VIP"])
})
it("ordinary list degradation policy remains unchanged on tag lookup failure",async()=>{
 const {repository}=await loadRepository({accounts:[account("synthetic",null)],tagsFail:true})
 expect((await repository.getCrmUnifiedCustomers({now:NOW})).rows).toHaveLength(1)
})
