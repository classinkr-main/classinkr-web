import "server-only"

import { randomUUID } from "node:crypto"
import { createSupabaseAdminClient } from "@/lib/supabase/admin"

const RPC_TIMEOUT_MS = 1_500
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface DeepGenerationLease {
  conversationId: string
  requestId: string
  holder: string
}

export type DeepGenerationClaim =
  | { status: "claimed"; lease: DeepGenerationLease }
  | { status: "busy" | "duplicate" | "unavailable" }

/** A timed-out request may still commit at the DB: never retry or generate on ambiguity. */
async function boundedRpc(name: string, args: Record<string, string>): Promise<unknown> {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const request = createSupabaseAdminClient().rpc(name, args).abortSignal(controller.signal)
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => { controller.abort(); reject(new Error("lease timeout")) }, RPC_TIMEOUT_MS)
    })
    const result = await Promise.race([Promise.resolve(request), timeout])
    if (result.error) throw new Error("lease unavailable")
    return result.data
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/** Call only after authorization. On any ambiguous failure this closes the paid path. */
export async function claimDeepGeneration(input: { conversationId: string; requestId: string }): Promise<DeepGenerationClaim> {
  if (!UUID.test(input.conversationId) || !UUID.test(input.requestId)) return { status: "unavailable" }
  const lease: DeepGenerationLease = { ...input, holder: randomUUID() }
  try {
    const result = await boundedRpc("claim_internal_cs_deep_generation", {
      target_conversation_id: lease.conversationId,
      target_request_id: lease.requestId,
      lease_holder: lease.holder,
    })
    if (result === "claimed") return { status: "claimed", lease }
    if (result === "busy" || result === "duplicate") return { status: result }
  } catch {
    // No secret, query text or raw upstream error is logged.
  }
  return { status: "unavailable" }
}

/** Holder-matching release cannot unlock a successor after the 120-second TTL. */
export async function finishDeepGeneration(lease: DeepGenerationLease): Promise<boolean> {
  if (!UUID.test(lease.conversationId) || !UUID.test(lease.requestId) || !UUID.test(lease.holder)) return false
  try {
    return await boundedRpc("release_internal_cs_deep_generation", {
      target_conversation_id: lease.conversationId,
      lease_holder: lease.holder,
    }) === true
  } catch {
    // Lease expires automatically; do not retry an ambiguous release.
    return false
  }
}
