import { randomUUID } from "node:crypto";

export function resolveVertexEmbeddingLocation(env) {
  const location = env.VERTEX_EMBEDDING_LOCATION?.trim() ?? "";
  if (!/^[a-z]+(?:-[a-z0-9]+)+$/.test(location)) throw new Error("invalid VERTEX_EMBEDDING_LOCATION");
  return location;
}

/** Process at most one page; dependencies are injected to support offline tests. */
export async function backfillVertexDocs({ db, embed, limit, now = Date.now, newId = randomUUID }) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new Error("limit must be between 1 and 50");
  const holder = newId();
  const claim = await db.rpc("claim_docs_vertex_backfill", { lease_holder: holder });
  if (claim.error) throw new Error("lease acquisition failed");
  if (!claim.data) throw new Error("another backfill holds the lease");
  const started = now();
  let saved = 0;
  let stale = 0;
  try {
    const result = await db.rpc("pending_docs_vertex_embeddings", { after_id: null, page_size: limit });
    if (result.error || !Array.isArray(result.data) || result.data.length > limit) throw new Error("pending documents query failed");
    for (const row of result.data) {
      if (now() - started > 7 * 60_000) throw new Error("backfill time limit reached");
      if (typeof row.id !== "string" || typeof row.content !== "string" || typeof row.source_fingerprint !== "string") throw new Error("invalid document shape");
      const values = await embed(`${row.heading ?? ""}\n${row.content}`);
      if (!Array.isArray(values) || values.length !== 1536 || !values.every(Number.isFinite) || !values.some((value) => value !== 0)) throw new Error("invalid Vertex embedding");
      const stored = await db.rpc("store_docs_vertex_embedding", {
        lease_holder: holder, source_chunk_id: row.id, source_fingerprint: row.source_fingerprint,
        vector_text: JSON.stringify(values),
      });
      if (stored.error) throw new Error("embedding storage failed");
      if (stored.data) saved++; else stale++;
    }
    return { considered: result.data.length, saved, stale };
  } finally {
    await db.rpc("release_docs_vertex_backfill", { lease_holder: holder });
  }
}
