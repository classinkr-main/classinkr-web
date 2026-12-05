import "server-only"

// 갈매봇 고객 해석기의 서버 연결 — 이름 색인을 만들어 인스턴스 메모리에 60초 둔다. 해석 자체는 customer-resolver.ts(순수 함수).
//
// 읽는 자료(모두 읽기 전용 repository 함수):
//  - 통합 고객 목록: getCrmUnifiedCustomers(최대 2,000행, 미확인 리드 제외 — 지금 고객 찾기와 같은 모집단)
//  - 별칭: listResolverCustomerAliases(crm_match_aliases 활성, lead·customer 대상) — 실패·절단이면 별칭 없이 계속한다
//  - 확정 링크: listConfirmedLeadNeoAccountLinks(crm_source_links 리드 → NEO 계정 confirmed) — 실패면 묶지 않고 계속한다
// 연락처 끝자리 찾기(②)는 사용자 결정 전이라 ADMIN_AI_CUSTOMER_PHONE_MATCH=1 일 때만 켠다(기본 꺼짐). 꺼져 있으면 전화를 색인에 넣지도 않는다.
//
// 로그에는 해석 결과(one/many/none·후보 수)·단계 이름·어디서 잡았나·오류 종류만 남긴다. 질문 원문·고객 이름·연락처는 남기지 않는다.
// 실패(목록 읽기 실패)는 캐시하지 않는다. 그때 조율기는 해석기를 건너뛰고 갈래가 지금처럼 찾는다.
import { getCrmUnifiedCustomers } from "@/lib/repositories/crm-unified-customers"
import { listResolverCustomerAliases } from "@/lib/repositories/crm-match-aliases"
import { listConfirmedLeadNeoAccountLinks } from "@/lib/repositories/crm-source-links"

import { buildCustomerIndex, resolveCustomer, type CustomerIndex, type CustomerIndexRow, type CustomerResolution } from "./customer-resolver"
import type { CustomerResolveRequest } from "./orchestrator"

export const CUSTOMER_INDEX_TTL_MS = 60_000
export const CUSTOMER_INDEX_ROW_LIMIT = 2_000

export function customerPhoneMatchEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.ADMIN_AI_CUSTOMER_PHONE_MATCH === "1"
}

const errorCode = (error: unknown) => (error instanceof Error ? error.name.replace(/\W/g, "") || "Error" : "unknown")

async function loadIndex(phoneMatch: boolean): Promise<CustomerIndex> {
  const [list, aliases, links] = await Promise.all([
    getCrmUnifiedCustomers({ limit: CUSTOMER_INDEX_ROW_LIMIT, includeUnconfirmed: false }),
    listResolverCustomerAliases().catch((error: unknown) => {
      console.warn(`[admin-ai/customer-resolver] aliases_failed code=${errorCode(error)}`)
      return null
    }),
    listConfirmedLeadNeoAccountLinks().catch((error: unknown) => {
      console.warn(`[admin-ai/customer-resolver] links_failed code=${errorCode(error)}`)
      return null
    }),
  ])
  if (aliases?.truncated) console.warn("[admin-ai/customer-resolver] aliases_truncated")
  const rows: CustomerIndexRow[] = list.rows.map((row) => ({
    key: row.key,
    name: row.name,
    href: row.href,
    sourceLabel: row.sourceLabel,
    ownerName: row.ownerName,
    regionLabel: row.regionLabel ?? null,
    lastActivityAt: row.lastContactAt ?? row.updatedAt ?? null,
    statusLabel: row.statusLabel,
    closed: row.lifecycle === "closed",
    ...(phoneMatch && row.contact ? { phones: [row.contact] } : {}),
  }))
  return buildCustomerIndex({
    rows,
    aliases: (aliases?.rows ?? []).map((alias) => ({ key: `${alias.targetType}:${alias.targetId}`, alias: alias.alias })),
    links: links ? [...links.entries()].map(([leadId, accountId]) => ({ leadKey: `lead:${leadId}`, neoKey: `neo:${accountId}` })) : [],
  })
}

let cached: { at: number; phoneMatch: boolean; index: CustomerIndex } | null = null
let inflight: { phoneMatch: boolean; promise: Promise<CustomerIndex> } | null = null

/** 이름 색인(60초 캐시, 같은 때 들어온 읽기는 하나로 합친다). 실패는 캐시하지 않고 던진다. */
export async function getCustomerIndex(now: number = Date.now(), phoneMatch: boolean = customerPhoneMatchEnabled()): Promise<CustomerIndex> {
  if (cached && cached.phoneMatch === phoneMatch && now - cached.at < CUSTOMER_INDEX_TTL_MS) return cached.index
  if (inflight && inflight.phoneMatch === phoneMatch) return inflight.promise
  const promise = loadIndex(phoneMatch)
    .then((index) => {
      cached = { at: Date.now(), phoneMatch, index }
      return index
    })
    .finally(() => {
      if (inflight?.promise === promise) inflight = null
    })
  inflight = { phoneMatch, promise }
  return promise
}

/** 시험용 — 캐시를 비운다. */
export function resetCustomerIndexCache() {
  cached = null
  inflight = null
}

/** 해석 결과 한 줄 로그 — 원문·이름·연락처 없이. */
export function logResolution(resolution: CustomerResolution) {
  const stage = resolution.candidates[0]?.stage ?? "-"
  console.info(
    `[admin-ai/customer-resolver] status=${resolution.status} candidates=${resolution.total} stage=${stage} from=${resolution.from ?? "-"}${resolution.weak ? " weak=1" : ""}`
  )
}

/** 조율기의 resolveCustomer — 색인을 붙여 순수 해석기를 부른다. 색인 읽기 실패는 오류 종류만 남기고 던진다(조율기가 건너뛴다). */
export async function resolveCustomerOnServer(question: string, request: CustomerResolveRequest): Promise<CustomerResolution> {
  const phoneMatch = customerPhoneMatchEnabled()
  let index: CustomerIndex
  try {
    index = await getCustomerIndex(Date.now(), phoneMatch)
  } catch (error) {
    console.warn(`[admin-ai/customer-resolver] index_failed code=${errorCode(error)}`)
    throw error
  }
  const resolution = resolveCustomer(question, { ...request, index, phoneMatch })
  logResolution(resolution)
  return resolution
}
