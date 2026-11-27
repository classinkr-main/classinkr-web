import "server-only"

import { parsePublicPageRequestSnapshot, type PublicPageRequests } from "@/lib/admin/public-page-request-snapshot"
import { createSupabaseAdminClient } from "@/lib/supabase/admin"

const TABLE = "public_page_request_snapshot"
const SNAPSHOT_ID = 1
const DB_TIMEOUT_MS = 2_000

export async function readPublicPageRequestSnapshot(): Promise<PublicPageRequests | null> {
  const { data, error } = await createSupabaseAdminClient()
    .from(TABLE)
    .select("generated_at, daily")
    .eq("id", SNAPSHOT_ID)
    .abortSignal(AbortSignal.timeout(DB_TIMEOUT_MS))
    .maybeSingle()

  if (error) throw new Error(`Traffic snapshot read failed (${error.code || "connection"})`)
  if (!data) return null
  const snapshot = parsePublicPageRequestSnapshot(data.generated_at, data.daily)
  if (!snapshot) throw new Error("Traffic snapshot has invalid data")
  return snapshot
}

export async function savePublicPageRequestSnapshot(snapshot: PublicPageRequests, hasPrevious: boolean) {
  const table = createSupabaseAdminClient().from(TABLE)
  const values = { generated_at: snapshot.generatedAt, daily: snapshot.daily }
  const write = hasPrevious
    ? table.update(values).eq("id", SNAPSHOT_ID).lt("generated_at", snapshot.generatedAt)
    : table.upsert({ id: SNAPSHOT_ID, ...values }, { onConflict: "id", ignoreDuplicates: true })

  const { data, error } = await write
    .abortSignal(AbortSignal.timeout(DB_TIMEOUT_MS))
    .select("id")
    .maybeSingle()

  if (error) throw new Error(`Traffic snapshot write failed (${error.code || "connection"})`)
  return Boolean(data)
}
