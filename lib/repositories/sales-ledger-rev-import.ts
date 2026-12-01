import "server-only"

import { createHash } from "node:crypto"

import { revalidateTag, unstable_cache } from "next/cache"

import { normalizedAccountKey } from "@/lib/branch/account-key"
import { dealHasColorData, readRevMonthWeekMismatch, readRevPendingCells, splitMonthConfidence } from "@/lib/branch/computations/rev-confirmed"
import { businessFy } from "@/lib/branch/fiscal"
import { describeSyncRuntime } from "@/lib/branch/sync/write-guard"
import { listBranchRevDealsFresh, type BranchRevDeal } from "@/lib/repositories/branch-deals"
import { SALES_LEDGER_IMPORTS_CACHE_TAG } from "@/lib/repositories/sales-ledger-imports"
import { createSupabaseAdminClient } from "@/lib/supabase/admin"

// 자체 DB화 재동기화: 시트 미러(branch_rev_deals)를 버전드 DB 임포트(branch_rev_lines /
// branch_rev_period_entries)로 스냅샷하고 active_sources를 그 런으로 전환한다. 이후 앱은
// readRevDealsFromActiveImport로 이 런을 원천 삼아 읽는다(시트 재참조 없음).
//
// 충실도 핵심: 원본 raw(=.row 84칸)를 branch_rev_lines.raw에 그대로 실어, 재구성 시
// weeklyPaymentsFromRaw 폴백이 원본과 동일한 주차·불일치를 복원하게 한다. 월/확도는
// period_entries(월×확도 분해)로 정확 복원. weekly-close 스냅샷과 달리 raw.row를
// 보존하는 것이 유일하지만 결정적인 차이다.

const FISCAL_MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const INSERT_CHUNK = 400

// 캡처 버전 — checksum 프리픽스이자 run 의 parser_version(= 캡처 버전 라벨). 캡처 의미(어떤 값을
// 엔트리로 남기는가)가 바뀔 때만 올린다. 같은 프리픽스로 같은 checksum 이 나오면 같은 의미의 캡처다
// (dedupe 의 근거). v2(2026-10-15): 부호 있는 확도 성분과 명시 0원 월을 엔트리로 보존 — v1 run 은 이
// 값을 잃었을 수 있어 재사용하지 않는다.
// v3(2026-11-25, 12/1 시트 잠금 준비 — F-08·F-09): 시간에 따라 바뀌는 확도를 캡처에 굳히지 않는다.
//   - 색 데이터가 없는 행은 확도 없이 format_unavailable 엔트리로 남긴다 — 읽을 때 캐논이 그때의 KST 영업월로
//     무색상 폴백을 판정한다(v2 는 캡처한 달 기준 확정/예상을 굳혀 미러 경로와 달이 바뀌면 어긋났다).
//   - 빨간 예정 칸은 캡처 시점에 확정으로 올리지 않는다(raw.pendingCells 가 줄에 남아 읽을 때 올린다).
//   - checksum 이 파싱 날짜·캡처 달에 따라 바뀌지 않는다(revImportChecksum) — 얼린 시트를 다시 읽으면 dedupe 된다.
// v4(2026-12-01, R-31): 빨간 예정 칸(raw.pendingCells)이 있는 달은 파서 맵을 자르지 않고 그대로 남긴다 — v3 는 확정을
//   순액으로 잘라 둔 뒤 읽을 때 예정 칸을 또 더해 뒤 주차 환불을 두 번 뺐다. v3 run 을 같은 checksum 으로 재사용하지 않는다.
//
// 이 라벨 이전에 만들어진 run 은 전부 컬럼 기본값 'sales-ledger-import-v1'(v2 데이터로 캡처했어도)이라
// captureVersionRank 가 1 로 읽는다 — 하위 호환: 그 run 위로는 언제나 활성화할 수 있다.
export const REV_IMPORT_CAPTURE_VERSION = "rev-native:v4"

/**
 * 캡처 버전 라벨의 순위. "rev-native:v2" → 2, 컬럼 기본값 "sales-ledger-import-v1" → 1,
 * 알 수 없는 문자열·NULL → 0(가장 낮음 — 활성화를 막지 않는다).
 */
export function captureVersionRank(version: string | null | undefined): number {
  const match = /v(\d+)$/i.exec((version ?? "").trim())
  return match ? Number(match[1]) : 0
}

/** 단조성: 활성 run 의 라벨이 후보보다 엄격히 높을 때만 포인터를 유지한다(같거나 낮으면 덮는다). */
export function shouldKeepActiveRevImport(activeVersion: string | null | undefined, candidateVersion: string): boolean {
  return captureVersionRank(activeVersion) > captureVersionRank(candidateVersion)
}

export interface RevDbImportResult {
  runId: string
  fiscalYear: number
  lineCount: number
  entryCount: number
  activated: boolean
  // 이 run이 캡처된 시각(started_at ISO) — dedupe 시 기존 run의 시각
  capturedAt: string
  // 동일 checksum의 기존 succeeded run을 재사용했으면 true (새 run 생성 없음)
  deduped: boolean
  // 이 캡처의 버전 라벨(REV_IMPORT_CAPTURE_VERSION). run 의 parser_version 과 같다.
  captureVersion: string
  // activate 를 요청했지만 활성 run 이 더 높은 캡처 버전이라 포인터를 유지한 사유. activated=false 일 때만.
  keptReason?: string
}

function toNumber(value: unknown): number {
  const numeric = Number(value ?? 0)
  return Number.isFinite(numeric) ? numeric : 0
}

function recordKeyOf(deal: BranchRevDeal): string {
  const stored = deal.raw?.source_record_key
  if (typeof stored === "string" && stored.trim()) return stored.trim()
  return `sheet:${deal.sheet_row}:${normalizedAccountKey(deal.customer_name)}`
}

function chunked<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = []
  for (let index = 0; index < items.length; index += size) chunks.push(items.slice(index, index + size))
  return chunks
}

// 캡처·활성 포인터의 회계연도 — KST 영업일 기준(F-10·F-26). UTC 로 정하면 4월 1일 00:00~08:59 KST 에 지난 회계연도로 캡처한다.
function fiscalYearOf(date: Date): number {
  return businessFy(date)
}

function rawRecord(deal: BranchRevDeal): Record<string, unknown> {
  const raw = deal.raw
  return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}
}

function rawMonthNumbers(raw: Record<string, unknown>, key: string): Record<string, number> {
  const value = raw[key]
  if (!value || typeof value !== "object" || Array.isArray(value)) return {}
  const out: Record<string, number> = {}
  for (const [month, amount] of Object.entries(value)) {
    if (FISCAL_MONTH_RE.test(month) && typeof amount === "number" && Number.isFinite(amount)) out[month] = amount
  }
  return out
}

function rawMonthHasEntries(raw: Record<string, unknown>, key: string, month: string): boolean {
  const value = raw[key]
  if (!value || typeof value !== "object" || Array.isArray(value)) return false
  const entries = (value as Record<string, unknown>)[month]
  return Array.isArray(entries) && entries.length > 0
}

// 파싱 날짜에 따라 바뀌는 raw 키 — checksum 에서 빼고, 대신 날짜와 무관한 "빨간 칸 전체"로 접어 넣는다.
const DATE_DEPENDENT_RAW_KEYS = new Set(["monthlyPending", "pendingWeeks", "pendingCells"])

/**
 * 같은 시트 상태를 다시 캡처하면 같은 checksum 이 나오도록 결정적으로 직렬화한다.
 * 캡처 산출물에 들어가는 전부(라인 필드·월별 금액/확도/red·raw=주차 폴백 소스)를 포함해 어느 하나라도 바뀌면
 * 새 run, 전부 같으면 dedupe. "rev-native:" 프리픽스로 weekly-close 스냅샷 checksum(같은 fiscal_year·
 * source_kind='manual' 유니크 인덱스 공간 공유)과의 충돌 가능성을 차단한다. raw는 branch_rev_deals jsonb에서
 * 읽혀 키 순서가 결정적이다.
 *
 * 파싱 날짜·캡처 달과 무관하다(v3, F-08·F-09): 빨간 칸은 확정 맵 + 아직 시작 안 한 예정 칸(monthlyPending)을 더한
 * "빨간 칸 전체"로, red 플래그는 "빨간 칸이 하나라도 있나"로 접는다. 그래서 얼린 시트를 12/8 에 다시 읽어도 12/1
 * 캡처와 같은 checksum 이다(예정 → 확정 전환은 읽을 때 캐논이 한다). 무색상 행의 확도는 캡처하지 않는다.
 */
export function revImportChecksum(deals: BranchRevDeal[]): string {
  const sortedMonths = (map: Record<string, unknown> | null | undefined) =>
    Object.entries(map ?? {})
      .filter(([month]) => FISCAL_MONTH_RE.test(month))
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  const canonical = deals
    .map((deal) => {
      const raw = rawRecord(deal)
      const pending = rawMonthNumbers(raw, "monthlyPending")
      const stableRaw = Object.fromEntries(Object.entries(raw).filter(([key]) => !DATE_DEPENDENT_RAW_KEYS.has(key)))
      return {
        key: recordKeyOf(deal),
        row: deal.sheet_row,
        account: deal.customer_name || "미지정",
        contact: deal.branch_contact ?? null,
        location: deal.region ?? null,
        importance: deal.importance ?? null,
        team: deal.team ?? null,
        manager: deal.manager ?? null,
        status: deal.status ?? null,
        dealType: deal.deal_type ?? null,
        product: deal.product_version ?? null,
        firstPayment: deal.first_payment ?? null,
        remark: deal.note ?? null,
        total: toNumber(deal.contract_target),
        payments: sortedMonths(deal.monthly_payments).map(([month, value]) => [month, toNumber(value)]),
        redAll: sortedMonths(deal.monthly_confirmed).map(([month, value]) => [month, toNumber(value) + (pending[month] ?? 0)]),
        highConf: sortedMonths(deal.monthly_high_conf).map(([month, value]) => [month, toNumber(value)]),
        redAny: sortedMonths({ ...(deal.monthly_red ?? {}), ...pending })
          .map(([month]) => [month, deal.monthly_red?.[month] === true || rawMonthHasEntries(raw, "pendingWeeks", month)]),
        raw: stableRaw,
      }
    })
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : a.row - b.row))
  return createHash("sha256").update(`${REV_IMPORT_CAPTURE_VERSION}:${JSON.stringify(canonical)}`).digest("hex")
}

export type RevImportEntryConfidence = "confirmed" | "high_confidence" | "expected" | "format_unavailable"

export interface RevImportEntryDraft {
  period_month: string
  amount: number
  confidence: RevImportEntryConfidence
}

/**
 * 한 딜의 period entry(월 × 확도). 순수 — 캡처 날짜에 따라 바뀌지 않는다(v3).
 *  - 색 데이터가 전혀 없는 행: 달마다 format_unavailable 한 건(금액 그대로). 읽을 때 확도 없음으로 복원돼
 *    캐논이 그때의 KST 영업월로 무색상 폴백을 판정한다(sales-ledger-imports.ts mapRevLineToDeal).
 *  - 색 있는 행: 캐논 분해(확정맵 → red-불리언 전액)를 쓰되 빨간 예정 칸(raw.pendingCells)은 넘기지 않는다 —
 *    예정은 예정으로 남기고, 줄 raw 에 남은 pendingCells 를 읽을 때 캐논이 올린다. 월≠주 합 표시는 넘긴다.
 *  - 빨간 예정 칸이 있는 달: 파서 맵(확정 · 고확도)을 부호 그대로, 자르지 않고 남기고 나머지를 예정으로 둔다 —
 *    mapRevLineToDeal 이 미러와 같은 맵을 복원하고 읽는 시점 캐논이 한 번만 자른다(R-31: 여기서 확정을 순액으로 자르면
 *    읽을 때 예정 칸이 또 더해져 뒤 주차 환불이 두 번 빠진다).
 *  - 환불·순액 0 상계의 색별 금액은 순액보다 클 수 있다. 양수로 다시 클램프하지 않는다.
 */
export function revImportEntriesForDeal(deal: BranchRevDeal): RevImportEntryDraft[] {
  const entries: RevImportEntryDraft[] = []
  const hasColor = dealHasColorData(deal)
  const mismatch = readRevMonthWeekMismatch(deal.raw)
  const source = {
    monthly_red: deal.monthly_red,
    monthly_confirmed: deal.monthly_confirmed,
    monthly_high_conf: deal.monthly_high_conf,
    ...(mismatch ? { raw: { monthWeekMismatch: mismatch } } : {}),
  }
  const pendingCells = readRevPendingCells(deal.raw)
  for (const [month, rawAmount] of Object.entries(deal.monthly_payments ?? {})) {
    if (!FISCAL_MONTH_RE.test(month)) continue
    const amount = toNumber(rawAmount)
    if (!hasColor) {
      entries.push({ period_month: month, amount, confidence: "format_unavailable" })
      continue
    }
    if (pendingCells?.[month]) {
      const confirmed = toNumber(deal.monthly_confirmed?.[month] ?? 0)
      const highRaw = deal.monthly_high_conf?.[month]
      const high = highRaw == null ? 0 : toNumber(highRaw)
      entries.push({ period_month: month, amount: confirmed, confidence: "confirmed" })
      if (highRaw != null) entries.push({ period_month: month, amount: high, confidence: "high_confidence" })
      if (amount - confirmed - high !== 0) entries.push({ period_month: month, amount: amount - confirmed - high, confidence: "expected" })
      continue
    }
    // 금액맵만 보면 색 금액 도입 전 동기화분(red=true, 맵 비어 있음)의 확정이 expected로 강등되므로 캐논을 쓴다.
    const { confirmed, highConfidence: high, expected } = splitMonthConfidence(source, month, amount, true)
    const monthEntriesStart = entries.length
    for (const [confidence, amt] of [["confirmed", confirmed], ["high_confidence", high], ["expected", expected]] as const) {
      const explicitZero = confidence === "confirmed"
        ? deal.monthly_confirmed?.[month] === 0
        : confidence === "high_confidence" && deal.monthly_high_conf?.[month] === 0
      // 명시 확정 0은 legacy red=true의 전액 확정 폴백을 막는 정보다.
      if (amt === 0 && !explicitZero) continue
      entries.push({ period_month: month, amount: amt, confidence })
    }
    // 값이 입력된 0월과 빈 월을 구분한다(주차별 +매출/-환불이 상계될 수 있다).
    if (entries.length === monthEntriesStart) {
      entries.push({ period_month: month, amount: 0, confidence: "expected" })
    }
  }
  return entries
}

// 유니크 인덱스: sales_ledger_import_runs_checksum_idx
//   (fiscal_year, source_kind, source_checksum) WHERE source_checksum IS NOT NULL AND status = 'succeeded'
// → succeeded 행에만 걸리므로 같은 (fy, manual, checksum) succeeded run은 최대 1개.
async function findExistingRevImportRun(
  supabase: ReturnType<typeof createSupabaseAdminClient>,
  fiscalYear: number,
  checksum: string,
): Promise<{ id: string; startedAt: string; rowCounts: Record<string, number> } | null> {
  const { data, error } = await supabase
    .from("sales_ledger_import_runs")
    .select("id,started_at,row_counts")
    .eq("fiscal_year", fiscalYear)
    .eq("source_kind", "manual")
    .eq("status", "succeeded")
    .eq("source_checksum", checksum)
    .maybeSingle()
  if (error) throw new Error(`[rev-import] 기존 run 조회 실패: ${error.message}`)
  if (!data) return null
  return {
    id: data.id as string,
    startedAt: data.started_at as string,
    rowCounts: (data.row_counts ?? {}) as Record<string, number>,
  }
}

// 인덱스가 succeeded 행에만 걸리므로 경합 시 충돌은 insert가 아니라 succeeded 전환 update에서 드러난다.
function isChecksumConflictError(error: { code?: string; message?: string }) {
  return error.code === "23505" || (error.message ?? "").includes("sales_ledger_import_runs_checksum_idx")
}

function dedupedResult(
  existing: { id: string; startedAt: string; rowCounts: Record<string, number> },
  fiscalYear: number,
  activation: ActivateRevImportRunResult | null,
): RevDbImportResult {
  return {
    runId: existing.id,
    fiscalYear,
    lineCount: toNumber(existing.rowCounts.rev_lines),
    entryCount: toNumber(existing.rowCounts.rev_period_entries),
    activated: activation?.activated ?? false,
    capturedAt: existing.startedAt,
    deduped: true,
    // checksum 이 같다 = 이 코드의 캡처 버전으로 만든 run 이다(프리픽스가 checksum 에 들어간다) —
    // 라벨 이전 run 이라 parser_version 이 기본값이어도 후보 버전은 현재 버전이다.
    captureVersion: REV_IMPORT_CAPTURE_VERSION,
    ...(activation?.keptReason ? { keptReason: activation.keptReason } : {}),
  }
}

export interface ActivateRevImportRunResult {
  activated: boolean
  /** 활성 run 이 더 높은 캡처 버전이라 포인터를 유지한 사유 — activated=false 일 때만. 화면에 나간다(비밀값 금지). */
  keptReason?: string
}

/**
 * 활성 포인터(sales_ledger_active_sources) 전환. UPSERT 라 마지막에 쓴 쪽이 이기므로, 캡처 버전
 * 단조성을 여기서 강제한다 — 활성 run 의 parser_version 이 후보(candidateVersion)보다 높으면 덮지 않는다.
 * 2026-10-15~19 에 옛 캡처 코드(운영 크론)와 새 캡처 코드(운영 밖 수동 런)가 같은 포인터를 번갈아 덮어
 * 엔트리 수가 런마다 진동했다. 이 검사는 "앞으로"만 보장한다(검사가 없는 옛 배포는 막지 못한다) —
 * 옛 코드가 운영 DB에 쓰는 것 자체는 lib/branch/sync/write-guard.ts 가 막는다.
 */
export async function activateRevImportRun(
  runId: string,
  fiscalYear: number,
  actor: string | null,
  candidateVersion: string = REV_IMPORT_CAPTURE_VERSION,
): Promise<ActivateRevImportRunResult> {
  const supabase = createSupabaseAdminClient()
  const active = await lookupActiveRevImportStatus(fiscalYear)
  if (active.active && active.runId !== runId && shouldKeepActiveRevImport(active.captureVersion, candidateVersion)) {
    const keptReason =
      `활성 run 의 캡처 버전(${active.captureVersion ?? "알 수 없음"})이 이 캡처(${candidateVersion})보다 높아 활성 포인터를 유지했습니다`
    console.warn(`[rev-import] ${keptReason} — active=${active.runId} candidate=${runId}`)
    return { activated: false, keptReason }
  }
  const { error } = await supabase
    .from("sales_ledger_active_sources")
    .upsert(
      // activated_at은 테이블 기본값(now())이 INSERT 때만 먹는다 — 명시하지 않으면 run을 갈아
      // 끼워도 최초 활성화 시각이 남는다(실측: 8/28 run인데 7/3로 표시).
      {
        tab_key: "rev",
        fiscal_year: fiscalYear,
        import_run_id: runId,
        activated_by: actor,
        activated_at: new Date().toISOString(),
      },
      { onConflict: "tab_key,fiscal_year" },
    )
  if (error) throw new Error(`[rev-import] active source 전환 실패: ${error.message}`)
  // 액티브 소스 조회는 60초 unstable_cache라 즉시 반영 위해 무효화한다.
  revalidateTag(SALES_LEDGER_IMPORTS_CACHE_TAG, "max")
  return { activated: true }
}

export interface ActiveRevImportStatus {
  active: boolean
  fiscalYear: number
  runId: string | null
  capturedAt: string | null
  // 활성 run 의 parser_version(캡처 버전 라벨). 라벨 이전 run 은 'sales-ledger-import-v1'.
  captureVersion: string | null
}

async function lookupActiveRevImportStatus(fiscalYear: number): Promise<ActiveRevImportStatus> {
  const supabase = createSupabaseAdminClient()
  const { data, error } = await supabase
    .from("sales_ledger_active_sources")
    .select("import_run_id, sales_ledger_import_runs!inner(status, started_at, parser_version)")
    .eq("tab_key", "rev")
    .eq("fiscal_year", fiscalYear)
    .eq("sales_ledger_import_runs.status", "succeeded")
    .maybeSingle()
  if (error) {
    const haystack = `${error.code ?? ""} ${error.message ?? ""} ${error.details ?? ""}`.toLowerCase()
    if (haystack.includes("42p01") || haystack.includes("does not exist") || haystack.includes("schema cache")) {
      // 마이그레이션 미적용 = DB-native 기능 자체가 없음 → 비활성으로 취급.
      return { active: false, fiscalYear, runId: null, capturedAt: null, captureVersion: null }
    }
    throw new Error(`[rev-import] active source 상태 조회 실패: ${error.message}`)
  }
  const runId = (data?.import_run_id as string | undefined) ?? null
  // M2O inner join은 객체로 오지만, 타입 미탐지 시 배열로 직렬화될 수 있어 양쪽 다 수용한다.
  type JoinedRun = { started_at?: string; parser_version?: string | null }
  const joined = data?.sales_ledger_import_runs as JoinedRun | JoinedRun[] | null | undefined
  const run = Array.isArray(joined) ? joined[0] : joined
  return {
    active: Boolean(runId),
    fiscalYear,
    runId,
    capturedAt: run?.started_at ?? null,
    captureVersion: typeof run?.parser_version === "string" ? run.parser_version : null,
  }
}

// GET db-import 캐시(60초 TTL, SALES_LEDGER_IMPORTS_CACHE_TAG — R5 항목 4: 10초→60초,
// 실측 캐시 미스 0.5~1.3s 스파이크 빈도를 5~6배 줄인다). activateRevImportRun(인앱
// 재캡처/활성화)이 성공 직후 이 태그를 revalidateTag("max")로 즉시 무효화하므로(위 함수 끝)
// 워크벤치에서 "재동기화 → 활성화"로 전환한 케이스는 TTL과 무관하게 지연 없이 반영된다 —
// sales-ledger-imports.ts의 getCachedActiveImportRunInfoForYear도 동일한
// SALES_LEDGER_IMPORTS_CACHE_TAG를 태그로 쓰므로 이 한 번의 revalidateTag 호출이 두 캐시를
// 모두 무효화한다(코드 확인: 두 unstable_cache 모두 tags: [SALES_LEDGER_IMPORTS_CACHE_TAG]).
// 이 캐시가 실제로 지연시키는 유일한 경로는 앱 밖(운영 스크립트)이
// sales_ledger_active_sources를 직접 upsert하는 경우다 — TTL을 10초에서 60초로 올리면서
// 그 stale 창도 최대 10초에서 60초로 함께 늘어난다는 뜻이다. 인앱 전환은 즉시 반영되므로
// 이 확장은 "수동으로 시트 모드로 되돌린 직후" 같은 외부 스크립트 경로에만 영향을 준다 —
// 감내 가능한 트레이드오프로 판단(외부 스크립트 전환은 애초에 분 단위 운영 작업).
const getCachedActiveRevImportStatus = unstable_cache(
  async (fiscalYear: number) => lookupActiveRevImportStatus(fiscalYear),
  ["sales-ledger-active-rev-import-status"],
  { revalidate: 60, tags: [SALES_LEDGER_IMPORTS_CACHE_TAG] },
)

// 액티브 REV 소스 상태 조회(GET db-import 용) — 클라이언트가 "지금 DB 임포트 run을 읽는 중인지"를
// localStorage 추정이 아니라 서버 원장(sales_ledger_active_sources)으로 판별하게 한다.
export async function getActiveRevImportStatus(): Promise<ActiveRevImportStatus> {
  const fiscalYear = fiscalYearOf(new Date())
  return getCachedActiveRevImportStatus(fiscalYear)
}

// 시트 미러 → 버전드 DB 임포트 + (기본) 활성화. 실패 시 run을 failed로 남기고 throw.
// fiscalYear: 이 캡처를 어느 회계연도로 남길지. 없으면 지금의 KST 영업일 회계연도. 시트 잠금 중 "12/1 스냅샷 다시 읽기"는
// 잠금 날짜의 회계연도를 넘겨야 한다 — 4월 1일 뒤에 다시 읽어도 FY26-27 스냅샷이 FY27-28 로 저장되지 않게(F-26).
export async function captureRevDbImport(
  actor: string,
  options?: { activate?: boolean; fiscalYear?: number },
): Promise<RevDbImportResult> {
  const activate = options?.activate ?? true
  const supabase = createSupabaseAdminClient()
  const now = new Date()
  const fiscalYear = options?.fiscalYear ?? fiscalYearOf(now)

  // raw(원본 84칸 row) 보존이 이 마이그레이션의 충실도 핵심(파일 상단 주석 참조) — opt-in 필수.
  // 캐시판(listBranchRevDeals)은 동기화 직후 SWR로 이전 미러를 줄 수 있어 스냅샷에는 직독판을 쓴다.
  const deals = await listBranchRevDealsFresh({ withRaw: true })
  if (deals.length === 0) {
    throw new Error("임포트할 REV 행이 없습니다. 시트 동기화 후 다시 시도하세요.")
  }

  // dedupe: 동일 미러 상태 재캡처는 새 run을 만들지 않고 기존 run을 돌려준다.
  // 내용이 같으므로 (요청 시) 기존 run 재활성화가 곧 캡처의 멱등 결과다.
  const checksum = revImportChecksum(deals)
  const existing = await findExistingRevImportRun(supabase, fiscalYear, checksum)
  if (existing) {
    const activation = activate ? await activateRevImportRun(existing.id, fiscalYear, actor, REV_IMPORT_CAPTURE_VERSION) : null
    return dedupedResult(existing, fiscalYear, activation)
  }

  const { data: runRow, error: runError } = await supabase
    .from("sales_ledger_import_runs")
    .insert({
      fiscal_year: fiscalYear,
      source_kind: "manual",
      source_name: `rev db-native ${now.toISOString().slice(0, 16).replace("T", " ")}`,
      status: "running",
      // 캡처 버전 라벨 — 활성 포인터 단조성(activateRevImportRun)이 이 값을 읽는다.
      parser_version: REV_IMPORT_CAPTURE_VERSION,
      source_checksum: checksum,
      imported_by: actor,
      // runtime: 어느 환경·배포·커밋이 이 run 을 썼는가(2026-10-28 감사 — 운영 밖 캡처를 사후에 가려내기 위해).
      metadata: {
        purpose: "rev-native",
        dataSource: "branch_rev_deals",
        captureVersion: REV_IMPORT_CAPTURE_VERSION,
        runtime: describeSyncRuntime(),
      },
    })
    .select("id,started_at")
    .single()
  if (runError || !runRow) throw new Error(`[rev-import] run 생성 실패: ${runError?.message ?? "empty insert"}`)
  const runId = runRow.id as string

  try {
    const lineIdByKey = new Map<string, string>()
    const lineRows = deals.map((deal) => ({
      import_run_id: runId,
      fiscal_year: fiscalYear,
      source_row: deal.sheet_row,
      source_record_key: recordKeyOf(deal),
      account_name: deal.customer_name || "미지정",
      branch_contact: deal.branch_contact ?? null,
      location: deal.region ?? null,
      scale: null,
      importance: deal.importance ?? null,
      team: deal.team ?? null,
      manager: deal.manager ?? null,
      status: deal.status ?? null,
      deal_type: deal.deal_type ?? null,
      product: deal.product_version ?? null,
      first_payment: typeof deal.first_payment === "string" && ISO_DATE_RE.test(deal.first_payment) ? deal.first_payment : null,
      remark: deal.note ?? null,
      total_amount: toNumber(deal.contract_target),
      raw: deal.raw ?? {}, // ← 원본 raw(.row 포함) 보존: 주차 폴백 소스
    }))
    for (const chunk of chunked(lineRows, INSERT_CHUNK)) {
      const { data, error } = await supabase.from("branch_rev_lines").insert(chunk).select("id,source_record_key")
      if (error) throw new Error(`[rev-import] line 삽입 실패: ${error.message}`)
      for (const row of data ?? []) lineIdByKey.set(row.source_record_key as string, row.id as string)
    }

    const entryRows: Array<Record<string, unknown>> = []
    for (const deal of deals) {
      const lineId = lineIdByKey.get(recordKeyOf(deal))
      if (!lineId) continue
      for (const entry of revImportEntriesForDeal(deal)) {
        entryRows.push({
          import_run_id: runId,
          rev_line_id: lineId,
          fiscal_year: fiscalYear,
          period_month: entry.period_month,
          amount: entry.amount,
          confidence: entry.confidence,
          source_row: deal.sheet_row,
        })
      }
    }
    for (const chunk of chunked(entryRows, INSERT_CHUNK)) {
      const { error } = await supabase.from("branch_rev_period_entries").insert(chunk)
      if (error) throw new Error(`[rev-import] period entry 삽입 실패: ${error.message}`)
    }

    const { error: doneError } = await supabase
      .from("sales_ledger_import_runs")
      .update({
        status: "succeeded",
        finished_at: new Date().toISOString(),
        row_counts: { rev_lines: lineRows.length, rev_period_entries: entryRows.length },
      })
      .eq("id", runId)
    if (doneError) {
      if (isChecksumConflictError(doneError)) {
        // 동시 캡처 경합 패자: 같은 checksum run이 먼저 succeeded — 이 run은 중복으로 접고 승자를 반환
        await supabase
          .from("sales_ledger_import_runs")
          .update({ status: "failed", error: "deduped: 동일 checksum run이 먼저 완료됨", finished_at: new Date().toISOString() })
          .eq("id", runId)
        const winner = await findExistingRevImportRun(supabase, fiscalYear, checksum)
        if (winner) {
          const activation = activate ? await activateRevImportRun(winner.id, fiscalYear, actor, REV_IMPORT_CAPTURE_VERSION) : null
          return dedupedResult(winner, fiscalYear, activation)
        }
      }
      throw new Error(`[rev-import] run 완료 처리 실패: ${doneError.message}`)
    }

    const activation = activate ? await activateRevImportRun(runId, fiscalYear, actor, REV_IMPORT_CAPTURE_VERSION) : null

    return {
      runId,
      fiscalYear,
      lineCount: lineRows.length,
      entryCount: entryRows.length,
      activated: activation?.activated ?? false,
      capturedAt: runRow.started_at as string,
      deduped: false,
      captureVersion: REV_IMPORT_CAPTURE_VERSION,
      ...(activation?.keptReason ? { keptReason: activation.keptReason } : {}),
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    await supabase
      .from("sales_ledger_import_runs")
      .update({ status: "failed", error: message.slice(0, 500), finished_at: new Date().toISOString() })
      .eq("id", runId)
    throw error
  }
}

export type RevImportRecaptureResult =
  | { status: "inactive" }
  | { status: "captured" | "unchanged"; runId: string; capturedAt: string; lineCount: number }
  // 캡처는 했지만(capturedRunId) 활성 run 이 더 높은 캡처 버전이라 포인터를 유지했다 — runId/capturedAt 은
  // 화면이 계속 읽는 활성 run 이다.
  | { status: "kept"; runId: string; capturedAt: string; lineCount: number; reason: string; capturedRunId: string }

// 시트 동기화 성공 직후 호출하는 자동 재캡처(P0, 2026-09-11). 액티브 REV 임포트가 있을 때만
// 캡처한다 — 없으면(시트 미러 모드) 아무것도 하지 않는다. 여기서 새로 활성화하면 시트 모드로
// 운영 중인 배포가 조용히 DB-native로 뒤집힌다. 활성 여부는 캐시(60초) 대신 직접 조회한다.
// 캡처 실패는 던진다 — 호출부(runAll)가 동기화 성공은 유지한 채 경고로 싣는다.
// fiscalYear: 없으면 지금의 KST 영업일 회계연도(captureRevDbImport 와 같다).
export async function recaptureActiveRevImport(
  actor: string,
  options?: { fiscalYear?: number },
): Promise<RevImportRecaptureResult> {
  const fiscalYear = options?.fiscalYear ?? fiscalYearOf(new Date())
  const status = await lookupActiveRevImportStatus(fiscalYear)
  if (!status.active || !status.runId) return { status: "inactive" }
  const result = await captureRevDbImport(actor, { fiscalYear })
  if (!result.activated) {
    return {
      status: "kept",
      runId: status.runId,
      capturedAt: status.capturedAt ?? "",
      lineCount: result.lineCount,
      reason: result.keptReason ?? "활성 run 이 더 높은 캡처 버전이라 포인터를 유지했습니다",
      capturedRunId: result.runId,
    }
  }
  return {
    status: result.deduped && result.runId === status.runId ? "unchanged" : "captured",
    runId: result.runId,
    capturedAt: result.capturedAt,
    lineCount: result.lineCount,
  }
}
