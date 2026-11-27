import "server-only"
import { getCompassNeoSupplementContext } from "@/lib/compass/bridge"

/** Read-only secondary context, NOT a NEO snapshot or a freshness substitute.
 * Uses existing bridge permissions. Never imports circular admin-overlay financial
 * fields, contacts, tokens, or customer notes. No new links, writes or notifications.
 */
export type CompassNeoSupplement = {
  accountId: string
  status: "available" | "unlinked" | "ambiguous" | "unavailable"
  source: "compass"
  academy?: string | null
  owner?: string | null
  stage?: string | null
  compassUpdatedAt?: string | null
  bridgeCheckedAt?: string
  neoSourceSyncedAt: null
}
type Ref = { external_id: string; lead_id: number }
type Lead = { id: number; academy: string | null; owner: string | null; stage: string | null; updated_at: string | null }

export function buildCompassNeoSupplements(ids: readonly string[], refs: readonly Ref[], leads: readonly Lead[]): CompassNeoSupplement[] {
  return [...new Set(ids)].map((accountId) => {
    const linked = [...new Set(refs.filter((r) => r.external_id === accountId).map((r) => r.lead_id))]
    const base = { accountId, source: "compass" as const, neoSourceSyncedAt: null }
    if (!linked.length) return { ...base, status: "unlinked" as const }
    if (linked.length !== 1) return { ...base, status: "ambiguous" as const }
    const matches = leads.filter((l) => l.id === linked[0])
    if (matches.length !== 1) return { ...base, status: "unavailable" as const }
    const row = matches[0]
    return { ...base, status: "available" as const, academy: row.academy, owner: row.owner, stage: row.stage,
      compassUpdatedAt: row.updated_at && Number.isFinite(Date.parse(row.updated_at)) ? row.updated_at : null }
  })
}

/** Only use from an already authorized CRM server flow. Not a public endpoint.
 * Bounded explicit account IDs, no name/phone fuzzy match or full-table sweep.
 * Bridge/query failures fail closed rather than falling back to raw CRM tables.
 */
export async function readCompassNeoSupplements(accountIds: readonly string[]): Promise<CompassNeoSupplement[]> {
  const ids = [...new Set(accountIds)]
  if (ids.length > 100 || ids.some((id) => !/^[A-Za-z0-9_-]{1,100}$/.test(id))) throw new Error("Invalid supplemental account selection")
  if (!ids.length) return []
  const unavailable = () => ids.map((accountId): CompassNeoSupplement => ({ accountId, status: "unavailable", source: "compass", neoSourceSyncedAt: null }))
  const context = await getCompassNeoSupplementContext(ids)
  if (context.down) return unavailable()
  return buildCompassNeoSupplements(ids, context.refs, context.leads).map((row) => ({
    ...row, bridgeCheckedAt: context.checkedAt,
  }))
}
