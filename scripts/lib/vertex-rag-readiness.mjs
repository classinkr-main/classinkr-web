/** Schema/corpus readiness only: this does not validate live auth, billing or retrieval quality. */
export async function checkVertexRag(db) {
  const { data, error } = await db.rpc("check_docs_vertex_readiness");
  if (error) return { status: "blocked", reason: "Vertex readiness RPC is unavailable or inaccessible; verify the migration and service-role access." };
  if (!data || typeof data !== "object" || Array.isArray(data)) return { status: "blocked", reason: "Invalid readiness response." };
  const { eligible, fresh, pending, index_ready, vector_1536, tables_restricted, functions_restricted } = data;
  if (![eligible, fresh, pending].every((value) => Number.isSafeInteger(value) && value >= 0) || fresh > eligible || pending !== eligible - fresh || ![index_ready, vector_1536, tables_restricted, functions_restricted].every((value) => typeof value === "boolean")) {
    return { status: "blocked", reason: "Invalid readiness response." };
  }
  if (!index_ready || !vector_1536 || !tables_restricted || !functions_restricted) {
    return { status: "blocked", reason: "Vertex schema, vector index or access controls are incomplete." };
  }
  if (eligible === 0) return { status: "blocked", reason: "No eligible public documents; coverage cannot be established.", eligible, fresh, pending };
  if (pending !== 0) return { status: "blocked", reason: "Vertex embedding backfill is incomplete or stale.", eligible, fresh, pending };
  return { status: "schema_and_corpus_ready", eligible, fresh, pending };
}
