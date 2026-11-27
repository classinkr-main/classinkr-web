/** Read-only check: node --env-file=.env.local scripts/check-vertex-rag.mjs */
import { createClient } from "@supabase/supabase-js";
import { checkVertexRag } from "./lib/vertex-rag-readiness.mjs";

try {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || process.env.SUPABASE_SECRET_KEY?.trim();
  if (!url || !key) throw new Error("Supabase URL and server-only service role key are required");
  const db = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
  const result = await checkVertexRag(db);
  if (result.status === "blocked") {
    console.error(`[vertex-rag] BLOCKED: ${result.reason}`);
    if (result.eligible !== undefined) console.log(`[vertex-rag] Eligible ${result.eligible}; fresh ${result.fresh}; pending ${result.pending}.`);
    process.exitCode = 1;
  } else {
    console.log(`[vertex-rag] Schema and public corpus only: eligible ${result.eligible}; fresh ${result.fresh}; pending ${result.pending}.`);
    console.log("[vertex-rag] This does not verify live authentication, credit eligibility, retrieval quality, deployment or internal-document indexing.");
  }
} catch {
  console.error("[vertex-rag] Check failed; verify configuration and connection.");
  process.exitCode = 1;
}
