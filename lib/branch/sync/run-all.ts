import "server-only"
import type { SyncOutcome } from "@/lib/admin/sync-outcome"
import { currentRevSheetLock } from "@/lib/branch/rev-sheet-lock"
import { startSyncRun, finishSyncRun, findActiveSyncRun, listRecentSyncRunsFresh, type SyncTrigger } from "@/lib/repositories/branch-sync"
import { businessFy, fiscalYearOfYm } from "@/lib/branch/fiscal"
import { envSheetId, getSheetModifiedTime } from "@/lib/branch/google-sheets"
import { dshKpiFailureWarning, isRevSyncError, syncDshKpi, syncRev } from "./sync-rev"
import { syncHw } from "./sync-hw"
import { decideSheetChange, partReadState, PART_SHEET, type ChangeDecisionReason, type SheetKind } from "./change-detection"
import { planSyncParts, syncRunSourceFor, type BranchSyncPart, type BranchSyncRequestSource } from "./sync-parts"
import { checkSyncWriteAllowed } from "./write-guard"
import { recaptureActiveRevImport, type RevImportRecaptureResult } from "@/lib/repositories/sales-ledger-rev-import"
import { currentSheetWriteMode } from "@/lib/branch/sheet-writeback/config"
import { fillMissingRevRowIds, type FillMissingRevRowIdsResult } from "@/lib/branch/sheet-writeback/row-id-fill-service"

export { syncRunSourceFor } from "./sync-parts"
export type { BranchSyncPart } from "./sync-parts"

export interface RunAllResult {
  ok: boolean
  rev?: number
  hw?: { inbound: number; outbound: number; stock: number; sales: number }
  // REV 동기화 성공 여부. rev=0은 "0행 성공"과 "실패"를 구분하지 못해 따로 싣는다. rev를 돌리지 않았으면 undefined.
  revOk?: boolean
  // 동기화 직후 REV 장부 임포트 재캡처 결과. 재캡처를 시도하지 않았거나 실패했으면 undefined(실패는 warnings).
  revImport?: RevImportRecaptureResult
  // 재캡처를 시도했지만 실패한 경우의 원인. warnings에도 같은 내용이 사람이 읽는 문장으로 실린다.
  revImportError?: string
  // REV 읽기 성공 뒤 빈 Row ID 칸 채우기(P1-2) 결과. 시트 쓰기 모드가 켜져 있을 때만 시도한다(꺼져 있으면 undefined).
  // 실패해도 동기화 실패로 치지 않는다 — 채운 행 · 건너뜀 · 실패는 warnings 에도 사람이 읽는 문장으로 싣는다.
  rowIdFill?: FillMissingRevRowIdsResult
  // 실제로 돌린 부분(시작한 런에만). 시트 고정 중이면 요청의 rev 가 dsh 로 바뀌어 있다 — 완료 처리(complete.ts)가
  // 요청 원천 대신 이 값으로 캐시 만료·링크 유지보수를 고른다.
  ranSources?: BranchSyncPart[]
  // DSH·KPI 만 돌린 부분(시트 고정 뒤)의 행 수와 성공 여부. dsh 를 돌리지 않았으면 undefined.
  dsh?: number
  dshOk?: boolean
  // 시트 고정(lib/branch/rev-sheet-lock.ts)이 active 일 때만 — reread 는 관리자의 "12/1 스냅샷 다시 읽기"로 REV 를 읽었는지.
  revSheetLock?: { lockedAt: string; reread: boolean }
  error?: string
  // 아무것도 하지 않았다 — 다른 실행이 잠금을 잡고 있었거나(이때 startedAt은 그 실행의 시작 시각),
  // 운영 밖 쓰기 가드가 건너뛰었다(이때 outcome="skipped"·outcomeReason).
  skipped?: boolean
  startedAt?: string
  // 결과 종류(lib/admin/sync-outcome.ts 계약). 환경 가드가 건너뛴 런은 "skipped"를 명시한다 — 비우면
  // 화면(describeSyncOutcome)은 skipped=true 를 잠금 충돌("running")로 읽는다. 잠금 충돌은 비워 둔다.
  outcome?: SyncOutcome
  // 사람이 읽는 건너뜀 사유 — 화면에 그대로 나간다. 비밀값·URL 금지.
  outcomeReason?: string
  // 변경 감지(onlyIfChanged) — 바뀐 시트가 없어 아무것도 읽지 않았다. ok=true, ranSources=[], 실행 기록 source "unchanged".
  // 캐시 만료 · 링크 유지보수도 하지 않는다(complete.ts).
  unchanged?: boolean
  // 변경 감지로 건너뛴 부분(일부만 건너뛴 런 포함). 변경 감지를 하지 않았으면 undefined.
  unchangedSources?: BranchSyncPart[]
  // 변경 감지가 본 스프레드시트별 Drive modifiedTime(ISO). 조회 실패 · 값 없음은 null.
  sheetModifiedAt?: Partial<Record<SheetKind, string | null>>
  // 변경 감지가 부분마다 내린 판정 — 운영 로그 · 테스트용.
  changeDecisions?: Partial<Record<BranchSyncPart, ChangeDecisionReason>>
  // 실패로 간주하지 않는 소스별 경고(예: REV 범위 상한 도달 가능성). ok=true여도 있을 수 있다.
  warnings?: string[]
}

// Supabase PostgrestError처럼 Error가 아닌 throw를 "[object Object]"로 뭉개지 않는다 —
// message·code·details·hint를 이어 붙여 동기화 실패 원인이 UI/런 레코드에 그대로 남게 한다.
function describeError(e: unknown): string {
  if (e instanceof Error) return e.message
  if (e && typeof e === "object") {
    const rec = e as Record<string, unknown>
    const parts = [rec.message, rec.code, rec.details, rec.hint].filter(
      (v): v is string => typeof v === "string" && v.length > 0
    )
    if (parts.length > 0) return parts.join(" · ")
    try { return JSON.stringify(e) } catch { /* circular 등 — String 폴백 */ }
  }
  return String(e)
}

// 실행 기록 값(syncRunSourceFor)·요청 → 부분 매핑(planSyncParts)은 순수 모듈 ./sync-parts.ts 에 있다.

// syncRev 는 경고 · 오류를 " / " 로 잇는다(sync-rev.ts joinWarnings). DSH·KPI 실패 사본을 정확히 그 문구로만 떼어 낸다.
const WARNING_SEPARATOR = " / "
function stripLeadingWarning(joined: string | undefined, item: string): string | undefined {
  if (!joined || joined === item) return undefined
  return joined.startsWith(item + WARNING_SEPARATOR) ? joined.slice(item.length + WARNING_SEPARATOR.length) : joined
}
function stripTrailingWarning(joined: string, item: string): string {
  return joined.endsWith(WARNING_SEPARATOR + item) ? joined.slice(0, joined.length - item.length - WARNING_SEPARATOR.length) : joined
}

const ROW_ID_FILL_SKIP_TEXT: Record<Extract<FillMissingRevRowIdsResult, { status: "skipped" }>["reason"], string> = {
  no_row_id_column: "시트에 Row ID 열이 없어 건너뜁니다(머리 줄에 Row ID 열을 먼저 넣어야 합니다)",
  layout_changed: "시트 머리 줄 구조가 예상과 달라 건너뜁니다",
  not_allowed: "쓰기 대상 시트가 허용 목록과 달라 건너뜁니다",
}

/** 빈 Row ID 채우기 결과 → 실행 경고 한 줄. 채울 행이 없거나(none) 꺼져 있으면(disabled) 경고 없음. */
export function rowIdFillWarning(result: FillMissingRevRowIdsResult): string | null {
  switch (result.status) {
    case "disabled":
    case "none":
      return null
    case "filled": {
      const parts = [`매출 시트 빈 Row ID ${result.filled}행을 채웠습니다(시트 행 ${result.sheetRows.slice(0, 5).join(", ")}${result.sheetRows.length > 5 ? " …" : ""})`]
      if (result.deferred > 0) parts.push(`${result.deferred}행은 다음 동기화에서 이어서 채웁니다`)
      if (result.mismatchedRows.length > 0) parts.push(`되읽기 불일치 ${result.mismatchedRows.length}행(시트 행 ${result.mismatchedRows.slice(0, 5).join(", ")}) — 사람이 확인해 주세요`)
      return `Row ID 채우기: ${parts.join(" · ")}`
    }
    case "skipped":
      return `Row ID 채우기: ${ROW_ID_FILL_SKIP_TEXT[result.reason]}`
    case "failed":
      return `Row ID 채우기 실패(${result.stage === "read" ? "읽기" : "쓰기"} · ${result.code}) — 동기화는 성공이고 다음 동기화에서 다시 시도합니다`
  }
}

// 변경 감지 기준을 찾을 최근 런 수 — 업무 시간에는 6시간마다 실제로 읽으므로(MAX_SKIP_AGE) 기준 런은 보통 앞쪽 30행 안이다.
// 창 안에 기준이 없으면 "기준 없음"으로 읽는다(안전한 쪽).
const CHANGE_DETECTION_RUN_WINDOW = 120

interface ChangeDetection {
  read: BranchSyncPart[]
  unchanged: BranchSyncPart[]
  sheetModifiedAt: Partial<Record<SheetKind, string | null>>
  decisions: Partial<Record<BranchSyncPart, ChangeDecisionReason>>
}

/**
 * 부분마다 Drive modifiedTime 과 마지막 실제 읽기를 비교한다(./change-detection.ts). 스프레드시트마다 Drive 호출 1번.
 * 조회 실패는 "모름" → 읽는다. 실행 기록 조회가 실패하면 전부 읽는다(지금 동작).
 */
async function detectChangedParts(parts: readonly BranchSyncPart[], now: Date): Promise<ChangeDetection> {
  const sheets = [...new Set(parts.map((part) => PART_SHEET[part]))]
  const [runsResult, ...modified] = await Promise.allSettled([
    listRecentSyncRunsFresh(CHANGE_DETECTION_RUN_WINDOW),
    ...sheets.map((sheet) => getSheetModifiedTime(envSheetId(sheet))),
  ])
  const sheetModifiedAt: Partial<Record<SheetKind, string | null>> = {}
  sheets.forEach((sheet, index) => {
    const settled = modified[index]
    if (settled.status === "rejected") console.warn(`[branch-sync] ${sheet} 시트 modifiedTime 조회 실패 — 읽고 비교합니다: ${describeError(settled.reason)}`)
    sheetModifiedAt[sheet] = settled.status === "fulfilled" ? (settled.value as string | null) : null
  })
  if (runsResult.status === "rejected") {
    console.warn(`[branch-sync] 변경 감지용 실행 기록 조회 실패 — 전부 읽습니다: ${describeError(runsResult.reason)}`)
    return { read: [...parts], unchanged: [], sheetModifiedAt, decisions: {} }
  }
  const runs = runsResult.value as Parameters<typeof partReadState>[0]
  const read: BranchSyncPart[] = []
  const unchanged: BranchSyncPart[] = []
  const decisions: Partial<Record<BranchSyncPart, ChangeDecisionReason>> = {}
  for (const part of parts) {
    const decision = decideSheetChange({ state: partReadState(runs, part), modifiedAt: sheetModifiedAt[PART_SHEET[part]] ?? null, now })
    decisions[part] = decision.reason
    ;(decision.changed ? read : unchanged).push(part)
  }
  return { read, unchanged, sheetModifiedAt, decisions }
}

/**
 * 시트 동기화 한 번. 크론(app/api/cron/sync-branch)·수동(app/api/admin/branch/sync) 모두 여기를 탄다.
 *
 * 시트 고정(BRANCH_REV_SHEET_LOCKED_AT)이 active 면 요청의 rev 를 dsh(DSH·KPI 만)로 바꾼다 — REV 파싱·REV 미러 교체·장부
 * 임포트 재캡처를 하지 않고, 실행 기록은 "dsh"·"dsh+hw" 다. allowLockedRevRead(수동 라우트의 revSnapshotReread:true,
 * 관리자만)일 때만 고정 중에도 REV 를 읽는다(12/1 스냅샷 다시 읽기 — 회계연도는 고정 날짜의 것).
 */
export async function runAll(opts: {
  trigger: SyncTrigger
  sources?: BranchSyncRequestSource[]
  allowLockedRevRead?: boolean
  /**
   * 바뀐 시트만 읽는다(크론 — 2026-12-04 15분 주기). 부분마다 Drive modifiedTime 을 마지막 실제 읽기와 비교해
   * 바뀌지 않은 부분은 읽지 않는다(./change-detection.ts). 전부 그대로면 실행 기록은 source "unchanged"(status success),
   * 결과는 { ok: true, unchanged: true, ranSources: [] }. 수동 버튼은 넘기지 않는다 — 사람이 누르면 늘 읽는다.
   */
  onlyIfChanged?: boolean
}): Promise<RunAllResult> {
  // 운영 런타임이 아니면 쓰기 0회로 끝낸다 — 잠금 조회(findActiveSyncRun)·런 기록(startSyncRun)보다 앞에 둔다.
  // 크론·수동 라우트 모두 이 함수를 타므로 가드는 여기 한 곳이다(규칙·배경: ./write-guard.ts).
  const guard = checkSyncWriteAllowed()
  if (!guard.allowed) {
    console.warn(`[branch-sync] ${opts.trigger} 동기화 건너뜀 — ${guard.outcomeReason}`)
    return { ok: false, skipped: true, outcome: guard.outcome, outcomeReason: guard.outcomeReason }
  }
  // 잠금 충돌은 outcome 을 비운다 — completeBranchSync·describeSyncOutcome 이 skipped=true 를 "running"으로
  // 읽고, startedAt 으로 "N분 전 시작"을 보여 준다.
  const activeRun = await findActiveSyncRun()
  if (activeRun) return { ok: false, skipped: true, startedAt: activeRun.started_at }
  // 빈 배열은 "전부"로 본다 — 아무것도 돌리지 않은 런이 성공("all")으로 남아 두 원천의 연속 실패를
  // 지우는 일이 없게 한다(수동 동기화 라우트도 빈 배열을 undefined로 넘긴다).
  const now = new Date()
  const plan = planSyncParts(opts.sources, currentRevSheetLock(now), { allowLockedRevRead: opts.allowLockedRevRead })
  let parts = plan.parts
  // REV·DSH 를 어느 회계연도로 읽나 — KST 업무일(F-26). 고정 중 스냅샷 다시 읽기는 고정 날짜의 회계연도로 읽는다
  // (12/1 스냅샷을 4월 이후에 다시 읽어도 "3" 이 2027-03 으로 남게).
  const refFy = plan.revSheetLock?.reread ? fiscalYearOfYm(plan.revSheetLock.lockedAt) : businessFy(now)
  const lockFields = plan.revSheetLock ? { revSheetLock: plan.revSheetLock } : {}
  // 실행 기록에 어느 환경·배포·커밋이 썼는지 남긴다(branch_sync_runs.runtime — 컬럼이 없으면 best-effort).
  // 실행 기록(잠금)을 먼저 잡고 변경을 본다 — Drive 조회 동안 다른 실행이 끼어들지 않게. 실제로 읽은 부분이 계획과
  // 다르면 끝낼 때 source 를 고쳐 쓴다(REV 를 읽지 않은 런에 "all"·"rev" 가 남지 않게).
  const plannedSource = syncRunSourceFor(parts)
  const id = await startSyncRun(plannedSource, opts.trigger, guard.runtime)
  try {
    let changeFields: Pick<RunAllResult, "unchangedSources" | "sheetModifiedAt" | "changeDecisions"> = {}
    if (opts.onlyIfChanged) {
      const detection = await detectChangedParts(parts, now)
      changeFields = {
        unchangedSources: detection.unchanged,
        sheetModifiedAt: detection.sheetModifiedAt,
        changeDecisions: detection.decisions,
      }
      if (detection.read.length === 0) {
        await finishSyncRun(id, { status: "success", rows_affected: 0, source: "unchanged" })
        return { ok: true, unchanged: true, rev: 0, ranSources: [], ...changeFields, ...lockFields }
      }
      parts = detection.read
    }
    const recordedSource = syncRunSourceFor(parts)
    const sourcePatch = recordedSource !== plannedSource ? { source: recordedSource } : {}
    let revRows = 0
    let revOk: boolean | undefined
    let revImport: RevImportRecaptureResult | undefined
    let revImportError: string | undefined
    let rowIdFill: FillMissingRevRowIdsResult | undefined
    let dshRows = 0
    let dshOk: boolean | undefined
    let hw: { inbound: number; outbound: number; stock: number; sales: number } | undefined
    // 소스별 격리: REV 시트 권한/구조 문제로 rev가 죽어도 hw 동기화는 계속 돌아야 한다.
    // (반대도 마찬가지 — 한 스프레드시트 장애가 다른 시트의 데이터 신선도까지 잡아먹지 않게)
    const errors: string[] = []
    const warnings: string[] = []
    if (parts.includes("rev")) {
      // syncRev 는 REV 와 DSH·KPI 를 따로 실패시킨다(2026-12-04, sync-rev.ts). DSH·KPI 실패는 "rev: [DSH·KPI] …" 로 싣는다 —
      // 접두사 "rev:" 는 연속 실패 판정(failure-streak.ts)의 스프레드시트 키라 그대로 두고, "[DSH·KPI]" 로 어느 탭인지 가린다.
      // syncRev 가 같은 실패를 경고 맨 앞 · REV 오류 끝에도 잇는데(run-all 이 필드를 읽기 전 호환용), 여기서는 errors 로
      // 옮기므로 그 사본을 떼어 낸다.
      try {
        const r = await syncRev({ refFy })
        revRows = r.rows
        revOk = true
        if (r.dshKpiOk !== false) {
          // dshKpiOk 가 없는 옛 모양(목 등)은 DSH·KPI 결과를 모르는 것으로 두고 예전처럼 경고만 싣는다.
          if (r.dshKpiOk === true) {
            dshOk = true
            dshRows = r.dshKpiRows ?? 0
          }
          if (r.warning) warnings.push(r.warning)
        } else {
          dshOk = false
          const dshError = r.dshKpiError ?? "알 수 없는 오류"
          errors.push(`rev: [DSH·KPI] ${dshError}`)
          const rest = stripLeadingWarning(r.warning, dshKpiFailureWarning(dshError))
          if (rest) warnings.push(rest)
        }
      } catch (e) {
        revOk = false
        if (isRevSyncError(e)) {
          dshOk = e.dshKpiOk
          if (e.dshKpiOk) {
            dshRows = e.dshKpiRows ?? 0
            errors.push(`rev: ${e.message}`)
            warnings.push(...e.dshKpiWarnings)
          } else {
            const dshError = e.dshKpiError ?? "알 수 없는 오류"
            errors.push(`rev: ${stripTrailingWarning(e.message, dshKpiFailureWarning(dshError))}`)
            errors.push(`rev: [DSH·KPI] ${dshError}`)
          }
        } else {
          errors.push(`rev: ${describeError(e)}`)
        }
      }
      // 서빙 원천이 액티브 임포트면 미러만 갱신해서는 화면이 안 바뀐다. 크론·KR Team·장부·CRM
      // 어느 트리거든 여기서 한 번 재캡처한다(액티브 임포트가 없으면 recapture가 아무것도 안 함).
      // 실패해도 시트 동기화는 성공이다 — 경고로만 싣고, 화면의 스테일 임포트 배지가 드러낸다.
      if (revOk) {
        try { revImport = await recaptureActiveRevImport(`sync:${opts.trigger}`, { fiscalYear: refFy }) }
        catch (e) {
          revImportError = describeError(e)
          warnings.push(`REV 장부 임포트 재캡처 실패 — 화면은 이전 캡처를 보여줍니다: ${revImportError}`)
        }
      }
      // 빈 Row ID 칸 채우기(P1-2) — REV 를 읽은 뒤, 시트 쓰기 모드가 켜져 있을 때만. 시트에서 새 고객 행을 추가해도 다음
      // 동기화부터 장부에서 고칠 수 있게 한다. fillMissingRevRowIds 는 던지지 않지만(결과로 돌려준다) 만일을 위해 감싼다.
      // 채운 ID 는 다음 동기화부터 미러 raw.rowId 에 실린다 — 이 쓰기가 시트 modifiedTime 을 바꾸므로 다음 변경 감지가 읽는다.
      if (revOk && currentSheetWriteMode() === "on") {
        try {
          rowIdFill = await fillMissingRevRowIds()
        } catch (e) {
          rowIdFill = { status: "failed", stage: "write", code: "sheet_error" }
          console.error("[branch-sync] Row ID 채우기 예외", describeError(e))
        }
        const warning = rowIdFillWarning(rowIdFill)
        if (warning) warnings.push(warning)
      }
    }
    if (parts.includes("dsh")) {
      // 오류 접두사를 일부러 "rev:" 로 둔다 — 연속 실패 판정(failure-streak.ts)의 원천 키는 스프레드시트 단위라
      // DSH·KPI 실패도 매출 시트("rev")의 실패다. "[DSH·KPI]" 로 REV 를 읽지 않은 런임을 구분한다.
      try { const r = await syncDshKpi({ refFy }); dshRows = r.rows; dshOk = true; if (r.warning) warnings.push(r.warning) }
      catch (e) { dshOk = false; errors.push(`rev: [DSH·KPI] ${describeError(e)}`) }
    }
    if (parts.includes("hw")) {
      try { hw = await syncHw() }
      catch (e) { errors.push(`hw: ${describeError(e)}`) }
    }
    const total = revRows + dshRows + (hw ? hw.inbound + hw.outbound + hw.stock + hw.sales : 0)
    // 경고는 branch_sync_runs 레코드(error 필드)에는 쓰지 않는다 — 동기화는 여전히 성공이다.
    // 반환 객체에만 실어 호출부(수동 동기화 API/크론)가 그대로 노출할 수 있게 한다.
    const warningsField = warnings.length > 0 ? { warnings } : {}
    const revFields = {
      ...(revOk !== undefined ? { revOk } : {}),
      ...(revImport ? { revImport } : {}),
      ...(revImportError ? { revImportError } : {}),
      ...(rowIdFill ? { rowIdFill } : {}),
      ...(dshOk !== undefined ? { dsh: dshRows, dshOk } : {}),
      ranSources: parts,
      ...changeFields,
      ...lockFields,
    }
    if (errors.length > 0) {
      const msg = errors.join(" | ")
      await finishSyncRun(id, { status: "failed", rows_affected: total, error: msg, ...sourcePatch })
      return { ok: false, error: msg, rev: revRows, hw, ...revFields, ...warningsField }
    }
    await finishSyncRun(id, { status: "success", rows_affected: total, ...sourcePatch })
    return { ok: true, rev: revRows, hw, ...revFields, ...warningsField }
  } catch (e) {
    const msg = describeError(e)
    await finishSyncRun(id, { status: "failed", error: msg })
    return { ok: false, error: msg, ranSources: parts, ...lockFields }
  }
}
