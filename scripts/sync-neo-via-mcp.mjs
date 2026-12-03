import { createHash } from "node:crypto"
import { existsSync, readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { homedir } from "node:os"
import { resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

import { createClient } from "@supabase/supabase-js"

import { planIncrementalSync, readIncrementalConfig, withIncrementalWhere } from "../lib/external-crm/incremental-window.ts"

import { normalizeCrmName } from "../lib/crm-source-linking.ts"
import { parseMcpQueryRecords, parseMcpToolPayload } from "../lib/external-crm/query-response.ts"
import { resolveXiaoshouyiOrderBy } from "../lib/external-crm/sync-query.ts"

const PROJECT_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)))
const MCP_ROOT_CANDIDATES = [
  resolve(PROJECT_ROOT, "../eeocrm-personal"),
  resolve(homedir(), "Desktop/Projects/eeocrm-personal"),
  "C:/tmp/eeocrm-personal",
]
const SOURCE_SYSTEM = "xiaoshouyi"

function readMcpPort(root) {
  const envPath = resolve(root, ".env")
  if (!existsSync(envPath)) return null

  const line = readFileSync(envPath, "utf8")
    .split(/\r?\n/)
    .find((candidate) => candidate.trim().startsWith("PORT="))
  if (!line) return null

  const port = Number(line.slice(line.indexOf("=") + 1).trim().replace(/^["']|["']$/g, ""))
  return Number.isInteger(port) && port > 0 && port <= 65_535 ? port : null
}

function loadDotEnvLocal() {
  const path = resolve(PROJECT_ROOT, ".env.local")
  if (!existsSync(path)) return

  for (const rawLine of readFileSync(path, "utf8").split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith("#")) continue
    const match = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line)
    if (!match) continue
    const [, key, rawValue] = match
    if (process.env[key] != null) continue
    process.env[key] = rawValue.replace(/^["']|["']$/g, "")
  }
}

function firstString(record, keys = []) {
  for (const key of keys) {
    const value = record[key]
    if (value == null || value === "") continue
    return String(value)
  }
  return null
}

function firstNumber(record, keys = []) {
  for (const key of keys) {
    const value = record[key]
    if (value == null || value === "") continue
    const number = Number(value)
    if (Number.isFinite(number)) return number
  }
  return null
}

function normalizeExternalDate(value) {
  if (value == null || value === "") return null
  const stringValue = String(value)
  const numeric = typeof value === "number" ? value : /^\d+$/.test(stringValue) ? Number(stringValue) : null
  const date = numeric == null ? new Date(stringValue) : new Date(numeric)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

function firstDate(record, keys = []) {
  for (const key of keys) {
    const value = normalizeExternalDate(record[key])
    if (value) return value
  }
  return null
}

function hashPayload(record) {
  return createHash("sha256").update(JSON.stringify(record)).digest("hex")
}

function metadataArray(row, key) {
  const metadata = row.metadata && typeof row.metadata === "object" ? row.metadata : {}
  return Array.isArray(metadata[key]) ? metadata[key] : []
}

function toExternalRecord(row, record, syncedAt, runId) {
  const externalId = record.id == null ? null : String(record.id)
  if (!externalId) return null

  const displayName = firstString(record, metadataArray(row, "displayNameFields"))

  return {
    source_system: SOURCE_SYSTEM,
    object_api_key: row.object_api_key,
    external_id: externalId,
    normalized_name: displayName ? normalizeCrmName(displayName) : null,
    display_name: displayName,
    owner_name: firstString(record, metadataArray(row, "ownerFields")),
    status: firstString(record, metadataArray(row, "statusFields")),
    amount: firstNumber(record, metadataArray(row, "amountFields")),
    occurred_at: firstDate(record, metadataArray(row, "occurredAtFields")),
    payload: record,
    payload_hash: hashPayload(record),
    synced_at: syncedAt,
    last_seen_run_id: runId,
    is_stale: false,
    stale_at: null,
  }
}

function buildQuery(row, orderBy, pageSize, offset) {
  const fields = row.fields.join(",")
  const whereClause = row.where_clause?.trim()
  const whereSql = whereClause ? ` WHERE ${whereClause}` : ""
  return `SELECT ${fields} FROM ${row.object_api_key}${whereSql} ORDER BY ${orderBy} LIMIT ${offset},${pageSize}`
}

async function createRun(sb, objectApiKey, transportName) {
  const now = new Date().toISOString()
  const { data, error } = await sb
    .from("external_crm_sync_runs")
    .insert({
      source_system: SOURCE_SYSTEM,
      object_api_key: objectApiKey,
      trigger: "manual",
      status: "running",
      started_at: now,
      metadata: { via: "eeocrm-personal-mcp", transport: transportName },
    })
    .select("id")
    .single()

  if (error) throw error
  return data.id
}

async function finishRun(sb, id, patch) {
  const { error } = await sb
    .from("external_crm_sync_runs")
    .update({
      status: patch.status,
      finished_at: new Date().toISOString(),
      rows_scanned: patch.rowsScanned ?? null,
      rows_upserted: patch.rowsUpserted ?? null,
      cursor_value: patch.cursorValue ?? null,
      error: patch.error ?? null,
      metadata: patch.metadata ?? {},
    })
    .eq("id", id)

  if (error) throw error
}

async function upsertRows(sb, rows) {
  let count = 0
  for (let start = 0; start < rows.length; start += 100) {
    const chunk = rows.slice(start, start + 100)
    const { error } = await sb
      .from("external_crm_records")
      .upsert(chunk, { onConflict: "source_system,object_api_key,external_id" })

    if (error) throw error
    count += chunk.length
  }
  return count
}

async function main() {
  loadDotEnvLocal()

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const supabaseKey = process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!supabaseUrl || !supabaseKey) {
    throw new Error("Missing NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY/SUPABASE_SERVICE_ROLE_KEY")
  }

  const root = process.env.EEOCRM_MCP_ROOT ??
    MCP_ROOT_CANDIDATES.find(candidate => existsSync(resolve(candidate, "package.json"))) ?? MCP_ROOT_CANDIDATES[0]
  const endpoint = new URL(process.env.EEOCRM_MCP_URL ?? process.env.EEOCRM_MCP_SSE_URL ??
    `http://127.0.0.1:${readMcpPort(root) ?? 3001}/sse`)
  const streamable = /\/mcp\/?$/.test(endpoint.pathname)
  const transportName = streamable ? "streamable-http" : "sse"
  const mcpRequire = createRequire(resolve(root, "package.json"))
  const { Client } = await import(pathToFileURL(mcpRequire.resolve("@modelcontextprotocol/sdk/client/index.js")))
  const moduleName = streamable ? "streamableHttp" : "sse"
  const transports = await import(pathToFileURL(mcpRequire.resolve(`@modelcontextprotocol/sdk/client/${moduleName}.js`)))
  const Transport = streamable ? transports.StreamableHTTPClientTransport : transports.SSEClientTransport

  const sb = createClient(supabaseUrl, supabaseKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const client = new Client({ name: "classin-neo-mcp-sync", version: "1.0.0" }, { capabilities: {} })
  const transport = new Transport(endpoint)
  await client.connect(transport)

  try {
    const who = parseMcpToolPayload(await client.callTool({ name: "crm_whoami", arguments: {} }))
    if (!who?.loggedIn) throw new Error("NEO MCP login required")
    console.log(`[mcp] connected (${transportName})`)

    const { data: catalog, error: catalogError } = await sb
      .from("crm_xiaoshouyi_query_catalog")
      .select("object_api_key, fields, where_clause, order_by, page_size, max_pages, sync_priority, metadata")
      .eq("source_system", SOURCE_SYSTEM)
      .eq("is_default_enabled", true)
      .order("sync_priority", { ascending: true })
      .order("object_api_key", { ascending: true })

    if (catalogError) throw catalogError

    const results = []
    for (const row of catalog ?? []) {
      const pageSize = Number(row.page_size ?? 100)
      const maxPages = Number(row.max_pages ?? 20)
      // 증분이면 최근 변경분만 읽고 stale 표시를 건너뛴다 — 운영 크론과 같은 규칙(lib/external-crm/incremental-window.ts).
      let plan = { mode: "full" }
      const incremental = readIncrementalConfig(row.metadata)
      if (incremental) {
        const { data: recentRuns, error: runsError } = await sb
          .from("external_crm_sync_runs")
          .select("started_at, status, cursor_value, metadata")
          .eq("source_system", SOURCE_SYSTEM)
          .eq("object_api_key", row.object_api_key)
          .order("started_at", { ascending: false })
          .limit(50)
        if (runsError) throw runsError
        plan = planIncrementalSync(incremental, recentRuns ?? [], new Date())
      }
      const queryRow = { ...row, where_clause: withIncrementalWhere(row.where_clause, plan) }
      const orderBy = resolveXiaoshouyiOrderBy(row.fields, row.order_by)
      const runId = await createRun(sb, row.object_api_key, transportName)
      const syncedAt = new Date().toISOString()

      let rowsScanned = 0
      let rowsUpserted = 0
      let pagesScanned = 0
      let nextOffset = 0
      let truncated = false

      try {
        for (let page = 0; page < maxPages; page += 1) {
          const offset = page * pageSize
          const soql = buildQuery(queryRow, orderBy, pageSize, offset)
          const response = await client.callTool({ name: "crm_soql_query", arguments: { soql } })
          const records = parseMcpQueryRecords(response, row.object_api_key)
          pagesScanned += 1
          rowsScanned += records.length
          nextOffset = offset + records.length

          const rows = records.map((record) => toExternalRecord(row, record, syncedAt, runId)).filter(Boolean)
          rowsUpserted += await upsertRows(sb, rows)

          if (records.length < pageSize) {
            truncated = false
            break
          }
          truncated = page === maxPages - 1
        }

        let staleMarked = null
        if (!truncated && plan.mode === "full") {
          const { count, error: staleError } = await sb
            .from("external_crm_records")
            .update({ is_stale: true, stale_at: syncedAt }, { count: "exact" })
            .eq("source_system", SOURCE_SYSTEM)
            .eq("object_api_key", row.object_api_key)
            .or(`last_seen_run_id.is.null,last_seen_run_id.neq.${runId}`)
            .eq("is_stale", false)

          if (staleError) throw staleError
          staleMarked = count
        }

        await finishRun(sb, runId, {
          status: "success",
          rowsScanned,
          rowsUpserted,
          cursorValue: truncated ? `offset:${nextOffset}` : "complete",
          metadata: {
            via: "eeocrm-personal-mcp",
            pageSize,
            maxPages,
            pagesScanned,
            truncated,
            staleMarked,
            orderBy,
            whereClause: queryRow.where_clause ?? null,
            mode: plan.mode,
            ...(plan.mode === "incremental" ? { sinceMs: plan.sinceMs } : {}),
          },
        })

        const result = {
          objectApiKey: row.object_api_key,
          status: "success",
          rowsScanned,
          rowsUpserted,
          pagesScanned,
          truncated,
          staleMarked,
          mode: plan.mode,
        }
        results.push(result)
        console.log(`[sync] ${row.object_api_key}: ${JSON.stringify(result)}`)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        await finishRun(sb, runId, {
          status: "failed",
          rowsScanned,
          rowsUpserted,
          error: message,
          metadata: { via: "eeocrm-personal-mcp", pageSize, maxPages, pagesScanned },
        })
        const result = { objectApiKey: row.object_api_key, status: "failed", error: message }
        results.push(result)
        console.error(`[sync] ${row.object_api_key}: ${message}`)
      }
    }

    const failed = results.filter((result) => result.status !== "success")
    console.log(JSON.stringify({ ok: failed.length === 0, results }, null, 2))
    if (failed.length > 0) process.exitCode = 1
  } finally {
    await client.close()
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack : error)
  process.exit(1)
})
