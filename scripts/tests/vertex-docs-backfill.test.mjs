import { test } from "vitest";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { backfillVertexDocs, resolveVertexEmbeddingLocation } from "../lib/vertex-docs-backfill.mjs";

function fakeDb({ allowed = true, rows = [], store = true } = {}) {
  const calls = [];
  return { calls, async rpc(name, args) {
    calls.push({ name, args });
    if (name === "claim_docs_vertex_backfill") return { data: allowed, error: null };
    if (name === "pending_docs_vertex_embeddings") return { data: rows, error: null };
    if (name === "store_docs_vertex_embedding") return { data: store, error: null };
    return { data: null, error: null };
  } };
}
const row = { id: "fake-id", heading: "heading", content: "synthetic", source_fingerprint: "digest" };
const options = { limit: 1, newId: () => "fake-holder" };

test("bounded backfill saves only valid Vertex vectors with source fingerprint", async () => {
  const db = fakeDb({ rows: [row] });
  const seen = [];
  const out = await backfillVertexDocs({ ...options, db, embed: async (s) => { seen.push(s); return Array(1536).fill(0.5); } });
  assert.deepEqual(out, { considered: 1, saved: 1, stale: 0 });
  assert.deepEqual(seen, ["heading\nsynthetic"]);
  assert.equal(db.calls[2].args.source_fingerprint, "digest");
  assert.equal(db.calls.at(-1).name, "release_docs_vertex_backfill");
});

test("locked lease blocks embedding and database writes", async () => {
  const db = fakeDb({ allowed: false });
  let called = false;
  await assert.rejects(backfillVertexDocs({ ...options, db, embed: async () => { called = true; } }), /another backfill/);
  assert.equal(called, false);
  assert.deepEqual(db.calls.map((c) => c.name), ["claim_docs_vertex_backfill"]);
});

test("invalid vector fails closed and releases lease", async () => {
  const db = fakeDb({ rows: [row] });
  await assert.rejects(backfillVertexDocs({ ...options, db, embed: async () => [1, 2] }), /invalid Vertex embedding/);
  assert.equal(db.calls.some((c) => c.name === "store_docs_vertex_embedding"), false);
  assert.equal(db.calls.at(-1).name, "release_docs_vertex_backfill");
});

test("zero vectors fail closed without storing", async () => {
  const db = fakeDb({ rows: [row] });
  await assert.rejects(backfillVertexDocs({ ...options, db, embed: async () => Array(1536).fill(0) }), /invalid Vertex embedding/);
  assert.equal(db.calls.some((c) => c.name === "store_docs_vertex_embedding"), false);
  assert.equal(db.calls.at(-1).name, "release_docs_vertex_backfill");
});

test("backfill uses the embedding-specific regional location", () => {
  assert.equal(resolveVertexEmbeddingLocation({ GOOGLE_CLOUD_LOCATION: "global", VERTEX_EMBEDDING_LOCATION: "us-central1" }), "us-central1");
  assert.throws(() => resolveVertexEmbeddingLocation({ GOOGLE_CLOUD_LOCATION: "us-central1" }), /VERTEX_EMBEDDING_LOCATION/);
  assert.throws(() => resolveVertexEmbeddingLocation({ VERTEX_EMBEDDING_LOCATION: "global" }), /VERTEX_EMBEDDING_LOCATION/);
});

test("stale source is not counted as saved", async () => {
  const db = fakeDb({ rows: [row], store: false });
  const out = await backfillVertexDocs({ ...options, db, embed: async () => Array(1536).fill(1) });
  assert.equal(out.saved, 0);
  assert.equal(out.stale, 1);
});

test("migration restricts corpus, guards freshness and leaves old space alone", () => {
  const sql = readFileSync(new URL("../../supabase/migrations/20261110091724_vertex_docs_rag.sql", import.meta.url), "utf8");
  assert.match(sql, /references public\.docs_ai_chunks\(id\) on delete cascade/i);
  assert.match(sql, /a\.visibility in \('public', 'unlisted'\) and a\.noindex = false/);
  assert.match(sql, /e\.source_fingerprint = md5\(coalesce\(c\.heading, ''\) \|\| chr\(10\) \|\| c\.content\)/);
  assert.match(sql, /l\.holder = lease_holder and l\.expires_at > now\(\)/);
  assert.equal((sql.match(/coalesce\(c\.metadata->>'visibility', ''\) <> 'internal'/g) ?? []).length, 4);
  assert.equal((sql.match(/coalesce\(a\.category_id, ''\) not in \('internal-canon', 'cs-knowledge'\)/g) ?? []).length, 4);
  assert.match(sql, /vector_norm\(vector_text::extensions\.vector\(1536\)\) = 0/);
  assert.doesNotMatch(sql, /alter table public\.docs_ai_chunks/i);
  assert.doesNotMatch(sql, /drop (?:table|index|function)/i);
});
