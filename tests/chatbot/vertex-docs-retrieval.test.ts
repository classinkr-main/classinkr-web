import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({ embed: vi.fn(), rpc: vi.fn(), from: vi.fn(), keywordRows: [] as unknown[], noindexFilter: vi.fn(), legacyFallback: vi.fn() }))
vi.mock("@/lib/chatbot/vertex-docs-embedding", () => ({ embedVertexDocsQuery: mocks.embed }))
vi.mock("@/lib/supabase/admin", () => ({ createSupabaseAdminClient: () => ({ from: mocks.from, rpc: mocks.rpc }) }))

const publicRow = { id: "chunk-public", article_id: "article-public", heading: "통합 안내", content: "클래스인 통합 워크플로 절차 안내", metadata: {}, category_id: "software", slug: "workflow", title: "통합 워크플로 절차", canonical_path: "/docs/software/workflow", similarity: 0.95 }

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.invalid")
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "test")
  vi.stubEnv("SUPABASE_SECRET_KEY", "test")
  vi.stubEnv("GEMINI_API_KEY", "existing-key")
  vi.stubEnv("CHATBOT_DOCS_EMBEDDING_PROVIDER", "vertex")
  mocks.keywordRows = []
  mocks.embed.mockResolvedValue(Array.from({ length: 1536 }, () => 0.01))
  mocks.rpc.mockResolvedValue({ data: [publicRow], error: null })
  const chain = {
    select: vi.fn().mockReturnThis(), eq: vi.fn().mockImplementation(function (this: unknown, field: string) { if (field === "docs_articles.noindex") mocks.noindexFilter(); return this }),
    in: vi.fn().mockReturnThis(), or: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(),
    not: vi.fn().mockImplementation(function (this: unknown) { mocks.legacyFallback(); return this }),
    then: (resolve: (value: unknown) => unknown) => resolve({ data: mocks.keywordRows, error: null }),
  }
  mocks.from.mockReturnValue(chain)
})
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.resetAllMocks(); vi.resetModules() })

describe("public docs Vertex retrieval", () => {
  it("queries only the isolated index with a redacted question and excludes internal rows", async () => {
    mocks.rpc.mockResolvedValue({ data: [publicRow, { ...publicRow, id: "internal", metadata: { visibility: "internal" } }], error: null })
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    const { evaluateChatbotQuery } = await import("@/lib/chatbot/service")
    const result = await evaluateChatbotQuery("클래스인 통합 워크플로 절차 010-1234-5678", { generateAnswer: false })
    expect(mocks.embed).toHaveBeenCalledOnce()
    expect(mocks.embed.mock.calls[0][0]).not.toContain("010-1234-5678")
    expect(mocks.rpc).toHaveBeenCalledWith("match_docs_vertex_chunks", { query_embedding: expect.any(String), match_count: expect.any(Number) })
    expect(result.sources.some((source) => source.chunkId === "chunk-public")).toBe(true)
    expect(result.sources.some((source) => source.chunkId === "internal")).toBe(false)
    expect(mocks.noindexFilter).toHaveBeenCalled()
    expect(mocks.legacyFallback).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("keeps keyword results when Vertex embeddings are unavailable without using the Gemini key", async () => {
    mocks.embed.mockResolvedValue(null)
    mocks.keywordRows = [{ id: "keyword", heading: "통합 워크플로", content: "클래스인 통합 워크플로 절차 안내", metadata: {}, docs_articles: { id: "article-keyword", category_id: "software", slug: "workflow", title: "통합 워크플로", canonical_path: "/docs/software/workflow" } }]
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    const { evaluateChatbotQuery } = await import("@/lib/chatbot/service")
    const result = await evaluateChatbotQuery("클래스인 통합 워크플로 절차 확인", { generateAnswer: false })
    expect(result.sources.some((source) => source.chunkId === "keyword")).toBe(true)
    expect(mocks.rpc).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(mocks.legacyFallback).not.toHaveBeenCalled()
  })

  it("excludes internal metadata and internal categories from public keyword results", async () => {
    mocks.embed.mockResolvedValue(null)
    const article = { id: "article", category_id: "software", slug: "workflow", title: "통합 워크플로", canonical_path: "/docs/software/workflow" }
    mocks.keywordRows = [
      { id: "public-keyword", heading: "통합 워크플로", content: "클래스인 통합 워크플로 절차", metadata: {}, docs_articles: article },
      { id: "internal-keyword", heading: "통합 워크플로", content: "클래스인 통합 워크플로 내부 내용", metadata: { visibility: "internal" }, docs_articles: { ...article, id: "internal", title: "통합 워크플로 비공개 안내", slug: "internal", canonical_path: "/docs/software/internal" } },
      { id: "internal-category", heading: "통합 워크플로", content: "클래스인 통합 워크플로 내부 내용", metadata: {}, docs_articles: { ...article, id: "internal-cat", category_id: "cs-knowledge", title: "통합 워크플로 내부 기록", slug: "internal-cat", canonical_path: "/docs/cs-knowledge/internal-cat" } },
    ]
    const { evaluateChatbotQuery } = await import("@/lib/chatbot/service")
    const result = await evaluateChatbotQuery("클래스인 통합 워크플로 상세 확인", { generateAnswer: false })
    expect(result.sources.some((source) => source.chunkId === "public-keyword")).toBe(true)
    expect(result.sources.some((source) => source.chunkId === "internal-keyword" || source.chunkId === "internal-category")).toBe(false)
  })

  it("retains internal keyword results only for explicitly internal retrieval", async () => {
    mocks.keywordRows = [{ id: "internal-keyword", heading: "통합 워크플로", content: "클래스인 통합 워크플로 내부 절차", metadata: { visibility: "internal" }, docs_articles: { id: "internal", category_id: "software", slug: "internal", title: "통합 워크플로 내부 안내", canonical_path: "/docs/software/internal" } }]
    const { evaluateChatbotQuery } = await import("@/lib/chatbot/service")
    const result = await evaluateChatbotQuery("클래스인 통합 워크플로 내부 절차 확인", { generateAnswer: false, includeInternalDocs: true })
    expect(result.sources.some((source) => source.chunkId === "internal-keyword" && source.visibility === "internal")).toBe(true)
    expect(mocks.embed).not.toHaveBeenCalled()
  })

  it("excludes internal rows from the legacy Gemini vector RPC for public retrieval", async () => {
    vi.stubEnv("CHATBOT_DOCS_EMBEDDING_PROVIDER", "gemini")
    mocks.rpc.mockResolvedValue({ data: [publicRow, { ...publicRow, id: "internal-vector", title: "통합 워크플로 비공개 안내", canonical_path: "/docs/software/internal", metadata: { visibility: "internal" } }, { ...publicRow, id: "internal-category-vector", title: "통합 워크플로 내부 기록", canonical_path: "/docs/cs-knowledge/internal", metadata: {}, category_id: "cs-knowledge" }], error: null })
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ embedding: { values: [1, 0] } }))))
    const { evaluateChatbotQuery } = await import("@/lib/chatbot/service")
    const result = await evaluateChatbotQuery("클래스인 통합 워크플로 절차 확인", { generateAnswer: false })
    expect(mocks.rpc).toHaveBeenCalledWith("match_docs_ai_chunks", expect.any(Object))
    expect(result.sources.some((source) => source.chunkId === "chunk-public")).toBe(true)
    expect(result.sources.some((source) => source.chunkId === "internal-vector" || source.chunkId === "internal-category-vector")).toBe(false)
  })

  it("retains legacy Gemini vector internal rows for explicitly internal retrieval", async () => {
    vi.stubEnv("CHATBOT_DOCS_EMBEDDING_PROVIDER", "gemini")
    mocks.rpc.mockResolvedValue({ data: [{ ...publicRow, id: "internal-vector", metadata: { visibility: "internal" } }], error: null })
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ embedding: { values: [1, 0] } }))))
    const { evaluateChatbotQuery } = await import("@/lib/chatbot/service")
    const result = await evaluateChatbotQuery("클래스인 통합 워크플로 내부 벡터 확인", { generateAnswer: false, includeInternalDocs: true })
    expect(mocks.rpc).toHaveBeenCalledWith("match_docs_ai_chunks", expect.objectContaining({ include_internal: true }))
    expect(result.sources.some((source) => source.chunkId === "internal-vector" && source.visibility === "internal")).toBe(true)
  })

  it("does not include internal chunks in the legacy client vector fallback", async () => {
    vi.stubEnv("CHATBOT_DOCS_EMBEDDING_PROVIDER", "gemini")
    mocks.rpc.mockResolvedValue({ data: [], error: null })
    const article = { id: "fallback-article", category_id: "software", slug: "workflow", title: "통합 워크플로", canonical_path: "/docs/software/workflow" }
    const rows = [
      { id: "fallback-public", heading: "통합 워크플로", content: "클래스인 통합 워크플로 안내", metadata: {}, embedding: [1, 0], docs_articles: article },
      { id: "fallback-internal", heading: "통합 워크플로", content: "클래스인 통합 워크플로 내부 내용", metadata: { visibility: "internal" }, embedding: [1, 0], docs_articles: { ...article, id: "fallback-internal-article", title: "통합 워크플로 비공개 안내", canonical_path: "/docs/software/internal" } },
      { id: "fallback-internal-category", heading: "통합 워크플로", content: "클래스인 통합 워크플로 내부 내용", metadata: {}, embedding: [1, 0], docs_articles: { ...article, id: "fallback-internal-category-article", title: "통합 워크플로 내부 기록", category_id: "internal-canon", canonical_path: "/docs/internal-canon/a" } },
    ]
    let calls = 0
    mocks.from.mockImplementation(() => {
      const data = ++calls === 1 ? [] : rows
      return { select() { return this }, eq() { return this }, in() { return this }, or() { return this }, limit() { return this }, not() { return this }, then(resolve: (value: unknown) => unknown) { return resolve({ data, error: null }) } }
    })
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ embedding: { values: [1, 0] } }))))
    const { evaluateChatbotQuery } = await import("@/lib/chatbot/service")
    const result = await evaluateChatbotQuery("클래스인 통합 워크플로 상세 질의", { generateAnswer: false })
    expect(result.sources.some((source) => source.chunkId === "fallback-public")).toBe(true)
    expect(result.sources.some((source) => source.chunkId === "fallback-internal" || source.chunkId === "fallback-internal-category")).toBe(false)
  })

  it.each(["disabled", "misspelled"])("uses only keywords for the %s provider", async (provider) => {
    vi.stubEnv("CHATBOT_DOCS_EMBEDDING_PROVIDER", provider)
    mocks.keywordRows = [{ id: "keyword", heading: "통합 워크플로", content: "클래스인 통합 워크플로 절차 안내", metadata: {}, docs_articles: { id: "article-keyword", category_id: "software", slug: "workflow", title: "통합 워크플로", canonical_path: "/docs/software/workflow" } }]
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    const { evaluateChatbotQuery } = await import("@/lib/chatbot/service")
    const result = await evaluateChatbotQuery("클래스인 통합 워크플로 절차 확인", { generateAnswer: false })
    expect(result.sources.some((source) => source.chunkId === "keyword")).toBe(true)
    expect(mocks.embed).not.toHaveBeenCalled()
    expect(mocks.rpc).not.toHaveBeenCalled()
    expect(mocks.legacyFallback).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("does not send internal lookup queries to the public Vertex index", async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    const { evaluateChatbotQuery } = await import("@/lib/chatbot/service")
    await evaluateChatbotQuery("클래스인 통합 워크플로 내부 검토 절차", { generateAnswer: false, includeInternalDocs: true })
    expect(mocks.embed).not.toHaveBeenCalled()
    expect(mocks.rpc).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each(["vertex", "gemini"])("keyword-only lookup bypasses %s embeddings even when configured", async (provider) => {
    vi.stubEnv("CHATBOT_DOCS_EMBEDDING_PROVIDER", provider)
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    const { evaluateChatbotQuery } = await import("@/lib/chatbot/service")
    await evaluateChatbotQuery("클래스인 통합 워크플로 내부 운영 점검", { generateAnswer: false, includeInternalDocs: true, keywordOnly: true })
    expect(mocks.embed).not.toHaveBeenCalled()
    expect(mocks.rpc).not.toHaveBeenCalled()
    expect(mocks.legacyFallback).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("does not reuse keyword-only retrieval cache for a standard internal search", async () => {
    vi.stubEnv("CHATBOT_DOCS_EMBEDDING_PROVIDER", "gemini")
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ embedding: { values: Array.from({ length: 1536 }, () => 0.01) } })))
    vi.stubGlobal("fetch", fetchMock)
    const { evaluateChatbotQuery } = await import("@/lib/chatbot/service")
    const question = "클래스인 통합 워크플로 검증 사례"
    await evaluateChatbotQuery(question, { generateAnswer: false, includeInternalDocs: true, keywordOnly: true })
    expect(fetchMock).not.toHaveBeenCalled()
    await evaluateChatbotQuery(question, { generateAnswer: false, includeInternalDocs: true })
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(mocks.rpc).toHaveBeenCalledWith("match_docs_ai_chunks", expect.objectContaining({ include_internal: true }))
  })

  it("does not use the old index when the Vertex RPC fails", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "offline" } })
    vi.stubGlobal("fetch", vi.fn())
    const { evaluateChatbotQuery } = await import("@/lib/chatbot/service")
    await evaluateChatbotQuery("클래스인 통합 워크플로 테스트 사례", { generateAnswer: false })
    expect(mocks.rpc).toHaveBeenCalledTimes(1)
    expect(mocks.rpc.mock.calls[0][0]).toBe("match_docs_vertex_chunks")
    expect(mocks.legacyFallback).not.toHaveBeenCalled()
  })
})
