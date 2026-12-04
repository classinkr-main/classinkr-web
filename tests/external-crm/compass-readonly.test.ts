import { afterEach, expect, it, vi } from "vitest"
import { createHash } from "node:crypto"
import { checkNeoSnapshotConnection, getXiaoshouyiSyncPreflight } from "@/lib/external-crm/xiaoshouyi-sync"
import { getXiaoshouyiConfig } from "@/lib/external-crm/xiaoshouyi-request"

vi.mock("@/lib/supabase/admin", () => ({ createSupabaseAdminClient: () => ({
  from: () => ({ select: () => ({ eq: () => ({ order: () => ({ limit: () => Promise.resolve({
    data: [{ object_api_key: "account", fields: ["id", "name"], where_clause: "ownerId = 42", order_by: "name", metadata: {} }],
  }) }) }) }) }),
}) }))

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })
it("keeps the Compass read credential out of write config and uses a catalog-bound read", async () => {
  vi.stubEnv("HOME_NEO_SNAPSHOT_SECRET", "read-only")
  for (const name of ["XIAOSHOUYI_BASE_URL", "XIAOSHOUYI_API_BASE_URL", "XIAOSHOUYI_API_URL", "COMPANY_CRM_API_URL", "CRM_API_URL", "XIAOSHOUYI_SYNC_OBJECTS"]) vi.stubEnv(name, "")
  expect(getXiaoshouyiConfig()).toBeNull()
  expect(getXiaoshouyiSyncPreflight()).toMatchObject({ configured: true, authMode: "compass_readonly" })
  const send = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ code: "200", result: { records: [{ id: "1" }] } }))
  vi.stubGlobal("fetch", send)
  expect(await checkNeoSnapshotConnection()).toEqual({ source: "compass", object: "account", rows: 1 })
  const [url, init] = send.mock.calls[0]
  expect(url).toBe("https://mkt.classin.co.kr/api/webhook/home-neo-snapshot")
  expect(init.redirect).toBe("error")
  expect(JSON.parse(String(init.body))).toEqual({ object: "account", limit: 1, offset: 0, digest: createHash("sha256")
    .update("SELECT id,name FROM account WHERE ownerId = 42 ORDER BY name, id DESC LIMIT 0,1").digest("hex") })
})
