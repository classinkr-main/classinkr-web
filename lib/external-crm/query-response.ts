/**
 * HTTP 200 인데 본문에 실패가 담겨 오는 API 다(예: `{"code":5000047,"msg":"Field data type mismatch"}`).
 * 응답 껍데기만 보고 성공으로 판정하면 실패가 조용히 성공으로 기록된다 — 반드시 code 를 본다.
 *
 * 성공 응답의 데이터 위치가 `data` / 최상위 둘 다 관측되므로 둘 다 받아준다.
 */
export function assertXiaoshouyiOk(payload: unknown, context: string): Record<string, unknown> {
  if (!payload || typeof payload !== "object") {
    throw new Error(`Xiaoshouyi ${context}: unexpected response shape`)
  }

  const envelope = payload as { code?: unknown; msg?: unknown; data?: unknown }
  if (envelope.code !== undefined && String(envelope.code) !== "200") {
    const message = typeof envelope.msg === "string" ? envelope.msg : ""
    throw new Error(`Xiaoshouyi ${context}: API ${String(envelope.code)}${message ? ` ${message}` : ""}`)
  }

  const data = envelope.data
  if (data && typeof data === "object" && !Array.isArray(data)) return data as Record<string, unknown>
  return envelope as Record<string, unknown>
}

/** A failed/malformed query is never an empty full snapshot: that would retire every existing row. */
export function parseXiaoshouyiQueryRecords(payload: unknown, objectApiKey: string, allowMcpArrays = false): Array<Record<string, unknown>> {
  const context = `query ${objectApiKey}`
  assertXiaoshouyiOk(payload, context)
  const value = payload as Record<string, unknown>
  const result = value.result as { records?: unknown } | null | undefined
  const data = value.data as { records?: unknown; result?: { records?: unknown } } | null | undefined
  const records = result?.records ?? data?.records ?? value.records ?? data?.result?.records ??
    (allowMcpArrays ? [payload, value.result, value.data].find(Array.isArray) : undefined)
  if (!Array.isArray(records)) throw new Error(`Xiaoshouyi ${context}: missing records array`)

  return records.map((record) => {
    if (!record || typeof record !== "object" || Array.isArray(record)) {
      throw new Error(`Xiaoshouyi ${context}: invalid record shape`)
    }
    const row = record as Record<string, unknown>
    const id = row.id
    if (!(typeof id === "string" && id.trim()) && !(typeof id === "number" && Number.isFinite(id))) {
      throw new Error(`Xiaoshouyi ${context}: missing record id`)
    }
    return row
  })
}

type McpResult = {
  isError?: boolean
  structuredContent?: unknown
  content?: Array<{ type: string; text?: string }>
}

export function parseMcpToolPayload(result: McpResult): unknown {
  if (result.isError) throw new Error("NEO MCP tool returned an error")
  if (result.structuredContent != null) return result.structuredContent
  const text = result.content?.find(item => item.type === "text")?.text
  if (!text) throw new Error("NEO MCP tool returned no payload")
  return JSON.parse(text)
}

/** Older personal MCP servers also wrap query pages in a bare result or data array. */
export function parseMcpQueryRecords(result: McpResult, objectApiKey: string) {
  return parseXiaoshouyiQueryRecords(parseMcpToolPayload(result), objectApiKey, true)
}
