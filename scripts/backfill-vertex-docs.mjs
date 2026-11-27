/**
 * Opt-in bounded Vertex RAG backfill. Default is offline dry-run; no DB/API calls.
 * Execution: node --env-file=.env.local scripts/backfill-vertex-docs.mjs
 *   --execute --send-public-document-content --limit N
 * Requires NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY or SUPABASE_SERVICE_ROLE_KEY,
 * GOOGLE_CLOUD_PROJECT, VERTEX_EMBEDDING_LOCATION and Google ADC (no Gemini API key).
 * Never invoke against production until the separate migration has been reviewed/applied.
 */
import { GoogleAuth } from "google-auth-library";
import { createClient } from "@supabase/supabase-js";
import { backfillVertexDocs, resolveVertexEmbeddingLocation } from "./lib/vertex-docs-backfill.mjs";

function parseArgs(argv) {
  const allowed = new Set(["--execute", "--send-public-document-content", "--limit"]);
  for (let i = 0; i < argv.length; i++) {
    if (!allowed.has(argv[i])) throw new Error("unknown flag");
    if (argv[i] === "--limit") i++;
  }
  const limitIndex = argv.indexOf("--limit");
  const value = limitIndex >= 0 ? argv[limitIndex + 1] : undefined;
  const limit = value && /^[1-9]\d*$/.test(value) ? Number(value) : 0;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) throw new Error("--limit must be 1 to 50");
  const execute = argv.includes("--execute");
  if (execute && !argv.includes("--send-public-document-content")) throw new Error("explicit --send-public-document-content required");
  return { execute, limit };
}

try {
  const { execute, limit } = parseArgs(process.argv.slice(2));
  if (!execute) {
    console.log(`Dry run: no database access, model calls or writes. Limit: ${limit}.`);
  } else {
    const project = process.env.GOOGLE_CLOUD_PROJECT?.trim() ?? "";
    const location = resolveVertexEmbeddingLocation(process.env);
    const dbUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
    const dbKey = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!/^[a-z][a-z0-9-]{4,61}[a-z0-9]$/.test(project) || !dbUrl || !dbKey) throw new Error("missing or invalid configuration");
    const auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/cloud-platform"] });
    const db = createClient(dbUrl, dbKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const embed = async (content) => {
      const authTimeout = AbortSignal.timeout(15_000);
      const token = await Promise.race([
        auth.getAccessToken(),
        new Promise((_, reject) => authTimeout.addEventListener("abort", () => reject(new Error("Vertex authentication timed out")), { once: true })),
      ]);
      if (!token) throw new Error("Vertex authentication failed");
      const res = await fetch(`https://${location}-aiplatform.googleapis.com/v1/projects/${project}/locations/${location}/publishers/google/models/gemini-embedding-001:predict`, {
        method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ instances: [{ content, task_type: "RETRIEVAL_DOCUMENT" }], parameters: { outputDimensionality: 1536, autoTruncate: false } }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) throw new Error(`Vertex request failed HTTP ${res.status}`);
      const data = await res.json();
      if (data.predictions?.[0]?.embeddings?.statistics?.truncated === true) throw new Error("Vertex truncated input");
      return data.predictions?.[0]?.embeddings?.values;
    };
    const result = await backfillVertexDocs({ db, embed, limit });
    console.log(`Completed: ${result.saved} saved, ${result.stale} source changed; ${result.considered} considered.`);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : "Backfill failed");
  process.exitCode = 1;
}
