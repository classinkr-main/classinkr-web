import "server-only"

import { getVertexDocsEmbeddingRequest } from "@/lib/server/vertex-ai"

const EMBEDDING_TIMEOUT_MS = 2_000
const EMBEDDING_DIMENSIONS = 1536

/** Query vectors must match the separately backfilled Vertex index. */
export async function embedVertexDocsQuery(text: string): Promise<number[] | null> {
  if (!text.trim()) return null
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), EMBEDDING_TIMEOUT_MS)
  try {
    const request = await getVertexDocsEmbeddingRequest(controller.signal)
    if (controller.signal.aborted) return null
    const response = await fetch(request.url, {
      method: "POST",
      headers: request.headers,
      signal: controller.signal,
      body: JSON.stringify({
        instances: [{ content: text, task_type: "RETRIEVAL_QUERY" }],
        parameters: { outputDimensionality: EMBEDDING_DIMENSIONS, autoTruncate: false },
      }),
    })
    if (!response.ok) return null
    const data = await response.json() as { predictions?: Array<{ embeddings?: { values?: unknown; statistics?: { truncated?: boolean } } }> }
    const embedding = data.predictions?.[0]?.embeddings
    const values = embedding?.values
    if (embedding?.statistics?.truncated === true || !Array.isArray(values) || values.length !== EMBEDDING_DIMENSIONS || !values.every((value) => typeof value === "number" && Number.isFinite(value)) || !values.some((value) => value !== 0)) return null
    return values
  } catch {
    return null
  } finally {
    clearTimeout(timeout)
  }
}
