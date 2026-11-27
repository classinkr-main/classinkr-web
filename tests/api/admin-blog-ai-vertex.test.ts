import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"
import { BLOG_AI_STREAM_ERROR_MARKER } from "@/lib/blog-types"

const mocks = vi.hoisted(() => ({
  verifyAdmin: vi.fn(),
  rateLimit: vi.fn(),
  vertex: vi.fn(),
  generate: vi.fn(),
  google: vi.fn(),
}))

vi.mock("@/lib/admin-auth", () => ({ verifyAdmin: mocks.verifyAdmin }))
vi.mock("@/lib/server/rate-limit", () => ({
  checkRateLimitDistributed: mocks.rateLimit,
  getClientIp: () => "127.0.0.1",
}))
vi.mock("@/lib/server/vertex-ai", () => ({ getVertexGenerateRequest: mocks.vertex }))
vi.mock("@google/generative-ai", () => ({
  GoogleGenerativeAI: class {
    constructor(key: string) { mocks.google(key) }
    getGenerativeModel() { return { generateContentStream: mocks.generate } }
  },
}))

import { POST } from "@/app/api/admin/blog/ai/route"

function request(signal?: AbortSignal) {
  return new NextRequest("http://localhost/api/admin/blog/ai", {
    method: "POST",
    body: JSON.stringify({ action: "draft", title: "수업" }),
    headers: { "Content-Type": "application/json" },
    signal,
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv("ADMIN_BLOG_GEMINI_PROVIDER", "vertex")
  vi.stubEnv("GEMINI_API_KEY", "")
  mocks.verifyAdmin.mockResolvedValue(null)
  mocks.rateLimit.mockResolvedValue({ allowed: true })
  mocks.vertex.mockResolvedValue({ url: "https://example.test/stream", headers: { Authorization: "Bearer mock" } })
})
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })

describe("admin blog AI provider", () => {
  it("checks admin authentication before either provider", async () => {
    mocks.verifyAdmin.mockResolvedValue(new Response(null, { status: 401 }))
    expect((await POST(request())).status).toBe(401)
    expect(mocks.vertex).not.toHaveBeenCalled()
    expect(mocks.google).not.toHaveBeenCalled()
  })

  it("decodes split Vertex events without a Gemini API key", async () => {
    vi.stubEnv("ADMIN_BLOG_VERTEX_MODEL", "gemini-3-flash-preview")
    const encoded = new TextEncoder().encode('data: {"candidates":[{"content":{"parts":[{"text":"안녕"}]}}]}\r\n\r\ndata: {"candidates":[{"content":{"parts":[{"text":"하세요"}]},"finishReason":"STOP"}]}\n\n')
    const fetchMock = vi.fn().mockResolvedValue(new Response(new ReadableStream({
      start(c) { c.enqueue(encoded.slice(0, 43)); c.enqueue(encoded.slice(43)); c.close() },
    })))
    vi.stubGlobal("fetch", fetchMock)
    const response = await POST(request())
    expect(response.status).toBe(200)
    expect(await response.text()).toBe("안녕하세요")
    expect(mocks.vertex).toHaveBeenCalledWith("gemini-3-flash-preview", true, expect.any(AbortSignal))
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(mocks.google).not.toHaveBeenCalled()
  })

  it("marks a partial response as failed when Vertex sends malformed data", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response('data: {"candidates":[{"content":{"parts":[{"text":"partial"}]}}]}\n\ndata: {broken}\n\n')))
    const response = await POST(request())
    expect(await response.text()).toContain(`partial${BLOG_AI_STREAM_ERROR_MARKER}`)
    expect(mocks.google).not.toHaveBeenCalled()
  })

  it("never falls back to Gemini when Vertex authentication fails", async () => {
    vi.stubEnv("GEMINI_API_KEY", "key")
    mocks.vertex.mockRejectedValue(new Error("credentials"))
    expect((await POST(request())).status).toBe(500)
    expect(mocks.google).not.toHaveBeenCalled()
  })

  it("keeps Gemini as the default and passes an abort signal", async () => {
    vi.stubEnv("ADMIN_BLOG_GEMINI_PROVIDER", "")
    vi.stubEnv("GEMINI_API_KEY", "key")
    mocks.generate.mockResolvedValue({ stream: (async function* () { yield { text: () => "hello" } })() })
    expect(await (await POST(request())).text()).toBe("hello")
    expect(mocks.generate).toHaveBeenCalledWith(expect.any(String), { signal: expect.any(AbortSignal) })
    expect(mocks.vertex).not.toHaveBeenCalled()
  })

  it("aborts the upstream Vertex request when the reader cancels", async () => {
    let upstreamSignal: AbortSignal | undefined
    vi.stubGlobal("fetch", vi.fn(async (_url: string, options: RequestInit) => {
      upstreamSignal = options.signal as AbortSignal
      return new Response(new ReadableStream({
        start(c) {
          c.enqueue(new TextEncoder().encode('data: {"candidates":[{"content":{"parts":[{"text":"partial"}]}}]}\n\n'))
          upstreamSignal!.addEventListener("abort", () => c.error(new DOMException("Aborted", "AbortError")), { once: true })
        },
      }))
    }))
    const response = await POST(request())
    const reader = response.body!.getReader()
    expect(new TextDecoder().decode((await reader.read()).value)).toBe("partial")
    await reader.cancel()
    expect(upstreamSignal?.aborted).toBe(true)
  })
})
