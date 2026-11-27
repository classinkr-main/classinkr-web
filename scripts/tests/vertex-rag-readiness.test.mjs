import { test } from "vitest";
import assert from "node:assert/strict";
import { checkVertexRag } from "../lib/vertex-rag-readiness.mjs";

const ready = { eligible: 2, fresh: 2, pending: 0, index_ready: true, vector_1536: true, tables_restricted: true, functions_restricted: true };
const db = (data, error = null) => ({ rpc: async (name) => { assert.equal(name, "check_docs_vertex_readiness"); return { data, error }; } });

test("an unapplied migration or missing access blocks readiness", async () => {
  assert.equal((await checkVertexRag(db(null, { code: "PGRST202" }))).status, "blocked");
});
test("empty and partially populated corpora cannot be ready", async () => {
  for (const input of [{ ...ready, eligible: 0, fresh: 0 }, { ...ready, fresh: 1, pending: 1 }]) {
    assert.equal((await checkVertexRag(db(input))).status, "blocked");
  }
});
test("bad permissions, missing index, wrong dimensions or malformed data block", async () => {
  for (const input of [
    { ...ready, index_ready: false }, { ...ready, vector_1536: false },
    { ...ready, tables_restricted: false }, { ...ready, functions_restricted: false },
    { ...ready, pending: 2 }, { ...ready, eligible: "2" }, {}, null,
  ]) assert.equal((await checkVertexRag(db(input))).status, "blocked");
});
test("complete corpus reports schema-only readiness", async () => {
  assert.deepEqual(await checkVertexRag(db(ready)), { status: "schema_and_corpus_ready", eligible: 2, fresh: 2, pending: 0 });
});
