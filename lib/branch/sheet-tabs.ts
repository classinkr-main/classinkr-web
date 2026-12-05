// 매출 스프레드시트(FY26-27 Sales Ledger - Korea v2) 탭 찾기 — 순수 모듈(server-only 없음 — 스크립트도 쓴다).
//
// 왜(2026-12-04): 시트 관리자가 탭 이름을 바꿨다('2. REV' → '2. 매출', '1. DSH' → '1. 대시보드'). 이름으로 범위를 만들던
// 동기화가 "Unable to parse range: '1. DSH'!A1:W300" 으로 멈췄다. 이제 탭은 gid(sheetId)로 찾는다 — 이름은 자유,
// gid 는 시트 관리자와 "유지"로 합의한 값이다(revenue-sheet-two-way-sync-plan-2026-12-04 §7).
// gid 를 못 찾을 때만 이름 후보로 폴백하고, 그것도 없으면 "시트 구조 변경"으로 던진다(빈 데이터로 숨기지 않는다).
//
// 읽기 함수(캐시·재시도·gid 검증)는 lib/branch/google-sheets.ts 의 readBranchTab 이다. 시트 쓰기(sheet-writeback)는
// 따로 범위를 가진다.

export type BranchSheetTabKey = "rev" | "dsh" | "kpi" | "crm"

/** 탭 gid(sheetId) 기본값 — 스프레드시트 URL 의 `#gid=` 값. 이름이 바뀌어도 그대로다. */
export const BRANCH_SHEET_GIDS = {
  /** '2. 매출'(옛 '2. REV') */
  rev: 957802439,
  /** '1. 대시보드'(옛 '1. DSH') — 열 배치는 그대로다. */
  dsh: 628270056,
  /** '3. KPI' — 숨김 탭(이름·gid 그대로). */
  kpi: 871290965,
  /** '3. 수정필요' — 다른 매니저의 확인용 탭. 앱은 읽기 전용(지금은 읽지 않음). */
  fixNeeded: 1900002,
  /** '4 CRM점검'(옛 '4. CRM') — NEO 수금 대조. 읽기 전용 — 장부 "알림" 탭이 읽는다(lib/branch/read-crm-check.ts). */
  crm: 1900010,
  /** '5. 수정이력' — 읽기 전용(지금은 읽지 않음). */
  editLog: 1900007,
} as const

/**
 * CRM 대조 탭 읽기(lib/branch/read-crm-check.ts)의 캐시 태그 — 동기화가 시트를 읽고 끝나면 만료한다(lib/server/sync-cache-tags.ts).
 * 여기 두는 까닭: 캐시 묶음 모듈이 시트 읽기 모듈(googleapis)을 끌어오지 않게.
 */
export const BRANCH_SHEET_CRM_CHECK_CACHE_TAG = "branch-sheet-crm-check"

export interface BranchSheetTabSpec {
  key: BranchSheetTabKey
  /** 사람이 읽는 이름(오류·경고 문구) */
  label: string
  /** 기본 gid */
  gid: number
  /** gid 를 바꾸는 env 이름(정수만 받는다 — 아니면 기본값) */
  gidEnv: string
  /** gid 를 못 찾았을 때 차례로 찾는 탭 이름 — 앞이 지금 이름, 뒤가 옛 이름. */
  titleCandidates: readonly string[]
  /** 탭 안의 읽기 범위(A1, 탭 이름 없이) — 예전 하드코딩 범위의 경계를 그대로 둔다. */
  cells: string
}

export const BRANCH_SHEET_TABS: Record<BranchSheetTabKey, BranchSheetTabSpec> = {
  // v2 머리는 CY 에서 끝난다(12월부터 주차마다 '✓' 열 — 앱은 읽지 않는다). 그 뒤 숨김 "Row ID" 열(CZ 예정)이
  // 들어와도 잘리지 않게 DF 까지 읽는다. 행 상한 1000 은 그대로다(range-truncation·DQ-15 가 이 값에서 상한을 읽는다).
  rev: { key: "rev", label: "매출(REV)", gid: BRANCH_SHEET_GIDS.rev, gidEnv: "BRANCH_REV_SHEET_GID", titleCandidates: ["2. 매출", "2. REV"], cells: "A1:DF1000" },
  dsh: { key: "dsh", label: "대시보드(DSH)", gid: BRANCH_SHEET_GIDS.dsh, gidEnv: "BRANCH_DSH_SHEET_GID", titleCandidates: ["1. 대시보드", "1. DSH"], cells: "A1:W300" },
  kpi: { key: "kpi", label: "KPI", gid: BRANCH_SHEET_GIDS.kpi, gidEnv: "BRANCH_KPI_SHEET_GID", titleCandidates: ["3. KPI"], cells: "A1:AL200" },
  // CRM 대조 탭(2026-12-05 '4 CRM점검') — A~L 만 읽는다: A~G 월별 상세 · I~L 그 줄의 확인 메모. N~S 는 메모 입력 칸이라 읽지 않는다.
  crm: { key: "crm", label: "CRM 점검", gid: BRANCH_SHEET_GIDS.crm, gidEnv: "BRANCH_CRM_SHEET_GID", titleCandidates: ["4 CRM점검", "4. CRM"], cells: "A1:L1000" },
}

type EnvLike = Record<string, string | undefined>

/** env 가 정수(0 이상)면 그 값, 아니면 기본 gid. 글자 그대로 숫자만 받는다(" 12"·"12a"·"" 는 기본값). */
export function branchTabGid(key: BranchSheetTabKey, env: EnvLike = process.env): number {
  const spec = BRANCH_SHEET_TABS[key]
  const raw = env[spec.gidEnv]
  return raw != null && /^\d{1,12}$/.test(raw) ? Number(raw) : spec.gid
}

/** A1 표기의 탭 이름 — 작은따옴표로 감싸고 안의 작은따옴표는 두 번 쓴다("12월 '매출'" → "'12월 ''매출'''"). */
export function quoteSheetTitle(title: string): string {
  return "'" + title.replaceAll("'", "''") + "'"
}

export function a1Range(title: string, cells: string): string {
  return `${quoteSheetTitle(title)}!${cells}`
}

/** 문구·기본값용 범위 — 지금 이름(후보 첫째)으로 만든 범위. 실제 읽기는 readBranchTab 이 gid 로 찾은 이름을 쓴다. */
export function nominalBranchRange(key: BranchSheetTabKey): string {
  const spec = BRANCH_SHEET_TABS[key]
  return a1Range(spec.titleCandidates[0], spec.cells)
}

export interface SheetTabMeta {
  sheetId: number
  title: string
}

export interface ResolvedBranchTab {
  key: BranchSheetTabKey
  sheetId: number
  title: string
  /** 찾은 이름으로 만든 A1 범위(경계는 spec.cells) */
  range: string
  /** gid 로 찾았나, gid 가 없어 이름 후보로 찾았나 */
  resolvedBy: "gid" | "title"
  /** 기대한 gid — resolvedBy="title" 이면 실제 sheetId 와 다르다(경고 문구에 쓴다). */
  expectedGid: number
}

/** 탭을 gid 로도 이름 후보로도 못 찾았다 — 시트 구조 변경. 빈 데이터로 숨기지 않고 이 오류로 알린다. */
export class BranchSheetTabMissingError extends Error {
  readonly code = "sheet_tab_missing" as const
  constructor(
    readonly tab: BranchSheetTabKey,
    readonly gid: number,
    readonly candidates: readonly string[],
  ) {
    const spec = BRANCH_SHEET_TABS[tab]
    super(
      `시트 구조 변경 — ${spec.label} 탭을 찾지 못했습니다: gid ${gid}(${spec.gidEnv}) 없음, 이름 후보 ` +
        `${candidates.map((t) => `'${t}'`).join("·")} 없음. 탭이 지워졌거나 다른 파일로 옮겨졌는지 확인하세요.`,
    )
    this.name = "BranchSheetTabMissingError"
  }
}

export function isBranchSheetTabMissingError(e: unknown): e is BranchSheetTabMissingError {
  return e instanceof BranchSheetTabMissingError || (!!e && typeof e === "object" && (e as { code?: unknown }).code === "sheet_tab_missing")
}

/** 탭 목록(spreadsheets.get 의 sheets.properties)에서 gid → 이름 후보 순으로 찾는다. 없으면 BranchSheetTabMissingError. */
export function resolveBranchTab(tabs: readonly SheetTabMeta[], key: BranchSheetTabKey, env: EnvLike = process.env): ResolvedBranchTab {
  const spec = BRANCH_SHEET_TABS[key]
  const gid = branchTabGid(key, env)
  const byGid = tabs.find((t) => t.sheetId === gid)
  if (byGid) return { key, sheetId: byGid.sheetId, title: byGid.title, range: a1Range(byGid.title, spec.cells), resolvedBy: "gid", expectedGid: gid }
  for (const candidate of spec.titleCandidates) {
    const byTitle = tabs.find((t) => t.title === candidate)
    if (byTitle) return { key, sheetId: byTitle.sheetId, title: byTitle.title, range: a1Range(byTitle.title, spec.cells), resolvedBy: "title", expectedGid: gid }
  }
  throw new BranchSheetTabMissingError(key, gid, spec.titleCandidates)
}

/** 이름 후보로 찾았을 때(gid 불일치)의 경고 문구 — gid 로 찾았으면 null. 동기화는 성공이고 경고로만 싣는다. */
export function branchTabFallbackWarning(tab: ResolvedBranchTab): string | null {
  if (tab.resolvedBy === "gid") return null
  const spec = BRANCH_SHEET_TABS[tab.key]
  return `${spec.label} 탭을 gid ${tab.expectedGid} 로 찾지 못해 이름 '${tab.title}'(gid ${tab.sheetId})로 읽었습니다 — 탭 gid 가 바뀌었으면 ${spec.gidEnv} 를 고치세요.`
}

/** spreadsheets.get(fields: sheets.properties(sheetId,title)) 응답 → 탭 목록. id·이름이 빈 항목은 버린다. */
export function toSheetTabMetas(sheets: ReadonlyArray<{ properties?: { sheetId?: number | null; title?: string | null } | null }> | null | undefined): SheetTabMeta[] {
  const out: SheetTabMeta[] = []
  for (const s of sheets ?? []) {
    const id = s.properties?.sheetId
    const title = s.properties?.title
    if (typeof id === "number" && typeof title === "string" && title.length > 0) out.push({ sheetId: id, title })
  }
  return out
}
