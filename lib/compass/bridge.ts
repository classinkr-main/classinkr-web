import { withCompassOwner, compassOwnerCacheKey } from "@/lib/compass/owner-filter"
// Compass 브리지 — 마케팅팀 앱(mkt.classin.co.kr)의 crm 스키마를 읽는 유일한 계층.
// 원천은 supabase/migrations/20260828_compass_bridge_views.sql의 읽기 전용 뷰 7장.
//
// 계약:
//  * 읽기 전용 — 이 모듈은 어떤 쓰기도 하지 않는다. Compass 데이터의 쓰기 소유권은 Compass에 있다.
//  * 서버 전용 — service_role 클라이언트만 뷰에 접근 가능(anon/authenticated는 DB에서 차단됨).
//  * fail loud — Compass 쪽 컬럼 rename 시 뷰가 깨진다. 소비 화면은 isCompassBridgeDown()로
//    연결 상태를 감지해 "Compass 연결 끊김" 배지로 강등한다(무음 오염 금지).
//  * 뷰는 수동 타입 — database.types.ts 재생성에 의존하지 않는다(공유 파일 충돌 회피).
//  * 짧은 서버 메모이제이션 — 같은 인자로 반복되는 조회는 TTL 동안(기본 60초, down/에러는
//    10초) 원격 조회를 재사용한다. compass_leads_v.phone_key는 뷰 안의 정규식 계산 컬럼이라
//    .in("phone_key", keys) 조회가 호출마다 crm.leads 전체를 스캔한다 — 여기서 할 수 있는
//    것은 반복 호출을 접는 것뿐이다(생성 컬럼+인덱스는 Compass 쪽 별도 트랙).
import "server-only"

import { AsyncLocalStorage } from "node:async_hooks"
import { createHash } from "node:crypto"

import { compassInflowWindowFilter } from "@/lib/compass/inflow-window"
import { fetchSupabasePages } from "@/lib/supabase/pagination"
import { createSupabaseAdminClient } from "@/lib/supabase/admin"
import { COMPASS_SUMMARY_MAX_ROWS } from "@/lib/compass/summary-contract"
import { isJoinableCompassPhoneKey } from "@/lib/compass/normalize"
import { COMPASS_SHOWROOM_DEMO_MEMO, type CompassShowroomDemoRound } from "@/lib/showroom/compass-confirm"

export { normalizePhoneKey, compassLeadUrl } from "@/lib/compass/normalize"

export interface CompassLeadRow {
  id: number
  academy: string | null
  name: string | null
  phone_key: string | null
  email_key: string | null
  stage: string | null
  lost_reason: string | null
  owner: string | null
  caller: string | null
  team: string | null
  channel: string | null
  platform: string | null
  meta_ad_id: string | null
  campaign_id: number | null
  source_tab: string | null
  subject: string | null
  region: string | null
  created_at: string
  updated_at: string | null
  last_inflow_at: string | null
  callback_at: string | null
  demo_at: string | null
  account_at: string | null
  neocrm_registered_at: string | null
  care_stage: string | null
  care_track: string | null
  next_action_at: string | null
  next_action: string | null
  bd_owner: string | null
  bd_prob: number | null
  bd_contact_at: string | null
  bd_paid_at: string | null
  paid_amount: number | null
  paid_month: string | null
}

export interface CompassActivityRow {
  id: number
  lead_id: number
  kind: string | null
  body: string | null
  from_stage: string | null
  to_stage: string | null
  actor: string | null
  created_at: string
}

export interface CompassAdDailyRow {
  day: string
  ad_id: string
  ad_name: string | null
  adset_id: string | null
  adset_name: string | null
  campaign_id: string | null
  campaign_name: string | null
  category: string | null
  creative_thumb: string | null
  creative_image: string | null
  creative_title: string | null
  creative_body: string | null
  spend_usd: number | null
  leads: number | null
  clicks: number | null
  impressions: number | null
  synced_at: string | null
}

export interface CompassAdsetDailyRow {
  day: string
  adset_id: string
  adset_name: string | null
  campaign_id: string | null
  campaign_name: string | null
  spend_usd: number | null
  leads: number | null
  clicks: number | null
  impressions: number | null
  synced_at: string | null
}

export interface CompassDemoRow {
  id: number
  lead_id: number | null
  day: string | null
  kind: string | null
  status: string | null
  owner: string | null
  source: string | null
  memo: string | null
  day_approx: boolean | null
  bd: boolean | null
  created_at: string
}

export interface CompassCalEventRow {
  key: string
  day: string | null
  time: string | null
  title: string | null
  owners: string[] | null
  lead_id: number | null
  link: string | null
  synced_at: string | null
}

export interface CompassRevenueRow {
  id: number
  month: string | null
  week: number | null
  customer: string | null
  person: string | null
  status: string | null
  product: string | null
  amount: number | null
  team: string | null
  is_mkt: boolean | null
  synced_at: string | null
}

/** 브리지 조회 공통 결과 — down=true면 뷰가 깨졌거나 접근 불가(소비 화면은 배지로 강등). */
export interface CompassResult<T> {
  rows: T[]
  down: boolean
  error?: string
  /** 기간 조회(페이지네이션)만 채운다 — true 면 총 행수(count)가 받은 행보다 많다(상한에서 잘림). */
  truncated?: boolean
  total?: number
}

function ok<T>(rows: T[]): CompassResult<T> {
  return { rows, down: false }
}

function downResult<T>(error: unknown): CompassResult<T> {
  // Supabase 오류는 Error 인스턴스가 아니라 {message, code, ...} 평문 객체다 — String()이면 [object Object].
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "object" && error !== null && "message" in error
        ? String((error as { message?: unknown }).message)
        : String(error)
  console.error("[compass-bridge] query failed:", message)
  return { rows: [], down: true, error: message }
}

// ---------------------------------------------------------------------------
// 짧은 서버 메모이제이션 — 모듈 스코프 Map 하나를 이 파일의 모든 조회 함수가 공유한다.
// unstable_cache는 쓰지 않는다: 브리지 결과에 down 플래그가 있어 실패 결과를 (Next의 기본
// 재검증 주기만큼) 오래 캐시하면 안 되고, 인자 배열(수백 개 phone_key 등)을 캐시 키로 매번
// 직렬화하는 비용도 피하고 싶다. 대신 여기서는:
//  * 키(문자열) → {promise, expiresAt} 만 들고, 진행 중 promise를 그대로 공유해 동시 호출을
//    한 번의 원격 조회로 접는다(요청이 몰릴 때 특히 유효).
//  * 결과가 정해지고 나서야 TTL을 확정한다 — down/에러면 짧게(10초), 정상이면 길게(60초)
//    잡아 브리지 복구가 빨리 반영되게 한다.
//  * fn() 자체가 reject하면(진짜 예외) 캐시하지 않고 항목을 지운다 — 다음 호출이 새로 시도한다.
//    (아래 각 export 함수는 이 memoize를 try로 감싸 브리지의 "절대 throw하지 않는다" 계약을
//    그대로 유지한다 — reject는 내부 캐시 판단에만 쓰이고 호출부까지는 항상 downResult로 나간다.)
//  * 캐시 원본은 절대 그대로 반환하지 않는다 — 호출부가 반환된 배열을 mutate해도 캐시나 다른
//    호출부가 오염되지 않도록 매 반환마다 얕은 복사(copy)를 새로 체이닝한다.
// ---------------------------------------------------------------------------

interface MemoEntry<T> {
  promise: Promise<T>
  expiresAt: number
}

interface MemoizeOptions<T> {
  /** 정상 결과 TTL(ms). */
  ttlMs: number
  /** down/에러 결과에 대신 쓸 짧은 TTL(ms). 생략하면 ttlMs를 그대로 쓴다. */
  downTtlMs?: number
  /** 결과가 "다운" 상태인지 판정 — true면 downTtlMs를 적용한다. */
  isDown?: (value: T) => boolean
  /** 캐시 원본을 밖으로 그대로 내보내지 않도록 매 반환 전 얕은 복사(배열은 slice, 객체는 spread). */
  copy: (value: T) => T
}

/** 엔트리 상한 — 초과하면 가장 먼저 삽입된 한 건만 비운다. 진행 중 조회도 10초 안에
 *  종료되므로 무응답 promise가 영구히 캐시를 점유하지 않는다. */
const MEMO_MAX_ENTRIES = 200
const MEMO_DEADLINE_MS = 10_000
const memoStore = new Map<string, MemoEntry<unknown>>()

// 새로고침(?force=1)이 브리지 메모를 뚫게 한다 (2026-11-23).
// 예전엔 화면의 「새로고침」이 브라우저 캐시만 건너뛰고 서버에는 force 가 닿지 않아(라우트가 읽지 않음), 같은 인스턴스의
// 60초 메모가 옛 Compass 값을 그대로 돌려줬다 — Compass 에서 단계를 바꾸고 새로고침해도 1분 동안 그대로("싱크가 안 된다").
// runWithFreshCompassReads 안에서 부른 조회는 끝난 메모를 다시 쓰지 않고 새로 읽는다(새 결과는 메모에 넣어 다음 조회가 쓴다).
// 이미 진행 중인 같은 조회는 그대로 공유한다 — 방금 출발한 조회라 충분히 신선하고, 연타가 원격 조회를 늘리지 않게.
const freshReadScope = new AsyncLocalStorage<boolean>()

/** fn 안의 브리지 조회가 완료된 메모를 건너뛰고 새로 읽게 한다. fresh=false 면 그냥 fn(). */
export function runWithFreshCompassReads<T>(fresh: boolean, fn: () => T): T {
  return fresh ? freshReadScope.run(true, fn) : fn()
}

/** ?force=1 · ?fresh=1 — 화면 새로고침 버튼이 붙이는 쿼리. */
export function isCompassFreshRequest(url: URL): boolean {
  const value = url.searchParams.get("force") ?? url.searchParams.get("fresh")
  return value === "1" || value === "true"
}

/** 응답이 없는 의존성 때문에 pending 캐시가 영구히 남지 않게 한다. */
function withMemoDeadline<T>(read: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Compass read timeout")), MEMO_DEADLINE_MS)
    read.then(resolve, reject).finally(() => clearTimeout(timer))
  })
}

function memoize<T>(key: string, fn: () => Promise<T>, options: MemoizeOptions<T>): Promise<T> {
  const now = Date.now()
  const existing = memoStore.get(key) as MemoEntry<T> | undefined
  // fresh 범위에서는 끝난 메모(expiresAt 이 유한값)를 버린다. 진행 중(Infinity)은 공유한다.
  const wantsFresh = freshReadScope.getStore() === true
  if (existing && existing.expiresAt > now && !(wantsFresh && existing.expiresAt !== Infinity)) {
    return existing.promise.then(options.copy)
  }

  // fn()의 .then 콜백은 절대 동기 실행되지 않는다(Promise 스펙상 항상 마이크로태스크로
  // 미뤄진다) — 그래서 아래 콜백 안에서 entry를 참조해도(자기 자신을 가리키는 클로저) 이
  // const 초기화가 끝난 뒤에야 실제로 읽힌다.
  const entry: MemoEntry<T> = {
    // 진행 중에는 Infinity로 두어 "항상 신선"하게 취급한다 — 그 사이 들어오는 동시 호출이
    // 전부 이 promise를 공유하게 한다(원격 조회는 한 번만 나간다).
    expiresAt: Infinity,
    promise: withMemoDeadline(fn()).then(
      (value) => {
        const down = options.isDown?.(value) ?? false
        entry.expiresAt = Date.now() + (down ? (options.downTtlMs ?? options.ttlMs) : options.ttlMs)
        return value
      },
      (error: unknown) => {
        // 예외는 캐시하지 않는다 — 이 항목이 그 사이 다른 시도로 덮이지 않았을 때만 지운다.
        if (memoStore.get(key) === entry) memoStore.delete(key)
        throw error
      },
    ),
  }
  memoStore.set(key, entry as MemoEntry<unknown>)
  if (memoStore.size > MEMO_MAX_ENTRIES) {
    // 전체 clear는 다른 담당자의 정상 캐시와 진행 중 조회까지 버려 재조회 폭주를 만든다.
    const oldest = memoStore.keys().next().value
    if (oldest !== undefined) memoStore.delete(oldest)
  }
  return entry.promise.then(options.copy)
}

/** 테스트 전용 — 모듈 스코프 메모 캐시를 비운다. 케이스 간 TTL/공유 promise 오염을 막는다. */
export function __resetCompassBridgeMemoForTests(): void {
  memoStore.clear()
}

/** CompassResult<T> 공통 얕은 복사 — rows는 slice, 나머지 필드는 spread.
 *  행 객체 자체는 깊은 복사하지 않는다 — 브리지는 읽기 전용이고 호출부 관례도 행을 읽기만
 *  하므로, 배열/최상위 객체 교체(push·splice·필드 재할당)만 서로 격리하면 충분하다. */
function copyCompassResult<T>(result: CompassResult<T>): CompassResult<T> {
  return { ...result, rows: result.rows.slice() }
}

function isCompassResultDown<T>(result: CompassResult<T>): boolean {
  return result.down === true
}

/** 캐시 키가 길어지면(대량 phone_key/lead_id 배치) sha1로 접어 Map 키 크기를 줄인다.
 *  충돌 내성이 필요한 보안 용도가 아니라 단순 조회 키라 sha1로 충분하다. */
const LONG_KEY_JOIN_THRESHOLD = 200
function foldLongKey(joined: string): string {
  if (joined.length <= LONG_KEY_JOIN_THRESHOLD) return joined
  return `h:${createHash("sha1").update(joined).digest("hex")}`
}

/** ISO 타임스탬프를 분 단위("YYYY-MM-DDTHH:MM")까지만 남긴다. 형식이 어긋나면 원본을
 *  그대로 쓴다(캐시 적중률만 떨어질 뿐 정확성에는 영향 없음) — getCompassLeadsByInflowRange
 *  전용 키 도우미. */
function truncateIsoToMinute(iso: string): string {
  const match = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.exec(iso)
  return match ? match[0] : iso
}

const TTL_MS = 60_000
const TTL_DOWN_MS = 10_000

/** 청크 동시 조회 상한 — 원격 부하를 순차에 가깝게 두면서 메모 마감(10초) 안에 끝나게. */
const CHUNK_CONCURRENCY = 4

function chunkList<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = []
  for (let index = 0; index < items.length; index += size) chunks.push(items.slice(index, index + size))
  return chunks
}

/** 청크마다 fn 을 최대 CHUNK_CONCURRENCY 개씩 동시에 돌리고 입력 순서대로 결과를 돌려준다. */
async function mapChunksConcurrently<C, R>(chunks: readonly C[], fn: (chunk: C) => PromiseLike<R>): Promise<R[]> {
  const results = new Array<R>(chunks.length)
  let next = 0
  const worker = async () => {
    while (next < chunks.length) {
      const index = next++
      results[index] = await fn(chunks[index])
    }
  }
  await Promise.all(Array.from({ length: Math.min(CHUNK_CONCURRENCY, chunks.length) }, worker))
  return results
}

/** phone_key 배치 조회 — 리드 보드 칩 오버레이·등록 중복 경고용. 키는 normalizePhoneKey 산출값.
 *  60초 메모(down은 10초) — 키를 정렬·중복 제거해 조인한 문자열로 키를 만들어 순서 무관하게 캐시를 탄다. */
export async function getCompassLeadsByPhoneKeys(
  phoneKeys: string[],
): Promise<CompassResult<CompassLeadRow>> {
  const keys = [...new Set(phoneKeys.filter(Boolean))].sort()
  if (keys.length === 0) return ok([])
  const cacheKey = `leads:phone:${foldLongKey(keys.join(","))}`
  try {
    return await memoize(
      cacheKey,
      async () => {
        const sb = createSupabaseAdminClient()
        const { data, error } = await sb
          .from("compass_leads_v")
          .select("*")
          .in("phone_key", keys)
        if (error) return downResult(error)
        return ok((data ?? []) as CompassLeadRow[])
      },
      { ttlMs: TTL_MS, downTtlMs: TTL_DOWN_MS, isDown: isCompassResultDown, copy: copyCompassResult },
    )
  } catch (error) {
    return downResult(error)
  }
}

/** 어드민 리드 → Compass 리드 링크 한 행(compass_lead_refs_v, system='home_lead'). external_id 가 어드민 public.leads.id 다. */
export interface CompassHomeLeadRefRow {
  lead_id: number
  external_id: string
}

/** Compass crm.lead_refs.system — 홈페이지 폼 리드를 Compass 로 민 뒤 Compass 가 거는 링크(Compass ADR-0083, lib/homeLeadIngest.ts). */
export const COMPASS_HOME_LEAD_REF_SYSTEM = "home_lead"

/** external_id(UUID 36자) in(...) 한 번에 싣는 수 — URL 길이 상한 대비. */
const HOME_LEAD_REF_CHUNK = 100

/**
 * 어드민 리드 id 목록 → Compass 리드 링크(system='home_lead') — 링크 우선 매칭(연동 2차 §4-4)의 첫 단계.
 * 전화 키 매칭(getCompassLeadsByPhoneKeys)과 달리 자리표시·더미 번호·전화 없는 리드도 붙는다 — Compass 가 그 어드민 리드로 만든
 * 리드가 정확히 어느 행인지 Compass 자신이 적은 값이기 때문이다. 60초 메모(down은 10초) — id 집합(정렬·중복 제거)이 키다.
 */
export async function getCompassHomeLeadRefs(adminLeadIds: string[]): Promise<CompassResult<CompassHomeLeadRefRow>> {
  const ids = [...new Set(adminLeadIds.map((id) => id?.trim()).filter((id): id is string => Boolean(id)))].sort()
  if (ids.length === 0) return ok([])
  const cacheKey = `homeRefs:${foldLongKey(ids.join(","))}`
  try {
    return await memoize(
      cacheKey,
      async () => {
        const sb = createSupabaseAdminClient()
        // 청크를 몇 개씩 동시에 — 순차면 어드민 리드 수천 건(5분 크론의 신규·연락함 전부)에서 청크 수십 개가 메모 마감(10초)을
        // 넘겨 "Compass read timeout" → 크론 전체가 bridge_down 으로 건너뛰었다.
        const results = await mapChunksConcurrently(chunkList(ids, HOME_LEAD_REF_CHUNK), (chunk) =>
          sb
            .from("compass_lead_refs_v")
            .select("lead_id, external_id")
            .eq("system", COMPASS_HOME_LEAD_REF_SYSTEM)
            .in("external_id", chunk),
        )
        const rows: CompassHomeLeadRefRow[] = []
        for (const { data, error } of results) {
          if (error) return downResult(error)
          rows.push(...((data ?? []) as CompassHomeLeadRefRow[]))
        }
        return ok(rows)
      },
      { ttlMs: TTL_MS, downTtlMs: TTL_DOWN_MS, isDown: isCompassResultDown, copy: copyCompassResult },
    )
  } catch (error) {
    return downResult(error)
  }
}

/** Compass 리드 id 목록 → compass_leads_v 행 전부(링크로 찾은 리드의 칩·상태·담당 읽기). 60초 메모(down은 10초). */
export async function getCompassLeadsByIds(leadIds: number[]): Promise<CompassResult<CompassLeadRow>> {
  const ids = [...new Set(leadIds)].filter((id) => Number.isInteger(id)).sort((a, b) => a - b)
  if (ids.length === 0) return ok([])
  const cacheKey = `leads:byId:${foldLongKey(ids.join(","))}`
  try {
    return await memoize(
      cacheKey,
      async () => {
        const sb = createSupabaseAdminClient()
        const results = await mapChunksConcurrently(chunkList(ids, LEAD_ID_CHUNK), (chunk) =>
          sb.from("compass_leads_v").select("*").in("id", chunk),
        )
        const rows: CompassLeadRow[] = []
        for (const { data, error } of results) {
          if (error) return downResult(error)
          rows.push(...((data ?? []) as CompassLeadRow[]))
        }
        return ok(rows)
      },
      { ttlMs: TTL_MS, downTtlMs: TTL_DOWN_MS, isDown: isCompassResultDown, copy: copyCompassResult },
    )
  } catch (error) {
    return downResult(error)
  }
}

/** getCompassLeadPhoneKeysByIds 행 — 조인에 필요한 두 컬럼만(이름·학원 등 PII 는 읽지 않는다). */
export interface CompassLeadPhoneKeyRow {
  id: number
  phone_key: string | null
}

/** id in(...) 한 번에 싣는 수 — 결과 행도 id 당 1행이라 max-rows(1000) 아래로 유지된다. */
const LEAD_ID_CHUNK = 200

/** Compass 리드 id → phone_key 역조회 — 데모 소스(lib/crm/compass-demo-source.ts)용.
 *  데모가 가리키는 리드(수십 건)만 PK 로 찾는다. 예전에는 우리 리드·NEO 고객 전화 전부를 400개씩
 *  phone_key 로 조회했다(뷰 정규식 스캔 × 청크 수, 전화 키 수천 개가 쿼리스트링에 실림 — R5 X8·B1).
 *  60초 메모(down은 10초) — id 집합(정렬·중복 제거)이 키다. 한 청크라도 실패하면 down. */
export async function getCompassLeadPhoneKeysByIds(
  leadIds: number[],
): Promise<CompassResult<CompassLeadPhoneKeyRow>> {
  const ids = [...new Set(leadIds)].filter((id) => Number.isInteger(id)).sort((a, b) => a - b)
  if (ids.length === 0) return ok([])
  const cacheKey = `leads:ids:${foldLongKey(ids.join(","))}`
  try {
    return await memoize(
      cacheKey,
      async () => {
        const sb = createSupabaseAdminClient()
        const chunks: number[][] = []
        for (let index = 0; index < ids.length; index += LEAD_ID_CHUNK) {
          chunks.push(ids.slice(index, index + LEAD_ID_CHUNK))
        }
        const results = await Promise.all(
          chunks.map((chunk) => sb.from("compass_leads_v").select("id,phone_key").in("id", chunk)),
        )
        const rows: CompassLeadPhoneKeyRow[] = []
        for (const { data, error } of results) {
          if (error) return downResult<CompassLeadPhoneKeyRow>(error)
          rows.push(...((data ?? []) as CompassLeadPhoneKeyRow[]))
        }
        return ok(rows)
      },
      { ttlMs: TTL_MS, downTtlMs: TTL_DOWN_MS, isDown: isCompassResultDown, copy: copyCompassResult },
    )
  } catch (error) {
    return downResult(error)
  }
}

/** 기간 내 유입 리드 — 라이브 인테이크 피드용. **생성(created_at) 또는 최신 재유입(last_inflow_at)** 이
 *  기간 안인 리드(2026-09-14 R2 F12 — 예전엔 last_inflow_at 만 봐서 Compass 신규 리드가 전부 빠지고
 *  재유입만 잡혔다. Compass 는 신규 insert 때 last_inflow_at 을 비워 둔다). 신규/재유입 판정은
 *  lib/compass/inflow-window.ts compassInflowInWindow. 채널로 거르지 않는다 — 인바운드 제외(Compass mktLeadCond)는
 *  소비 쪽 lib/marketing/intake-feed.ts 가 isCompassMarketingChannel 로 한다(채널 없음을 포함하는 조건이라
 *  PostgREST not.in 한 줄로는 null 이 빠진다).
 *  페이지네이션(lib/supabase/pagination.ts) + truncated = count > rows — 예전 .limit(500) 은 호출부가
 *  rows.length >= 500 으로 절단을 짐작해야 했다. 정렬 키는 PK id(유일).
 *  60초 메모(down은 10초). toIso는 호출부(app/api/admin/marketing/intake-today)가 매 요청
 *  "지금"으로 새로 만드는 값이라 초·밀리초까지 캐시 키에 넣으면 사실상 항상 미스한다 —
 *  그래서 캐시 키만 fromIso/toIso를 분 단위로 잘라 만들고, 실제 쿼리는 원래 정밀도 그대로
 *  보낸다. 같은 분 안의 재호출·동시 요청은 캐시를 타고, 분 경계를 넘으면 자연히 새로
 *  조회된다(그 호출부는 이미 20초짜리 자체 라우트 메모도 갖고 있어 이중 안전판이 된다). */
export async function getCompassLeadsByInflowRange(
  fromIso: string,
  toIso?: string,
): Promise<CompassResult<CompassLeadRow>> {
  const cacheKey = `leads:inflowOrCreated:${truncateIsoToMinute(fromIso)}:${toIso ? truncateIsoToMinute(toIso) : ""}`
  try {
    return await memoize(
      cacheKey,
      async () => {
        const sb = createSupabaseAdminClient()
        // 잘못된 ISO 는 여기서 던진다 → 아래 catch 가 down 으로 바꾼다(필터 구문에 원문을 끼우지 않는다).
        const inflowFilter = compassInflowWindowFilter(fromIso, toIso)
        const paged = await fetchSupabasePages<CompassLeadRow>({
          // 어제 00:00~지금 유입은 수십 건 규모(crm.leads 전체 898행, 2026-09-14) — 폭주 방지 상한만.
          maxRows: 2000,
          concurrent: true,
          fetchPage: (from, to) =>
            sb
              .from("compass_leads_v")
              .select("*", from === 0 ? { count: "exact" } : undefined)
              .or(inflowFilter)
              .order("id", { ascending: true })
              .range(from, to),
        })
        if (paged.error != null) return downResult(paged.error)
        return { ...ok(paged.data), truncated: paged.truncated }
      },
      { ttlMs: TTL_MS, downTtlMs: TTL_DOWN_MS, isDown: isCompassResultDown, copy: copyCompassResult },
    )
  } catch (error) {
    return downResult(error)
  }
}

/** compass_leads_v 의 금액 컬럼(paid_amount·paid_month) 제외 슬라이스 —
 *  getCompassLeadSliceByInflowRange(Compass 요약 D1) 전용. CompassLeadRow와 달리 email_key·
 *  campaign_id·region 등 요약에 쓰지 않는 컬럼도 함께 뺀다(select 목록을 좁혀 스캔 비용을 줄인다). */
export interface CompassLeadSliceRow {
  id: number
  academy: string | null
  name: string | null
  phone_key: string | null
  stage: string | null
  lost_reason: string | null
  owner: string | null
  caller: string | null
  team: string | null
  channel: string | null
  platform: string | null
  meta_ad_id: string | null
  created_at: string
  updated_at: string | null
  last_inflow_at: string | null
  demo_at: string | null
  account_at: string | null
  neocrm_registered_at: string | null
  care_stage: string | null
  care_track: string | null
  next_action_at: string | null
  next_action: string | null
  bd_owner: string | null
  bd_prob: number | null
  bd_paid_at: string | null
}

const COMPASS_LEAD_SLICE_COLUMNS = [
  "id",
  "academy",
  "name",
  "phone_key",
  "stage",
  "lost_reason",
  "owner",
  "caller",
  "team",
  "channel",
  "platform",
  "meta_ad_id",
  "created_at",
  "updated_at",
  "last_inflow_at",
  "demo_at",
  "account_at",
  "neocrm_registered_at",
  "care_stage",
  "care_track",
  "next_action_at",
  "next_action",
  "bd_owner",
  "bd_prob",
  "bd_paid_at",
].join(", ")

/** CompassResult<T>에 range 스캔이 상한(maxRows)에 닿았는지를 더한 결과 — 합계를 "전체"라
 *  부르면 안 되는 신호(플레이북 "전량 조회 range" 규칙의 잘린 항목 표시 대응). */
export type CompassSliceResult<T> = CompassResult<T> & { truncated: boolean }

function downSliceResult<T>(error: unknown): CompassSliceResult<T> {
  return { ...downResult<T>(error), truncated: false }
}

function copyCompassSliceResult<T>(result: CompassSliceResult<T>): CompassSliceResult<T> {
  return { ...result, rows: result.rows.slice() }
}

/** 기간 내 신규·재유입 리드 슬라이스(금액 컬럼 제외) — Compass 요약 집계 전용.
 * 인테이크와 같은 created_at OR last_inflow_at 기준을 쓴다. 신규 행의 last_inflow_at은 null일 수 있다.
 * 첫 페이지 exact count + 실제 수신 행 수 기준 전진으로 서버 max-rows가 작아도 누락하지 않는다.
 * maxRows 상한에 실제로 남은 행이 있을 때만 truncated=true. 캐시는 60초(down 10초). */
export async function getCompassLeadSliceByInflowRange(
  fromIso: string,
  toIso: string,
  options?: { maxRows?: number; ownerKeys?: readonly string[] },
): Promise<CompassSliceResult<CompassLeadSliceRow>> {
  const maxRows = options?.maxRows ?? COMPASS_SUMMARY_MAX_ROWS
  const cacheKey = `leadSlice:${truncateIsoToMinute(fromIso)}:${truncateIsoToMinute(toIso)}:${maxRows}:${compassOwnerCacheKey(options?.ownerKeys)}`
  try {
    return await memoize(
      cacheKey,
      async () => {
        const sb = createSupabaseAdminClient()
        // created_at OR last_inflow_at — Compass 는 신규 insert 때 last_inflow_at 을 비운다(lib/compass/inflow-window.ts).
        // last_inflow_at 만으로 거르면 한 번도 재유입하지 않은 신규 리드가 전부 빠진다(F12 와 같은 결함이 요약에 재발,
        // 2026-10-12 브리지 감사 2번). 정렬은 유일 키 id 하나 — OR 두 축 중 어느 쪽 시각으로 정렬할지가 없다.
        const inflowFilter = compassInflowWindowFilter(fromIso, toIso)
        const paged = await fetchSupabasePages<CompassLeadSliceRow>({
          maxRows,
          fetchPage: (from, to) =>
            withCompassOwner(sb
              .from("compass_leads_v")
              .select(COMPASS_LEAD_SLICE_COLUMNS, from === 0 ? { count: "exact" } : undefined)
              .or(inflowFilter)
              .order("id", { ascending: true })
              .range(from, to), options?.ownerKeys),
        })
        if (paged.error != null) return downSliceResult<CompassLeadSliceRow>(paged.error)
        return { rows: paged.data, down: false, truncated: paged.truncated }
      },
      {
        ttlMs: TTL_MS,
        downTtlMs: TTL_DOWN_MS,
        isDown: (result) => result.down === true,
        copy: copyCompassSliceResult,
      },
    )
  } catch (error) {
    return downSliceResult<CompassLeadSliceRow>(error)
  }
}

/** 리드별 활동 타임라인 — 고객 360 병합용. body는 서버 전용으로만 다룰 것.
 *  60초 메모(down은 10초) — lead_id 집합(정렬·중복 제거)+limitPerFetch로 키를 만든다. */
export async function getCompassActivitiesByLeadIds(
  leadIds: number[],
  limitPerFetch = 300,
): Promise<CompassResult<CompassActivityRow>> {
  const ids = [...new Set(leadIds)].filter((id) => Number.isInteger(id)).sort((a, b) => a - b)
  if (ids.length === 0) return ok([])
  const cacheKey = `activities:${limitPerFetch}:${foldLongKey(ids.join(","))}`
  try {
    return await memoize(
      cacheKey,
      async () => {
        const sb = createSupabaseAdminClient()
        const { data, error, count } = await sb
          .from("compass_activities_v")
          .select("*", { count: "exact" })
          .in("lead_id", ids)
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .limit(limitPerFetch)
        if (error) return downResult(error)
        const rows = (data ?? []) as CompassActivityRow[]
        return { ...ok(rows), total: count ?? rows.length, truncated: count == null ? rows.length >= limitPerFetch : count > rows.length }
      },
      { ttlMs: TTL_MS, downTtlMs: TTL_DOWN_MS, isDown: isCompassResultDown, copy: copyCompassResult },
    )
  } catch (error) {
    return downResult(error)
  }
}

/** 학원명 후보 조회 행 — KA 진행 서술 초안용(연락처 칼럼은 읽지 않는다). */
export interface CompassLeadByAcademyRow {
  id: number
  academy: string | null
  stage: string | null
  care_stage: string | null
  owner: string | null
  caller: string | null
  bd_owner: string | null
  next_action: string | null
  next_action_at: string | null
  updated_at: string | null
}

const ACADEMY_NAME_CHUNK = 12

/** PostgREST or() 안의 ilike 값 — 공백은 와일드카드로, 따옴표·역슬래시는 이스케이프해 값 전체를 인용한다. */
function academyIlikeClause(name: string): string | null {
  const core = name.trim().replace(/[*%_]/g, "").replace(/\s+/g, "*")
  if (!core) return null
  const quoted = `*${core}*`.replace(/\\/g, "\\\\").replace(/"/g, '\\"')
  return `academy.ilike."${quoted}"`
}

/**
 * 학원명(REV 장부 고객명)으로 Compass 리드 후보를 찾는다 — 부분 일치라 후보가 여럿 나올 수 있고,
 * 어느 리드를 쓸지는 호출부가 정규화 이름 비교로 고른다. 이름 매칭은 확정 연결이 아니라 서술 초안용 참고다.
 */
export async function getCompassLeadsByAcademyNames(names: string[]): Promise<CompassResult<CompassLeadByAcademyRow>> {
  const unique = [...new Set(names.map((name) => name.trim()).filter(Boolean))].sort()
  if (unique.length === 0) return ok([])
  const cacheKey = `leads:byAcademy:${foldLongKey(unique.join("|"))}`
  try {
    return await memoize(
      cacheKey,
      async () => {
        const sb = createSupabaseAdminClient()
        const rows: CompassLeadByAcademyRow[] = []
        for (let index = 0; index < unique.length; index += ACADEMY_NAME_CHUNK) {
          const clauses = unique.slice(index, index + ACADEMY_NAME_CHUNK).map(academyIlikeClause).filter((clause): clause is string => clause != null)
          if (clauses.length === 0) continue
          const { data, error } = await sb
            .from("compass_leads_v")
            .select("id,academy,stage,care_stage,owner,caller,bd_owner,next_action,next_action_at,updated_at")
            .or(clauses.join(","))
            .limit(500)
          if (error) return downResult(error)
          rows.push(...((data ?? []) as CompassLeadByAcademyRow[]))
        }
        return ok(rows)
      },
      { ttlMs: TTL_MS, downTtlMs: TTL_DOWN_MS, isDown: isCompassResultDown, copy: copyCompassResult },
    )
  } catch (error) {
    return downResult(error)
  }
}

/** 고객 전체 로그의 다음 페이지. 단건 고객의 전화로 확인한 리드 id만 전달한다. */
export async function getCompassActivityPage(
  leadIds: number[],
  options: { offset: number; limit: number; before?: string },
): Promise<CompassResult<CompassActivityRow>> {
  if (leadIds.length === 0) return { ...ok([]), total: 0, truncated: false }
  try {
    let query = createSupabaseAdminClient()
      .from("compass_activities_v")
      .select("*", { count: "exact" })
      .in("lead_id", [...new Set(leadIds)])
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
    if (options.before) query = query.lte("created_at", options.before)
    const { data, error, count } = await query.range(options.offset, options.offset + options.limit - 1)
    if (error) return downResult(error)
    const rows = (data ?? []) as CompassActivityRow[]
    return { ...ok(rows), total: count ?? options.offset + rows.length, truncated: count == null ? rows.length >= options.limit : count > options.offset + rows.length }
  } catch (error) {
    return downResult(error)
  }
}

export interface CompassRegionRow {
  id: number
  region: string | null
  academy?: string | null
  name?: string | null
  owner?: string | null
}

/** 지역 분석은 Compass 리드의 지역과 고객명·담당자 정보를 읽는다. 금액·활동 본문은 포함하지 않는다. */
export async function getCompassRegionRows(): Promise<CompassResult<CompassRegionRow>> {
  try {
    const sb = createSupabaseAdminClient()
    const result = await fetchSupabasePages<CompassRegionRow>({
      maxRows: 50_000,
      fetchPage: (from, to) => sb.from("compass_leads_v")
        .select("id,region,academy,name,owner", from === 0 ? { count: "exact" } : undefined)
        .order("id", { ascending: true }).range(from, to),
    })
    if (result.error) return downResult(result.error)
    return { ...ok(result.data), truncated: result.truncated }
  } catch (error) {
    return downResult(error)
  }
}

/** lead_id in(...) 한 번에 싣는 id 수 — PostgREST URL 길이 상한 대비. */
const ACTIVITY_LEAD_ID_CHUNK = 100
/** range 한 페이지 크기 — PostgREST 기본 행 상한(1000)과 같게 두고, 가득 차면 다음 페이지를 읽는다. */
const ACTIVITY_PAGE_SIZE = 1000

export interface CompassActivitySignalRow {
  lead_id: number
  kind: string | null
  actor: string | null
  /** 활동 시각 — "홈페이지 문의 뒤의 활동인가" 판정(lib/compass/lead-contact-sync)에 쓴다 */
  created_at: string | null
}

/** 주어진 kind 의 활동 신호(lead_id·kind·actor) — 리드 상태 자동 반영(lib/server/lead-contact-compass-sync)용.
 *  본문은 읽지 않는다. 사람 기록인지(자동 작성자 제외)는 lib/compass/lead-contact-sync 가 판정한다.
 *  행 상한에서 조용히 잘리면 "활동 없음"으로 오판하므로 페이지를 끝까지 넘긴다. 크론 전용이라
 *  메모이제이션하지 않는다 — 매시간 한 번 도는 조회라 직전 결과를 재사용할 이득이 없다. */
export async function getCompassActivitySignals(
  leadIds: number[],
  kinds: readonly string[],
): Promise<CompassResult<CompassActivitySignalRow>> {
  const ids = [...new Set(leadIds)].filter((id) => Number.isInteger(id)).sort((a, b) => a - b)
  if (ids.length === 0 || kinds.length === 0) return ok([])
  try {
    const sb = createSupabaseAdminClient()
    const rows: CompassActivitySignalRow[] = []
    for (let index = 0; index < ids.length; index += ACTIVITY_LEAD_ID_CHUNK) {
      const chunk = ids.slice(index, index + ACTIVITY_LEAD_ID_CHUNK)
      const paged = await fetchSupabasePages<CompassActivitySignalRow>({
        maxRows: Number.MAX_SAFE_INTEGER,
        pageSize: ACTIVITY_PAGE_SIZE,
        fetchPage: (from, to) =>
          sb
            .from("compass_activities_v")
            .select("lead_id, kind, actor, created_at", from === 0 ? { count: "exact" } : undefined)
            .in("lead_id", chunk)
            .in("kind", [...kinds])
            .order("id", { ascending: true })
            .range(from, to),
      })
      if (paged.error != null) return downResult(paged.error)
      if (paged.truncated) return downResult("Compass activity scan incomplete")
      rows.push(...paged.data)
    }
    return ok(rows)
  } catch (error) {
    return downResult(error)
  }
}

/** getCompassLatestActivityByPhoneKeys 결과 한 행 — 우리 전화 키 하나의 가장 최근 활동(본문 없음). */
export interface CompassLatestActivityRow {
  phone_key: string
  /** 활동이 달린 Compass 리드 id(같은 전화 키에 리드가 여럿이면 최신 활동이 달린 쪽). */
  lead_id: number
  /** 활동 시각 — compass_activities_v.created_at. */
  occurred_at: string
  kind: string | null
  actor: string | null
}

/** compass_leads_v 전화 키 스캔 상한 — crm.leads 전체(2026-09-14 기준 898행)에 넉넉한 폭주 방지선. */
const LATEST_ACTIVITY_LEAD_SCAN_MAX_ROWS = 50_000
/** 리드 id 청크당 활동 스캔 상한 — 넘으면 truncated. */
const LATEST_ACTIVITY_SCAN_MAX_ROWS = 50_000
/** 활동 청크를 동시에 몇 개까지 보낼지 — 원격 부하 모양을 순차에 가깝게 유지한다. */
const LATEST_ACTIVITY_CHUNK_CONCURRENCY = 4

interface CompassLeadKeyScanRow {
  id: number
  phone_key: string | null
}

interface CompassActivityScanRow {
  id: number
  lead_id: number
  kind: string | null
  actor: string | null
  created_at: string
}

/**
 * 전화 키 목록 → 키별 가장 최근 활동(occurred_at·kind·actor) — 통합 고객 "마지막 연락" 읽기 모델(CT8)용.
 *
 *  * 조인할 수 없는 키(9자리 미만·자리표시·더미 번호 — isJoinableCompassPhoneKey, lead-contact-sync 와 같은 규칙)는
 *    받아도 버린다. 더미 번호 키로 붙인 활동은 같은 더미를 친 **남의** Compass 리드 것이다(호출부 compassJoinPhoneKey 가
 *    이미 거르지만 여기서도 막는다).
 *
 *  * 필요한 컬럼만 읽는다 — 리드는 id·phone_key, 활동은 id·lead_id·kind·actor·created_at(본문 없음).
 *  * 전화 키 → 리드: compass_leads_v.phone_key 는 뷰 안의 정규식 계산 컬럼이라 `.in("phone_key", …)` 도
 *    호출마다 crm.leads 를 전부 훑는다. 키 수천 개를 300개씩 나눠 같은 스캔을 수십 번 도는 대신
 *    id·phone_key 두 컬럼을 range 페이지네이션으로 한 번 훑고 우리 키 집합과의 교집합만 남긴다
 *    (원격 부하는 `.in` 한 번과 같고 왕복은 줄어든다). 우리와 무관한 키는 결과·메모에 싣지 않는다.
 *  * 리드 → 활동: lead_id 를 100개씩 나눠 kind 로 거르고 id 순 range 페이지네이션으로 끝까지 읽은 뒤
 *    리드별 최신 1건을 고른다. options.excludeActors 에 든 작성자(자동 기록)는 건너뛴다.
 *  * fail-soft — 절대 throw 하지 않는다. 한 조회라도 실패하면 down(행 없음), 스캔 상한에 닿으면
 *    truncated(받은 만큼으로 계산 — 호출부가 "일부만 반영"으로 표시한다).
 *  * 60초 메모(down은 10초) — 키 집합·kind·제외 작성자로 키를 만든다.
 */
export async function getCompassLatestActivityByPhoneKeys(
  phoneKeys: string[],
  options: { kinds: readonly string[]; excludeActors?: Iterable<string> },
): Promise<CompassResult<CompassLatestActivityRow>> {
  const keys = [...new Set(phoneKeys.map((key) => key?.trim()).filter(isJoinableCompassPhoneKey))].sort()
  const kinds = [...new Set(options.kinds.filter(Boolean))].sort()
  if (keys.length === 0 || kinds.length === 0) return ok([])
  const excluded = [...new Set(options.excludeActors ?? [])].sort()
  const excludedSet = new Set(excluded)
  const cacheKey = `latestActivity:${kinds.join(",")}:${foldLongKey(excluded.join(","))}:${foldLongKey(keys.join(","))}`
  try {
    return await memoize(
      cacheKey,
      async () => {
        const sb = createSupabaseAdminClient()
        const ourKeys = new Set(keys)

        // 1) 전화 키 → Compass 리드 id(교집합만).
        const leadScan = await fetchSupabasePages<CompassLeadKeyScanRow>({
          maxRows: LATEST_ACTIVITY_LEAD_SCAN_MAX_ROWS,
          concurrent: true,
          fetchPage: (from, to) =>
            sb
              .from("compass_leads_v")
              .select("id, phone_key", from === 0 ? { count: "exact" } : undefined)
              .order("id", { ascending: true })
              .range(from, to),
        })
        if (leadScan.error != null) return downResult<CompassLatestActivityRow>(leadScan.error)
        let truncated = leadScan.truncated
        const phoneKeyByLeadId = new Map<number, string>()
        for (const lead of leadScan.data) {
          const key = lead.phone_key?.trim()
          if (key && ourKeys.has(key)) phoneKeyByLeadId.set(lead.id, key)
        }
        const leadIds = [...phoneKeyByLeadId.keys()].sort((a, b) => a - b)
        if (leadIds.length === 0) return { rows: [], down: false, truncated }

        // 2) 리드 id → 최신 활동(청크 단위, 제한된 동시성).
        const chunks: number[][] = []
        for (let index = 0; index < leadIds.length; index += ACTIVITY_LEAD_ID_CHUNK) {
          chunks.push(leadIds.slice(index, index + ACTIVITY_LEAD_ID_CHUNK))
        }
        const latestByLeadId = new Map<number, CompassActivityScanRow>()
        for (let start = 0; start < chunks.length; start += LATEST_ACTIVITY_CHUNK_CONCURRENCY) {
          const batch = chunks.slice(start, start + LATEST_ACTIVITY_CHUNK_CONCURRENCY)
          const results = await Promise.all(
            batch.map((chunk) =>
              fetchSupabasePages<CompassActivityScanRow>({
                maxRows: LATEST_ACTIVITY_SCAN_MAX_ROWS,
                fetchPage: (from, to) =>
                  sb
                    .from("compass_activities_v")
                    .select("id, lead_id, kind, actor, created_at", from === 0 ? { count: "exact" } : undefined)
                    .in("lead_id", chunk)
                    .in("kind", kinds)
                    .order("id", { ascending: true })
                    .range(from, to),
              }),
            ),
          )
          for (const result of results) {
            if (result.error != null) return downResult<CompassLatestActivityRow>(result.error)
            if (result.truncated) truncated = true
            for (const activity of result.data) {
              const actor = activity.actor?.trim()
              if (actor && excludedSet.has(actor)) continue
              const time = new Date(activity.created_at).getTime()
              if (Number.isNaN(time)) continue
              const current = latestByLeadId.get(activity.lead_id)
              if (!current || time > new Date(current.created_at).getTime()) {
                latestByLeadId.set(activity.lead_id, activity)
              }
            }
          }
        }

        // 3) 전화 키별로 접는다 — 같은 키에 Compass 리드가 여럿이면 가장 최근 활동 하나.
        const latestByPhoneKey = new Map<string, CompassLatestActivityRow>()
        for (const [leadId, activity] of latestByLeadId) {
          const phoneKey = phoneKeyByLeadId.get(leadId)
          if (!phoneKey) continue
          const current = latestByPhoneKey.get(phoneKey)
          if (!current || new Date(activity.created_at).getTime() > new Date(current.occurred_at).getTime()) {
            latestByPhoneKey.set(phoneKey, {
              phone_key: phoneKey,
              lead_id: leadId,
              occurred_at: activity.created_at,
              kind: activity.kind,
              actor: activity.actor,
            })
          }
        }
        const rows = [...latestByPhoneKey.values()].sort((a, b) => a.phone_key.localeCompare(b.phone_key))
        return { rows, down: false, truncated }
      },
      { ttlMs: TTL_MS, downTtlMs: TTL_DOWN_MS, isDown: isCompassResultDown, copy: copyCompassResult },
    )
  } catch (error) {
    return downResult(error)
  }
}

/** 소재 단위 일별 성과(크리에이티브 포함) — Summary/광고 탭 소재 CPL 카드용.
 *  60초 메모(down은 10초) — (fromDay, toDay) 범위 문자열이 그대로 키다. */
export async function getCompassAdsDaily(
  fromDay: string,
  toDay: string,
): Promise<CompassResult<CompassAdDailyRow>> {
  const cacheKey = `ads:${fromDay}:${toDay}`
  try {
    return await memoize(
      cacheKey,
      async () => {
        const sb = createSupabaseAdminClient()
        // PostgREST max-rows(1000)에서 최신 일자가 조용히 잘리던 것을 막는다(lib/supabase/pagination.ts).
        // 정렬 키는 유일해야 한다 — crm.meta_ad_daily PK (day, ad_id).
        const paged = await fetchSupabasePages<CompassAdDailyRow>({
          maxRows: 3000,
          concurrent: true,
          fetchPage: (from, to) =>
            sb
              .from("compass_ads_v")
              .select("*", from === 0 ? { count: "exact" } : undefined)
              .gte("day", fromDay)
              .lte("day", toDay)
              .order("day", { ascending: true })
              .order("ad_id", { ascending: true })
              .range(from, to),
        })
        if (paged.error != null) return downResult(paged.error)
        return { ...ok(paged.data), truncated: paged.truncated }
      },
      { ttlMs: TTL_MS, downTtlMs: TTL_DOWN_MS, isDown: isCompassResultDown, copy: copyCompassResult },
    )
  } catch (error) {
    return downResult(error)
  }
}

/** 광고세트 단위 일별 성과. 60초 메모(down은 10초) — (fromDay, toDay) 범위가 키다. */
export async function getCompassAdsetsDaily(
  fromDay: string,
  toDay: string,
): Promise<CompassResult<CompassAdsetDailyRow>> {
  const cacheKey = `adsets:${fromDay}:${toDay}`
  try {
    return await memoize(
      cacheKey,
      async () => {
        const sb = createSupabaseAdminClient()
        // 정렬 키는 유일해야 한다 — crm.ad_adset_daily PK (day, adset_id).
        const paged = await fetchSupabasePages<CompassAdsetDailyRow>({
          maxRows: 3000,
          concurrent: true,
          fetchPage: (from, to) =>
            sb
              .from("compass_adsets_v")
              .select("*", from === 0 ? { count: "exact" } : undefined)
              .gte("day", fromDay)
              .lte("day", toDay)
              .order("day", { ascending: true })
              .order("adset_id", { ascending: true })
              .range(from, to),
        })
        if (paged.error != null) return downResult(paged.error)
        return { ...ok(paged.data), truncated: paged.truncated }
      },
      { ttlMs: TTL_MS, downTtlMs: TTL_DOWN_MS, isDown: isCompassResultDown, copy: copyCompassResult },
    )
  } catch (error) {
    return downResult(error)
  }
}

/** 데모 실측 레코드(기간) — 캘린더 compass_demo 소스·CRM 홈 지휘대용.
 *  60초 메모(down은 10초) — (fromDay, toDay) 범위가 키다. */
export async function getCompassDemos(
  fromDay: string,
  toDay: string,
  ownerKeys?: readonly string[],
): Promise<CompassResult<CompassDemoRow>> {
  const cacheKey = `demos:${fromDay}:${toDay}:${compassOwnerCacheKey(ownerKeys)}`
  try {
    return await memoize(
      cacheKey,
      async () => {
        const sb = createSupabaseAdminClient()
        // 예전에는 limit 없이 읽어 max-rows 에서 조용히 잘렸다. 정렬 키 (day, id) — id 는 PK.
        const paged = await fetchSupabasePages<CompassDemoRow>({
          maxRows: 5000,
          concurrent: true,
          fetchPage: (from, to) =>
            withCompassOwner(sb
              .from("compass_demos_v")
              .select("*", from === 0 ? { count: "exact" } : undefined)
              .gte("day", fromDay)
              .lte("day", toDay)
              .order("day", { ascending: true })
              .order("id", { ascending: true })
              .range(from, to), ownerKeys, ["owner"]),
        })
        if (paged.error != null) return downResult(paged.error)
        return { ...ok(paged.data), truncated: paged.truncated }
      },
      { ttlMs: TTL_MS, downTtlMs: TTL_DOWN_MS, isDown: isCompassResultDown, copy: copyCompassResult },
    )
  } catch (error) {
    return downResult(error)
  }
}

/**
 * 쇼룸 확정 크론용 — 링크된 Compass 리드들의 「쇼룸 데모」·잡힘(booked) 회차 중 fromDay 이후(lib/server/showroom-compass-confirm.ts).
 * `at`(회차 시각)은 20261106_showroom_booking_compass_confirm.sql 이 뷰 끝에 붙인 칸이다 — 미적용이면 42703 → down(크론이 건너뛴다).
 * 메모하지 않는다: 크론이 5분마다 새로 읽어야 방금 잡힌 회차를 놓치지 않는다. 리드 id 당 회차는 몇 건이라 행 상한에 닿지 않는다.
 */
export async function getCompassShowroomDemoRounds(
  leadIds: readonly number[],
  fromDay: string,
): Promise<CompassResult<CompassShowroomDemoRound>> {
  const ids = [...new Set(leadIds)].filter((id) => Number.isInteger(id)).sort((a, b) => a - b)
  if (ids.length === 0) return ok([])
  try {
    const sb = createSupabaseAdminClient()
    const rows: CompassShowroomDemoRound[] = []
    for (let index = 0; index < ids.length; index += LEAD_ID_CHUNK) {
      const chunk = ids.slice(index, index + LEAD_ID_CHUNK)
      const { data, error } = await sb
        .from("compass_demos_v")
        .select("id, lead_id, kind, status, owner, memo, at")
        .in("lead_id", chunk)
        .eq("kind", "demo")
        .eq("memo", COMPASS_SHOWROOM_DEMO_MEMO)
        .eq("status", "booked")
        .gte("day", fromDay)
        .order("id", { ascending: true })
      if (error) return downResult(error)
      rows.push(...((data ?? []) as CompassShowroomDemoRound[]))
    }
    return ok(rows)
  } catch (error) {
    return downResult(error)
  }
}

/** 캘린더 미러(기간) — 데모 외 마케팅 일정 포함, 제목·시각·담당·Compass 리드 링크.
 *  60초 메모(down은 10초) — (fromDay, toDay) 범위가 키다. */
export async function getCompassCalEvents(
  fromDay: string,
  toDay: string,
): Promise<CompassResult<CompassCalEventRow>> {
  const cacheKey = `calEvents:${fromDay}:${toDay}`
  try {
    return await memoize(
      cacheKey,
      async () => {
        const sb = createSupabaseAdminClient()
        // 예전에는 limit 없이 읽어 max-rows 에서 조용히 잘렸다. 정렬 키 (day, key) — key 는 PK.
        const paged = await fetchSupabasePages<CompassCalEventRow>({
          maxRows: 5000,
          concurrent: true,
          fetchPage: (from, to) =>
            sb
              .from("compass_cal_events_v")
              .select("*", from === 0 ? { count: "exact" } : undefined)
              .gte("day", fromDay)
              .lte("day", toDay)
              .order("day", { ascending: true })
              .order("key", { ascending: true })
              .range(from, to),
        })
        if (paged.error != null) return downResult(paged.error)
        return { ...ok(paged.data), truncated: paged.truncated }
      },
      { ttlMs: TTL_MS, downTtlMs: TTL_DOWN_MS, isDown: isCompassResultDown, copy: copyCompassResult },
    )
  } catch (error) {
    return downResult(error)
  }
}

/** 매출 스냅샷(월 배열) — rev-sheet 대조 배지용 합계 소스. month 형식은 Compass 원본을 따른다.
 *  60초 메모(down은 10초) — 월 목록을 정렬·중복 제거해 조인한 문자열이 키다. */
export async function getCompassRevenue(
  months: string[],
): Promise<CompassResult<CompassRevenueRow>> {
  const uniq = [...new Set(months.filter(Boolean))].sort()
  if (uniq.length === 0) return ok([])
  const cacheKey = `revenue:${foldLongKey(uniq.join(","))}`
  try {
    return await memoize(
      cacheKey,
      async () => {
        const sb = createSupabaseAdminClient()
        const paged = await fetchSupabasePages<CompassRevenueRow>({
          maxRows: 10_000,
          fetchPage: (from, to) =>
            sb
              .from("compass_revenue_v")
              .select("*", from === 0 ? { count: "exact" } : undefined)
              .in("month", uniq)
              .order("id", { ascending: true })
              .range(from, to),
        })
        if (paged.error != null) return downResult(paged.error)
        // 금액 대조는 부분 합계를 전체 실적으로 표시하면 안 된다.
        if (paged.truncated) return downResult("Compass revenue scan incomplete")
        return ok(paged.data)
      },
      { ttlMs: TTL_MS, downTtlMs: TTL_DOWN_MS, isDown: isCompassResultDown, copy: copyCompassResult },
    )
  } catch (error) {
    return downResult(error)
  }
}

/** count 전용 조회 결과 — CompassResult<T>의 count 버전(행 배열이 필요 없는 head:true 집계용). */
export interface CompassCountResult {
  count: number
  down: boolean
  error?: string
}

function downCount(error: unknown): CompassCountResult {
  const message = error instanceof Error ? error.message : String(error)
  console.error("[compass-bridge] query failed:", message)
  return { count: 0, down: true, error: message }
}

function copyCountResult(result: CompassCountResult): CompassCountResult {
  return { ...result }
}

/** 다음 액션 임박(기간) — now~+withinHours 사이 next_action_at 행. CRM 홈 지휘대 밴드용.
 *  60초 메모(down은 10초) — 인자는 withinHours(시각 아님)뿐이라 그대로 키로 쓴다. 내부에서
 *  Date.now()로 계산하는 now~until 경계는 캐시 미스일 때만 새로 계산되므로, 최대 60초까지는
 *  "그때 시점 기준" 창이 재사용된다 — 다른 모든 60초 메모와 같은 수준의 신선도다. */
export async function getCompassUpcomingActions(
  withinHours: number,
  ownerKeys?: readonly string[],
): Promise<CompassResult<CompassLeadRow>> {
  const cacheKey = `upcomingActions:${withinHours}:${compassOwnerCacheKey(ownerKeys)}`
  try {
    return await memoize(
      cacheKey,
      async () => {
        const sb = createSupabaseAdminClient()
        const nowIso = new Date().toISOString()
        const untilIso = new Date(Date.now() + withinHours * 60 * 60 * 1000).toISOString()
        // 종료된 고객관리 건은 빼고 센다 — Compass 알림(lib/reminderFeedSql.ts)과 같은 조건. .neq 는 null 을 빼므로 .or 로.
        const { data, error, count } = await withCompassOwner(sb
          .from("compass_leads_v")
          .select("*", { count: "exact" })
          .gte("next_action_at", nowIso)
          .lte("next_action_at", untilIso)
          .or("care_stage.is.null,care_stage.neq.closed")
          .order("next_action_at", { ascending: true })
          .order("id", { ascending: true })
          .limit(500), ownerKeys)
        if (error) return downResult(error)
        const rows = (data ?? []) as CompassLeadRow[]
        return { ...ok(rows), total: count ?? rows.length, truncated: count == null ? rows.length >= 500 : count > rows.length }
      },
      { ttlMs: TTL_MS, downTtlMs: TTL_DOWN_MS, isDown: isCompassResultDown, copy: copyCompassResult },
    )
  } catch (error) {
    return downResult(error)
  }
}

/** BD인계 진행 건수 — stage='bd' AND bd_paid_at IS NULL. CRM 홈 지휘대 밴드용.
 *  60초 메모(down은 10초) — 인자가 없어 키는 고정 문자열이다. */
export async function getCompassBdOpenCount(ownerKeys?: readonly string[]): Promise<CompassCountResult> {
  try {
    return await memoize(
      `bdOpenCount:${compassOwnerCacheKey(ownerKeys)}`,
      async () => {
        const sb = createSupabaseAdminClient()
        const { count, error } = await withCompassOwner(sb
          .from("compass_leads_v")
          .select("id", { head: true, count: "exact" })
          .eq("stage", "bd")
          .is("bd_paid_at", null), ownerKeys)
        if (error) return downCount(error)
        return { count: count ?? 0, down: false }
      },
      {
        ttlMs: TTL_MS,
        downTtlMs: TTL_DOWN_MS,
        isDown: (result) => result.down === true,
        copy: copyCountResult,
      },
    )
  } catch (error) {
    return downCount(error)
  }
}

// isCompassBridgeDown 전용 TTL — 배지 갱신 주기라 다른 조회보다 짧다. down(끊김) 판정이면
// 10초로 더 줄여 복구가 빨리 반영되게 한다(위 TTL_DOWN_MS와 같은 값이지만 의도를 분리해 이름 붙였다).
const TTL_BRIDGE_STATUS_MS = 15_000
const TTL_BRIDGE_STATUS_DOWN_MS = 10_000

/** 연결 상태 점검 — V6 배지용. head count 한 번으로 브리지 생사만 본다.
 *  15초 메모, 끊김(true) 판정이면 10초로 줄여 복구를 더 빨리 반영한다. */
export async function isCompassBridgeDown(): Promise<boolean> {
  try {
    return await memoize(
      "bridgeStatus",
      async () => {
        const sb = createSupabaseAdminClient()
        const { error } = await sb
          .from("compass_leads_v")
          .select("id", { head: true, count: "exact" })
        return Boolean(error)
      },
      {
        ttlMs: TTL_BRIDGE_STATUS_MS,
        downTtlMs: TTL_BRIDGE_STATUS_DOWN_MS,
        isDown: (down) => down === true,
        // boolean은 값 타입이라 mutate될 수 없다 — 인터페이스를 맞추려 항등 함수로 둔다.
        copy: (down) => down,
      },
    )
  } catch {
    return true
  }
}

// ---------------------------------------------------------------------------
// 현황 "오늘 연락"(C안 ①, 2026-09-25) 전용 조회 둘 — 추가만(기존 함수 시그니처 불변), 읽기 전용, 절대 throw 하지 않음.
// Compass 결과는 호출부(lib/repositories/crm-today-contacts.ts)가 Data Cache(unstable_cache) 밖에서 부른다 —
// down 이 60초 동안 굳지 않게, 여기의 짧은 메모(60초, down 10초)만 탄다.
// ---------------------------------------------------------------------------

/** 다음 액션 기간 조회 한 행 — 금액·이메일·메모 칼럼은 읽지 않는다. next_action 문구는 표시 전용(저장·복제 금지). */
export interface CompassNextActionRow {
  id: number
  academy: string | null
  name: string | null
  phone_key: string | null
  stage: string | null
  owner: string | null
  caller: string | null
  bd_owner: string | null
  care_stage: string | null
  next_action_at: string
  next_action: string | null
  created_at: string
  updated_at: string | null
  last_inflow_at: string | null
}

const COMPASS_NEXT_ACTION_COLUMNS = [
  "id",
  "academy",
  "name",
  "phone_key",
  "stage",
  "owner",
  "caller",
  "bd_owner",
  "care_stage",
  "next_action_at",
  "next_action",
  "created_at",
  "updated_at",
  "last_inflow_at",
].join(", ")

/** 다음 액션 기간 조회 기본 상한 — crm.leads 전체(2026-09 약 900행)에 넉넉한 폭주 방지선. */
const COMPASS_NEXT_ACTIONS_DEFAULT_MAX_ROWS = 2_000

/** ISO 를 Date 로 한 번 통과시켜 정규화 — 필터 구문에 형식이 어긋난 문자열이 끼어들지 않게. 잘못되면 null. */
function canonicalBridgeIso(value: string): string | null {
  const ms = new Date(value).getTime()
  return Number.isNaN(ms) ? null : new Date(ms).toISOString()
}

/**
 * next_action_at 이 [fromIso, toIso] 안인 Compass 리드(단계·종료 여부 필터 없음 — 순수 모듈이 거른다).
 * getCompassUpcomingActions(now~+48시간, select *, limit 500)와 달리 **지난 다음 액션**까지 읽고, 슬림 칼럼만,
 * range 페이지네이션(count exact → truncated)으로 읽는다. 잘못된 ISO 는 down.
 * order: 정렬 방향(기본 asc) — 상한에서 잘릴 때 남길 쪽을 고른다(desc = 최근 행 먼저, 가장 오래된 행이 먼저 잘림).
 * 타이브레이커 id 도 같은 방향이다(페이지 사이 전순서).
 * 60초 메모(down은 10초) — 키는 분 단위로 자른 기간 + maxRows + 방향.
 */
export async function getCompassNextActionsInRange(
  fromIso: string,
  toIso: string,
  options?: { maxRows?: number; order?: "asc" | "desc" },
): Promise<CompassSliceResult<CompassNextActionRow>> {
  const from = canonicalBridgeIso(fromIso)
  const to = canonicalBridgeIso(toIso)
  if (!from || !to) return downSliceResult<CompassNextActionRow>(new Error("compass next actions: invalid range"))
  const maxRows = Math.max(1, Math.floor(options?.maxRows ?? COMPASS_NEXT_ACTIONS_DEFAULT_MAX_ROWS))
  const ascending = options?.order !== "desc"
  const cacheKey = `nextActions:${truncateIsoToMinute(from)}:${truncateIsoToMinute(to)}:${maxRows}:${ascending ? "asc" : "desc"}`
  try {
    return await memoize(
      cacheKey,
      async () => {
        const sb = createSupabaseAdminClient()
        const paged = await fetchSupabasePages<CompassNextActionRow>({
          maxRows,
          concurrent: true,
          fetchPage: (start, end) =>
            sb
              .from("compass_leads_v")
              .select(COMPASS_NEXT_ACTION_COLUMNS, start === 0 ? { count: "exact" } : undefined)
              .gte("next_action_at", from)
              .lte("next_action_at", to)
              .order("next_action_at", { ascending })
              .order("id", { ascending })
              .range(start, end),
        })
        if (paged.error != null) return downSliceResult<CompassNextActionRow>(paged.error)
        return { rows: paged.data, down: false, truncated: paged.truncated }
      },
      {
        ttlMs: TTL_MS,
        downTtlMs: TTL_DOWN_MS,
        isDown: (result) => result.down === true,
        copy: copyCompassSliceResult,
      },
    )
  } catch (error) {
    return downSliceResult<CompassNextActionRow>(error)
  }
}

/** 전화 키 → Compass 리드 인덱스 한 행 — 조인·대표 행 선택·담당 표시에 필요한 칼럼만(이름·학원·금액 없음). */
export interface CompassLeadIndexRow {
  phone_key: string
  id: number
  stage: string | null
  owner: string | null
  caller: string | null
  bd_owner: string | null
  care_stage: string | null
  next_action_at: string | null
  created_at: string
  updated_at: string | null
  last_inflow_at: string | null
}

interface CompassLeadIndexScanRow extends Omit<CompassLeadIndexRow, "phone_key"> {
  phone_key: string | null
}

const COMPASS_LEAD_INDEX_COLUMNS = [
  "id",
  "phone_key",
  "stage",
  "owner",
  "caller",
  "bd_owner",
  "care_stage",
  "next_action_at",
  "created_at",
  "updated_at",
  "last_inflow_at",
].join(", ")

/**
 * 전화 키 목록 → 그 키를 가진 Compass 리드 전부(같은 키 다건 포함 — 대표 행은 호출부가 overlay.ts
 * pickRepresentativeCompassRow 로 고른다). `.in("phone_key", …)` 300개 청크 대신 compass_leads_v 슬림 칼럼을
 * id 순 range 로 한 번 훑고 우리 키 집합과의 교집합만 남긴다(키 수와 무관하게 1~2 왕복 — 약 900행).
 * 우리와 무관한 키는 결과·메모에 싣지 않는다. 조인할 수 없는 키(9자리 미만·자리표시·더미 번호 — isJoinableCompassPhoneKey,
 * lib/crm/last-contact.ts compassJoinPhoneKey·lead-contact-sync 와 같은 규칙)는 버린다. 상한에 닿으면 truncated.
 * 60초 메모(down은 10초) — 키 집합(정렬·중복 제거)이 키다.
 */
export async function getCompassLeadIndexByPhoneKeys(
  phoneKeys: string[],
): Promise<CompassResult<CompassLeadIndexRow>> {
  const keys = [
    ...new Set(
      phoneKeys
        .map((key) => key?.trim())
        .filter(isJoinableCompassPhoneKey),
    ),
  ].sort()
  if (keys.length === 0) return ok([])
  const cacheKey = `leadIndex:${foldLongKey(keys.join(","))}`
  try {
    return await memoize(
      cacheKey,
      async () => {
        const sb = createSupabaseAdminClient()
        const ourKeys = new Set(keys)
        const scan = await fetchSupabasePages<CompassLeadIndexScanRow>({
          maxRows: LATEST_ACTIVITY_LEAD_SCAN_MAX_ROWS,
          concurrent: true,
          fetchPage: (from, to) =>
            sb
              .from("compass_leads_v")
              .select(COMPASS_LEAD_INDEX_COLUMNS, from === 0 ? { count: "exact" } : undefined)
              .order("id", { ascending: true })
              .range(from, to),
        })
        if (scan.error != null) return downResult<CompassLeadIndexRow>(scan.error)
        const rows: CompassLeadIndexRow[] = []
        for (const row of scan.data) {
          const key = row.phone_key?.trim()
          if (key && ourKeys.has(key)) rows.push({ ...row, phone_key: key })
        }
        return { rows, down: false, truncated: scan.truncated }
      },
      { ttlMs: TTL_MS, downTtlMs: TTL_DOWN_MS, isDown: isCompassResultDown, copy: copyCompassResult },
    )
  } catch (error) {
    return downResult(error)
  }
}


/** Minimal secondary context for existing NEO IDs. Identity only: never return
 * crm.neo_accounts financial overlays to their Home source (circular freshness).
 * Same authorized server bridge as other Compass reads; no new grants or writes.
 */
export interface CompassNeoSupplementContext {
  refs: { external_id: string; lead_id: number }[]
  leads: { id: number; academy: string | null; owner: string | null; stage: string | null; updated_at: string | null }[]
  checkedAt: string
  down: boolean
}
export async function getCompassNeoSupplementContext(accountIds: readonly string[]): Promise<CompassNeoSupplementContext> {
  const ids = [...new Set(accountIds)].sort()
  if (ids.length > 100 || ids.some((id) => !/^[A-Za-z0-9_-]{1,100}$/.test(id))) throw new Error("Invalid supplemental account selection")
  const unavailable = (): CompassNeoSupplementContext => ({ refs: [], leads: [], checkedAt: new Date().toISOString(), down: true })
  if (!ids.length) return { refs: [], leads: [], checkedAt: new Date().toISOString(), down: false }
  try {
    return await memoize(`neoSupplement:${foldLongKey(ids.join(","))}`, async () => {
      const sb = createSupabaseAdminClient()
      const refs = await sb.from("compass_lead_refs_v").select("external_id,lead_id").eq("system", "neocrm_account").in("external_id", ids).limit(1001)
      if (refs.error || !refs.data || refs.data.length >= 1001) return unavailable()
      // Reject provider scope drift before a second query or caching the response.
      if (refs.data.some((row) => !ids.includes(row.external_id) || !Number.isSafeInteger(row.lead_id) || row.lead_id <= 0)) return unavailable()
      const leadIds = [...new Set(refs.data.map((row) => row.lead_id))]
      if (!leadIds.length) return { refs: [], leads: [], checkedAt: new Date().toISOString(), down: false }
      const leads = await sb.from("compass_leads_v").select("id,academy,owner,stage,updated_at").in("id", leadIds).limit(1001)
      if (leads.error || !leads.data || leads.data.length >= 1001) return unavailable()
      if (leads.data.some((row) => !leadIds.includes(row.id)) || new Set(leads.data.map((row) => row.id)).size !== leads.data.length) return unavailable()
      return { refs: refs.data, leads: leads.data, checkedAt: new Date().toISOString(), down: false }
    }, {
      ttlMs: TTL_MS, downTtlMs: TTL_DOWN_MS, isDown: (value) => value.down,
      copy: (value) => ({ ...value, refs: value.refs.map((row) => ({ ...row })), leads: value.leads.map((row) => ({ ...row })) }),
    })
  } catch {
    // Raw provider messages may include account identifiers. Never emit them here.
    return unavailable()
  }
}
