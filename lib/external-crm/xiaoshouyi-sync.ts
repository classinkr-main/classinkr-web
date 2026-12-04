import "server-only"
import {
  planIncrementalSync,
  readIncrementalConfig,
  withIncrementalWhere,
  type IncrementalConfig,
  type IncrementalPlan,
  type SyncRunLike,
} from "@/lib/external-crm/incremental-window"
import {
  fetchXiaoshouyi,
  getAccessToken,
  getXiaoshouyiConfig,
  readEnv,
  type XiaoshouyiConfig,
} from "@/lib/external-crm/xiaoshouyi-request"


import { createHash } from "crypto"

import { normalizeCrmName } from "@/lib/crm-source-linking"
import { resolveXiaoshouyiOrderBy } from "@/lib/external-crm/sync-query"
import { parseXiaoshouyiQueryRecords } from "@/lib/external-crm/query-response"
import { createSupabaseAdminClient } from "@/lib/supabase/admin"

type ExternalCrmSyncTrigger = "manual" | "cron" | "import"

interface XiaoshouyiObjectConfig {
  objectApiKey: string
  fields: string[]
  displayNameFields: string[]
  orderBy?: string
  whereClause?: string | null
  /** 증분 동기화 설정(catalog metadata.incremental) — lib/external-crm/incremental-window.ts */
  incremental?: IncrementalConfig | null
  ownerFields?: string[]
  statusFields?: string[]
  amountFields?: string[]
  occurredAtFields?: string[]
  pageSize?: number
  maxPages?: number
  syncPriority?: number
  catalogSource?: "database" | "runtime"
}


interface ExternalRecordRow {
  source_system: "xiaoshouyi"
  object_api_key: string
  external_id: string
  normalized_name: string | null
  display_name: string | null
  owner_name: string | null
  status: string | null
  amount: number | null
  occurred_at: string | null
  payload: Record<string, unknown>
  payload_hash: string
  synced_at: string
  last_seen_run_id: string
  is_stale: boolean
  stale_at: null
}

interface XiaoshouyiQueryCatalogRow {
  object_api_key: string
  fields: string[]
  where_clause: string | null
  order_by: string
  page_size: number
  max_pages: number
  sync_priority: number
  metadata: Record<string, unknown> | null
}

export interface ExternalCrmSyncObjectResult {
  objectApiKey: string
  status: "success" | "failed" | "skipped"
  rowsScanned: number
  rowsUpserted: number
  rowsUnchanged?: number
  pagesScanned?: number
  staleMarked?: number
  truncated?: boolean
  cursorValue?: string
  error?: string
}

export interface ExternalCrmSyncResult {
  ok: boolean
  cached?: boolean
  locked?: boolean
  skipped?: boolean
  complete?: boolean
  objects: ExternalCrmSyncObjectResult[]
  error?: string
  lastSyncedAt?: string
}

export interface ExternalCrmSyncPreflightObject {
  objectApiKey: string
  fields: string[]
  orderBy: string
  whereClause?: string | null
  pageSize?: number
  maxPages?: number
  syncPriority?: number
  catalogSource?: "database" | "runtime"
}

export interface ExternalCrmSyncPreflight {
  configured: boolean
  hasBaseUrl: boolean
  hasAccessToken: boolean
  hasServiceCredentials: boolean
  authMode: "access_token" | "service_oauth" | "compass_readonly" | "missing"
  missingEnvGroups: string[]
  pageSize: number
  maxPages: number
  objects: ExternalCrmSyncPreflightObject[]
}

export interface ExternalCrmSyncSchemaCheck {
  key: string
  label: string
  ok: boolean
  detail: string
  action?: string
}

export interface ExternalCrmSyncSchemaReadiness {
  ok: boolean
  checks: ExternalCrmSyncSchemaCheck[]
  error?: string
}

const DEFAULT_SYNC_PAGE_SIZE = 100
const DEFAULT_SYNC_MAX_PAGES = 20
const MAX_SYNC_PAGE_SIZE = 100
// 잠금(진행 중 런) 판정 — 2026-11-23.
//
// 예전엔 "running" 행이면 무엇이든 30분 동안 잠금으로 봤고, 코디네이터 heartbeat 는 객체 하나가 끝날 때만 찍었다.
// 그런데 동기화 라우트에 maxDuration 이 없어 함수 상한(300초)에 걸려 끊기면 잠금 행이 "running" 으로 남는다 —
// 그 뒤 30분 동안 수동 버튼(force 포함 — 잠금 확인이 force 확인보다 먼저다)과 크론이 전부 200 `locked`(성공처럼 보임)로
// 아무것도 하지 않았고, 다음 시도도 같은 지점에서 또 끊기면 영영 끝나지 않았다.
// 이제:
//  * 체인은 시간 예산(XIAOSHOUYI_SYNC_TIME_BUDGET_MS, 기본 240초) 안에서 페이지·객체를 멈추고 잠금을 스스로 닫는다.
//  * heartbeat 를 페이지마다 찍는다. 라우트 상한(maxDuration 300초)보다 오래 heartbeat 가 없는 이 서버의 런은 죽은 런이다 —
//    SERVER_RUN_STALE_MS(6분) 뒤에 잠금에서 빼고 실패로 닫는다.
//  * 로컬 MCP 스크립트(scripts/sync-neo-via-mcp.mjs — metadata.via, heartbeat 없음)가 만든 런은 예전처럼 30분 동안 잠금으로 본다.
const ACTIVE_SYNC_STALE_MS = 30 * 60_000
export const SERVER_RUN_STALE_MS = 6 * 60_000
export const DEFAULT_SYNC_TIME_BUDGET_MS = 240_000
const SYNC_LOCK_OBJECT_KEY = "__sync_lock__"
const TIME_BUDGET_ERROR = "time-budget"

const DEFAULT_OBJECTS: XiaoshouyiObjectConfig[] = [
  {
    objectApiKey: "account",
    fields: ["id", "accountName", "ownerId", "entityType", "phone", "createdAt", "updatedAt"],
    displayNameFields: ["accountName", "name"],
    ownerFields: ["ownerName", "ownerId-label", "ownerId"],
    statusFields: ["status", "entityType-label", "entityType"],
    occurredAtFields: ["updatedAt", "createdAt"],
  },
  {
    objectApiKey: "contact",
    fields: ["id", "contactName", "mobile", "accountId", "ownerId", "createdAt", "updatedAt"],
    displayNameFields: ["contactName", "name"],
    ownerFields: ["ownerName", "ownerId-label", "ownerId"],
    occurredAtFields: ["updatedAt", "createdAt"],
  },
  {
    objectApiKey: "opportunity",
    fields: ["id", "opportunityName", "money", "ownerId", "accountId", "saleStageId", "closeDate", "createdAt", "updatedAt"],
    displayNameFields: ["opportunityName", "name"],
    ownerFields: ["ownerName", "ownerId-label", "ownerId"],
    statusFields: ["saleStageId-label", "saleStageId", "status"],
    amountFields: ["money", "amount"],
    // 오더(opportunity)의 occurred_at은 "들어온 시점"(createdAt) 기준으로 본다.
    // closeDate는 예상 마감일이라 미래·null이 흔해, 그걸 쓰면 최근 생성된 오더가 기간 밖으로
    // 빠져 "최근 오더"에서 사라진다. (매출/수금은 GetDate/ActualTime 등 확정 발생일을 쓰는 것과 다른 이유)
    occurredAtFields: ["createdAt", "updatedAt", "closeDate"],
  },
  {
    objectApiKey: "ShroffAccount__c",
    fields: [
      "id",
      "name",
      "uid__c",
      "schoolName__c",
      "Account__c",
      "expireTime__c",
      "DateBack__c",
      "ContractStartDate__c",
      "ContractEndDate__c",
      "service_version__c",
      "select_version__c",
      "Version__c",
      "currency__c",
      "currencyShow__c",
      "CurrencyAmount__c",
      "PersonHourMargin__c",
      "PriceType__c",
      "serviceState__c",
      "ServiceStatus__c",
      "LastClassDate__c",
      "createdAt",
      "updatedAt",
    ],
    displayNameFields: ["schoolName__c", "name", "uid__c"],
    statusFields: ["ServiceStatus__c", "serviceState__c"],
    amountFields: ["CurrencyAmount__c", "currencyShow__c", "currency__c"],
    occurredAtFields: ["expireTime__c", "DateBack__c", "ContractEndDate__c", "LastClassDate__c", "updatedAt", "createdAt"],
  },
  {
    objectApiKey: "Collection__c",
    fields: [
      "id",
      "name",
      "ownerId",
      "Amount__c",
      "ActualTime__c",
      "CollectionDate__c",
      "approvalStatus",
      "Contract__c",
      "orderAccountId__c",
      "createdAt",
      "updatedAt",
    ],
    displayNameFields: ["name"],
    ownerFields: ["ownerName", "ownerId-label", "ownerId"],
    statusFields: ["approvalStatus-label", "approvalStatus"],
    amountFields: ["Amount__c"],
    occurredAtFields: ["ActualTime__c", "CollectionDate__c", "updatedAt", "createdAt"],
  },
  {
    objectApiKey: "SalesPerformance__c",
    fields: [
      "id",
      "name",
      "amount_Collected__c",
      "GetDate__c",
      "type__c",
      "product_famliy__c",
      "new_or_addon__c",
      "Account__c",
      "ShroffAccount__c",
      "IsCheckedOver__c",
      "AccountGet__c",
      "ownerId",
      "createdAt",
      "updatedAt",
    ],
    displayNameFields: ["name", "Account__c-label", "ShroffAccount__c-label"],
    ownerFields: ["ownerName", "ownerId-label", "ownerId"],
    statusFields: ["type__c-label", "type__c", "new_or_addon__c-label", "new_or_addon__c"],
    amountFields: ["amount_Collected__c"],
    occurredAtFields: ["GetDate__c", "updatedAt", "createdAt"],
  },
  {
    objectApiKey: "CollectionPlan__c",
    fields: [
      "id",
      "name",
      "EstimatedTime__c",
      "collectStatus__c",
      "Amount__c",
      "accountId",
      "ownerId",
      "createdAt",
      "updatedAt",
    ],
    displayNameFields: ["name", "accountId-label"],
    ownerFields: ["ownerName", "ownerId-label", "ownerId"],
    statusFields: ["collectStatus__c-label", "collectStatus__c"],
    amountFields: ["Amount__c"],
    occurredAtFields: ["EstimatedTime__c", "updatedAt", "createdAt"],
  },
  {
    objectApiKey: "FinancialInformation__c",
    fields: [
      "id",
      "ShroffAccInfor__c",
      "currency__c",
      "AmountReal__c",
      "GetDate__c",
      "orderType__c",
      "PaymentType__c",
      "orderId__c",
      "ServiceVersion__c",
      "newType__c",
      "refunded__c",
      "createdAt",
      "updatedAt",
    ],
    displayNameFields: ["ShroffAccInfor__c-label", "orderId__c"],
    statusFields: ["orderType__c-label", "orderType__c", "PaymentType__c-label", "PaymentType__c"],
    amountFields: ["AmountReal__c", "currency__c"],
    occurredAtFields: ["GetDate__c", "updatedAt", "createdAt"],
  },
  {
    objectApiKey: "ResourceInformation__c",
    fields: [
      "id",
      "ShroffAccount__c",
      "ChangeType__c",
      "ChangeCause__c",
      "ChangeDetail__c",
      "ChangeNumber__c",
      "ChangeTime__c",
      "Margin__c",
      "ServiceType__c",
      "Amount__c",
      "createdAt",
      "updatedAt",
    ],
    displayNameFields: ["ShroffAccount__c-label", "ChangeDetail__c"],
    statusFields: ["ChangeType__c-label", "ChangeType__c", "ServiceType__c-label", "ServiceType__c"],
    amountFields: ["Amount__c", "ChangeNumber__c"],
    occurredAtFields: ["ChangeTime__c", "updatedAt", "createdAt"],
  },
]


function getSelectedObjects() {
  const selected = getSelectedObjectKeys()

  if (!selected?.length) return DEFAULT_OBJECTS

  return selected.map((objectApiKey) => {
    return getKnownObjectConfig(objectApiKey) ?? getGenericObjectConfig(objectApiKey)
  })
}

function getSelectedObjectKeys() {
  return readEnv("XIAOSHOUYI_SYNC_OBJECTS")
    ?.split(",")
    .map((item) => item.trim())
    .filter(Boolean)
}

function getKnownObjectConfig(objectApiKey: string) {
  return DEFAULT_OBJECTS.find((item) => item.objectApiKey === objectApiKey) ?? null
}

function getGenericObjectConfig(objectApiKey: string): XiaoshouyiObjectConfig {
  return {
    objectApiKey,
    fields: ["id", "name", "createdAt", "updatedAt"],
    displayNameFields: ["name"],
    occurredAtFields: ["updatedAt", "createdAt"],
    catalogSource: "runtime",
  }
}

function getSyncPageSize() {
  const parsed = Number(readEnv("XIAOSHOUYI_SYNC_PAGE_SIZE") ?? readEnv("XIAOSHOUYI_SYNC_LIMIT"))
  if (!Number.isFinite(parsed)) return DEFAULT_SYNC_PAGE_SIZE
  return Math.min(MAX_SYNC_PAGE_SIZE, Math.max(1, Math.floor(parsed)))
}

/** 체인 전체 시간 예산(ms) — 라우트 maxDuration(300초) 안에서 응답·스냅샷 재계산 여유를 남긴다. */
export function getSyncTimeBudgetMs() {
  const parsed = Number(readEnv("XIAOSHOUYI_SYNC_TIME_BUDGET_MS"))
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_SYNC_TIME_BUDGET_MS
  return Math.min(270_000, Math.max(10_000, Math.floor(parsed)))
}

function getSyncMaxPages() {
  const parsed = Number(readEnv("XIAOSHOUYI_SYNC_MAX_PAGES"))
  if (!Number.isFinite(parsed)) return DEFAULT_SYNC_MAX_PAGES
  return Math.min(200, Math.max(1, Math.floor(parsed)))
}

function getMetadataStringArray(metadata: Record<string, unknown>, key: string, fallback: string[] = []) {
  const value = metadata[key]
  if (!Array.isArray(value)) return fallback
  const items = value
    .map((item) => (typeof item === "string" ? item.trim() : ""))
    .filter(Boolean)
  return items.length > 0 ? items : fallback
}

function toCatalogObjectConfig(row: XiaoshouyiQueryCatalogRow): XiaoshouyiObjectConfig {
  const known = getKnownObjectConfig(row.object_api_key)
  const metadata = row.metadata ?? {}
  return {
    objectApiKey: row.object_api_key,
    fields: row.fields.length > 0 ? row.fields : known?.fields ?? ["id", "name", "createdAt", "updatedAt"],
    displayNameFields: getMetadataStringArray(metadata, "displayNameFields", known?.displayNameFields ?? ["name"]),
    orderBy: row.order_by,
    whereClause: row.where_clause,
    incremental: readIncrementalConfig(metadata),
    ownerFields: getMetadataStringArray(metadata, "ownerFields", known?.ownerFields ?? []),
    statusFields: getMetadataStringArray(metadata, "statusFields", known?.statusFields ?? []),
    amountFields: getMetadataStringArray(metadata, "amountFields", known?.amountFields ?? []),
    occurredAtFields: getMetadataStringArray(metadata, "occurredAtFields", known?.occurredAtFields ?? ["updatedAt", "createdAt"]),
    pageSize: Math.min(MAX_SYNC_PAGE_SIZE, Math.max(1, Math.floor(Number(row.page_size) || DEFAULT_SYNC_PAGE_SIZE))),
    maxPages: Math.min(200, Math.max(1, Math.floor(Number(row.max_pages) || DEFAULT_SYNC_MAX_PAGES))),
    syncPriority: Math.max(1, Math.floor(Number(row.sync_priority) || 100)),
    catalogSource: "database",
  }
}

async function getRuntimeSelectedObjects(): Promise<XiaoshouyiObjectConfig[]> {
  const selected = getSelectedObjectKeys()
  const sb = createSupabaseAdminClient()
  const query = sb
    .from("crm_xiaoshouyi_query_catalog")
    .select("object_api_key, fields, where_clause, order_by, page_size, max_pages, sync_priority, metadata")
    .eq("is_default_enabled", true)
    .order("sync_priority", { ascending: true })
    .limit(50)

  const result = selected?.length ? await query.in("object_api_key", selected) : await query

  if (result.error || !result.data?.length) {
    return getSelectedObjects().map((object, index) => ({
      ...object,
      pageSize: getSyncPageSize(),
      maxPages: getSyncMaxPages(),
      syncPriority: (index + 1) * 10,
      catalogSource: "runtime",
    }))
  }

  const catalogObjects = (result.data as unknown as XiaoshouyiQueryCatalogRow[]).map(toCatalogObjectConfig)
  if (!selected?.length) return catalogObjects

  const found = new Set(catalogObjects.map((object) => object.objectApiKey))
  const missing = selected
    .filter((objectApiKey) => !found.has(objectApiKey))
    .map((objectApiKey, index) => ({
      ...(getKnownObjectConfig(objectApiKey) ?? getGenericObjectConfig(objectApiKey)),
      pageSize: getSyncPageSize(),
      maxPages: getSyncMaxPages(),
      syncPriority: 1000 + index,
      catalogSource: "runtime" as const,
    }))

  return [...catalogObjects, ...missing]
}

export function getXiaoshouyiSyncPreflight(): ExternalCrmSyncPreflight {
  const bridge = Boolean(readEnv("HOME_NEO_SNAPSHOT_SECRET"))
  const hasBaseUrl = bridge || Boolean(
    readEnv("XIAOSHOUYI_BASE_URL") ??
      readEnv("XIAOSHOUYI_API_BASE_URL") ??
      readEnv("XIAOSHOUYI_API_URL") ??
      readEnv("COMPANY_CRM_API_URL") ??
      readEnv("CRM_API_URL")
  )
  const hasAccessToken = Boolean(readEnv("XIAOSHOUYI_ACCESS_TOKEN") ?? readEnv("XIAOSHOUYI_SERVICE_ACCESS_TOKEN"))
  const hasServiceCredentials = Boolean(
    readEnv("XIAOSHOUYI_CLIENT_ID") &&
      readEnv("XIAOSHOUYI_CLIENT_SECRET") &&
      (readEnv("XIAOSHOUYI_USERNAME") || readEnv("XIAOSHOUYI_SERVICE_USERNAME")) &&
      (readEnv("XIAOSHOUYI_PASSWORD") || readEnv("XIAOSHOUYI_SERVICE_PASSWORD"))
  )
  const missingEnvGroups: string[] = []
  if (!hasBaseUrl) missingEnvGroups.push("XIAOSHOUYI_BASE_URL")
  if (!bridge && !hasAccessToken && !hasServiceCredentials) {
    missingEnvGroups.push("XIAOSHOUYI_ACCESS_TOKEN 또는 service OAuth credentials")
  }

  const pageSize = getSyncPageSize()
  const maxPages = getSyncMaxPages()
  const objects = getSelectedObjects().map((object) => ({
    objectApiKey: object.objectApiKey,
    fields: object.fields,
    orderBy: resolveXiaoshouyiOrderBy(object.fields, object.orderBy),
  }))

  return {
    configured: bridge || hasBaseUrl && (hasAccessToken || hasServiceCredentials),
    hasBaseUrl,
    hasAccessToken,
    hasServiceCredentials,
    authMode: bridge ? "compass_readonly" : hasAccessToken ? "access_token" : hasServiceCredentials ? "service_oauth" : "missing",
    missingEnvGroups,
    pageSize,
    maxPages,
    objects,
  }
}

export async function getXiaoshouyiSyncRuntimePreflight(): Promise<ExternalCrmSyncPreflight> {
  const base = getXiaoshouyiSyncPreflight()
  const objects = await getRuntimeSelectedObjects()

  return {
    ...base,
    objects: objects.map((object) => ({
      objectApiKey: object.objectApiKey,
      fields: object.fields,
      orderBy: resolveXiaoshouyiOrderBy(object.fields, object.orderBy),
      whereClause: object.whereClause ?? null,
      pageSize: object.pageSize ?? base.pageSize,
      maxPages: object.maxPages ?? base.maxPages,
      syncPriority: object.syncPriority,
      catalogSource: object.catalogSource ?? "runtime",
    })),
  }
}

function formatSupabaseError(error: { code?: string; details?: string; hint?: string; message?: string } | null) {
  if (!error) return "unknown database error"
  const parts = [error.message, error.details, error.hint, error.code]
    .map((part) => part?.trim())
    .filter((part): part is string => Boolean(part))
  return parts.join(" · ") || "unknown database error"
}

async function checkSyncSchemaShape(
  key: string,
  label: string,
  promise: PromiseLike<{ data: unknown; error: { message: string } | null }>,
  okDetail: string,
  action: string
): Promise<ExternalCrmSyncSchemaCheck> {
  const { error } = await promise
  if (error) {
    return {
      key,
      label,
      ok: false,
      detail: formatSupabaseError(error),
      action,
    }
  }

  return {
    key,
    label,
    ok: true,
    detail: okDetail,
  }
}

export async function getXiaoshouyiSyncSchemaReadiness(): Promise<ExternalCrmSyncSchemaReadiness> {
  const sb = createSupabaseAdminClient()
  const checks = await Promise.all([
    checkSyncSchemaShape(
      "external_crm_sync_runs",
      "외부 CRM sync run schema",
      sb
        .from("external_crm_sync_runs")
        .select(
          [
            "id",
            "source_system",
            "object_api_key",
            "status",
            "trigger",
            "started_at",
            "finished_at",
            "rows_scanned",
            "rows_upserted",
            "cursor_value",
            "error",
            "metadata",
            "created_at",
            "updated_at",
          ].join(", ")
        )
        .limit(1),
      "sync run runtime column contract 확인",
      "Supabase 운영 DB에 supabase/migrations/20260610_external_crm_snapshots.sql 적용"
    ),
    checkSyncSchemaShape(
      "external_crm_records",
      "외부 CRM snapshot schema",
      sb
        .from("external_crm_records")
        .select(
          [
            "id",
            "source_system",
            "object_api_key",
            "external_id",
            "normalized_name",
            "display_name",
            "owner_name",
            "status",
            "amount",
            "occurred_at",
            "payload",
            "payload_hash",
            "synced_at",
            "last_seen_run_id",
            "is_stale",
            "stale_at",
            "created_at",
            "updated_at",
          ].join(", ")
        )
        .limit(1),
      "snapshot runtime/stale tracking column contract 확인",
      "Supabase 운영 DB에 supabase/migrations/20260610_external_crm_snapshots.sql 이후 supabase/migrations/20260610_external_crm_stale_tracking.sql 적용"
    ),
  ])
  const failed = checks.filter((check) => !check.ok)

  return {
    ok: failed.length === 0,
    checks,
    error: failed.length > 0 ? failed.map((check) => `${check.label}: ${check.detail}`).join("; ") : undefined,
  }
}

function firstString(record: Record<string, unknown>, keys: string[] = []) {
  for (const key of keys) {
    const value = record[key]
    if (value == null || value === "") continue
    return String(value)
  }
  return null
}

function firstNumber(record: Record<string, unknown>, keys: string[] = []) {
  for (const key of keys) {
    const value = record[key]
    if (value == null || value === "") continue
    const number = Number(value)
    if (Number.isFinite(number)) return number
  }
  return null
}

function normalizeExternalDate(value: unknown): string | null {
  if (value == null || value === "") return null
  const numeric = typeof value === "number" ? value : /^\d+$/.test(String(value)) ? Number(value) : null
  const date = numeric == null ? new Date(String(value)) : new Date(numeric)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

function firstDate(record: Record<string, unknown>, keys: string[] = []) {
  for (const key of keys) {
    const value = normalizeExternalDate(record[key])
    if (value) return value
  }
  return null
}

function hashPayload(record: Record<string, unknown>) {
  return createHash("sha256").update(JSON.stringify(record)).digest("hex")
}


type SnapshotSource = { kind: "compass"; secret: string } | { kind: "direct"; config: XiaoshouyiConfig; token: string }

async function snapshotSource(bridge: string | null, config: XiaoshouyiConfig | null): Promise<SnapshotSource | null> {
  if (bridge) return { kind: "compass", secret: bridge }
  if (!config) return null
  const token = await getAccessToken(config)
  return token ? { kind: "direct", config, token } : null
}

/** Same read path as the scheduled sync. No mirror changes or NEO writes. */
export async function checkNeoSnapshotConnection() {
  const source = await snapshotSource(readEnv("HOME_NEO_SNAPSHOT_SECRET"), getXiaoshouyiConfig())
  if (!source) throw new Error("NEO snapshot source unavailable")
  const objects = await getRuntimeSelectedObjects()
  const object = objects.find(o => o.objectApiKey === "account") ?? objects[0]
  if (!object) throw new Error("NEO snapshot catalog is empty")
  const records = await queryXiaoshouyiRecords(source, object, 1, 0)
  return { source: source.kind, object: object.objectApiKey, rows: records.length }
}

async function queryXiaoshouyiRecords(
  source: SnapshotSource,
  object: XiaoshouyiObjectConfig,
  pageSize: number,
  offset: number,
  since?: number
) {
  const orderBy = resolveXiaoshouyiOrderBy(object.fields, object.orderBy)
  const whereClause = object.whereClause?.trim()
  const whereSql = whereClause ? ` WHERE ${whereClause}` : ""
  const query = `SELECT ${object.fields.join(",")} FROM ${object.objectApiKey}${whereSql} ORDER BY ${orderBy} LIMIT ${offset},${pageSize}`
  if (source.kind === "compass") {
    const response = await fetch("https://mkt.classin.co.kr/api/webhook/home-neo-snapshot", {
      method: "POST", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(45_000),
      headers: { Authorization: `Bearer ${source.secret}`, "Content-Type": "application/json" },
      body: JSON.stringify({ object: object.objectApiKey, limit: pageSize, offset, since,
        digest: createHash("sha256").update(query).digest("hex") }),
    })
    if (!response.ok) throw new Error(`Compass NEO snapshot ${object.objectApiKey}: HTTP ${response.status}`)
    return parseXiaoshouyiQueryRecords(await response.json(), object.objectApiKey)
  }
  const { config, token } = source
  const url = new URL(`${config.baseUrl}/rest/data/v2/query`)
  url.searchParams.set("q", query)

  const response = await fetchXiaoshouyi(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
  })

  if (!response.ok) {
    const body = await response.text().catch(() => "")
    throw new Error(`Xiaoshouyi query failed (${object.objectApiKey}): ${response.status} ${body.slice(0, 200)}`)
  }

  return parseXiaoshouyiQueryRecords(await response.json(), object.objectApiKey)
}

function toExternalRecord(
  object: XiaoshouyiObjectConfig,
  record: Record<string, unknown>,
  syncedAt: string,
  runId: string
): ExternalRecordRow | null {
  const externalId = record.id == null ? null : String(record.id)
  if (!externalId) return null

  const displayName = firstString(record, object.displayNameFields)

  return {
    source_system: "xiaoshouyi",
    object_api_key: object.objectApiKey,
    external_id: externalId,
    normalized_name: displayName ? normalizeCrmName(displayName) : null,
    display_name: displayName,
    owner_name: firstString(record, object.ownerFields),
    status: firstString(record, object.statusFields),
    amount: firstNumber(record, object.amountFields),
    occurred_at: firstDate(record, object.occurredAtFields),
    payload: record,
    payload_hash: hashPayload(record),
    synced_at: syncedAt,
    last_seen_run_id: runId,
    is_stale: false,
    stale_at: null,
  }
}

async function createRun(
  objectApiKey: string,
  trigger: ExternalCrmSyncTrigger,
  status: "running" | "skipped" = "running",
  error?: string
): Promise<string | null> {
  const sb = createSupabaseAdminClient()
  const now = new Date().toISOString()
  const { data, error: insertError } = await sb
    .from("external_crm_sync_runs")
    .insert({
      source_system: "xiaoshouyi",
      object_api_key: objectApiKey,
      trigger,
      status,
      started_at: now,
      finished_at: status === "skipped" ? now : null,
      error: error ?? null,
    })
    .select("id")
    .single()

  if (insertError?.code === "23505" && objectApiKey === SYNC_LOCK_OBJECT_KEY && status === "running") {
    return null
  }
  if (insertError) throw insertError
  return data.id as string
}

async function finishRun(
  id: string,
  patch: {
    status: "success" | "failed" | "skipped"
    rowsScanned?: number
    rowsUpserted?: number
    cursorValue?: string
    error?: string
    metadata?: Record<string, unknown>
  }
) {
  const sb = createSupabaseAdminClient()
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

async function heartbeatRun(id: string, completedObjects: number, currentObject?: string) {
  const sb = createSupabaseAdminClient()
  const { error } = await sb
    .from("external_crm_sync_runs")
    .update({
      metadata: { heartbeatAt: new Date().toISOString(), completedObjects, ...(currentObject ? { currentObject } : {}) },
    })
    .eq("id", id)
    .eq("status", "running")

  if (error) throw error
}

/** 로컬 MCP 스크립트(scripts/sync-neo-via-mcp.mjs)가 만든 런인가 — heartbeat 를 찍지 않아 긴 창(30분)으로 본다. */
export function isForeignSyncRun(metadata: unknown): boolean {
  return Boolean(metadata && typeof metadata === "object" && typeof (metadata as Record<string, unknown>).via === "string")
}

/**
 * "running" 행 하나가 아직 살아 있는 동기화인가. 이 서버의 런(코디네이터·객체)은 heartbeat 가 SERVER_RUN_STALE_MS 안에
 * 있어야 살아 있다. 외부 스크립트 런은 ACTIVE_SYNC_STALE_MS(30분).
 */
export function isLiveSyncRun(row: { updated_at?: unknown; metadata?: unknown }, nowMs: number): boolean {
  const updatedMs = typeof row.updated_at === "string" ? Date.parse(row.updated_at) : Number.NaN
  if (!Number.isFinite(updatedMs)) return false
  const windowMs = isForeignSyncRun(row.metadata) ? ACTIVE_SYNC_STALE_MS : SERVER_RUN_STALE_MS
  return nowMs - updatedMs < windowMs
}

async function getRecentSuccessfulSyncReuse(
  objects: XiaoshouyiObjectConfig[],
  ttlMs: number
): Promise<ExternalCrmSyncResult | null> {
  if (ttlMs <= 0 || objects.length === 0) return null

  const objectKeys = [...new Set(objects.map((object) => object.objectApiKey))]
  const since = new Date(Date.now() - ttlMs).toISOString()
  const sb = createSupabaseAdminClient()
  const { data: coordinator } = await sb
    .from("external_crm_sync_runs")
    .select("started_at, finished_at")
    .eq("source_system", "xiaoshouyi")
    .eq("object_api_key", SYNC_LOCK_OBJECT_KEY)
    .eq("status", "success")
    .gte("finished_at", since)
    .order("finished_at", { ascending: false })
    .limit(1)
    .maybeSingle()

  let recentRunsQuery = sb
    .from("external_crm_sync_runs")
    .select("object_api_key, finished_at, rows_scanned, rows_upserted, cursor_value, metadata")
    .eq("source_system", "xiaoshouyi")
    .eq("status", "success")
    .in("object_api_key", objectKeys)
    .gte("finished_at", since)
    .order("finished_at", { ascending: false })

  if (coordinator?.started_at && coordinator.finished_at) {
    // Reuse only object rows from the same successful top-level run. Without
    // this bound, a fresh failure could be hidden by an older per-object
    // success that happened to remain inside the TTL window.
    recentRunsQuery = recentRunsQuery
      .gte("started_at", coordinator.started_at)
      .lte("finished_at", coordinator.finished_at)
  }

  const { data, error } = await recentRunsQuery

  if (error || !data?.length) return null

  const latestByObject = new Map<string, Record<string, unknown>>()
  for (const row of data as Record<string, unknown>[]) {
    const objectApiKey = typeof row.object_api_key === "string" ? row.object_api_key : null
    if (objectApiKey && !latestByObject.has(objectApiKey)) {
      latestByObject.set(objectApiKey, row)
    }
  }

  if (!objectKeys.every((key) => latestByObject.has(key))) return null

  const finishedTimes = Array.from(latestByObject.values())
    .map((row) => (typeof row.finished_at === "string" ? new Date(row.finished_at).getTime() : 0))
    .filter((time) => Number.isFinite(time) && time > 0)
  // The oldest required object determines whole-dataset freshness. Reporting
  // the newest object here made partially staggered runs look fresher than the
  // data users were actually viewing.
  const lastSyncedAt = finishedTimes.length > 0
    ? new Date(Math.min(...finishedTimes)).toISOString()
    : undefined

  const reusedObjects = objectKeys.map((objectApiKey) => {
    const row = latestByObject.get(objectApiKey)
    const metadata = row?.metadata && typeof row.metadata === "object"
      ? row.metadata as Record<string, unknown>
      : {}
    return {
      objectApiKey,
      status: "skipped" as const,
      rowsScanned: Number(row?.rows_scanned ?? 0),
      rowsUpserted: Number(row?.rows_upserted ?? 0),
      cursorValue: typeof row?.cursor_value === "string" ? row.cursor_value : undefined,
      truncated: metadata.truncated === true,
      error: "recent-sync-cache",
    }
  })

  return {
    ok: true,
    cached: true,
    skipped: true,
    complete: reusedObjects.every((object) => !object.truncated),
    error: "최근 외부 CRM 동기화 결과를 사용했습니다.",
    lastSyncedAt,
    objects: reusedObjects,
  }
}

async function expireStaleSyncCoordinators() {
  const nowMs = Date.now()
  const cutoff = new Date(nowMs - SERVER_RUN_STALE_MS).toISOString()
  const finishedAt = new Date(nowMs).toISOString()
  const sb = createSupabaseAdminClient()
  // heartbeat 가 끊긴 "running" 행(함수 상한으로 끊긴 이 서버의 런)을 실패로 닫는다. 외부 스크립트 런은 30분 창이라 여기서 거른다.
  const { data, error } = await sb
    .from("external_crm_sync_runs")
    .select("id, object_api_key, updated_at, metadata")
    .eq("source_system", "xiaoshouyi")
    .eq("status", "running")
    .lt("updated_at", cutoff)
    .limit(200)

  if (error) {
    console.error("[external-crm sync] stale run lookup failed", error)
    return
  }
  const staleIds = ((data ?? []) as Array<{ id: string; updated_at?: unknown; metadata?: unknown }>)
    .filter((row) => !isLiveSyncRun(row, nowMs))
    .map((row) => row.id)
  if (staleIds.length === 0) return

  const { error: updateError } = await sb
    .from("external_crm_sync_runs")
    .update({
      status: "failed",
      finished_at: finishedAt,
      error: `동기화 heartbeat가 ${Math.round(SERVER_RUN_STALE_MS / 60_000)}분 넘게 없어(함수 시간 상한으로 끊긴 런) 잠금을 자동 해제했습니다.`,
    })
    .in("id", staleIds)
    .eq("status", "running")

  if (updateError) {
    console.error("[external-crm sync] stale run cleanup failed", updateError)
  }
}

async function getActiveSyncRunReuse(): Promise<ExternalCrmSyncResult | null> {
  const since = new Date(Date.now() - ACTIVE_SYNC_STALE_MS).toISOString()
  const sb = createSupabaseAdminClient()
  const { data: rows, error } = await sb
    .from("external_crm_sync_runs")
    .select("object_api_key, started_at, updated_at, rows_scanned, rows_upserted, metadata")
    .eq("source_system", "xiaoshouyi")
    .eq("status", "running")
    .gte("updated_at", since)
    .order("updated_at", { ascending: false })
    .limit(20)

  if (error || !rows?.length) return null
  // 30분 창으로 넓게 읽고, 이 서버의 런은 heartbeat 창(6분)으로 다시 거른다 — 죽은 런이 잠금으로 남지 않게.
  const nowMs = Date.now()
  const data = (rows as Array<Record<string, unknown>>).find((row) => isLiveSyncRun(row, nowMs))
  if (!data) return null

  const rawObjectApiKey = String(data.object_api_key ?? "all")
  const objectApiKey = rawObjectApiKey === SYNC_LOCK_OBJECT_KEY ? "all" : rawObjectApiKey
  const startedAt =
    typeof data.started_at === "string"
      ? data.started_at
      : new Date().toISOString()

  return {
    ok: true,
    cached: true,
    locked: true,
    skipped: true,
    error: "이미 외부 CRM 동기화가 진행 중입니다.",
    lastSyncedAt: startedAt,
    objects: [
      {
        objectApiKey,
        status: "skipped",
        rowsScanned: Number(data.rows_scanned ?? 0),
        rowsUpserted: Number(data.rows_upserted ?? 0),
        error: "sync-in-progress",
      },
    ],
  }
}

async function syncXiaoshouyiObject(
  source: SnapshotSource,
  object: XiaoshouyiObjectConfig,
  trigger: ExternalCrmSyncTrigger,
  budget: { deadlineAt: number; onPage?: () => Promise<void> } = { deadlineAt: Number.POSITIVE_INFINITY }
): Promise<ExternalCrmSyncObjectResult> {
  const runId = await createRun(object.objectApiKey, trigger)
  if (!runId) throw new Error(`Failed to create sync run for ${object.objectApiKey}`)

  const syncedAt = new Date().toISOString()
  const pageSize = object.pageSize ?? getSyncPageSize()
  const maxPages = object.maxPages ?? getSyncMaxPages()
  let rowsScanned = 0
  let rowsUpserted = 0
  let rowsUnchanged = 0
  let pagesScanned = 0
  let nextOffset = 0
  let truncated = false

  try {
    const sb = createSupabaseAdminClient()
    // 증분이면 최근 변경분만 읽고 stale 표시를 건너뛴다(못 본 행 ≠ 삭제된 행). 규칙: incremental-window.ts
    let plan: IncrementalPlan = { mode: "full", reason: "증분 설정 없음" }
    if (object.incremental) {
      const { data: recentRuns, error: runsError } = await sb
        .from("external_crm_sync_runs")
        .select("started_at, status, cursor_value, metadata")
        .eq("source_system", "xiaoshouyi")
        .eq("object_api_key", object.objectApiKey)
        .order("started_at", { ascending: false })
        .limit(50)
      if (runsError) throw runsError
      plan = planIncrementalSync(object.incremental, (recentRuns ?? []) as SyncRunLike[], new Date())
    }
    const queryObject: XiaoshouyiObjectConfig = { ...object, whereClause: withIncrementalWhere(object.whereClause, plan) }
    for (let page = 0; page < maxPages; page += 1) {
      const offset = page * pageSize
      const records = await queryXiaoshouyiRecords(source, queryObject, pageSize, offset, plan.mode === "incremental" ? Math.floor(plan.sinceMs) : undefined)
      pagesScanned += 1
      rowsScanned += records.length
      nextOffset = offset + records.length

      const rowsById = new Map<string, ExternalRecordRow>()
      for (const record of records) {
        const row = toExternalRecord(object, record, syncedAt, runId)
        if (row) rowsById.set(row.external_id, row)
      }
      const rows = Array.from(rowsById.values())

      if (rows.length > 0) {
        const { data: existingRows, error: existingError } = await sb
          .from("external_crm_records")
          .select("external_id, payload_hash")
          .eq("source_system", "xiaoshouyi")
          .eq("object_api_key", object.objectApiKey)
          .in("external_id", rows.map((row) => row.external_id))

        if (existingError) throw existingError

        const existingHashes = new Map(
          ((existingRows ?? []) as Array<{ external_id: string; payload_hash: string | null }>).map((row) => [
            row.external_id,
            row.payload_hash,
          ])
        )
        const changedRows = rows.filter((row) => existingHashes.get(row.external_id) !== row.payload_hash)
        const unchangedIds = rows
          .filter((row) => existingHashes.get(row.external_id) === row.payload_hash)
          .map((row) => row.external_id)

        if (changedRows.length > 0) {
          const { data, error } = await sb
            .from("external_crm_records")
            .upsert(changedRows, { onConflict: "source_system,object_api_key,external_id" })
            .select("id")

          if (error) throw error
          rowsUpserted += data?.length ?? changedRows.length
        }

        if (unchangedIds.length > 0) {
          const { error: touchError } = await sb
            .from("external_crm_records")
            .update({ last_seen_run_id: runId, synced_at: syncedAt, is_stale: false, stale_at: null })
            .eq("source_system", "xiaoshouyi")
            .eq("object_api_key", object.objectApiKey)
            .in("external_id", unchangedIds)

          if (touchError) throw touchError
          rowsUnchanged += unchangedIds.length
        }
      }

      if (records.length < pageSize) {
        truncated = false
        break
      }
      truncated = page === maxPages - 1
      if (budget.onPage) await budget.onPage()
      // 시간 예산을 넘기면 여기서 멈춘다 — 끝까지 못 읽은 런(truncated)이라 stale 표시를 하지 않고, 다음 실행이 이어서 읽는다.
      if (Date.now() >= budget.deadlineAt) {
        truncated = true
        break
      }
    }

    let staleMarked: number | null = null
    if (!truncated && plan.mode === "full") {
      const { data: staleRows, error: staleError } = await sb
        .from("external_crm_records")
        .update({ is_stale: true, stale_at: syncedAt })
        .eq("source_system", "xiaoshouyi")
        .eq("object_api_key", object.objectApiKey)
        .or(`last_seen_run_id.is.null,last_seen_run_id.neq.${runId}`)
        .eq("is_stale", false)
        .select("id")

      if (staleError) throw staleError
      staleMarked = staleRows?.length ?? 0
    }

    const cursorValue = truncated ? `offset:${nextOffset}` : "complete"
    await finishRun(runId, {
      status: "success",
      rowsScanned,
      rowsUpserted,
      cursorValue,
      metadata: {
        pageSize,
        maxPages,
        pagesScanned,
        truncated,
        staleMarked,
        rowsUnchanged,
        orderBy: resolveXiaoshouyiOrderBy(object.fields, object.orderBy),
        whereClause: queryObject.whereClause ?? null,
        mode: plan.mode,
        ...(plan.mode === "incremental" ? { sinceMs: plan.sinceMs } : {}),
        catalogSource: object.catalogSource ?? "runtime",
        syncPriority: object.syncPriority ?? null,
      },
    })

    return {
      objectApiKey: object.objectApiKey,
      status: "success",
      rowsScanned,
      rowsUpserted,
      rowsUnchanged,
      pagesScanned,
      staleMarked: staleMarked ?? undefined,
      truncated,
      cursorValue,
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    await finishRun(runId, {
      status: "failed",
      error: message,
      rowsScanned,
      rowsUpserted,
      cursorValue: nextOffset > 0 ? `offset:${nextOffset}` : undefined,
      metadata: {
        pageSize,
        maxPages,
        pagesScanned,
        rowsUnchanged,
        catalogSource: object.catalogSource ?? "runtime",
      },
    })
    return {
      objectApiKey: object.objectApiKey,
      status: "failed",
      rowsScanned,
      rowsUpserted,
      rowsUnchanged,
      pagesScanned,
      cursorValue: nextOffset > 0 ? `offset:${nextOffset}` : undefined,
      error: message,
    }
  }
}

export async function syncXiaoshouyiSnapshots(
  trigger: ExternalCrmSyncTrigger = "manual",
  options: { force?: boolean; recentSyncTtlMs?: number } = {}
): Promise<ExternalCrmSyncResult> {
  const startedAtMs = Date.now()
  const schema = await getXiaoshouyiSyncSchemaReadiness()
  if (!schema.ok) {
    const message = `Xiaoshouyi sync schema is not ready: ${schema.error ?? "unknown schema issue"}`
    return {
      ok: false,
      skipped: true,
      complete: false,
      error: message,
      objects: [{ objectApiKey: "all", status: "skipped", rowsScanned: 0, rowsUpserted: 0, error: message }],
    }
  }

  await expireStaleSyncCoordinators()
  const active = await getActiveSyncRunReuse()
  if (active) return active

  const bridge = readEnv("HOME_NEO_SNAPSHOT_SECRET")
  const config = getXiaoshouyiConfig()
  if (!bridge && !config) {
    const message = "Missing Xiaoshouyi base URL"
    await createRun("all", trigger, "skipped", message)
    return {
      ok: false,
      skipped: true,
      complete: false,
      error: message,
      objects: [{ objectApiKey: "all", status: "skipped", rowsScanned: 0, rowsUpserted: 0, error: message }],
    }
  }

  const runtimeObjects = await getRuntimeSelectedObjects()
  if (!options.force) {
    const recent = await getRecentSuccessfulSyncReuse(runtimeObjects, options.recentSyncTtlMs ?? 0)
    if (recent) return recent
  }

  const coordinatorRunId = await createRun(SYNC_LOCK_OBJECT_KEY, trigger)
  if (!coordinatorRunId) {
    return (await getActiveSyncRunReuse()) ?? {
      ok: true,
      cached: true,
      locked: true,
      skipped: true,
      complete: false,
      error: "이미 외부 CRM 동기화가 진행 중입니다.",
      lastSyncedAt: new Date().toISOString(),
      objects: [{ objectApiKey: "all", status: "skipped", rowsScanned: 0, rowsUpserted: 0, error: "sync-in-progress" }],
    }
  }

  const results: ExternalCrmSyncObjectResult[] = []
  try {
    const source = await snapshotSource(bridge, config)
    if (!source) {
      const message = "Missing Xiaoshouyi access token or service credentials"
      await finishRun(coordinatorRunId, { status: "skipped", error: message })
      await createRun("all", trigger, "skipped", message)
      return {
        ok: false,
        skipped: true,
        complete: false,
        error: message,
        objects: [{ objectApiKey: "all", status: "skipped", rowsScanned: 0, rowsUpserted: 0, error: message }],
      }
    }

    const deadlineAt = startedAtMs + getSyncTimeBudgetMs()
    for (const object of runtimeObjects) {
      if (Date.now() >= deadlineAt) {
        // 예산이 다 됐다 — 남은 객체는 시작하지 않는다(실패가 아니라 다음 실행 몫). 잠금은 아래에서 정상으로 닫힌다.
        results.push({
          objectApiKey: object.objectApiKey,
          status: "skipped",
          rowsScanned: 0,
          rowsUpserted: 0,
          error: TIME_BUDGET_ERROR,
        })
        continue
      }
      const completed = results.length
      results.push(
        await syncXiaoshouyiObject(source, object, trigger, {
          deadlineAt,
          onPage: () => heartbeatRun(coordinatorRunId, completed, object.objectApiKey),
        })
      )
      await heartbeatRun(coordinatorRunId, results.length)
    }

    // 예산으로 건너뛴 객체는 실패가 아니다 — 받은 만큼은 반영(스냅샷 재계산)하고 complete=false 로 "덜 받음"을 알린다.
    const ok = results.every((result) => result.status === "success" || result.error === TIME_BUDGET_ERROR)
    const budgetSkipped = results.filter((result) => result.error === TIME_BUDGET_ERROR).map((result) => result.objectApiKey)
    const complete = ok && budgetSkipped.length === 0 && results.every((result) => !result.truncated)
    const rowsScanned = results.reduce((sum, result) => sum + result.rowsScanned, 0)
    const rowsUpserted = results.reduce((sum, result) => sum + result.rowsUpserted, 0)
    const truncatedObjects = results.filter((result) => result.truncated).map((result) => result.objectApiKey)
    const error = ok ? undefined : "One or more Xiaoshouyi objects failed to sync"

    await finishRun(coordinatorRunId, {
      status: ok ? "success" : "failed",
      rowsScanned,
      rowsUpserted,
      cursorValue: complete ? "complete" : "partial",
      error,
      metadata: {
        complete,
        objectCount: results.length,
        truncatedObjects,
        ...(budgetSkipped.length ? { budgetSkippedObjects: budgetSkipped } : {}),
      },
    })

    return { ok, complete, objects: results, error }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    await finishRun(coordinatorRunId, {
      status: "failed",
      rowsScanned: results.reduce((sum, result) => sum + result.rowsScanned, 0),
      rowsUpserted: results.reduce((sum, result) => sum + result.rowsUpserted, 0),
      error: message,
      metadata: { complete: false, objectCount: results.length },
    }).catch((finishError) => {
      console.error("[external-crm sync] failed to close coordinator", finishError)
    })
    throw error
  }
}
