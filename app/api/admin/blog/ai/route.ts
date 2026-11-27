import { GoogleGenerativeAI } from "@google/generative-ai"
import { NextRequest } from "next/server"

import { verifyAdmin } from "@/lib/admin-auth"
import { buildBlogAiPrompt, readBlogAiRequest, type BlogAiAction } from "@/lib/blog-ai-prompts"
import { BLOG_AI_STREAM_ERROR_MARKER } from "@/lib/blog-types"
import { DEFAULT_GEMINI_MODEL, resolveGeminiModel } from "@/lib/marketing/gemini-model"
import { checkRateLimitDistributed, getClientIp } from "@/lib/server/rate-limit"
import { getVertexGenerateRequest } from "@/lib/server/vertex-ai"

export const runtime = "nodejs"
export const maxDuration = 60 // 1분으로 타임아웃 연장

const AI_RATE_LIMIT = { windowMs: 5 * 60_000, max: 8 }
// 인증과 스트리밍 전체를 플랫폼 실행 상한보다 먼저 끊는다.
const AI_TIMEOUT_MS = 55_000

/** Vertex `alt=sse` 응답은 네트워크 청크와 이벤트 경계가 서로 다를 수 있다. */
async function* readVertexStream(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ""

  function parseEvent(event: string): string {
    const payload = event.split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart())
      .join("\n")
    if (!payload || payload === "[DONE]") return ""
    let data: { error?: unknown; candidates?: Array<{ finishReason?: string; content?: { parts?: Array<{ text?: string }> } }> }
    try {
      data = JSON.parse(payload) as typeof data
    } catch {
      throw new Error("Vertex 스트리밍 응답 형식이 올바르지 않습니다")
    }
    if (data.error) throw new Error("Vertex 스트리밍 요청이 실패했습니다")
    const candidate = data.candidates?.[0]
    if (candidate?.finishReason && !["STOP", "MAX_TOKENS", "FINISH_REASON_UNSPECIFIED"].includes(candidate.finishReason)) {
      throw new Error("Vertex 응답이 중단되었습니다")
    }
    return candidate?.content?.parts?.map((part) => part.text ?? "").join("") ?? ""
  }

  try {
    while (true) {
      const { value, done } = await reader.read()
      buffer += decoder.decode(value, { stream: !done })
      if (buffer.length > 1_000_000) throw new Error("Vertex 스트리밍 응답이 너무 큽니다")
      let boundary = buffer.search(/\r?\n\r?\n/)
      while (boundary >= 0) {
        const separator = buffer.slice(boundary).match(/^\r?\n\r?\n/)![0]
        const text = parseEvent(buffer.slice(0, boundary))
        buffer = buffer.slice(boundary + separator.length)
        if (text) yield text
        boundary = buffer.search(/\r?\n\r?\n/)
      }
      if (done) {
        if (buffer.trim()) {
          const text = parseEvent(buffer)
          if (text) yield text
        }
        break
      }
    }
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

// Google 오류 원문(영어, 긴 URL 포함)을 편집자가 할 일로 바꾼다. 2026-10-27 로컬 키에서 402·404 를 실제로 봤다.
function describeGeminiError(err: unknown, model: string) {
  const raw = err instanceof Error ? err.message : String(err)
  if (/\[402|prepayment|credits are depleted/i.test(raw)) {
    return "AI 사용 크레딧이 바닥났습니다. Google AI Studio 의 결제(선불 크레딧)를 확인해 주세요."
  }
  if (/\[404|no longer available|not found/i.test(raw)) {
    return `AI 모델(${model})을 쓸 수 없습니다. 서버의 GEMINI_MODEL 설정을 바꿔야 합니다.`
  }
  if (/\[429|quota|rate limit|RESOURCE_EXHAUSTED/i.test(raw)) {
    return "AI 사용량 한도에 걸렸습니다. 잠시 뒤 다시 시도해 주세요."
  }
  if (/\[503|overloaded|unavailable/i.test(raw)) {
    return "AI 서버가 붐빕니다. 잠시 뒤 다시 시도해 주세요."
  }
  return `AI 생성에 실패했습니다. (${raw.slice(0, 160)})`
}

export async function POST(req: NextRequest) {
  const authError = await verifyAdmin(req)
  if (authError) return authError

  const ip = getClientIp(req)
  const { allowed } = await checkRateLimitDistributed(ip, "admin-blog-ai", AI_RATE_LIMIT)
  if (!allowed) {
    return new Response(JSON.stringify({ error: "AI 요청이 몰렸습니다. 5분쯤 뒤에 다시 시도해 주세요." }), {
      status: 429,
      headers: { "Content-Type": "application/json" },
    })
  }

  const provider = process.env.ADMIN_BLOG_GEMINI_PROVIDER?.trim() || "gemini"
  if (provider !== "gemini" && provider !== "vertex") {
    return new Response(JSON.stringify({ error: "블로그 AI 공급자 설정을 확인해 주세요." }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    })
  }
  if (provider === "gemini" && !process.env.GEMINI_API_KEY) {
    return new Response(
      JSON.stringify({ error: "AI 키(GEMINI_API_KEY)가 서버에 설정돼 있지 않습니다." }),
      {
        status: 500,
        headers: { "Content-Type": "application/json" },
      }
    )
  }

  let body: Record<string, unknown>
  try {
    const parsed: unknown = await req.json()
    if (!parsed || typeof parsed !== "object") throw new Error("not an object")
    body = parsed as Record<string, unknown>
  } catch {
    return new Response(JSON.stringify({ error: "요청 형식이 올바르지 않습니다." }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    })
  }

  const action = body.action as BlogAiAction
  const validActions: BlogAiAction[] = [
    "card-news",
    "reels",
    "optimize",
    "draft",
  ]
  if (!action || !validActions.includes(action)) {
    return new Response(JSON.stringify({ error: "지원하지 않는 AI 작업입니다." }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    })
  }

  const { title, content, category, extra } = readBlogAiRequest(body)
  const prompt = buildBlogAiPrompt(action, title, content, category, extra)
  // 다른 어드민 AI 와 같은 GEMINI_MODEL 설정을 따른다(모델이 막히면 env 하나로 바꾼다).
  const modelName = (provider === "vertex" && process.env.ADMIN_BLOG_VERTEX_MODEL?.trim()) || resolveGeminiModel("GEMINI_MODEL", DEFAULT_GEMINI_MODEL)

  const cancellation = new AbortController()
  const timeout = AbortSignal.timeout(AI_TIMEOUT_MS)
  const signal = AbortSignal.any([req.signal, cancellation.signal, timeout])
  let textStream: AsyncIterable<string>
  try {
    if (provider === "vertex") {
      const target = await getVertexGenerateRequest(modelName, true, signal)
      const response = await fetch(target.url, {
        method: "POST",
        headers: target.headers,
        body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }] }),
        signal,
      })
      if (!response.ok) throw new Error(`Vertex HTTP [${response.status}]`)
      if (!response.body) throw new Error("Vertex 스트리밍 응답이 비어 있습니다")
      textStream = readVertexStream(response.body)
    } else {
      const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY!)
      const model = genAI.getGenerativeModel({ model: modelName })
      const streamResult = await model.generateContentStream(prompt, { signal })
      textStream = (async function* () {
        for await (const chunk of streamResult.stream) yield chunk.text()
      })()
    }
  } catch (err) {
    cancellation.abort()
    const message = timeout.aborted ? "AI 생성 시간이 초과되었습니다. 다시 시도해 주세요."
      : provider === "vertex" ? "Vertex AI 연결 또는 인증에 실패했습니다. 설정과 사용량을 확인해 주세요."
        : describeGeminiError(err, modelName)
    return new Response(JSON.stringify({ error: message }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    })
  }

  // 편집기가 창을 닫거나 다시 생성하면 요청을 끊는다. 그때 생성도 멈춰 쿼터를 아낀다.
  let cancelled = false
  const stream = new ReadableStream({
    start(controller) {
      void (async () => {
        const encoder = new TextEncoder()

        try {
          for await (const text of textStream) {
            if (cancelled || req.signal.aborted) break
            if (text) controller.enqueue(encoder.encode(text))
          }
        } catch (err) {
          if (cancelled || req.signal.aborted) return
          // 본문에 섞이지 않게 표식 뒤에 싣는다(편집기가 표식을 보고 결과를 버린다).
          const message = timeout.aborted ? "AI 생성 시간이 초과되었습니다. 다시 시도해 주세요."
            : provider === "vertex" ? "Vertex AI 스트리밍이 중단되었습니다. 다시 시도해 주세요."
              : describeGeminiError(err, modelName)
          controller.enqueue(encoder.encode(`${BLOG_AI_STREAM_ERROR_MARKER}${message}`))
        } finally {
          cancellation.abort()
          if (!cancelled) controller.close()
        }
      })()
    },
    cancel() {
      cancelled = true
      cancellation.abort()
    },
  })

  return new Response(stream, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Transfer-Encoding": "chunked",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-cache, no-transform",
      "Connection": "keep-alive",
    },
  })
}
