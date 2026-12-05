// 대화 상태 고객 — 서버가 하나로 정한 고객(customer 이벤트)을 화면이 들고 있다가 다음 질문에 recentKey 로 보내고,
// 고객 후보 카드에서 고르면 원래 질문을 pickedKey 와 함께 다시 묻는다. 가명 값, 네트워크 없음(가짜 fetch).
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"

import { AdminAiConversation } from "@/components/admin/ai/AdminAiConversation"
import { createLiveAdminAiClient } from "@/lib/admin-ai/client"
import { parseChatBody } from "@/lib/admin-ai/server/request"
import { createAdminAiStore } from "@/lib/admin-ai/store"
import { encodeStreamEvent, parseStreamChunk, type AdminAiStreamEvent } from "@/lib/admin-ai/stream-protocol"
import type { AiBlock } from "@/lib/admin-ai/types"

function ndjson(events: AdminAiStreamEvent[]): Response {
  return new Response(events.map(encodeStreamEvent).join(""), { status: 200, headers: { "content-type": "application/x-ndjson" } })
}

const CHOICE: AiBlock = {
  kind: "choice",
  card: {
    title: "어느 고객인가요?",
    target: { label: "[기관 A]", meta: "후보 2곳" },
    options: [
      { label: "[기관 A] [지역 1]점", meta: "[지역1]점 · 담당 [매니저 1]", customerKey: "lead:a-1" },
      { label: "[기관 A] [지역 2]점", meta: "[지역2]점 · 담당 [매니저 2]", customerKey: "neo:200001" },
    ],
    purpose: "customer",
    ask: "[기관 A] 결제 문제 있었나?",
    total: 2,
  },
}

describe("요청 본문", () => {
  it("customer.recentKey·pickedKey 는 통합 고객 키 꼴만 받는다", () => {
    const ok = parseChatBody({ messages: [{ role: "user", text: "거기 담당 누구야?" }], customer: { recentKey: "neo:200001", pickedKey: "lead:a-1" } })
    expect(ok.ok && ok.value.customer).toEqual({ recentKey: "neo:200001", pickedKey: "lead:a-1" })
    const bad = parseChatBody({ messages: [{ role: "user", text: "q" }], customer: { recentKey: "drop table", pickedKey: "partner:1" } })
    expect(bad.ok && bad.value.customer).toBeUndefined()
    const none = parseChatBody({ messages: [{ role: "user", text: "q" }] })
    expect(none.ok && "customer" in none.value).toBe(false)
  })
})

describe("스트림·클라이언트", () => {
  it("customer 이벤트를 알아듣고 턴 결과에 싣는다, 요청에는 customer 를 함께 보낸다", async () => {
    expect(parseStreamChunk(`${encodeStreamEvent({ type: "customer", customer: { key: "neo:200001", name: "[기관 A] [지역 2]점" } })}`).events).toHaveLength(1)
    const fetcher = vi.fn(async () =>
      ndjson([
        { type: "block", block: { kind: "text", text: "기록 1건" } },
        { type: "customer", customer: { key: "neo:200001", name: "[기관 A] [지역 2]점" } },
        { type: "done" },
      ])
    )
    const client = createLiveAdminAiClient(fetcher as unknown as typeof fetch)
    const result = await new Promise<Parameters<Parameters<typeof client.ask>[1]["onDone"]>[0]>((resolve) =>
      client.ask({ text: "q", context: null, customer: { recentKey: "lead:a-1" } }, { onStep: () => {}, onDone: resolve })
    )
    expect(result.customer).toEqual({ key: "neo:200001", name: "[기관 A] [지역 2]점" })
    const body = JSON.parse(String((fetcher.mock.calls[0] as unknown as [string, RequestInit])[1].body))
    expect(body.customer).toEqual({ recentKey: "lead:a-1" })
  })
})

describe("store — 대화 상태 고객", () => {
  it("정해진 고객을 다음 질문에 recentKey 로, 후보를 고르면 pickedKey 로 원래 질문을 다시, 새 대화에서 비운다", async () => {
    const bodies: Array<Record<string, unknown>> = []
    let reply: AdminAiStreamEvent[] = [{ type: "block", block: CHOICE }, { type: "done" }]
    const fetcher = vi.fn(async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)))
      return ndjson(reply)
    })
    const store = createAdminAiStore(createLiveAdminAiClient(fetcher as unknown as typeof fetch))
    const settle = () => new Promise<void>((resolve) => {
      const stop = store.subscribe(() => {
        if (!store.getState().busy) {
          stop()
          resolve()
        }
      })
    })

    let done = settle()
    store.ask({ text: "[기관 A] 결제 문제 있었나?", context: null })
    await done
    expect(bodies[0].customer).toBeUndefined()

    reply = [{ type: "block", block: { kind: "text", text: "기록 1건" } }, { type: "customer", customer: { key: "neo:200001", name: "[기관 A] [지역 2]점" } }, { type: "done" }]
    done = settle()
    store.pickCustomer("[기관 A] 결제 문제 있었나?", "neo:200001")
    await done
    expect(bodies[1]).toMatchObject({ customer: { pickedKey: "neo:200001" } })
    expect((bodies[1].messages as Array<{ text: string }>).at(-1)?.text).toBe("[기관 A] 결제 문제 있었나?")

    done = settle()
    store.ask({ text: "거기 담당 누구야?", context: null })
    await done
    expect(bodies[2].customer).toEqual({ recentKey: "neo:200001" })

    store.newConversation()
    done = settle()
    store.ask({ text: "결제 문제 있었나?", context: null })
    await done
    expect(bodies[3].customer).toBeUndefined()
  })

  it("고객 후보 카드는 버튼으로 그려진다(갈래 되묻기 카드와 같은 모양)", () => {
    const store = createAdminAiStore()
    const state = { ...store.getState(), messages: [{ id: "a1", role: "assistant" as const, blocks: [CHOICE], pending: false }] }
    const html = renderToStaticMarkup(<AdminAiConversation state={state as never} />)
    expect(html).toContain("[기관 A] [지역 1]점")
    expect(html).toContain("<button")
  })
})
