import "server-only"
import { createSupabaseAdminClient } from "@/lib/supabase/admin"
export type SafeSyncReceiptState = "running" | "completed" | "skipped" | "unknown"
const TABLE = "crm_safe_sync_receipts"
export const validSafeSyncRequestId = (id: unknown): id is string => typeof id === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)
// No customer payloads or raw error messages are stored. Unknown is never auto-released.
export async function getSafeSyncReceipt(id: string): Promise<SafeSyncReceiptState | null> {
  const {data,error} = await createSupabaseAdminClient().from(TABLE).select("state").eq("request_id",id).maybeSingle()
  if(error) throw new Error("Safe sync receipt storage unavailable")
  return data?.state ?? null
}
export async function safeSyncReceiptsReady(): Promise<boolean> {
  // SELECT reachability cannot establish uniqueness, RLS or ACL installation.
  const {data,error} = await createSupabaseAdminClient().rpc("crm_safe_sync_contract_ready")
  return !error && data === true
}
export async function claimSafeSyncReceipt(id: string): Promise<boolean> {
  const {error} = await createSupabaseAdminClient().from(TABLE).insert({request_id:id,state:"running"})
  if(error?.code === "23505") return false // duplicate key OR a different active safe job
  if(error) throw new Error("Safe sync receipt storage unavailable")
  return true
}
export async function settleSafeSyncReceipt(id: string,state: Exclude<SafeSyncReceiptState,"running">): Promise<void> {
  const {data,error} = await createSupabaseAdminClient().from(TABLE).update({state,finished_at:new Date().toISOString()}).eq("request_id",id).eq("state","running").select("request_id").maybeSingle()
  if(error || !data) throw new Error("Safe sync receipt settlement unconfirmed")
}
