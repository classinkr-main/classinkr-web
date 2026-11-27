import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const vertex = vi.hoisted(() => vi.fn())
vi.mock("@/lib/server/vertex-ai", () => ({ getVertexDocsEmbeddingRequest: vertex }))
import { embedVertexDocsQuery } from "@/lib/chatbot/vertex-docs-embedding"

const validValues = Array.from({ length: 1536 }, () => 0.01)
function response(values: unknown, truncated = false) {
  return new Response(JSON.stringify({ predictions: [{ embeddings: { values, statistics: { truncated } } }] }))
}

describe("isolated Vertex docs query embeddings", () => {
  beforeEach(() => vertex.mockResolvedValue({ url: "https://vertex.example/predict", headers: { Authorization: "Bearer fake" } }))
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.resetAllMocks() })

  it("requests a 1536-dimensional retrieval query matching the index", async () => {
    const fetchMock = vi.fn().mockResolvedValue(response(validValues))
    vi.stubGlobal("fetch", fetchMock)
    expect(await embedVertexDocsQuery("합성 질문")).toEqual(validValues)
    const [url, options] = fetchMock.mock.calls[0]
    expect(url).toBe("https://vertex.example/predict")
    expect(JSON.parse(options.body)).toEqual({ instances: [{ content: "합성 질문", task_type: "RETRIEVAL_QUERY" }], parameters: { outputDimensionality: 1536, autoTruncate: false } })
  })

  it.each([[[], false], [validValues, true], [Array(1536).fill(0), false], [Array(1536).fill("0"), false]])("rejects malformed or truncated vectors", async (values, truncated) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response(values, truncated as boolean)))
    expect(await embedVertexDocsQuery("합성 질문")).toBeNull()
  })

  it("bounds credential acquisition and does not call the model after timeout", async () => {
    vi.useFakeTimers()
    vertex.mockImplementation((signal: AbortSignal) => new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true })))
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    const promise = embedVertexDocsQuery("합성 질문")
    await vi.advanceTimersByTimeAsync(2001)
    expect(await promise).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
