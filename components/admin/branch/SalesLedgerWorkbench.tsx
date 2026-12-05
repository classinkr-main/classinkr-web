"use client"
import { branchManagerLabel, branchManagerMatches, initialBranchManager, UNMAPPED_BRANCH_MEMBER } from "@/lib/branch/personal-scope"

import { Fragment, use, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react"
import dynamic from "next/dynamic"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import {
  AlertTriangle,
  ArrowDownNarrowWide,
  ArrowDownRight,
  ArrowUpNarrowWide,
  ArrowUpRight,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Database,
  ExternalLink,
  FileSpreadsheet,
  LayoutDashboard,
  ListChecks,
  Pencil,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  SlidersHorizontal,
  Table2,
  Target,
  Users,
  X,
} from "lucide-react"
import { adminFetchJson, clearBranchRequestCache, postBranchSync, useBranchJson, type BranchJsonState, type BranchSyncResponseBody } from "./client-api"
import { hwActiveLowCount, hwChipLabel, hwChipTitle, hwTotalsOf, type BranchHwResponse } from "@/lib/branch/hw-summary"
import { describeSyncOutcome } from "@/lib/admin/sync-outcome"
import { useVisibleInterval } from "./use-visible-interval"
// 서버 입력 큐 훅(초안 CRUD·적용·되돌리기·로컬 폴백·낙관적 잠금)은 ledger/useLedgerDraftQueue로
// 물리 이동(웨이브 7 2단 F5 — 기계적 분할, 로직 무변경).
import {
  errorMessage,
  useLedgerDraftQueue,
  type LedgerDraftInput,
} from "./ledger/useLedgerDraftQueue"
// 회귀 테스트(tests/branch/ledger-record-error-isolation)가 이 모듈 경로에서 import하는 기존
// 표면 유지용 재수출.
export { isDraftRecordError } from "./ledger/useLedgerDraftQueue"
import { matchesTokens, tokenize } from "./search-tokens"
import { normalizedAccountKey } from "@/lib/branch/account-key"
import { revLinkedTargetHref } from "@/lib/crm/rev-sync-health"
import { CONFIDENCE_TOKENS } from "@/lib/branch/confidence-tokens"
import LedgerSimpleView from "./ledger/LedgerSimpleView"
import { ApprovalBar, type CellCommitResult, type LedgerCellEditApi } from "./ledger/LedgerSimpleEdit"
import LedgerTopBar, { ledgerTopBarLockView, SegmentedButtons, type LedgerFilterChip } from "./ledger/LedgerTopBar"
import { LEDGER_TABLE_VIEWS, ledgerTableViewFromParam, lensTabOf, visibleLensTabIds, type LedgerTableView, type LensTabId } from "./ledger/ledger-lens-tabs"
import {
  buildSheetColumns,
  buildSheetRowView,
  clampSheetAnchor,
  clearSheetFilter,
  describeSheetFilters,
  filterSheetRows,
  NO_SHEET_FILTERS,
  parseSheetFilters,
  sameSheetFilters,
  serializeSheetFilters,
  sheetEditableCells,
  SHEET_PARTIAL_NOTICE,
  sortSheetRows,
  sumSheetRows,
  type SheetColumnFilters,
} from "./ledger/ledger-sheet-logic"
// 장부 화면의 '오늘'(KST 영업일) · 회계연도 · 날짜 바뀜(F-10·F-11·F-27·F-45)과 머리 타일(D1·D3·F-40) — 순수 함수.
import {
  defaultExpandedRevMonths,
  ledgerBusinessDate,
  ledgerFiscalMonthOptions,
  ledgerPipelineUrl,
  ledgerViewFiscalYear,
  nextLedgerBusinessDate,
  rolledDraftForm,
  rolledExpandedRevMonths,
  rolledSelectedMonth,
  sheetAnchorCorrection,
} from "./ledger/ledger-business-day"
import { buildLedgerRevenueTiles, ledgerOverlayNotices, ledgerSheetLoadState } from "./ledger/ledger-revenue-tiles"
import { chipKey, rowMatchesChips, SIMPLE_FILTER_CHIPS } from "./ledger/ledger-simple-logic"
import { hasFullAdminNav } from "@/components/admin/admin-nav-access"
import { useAdminNavPreferences } from "@/components/admin/admin-nav-preferences-context"
// REV 시트 쓰기(ADR-011) — 초안 baseline·칸 아래 힌트·이중 집계 제외의 순수 헬퍼.
import {
  cellSheetWriteHint,
  isSheetLockActive,
  revTabTitle,
  sheetBaselineForRow,
  attributeEditBaseline,
  sheetCellHref,
  sheetWritePageProblem,
} from "./ledger/sheet-write-view"
// 칸 저장 진행 중(F-05 · F-19) — 응답 전 칸 표시(대기 금액 · 저장 중)의 순수 함수.
import { chainCellCommit, directStatusByRow, overlayInFlightPending, savingCellsByRow, type InFlightCell } from "./ledger/ledger-cell-flight"
// 바로 저장(T-D1 — 매출 장부 ↔ 시트 양방향 싱크 기획 2026-12-04): 결과 해석 · 미러 행 바꿔 끼우기 · 잠금 · 칸 문맥.
import {
  DIRECT_OPEN_IN_SHEET_LABEL,
  DIRECT_RELOAD_LABEL,
  DIRECT_SAVE_MODE,
  excludeDirectSavedFromOverlay,
  mergeSavedDeals,
  sheetReadAtLabel,
  type DirectSaveResult,
} from "./ledger/direct-save"
import { attachDirectLocks, DIRECT_LOCK_MESSAGES, directMonthLock, ledgerEditPolicy } from "./ledger/ledger-direct-locks"
import { LedgerDirectContext, type LedgerDirectView } from "./ledger/ledger-direct-context"
import { DirectAttributeEditor, type DirectAttributes } from "./ledger/DirectAttributeEditor"
import { SHEET_WRITE_MESSAGES } from "@/lib/branch/sheet-writeback/messages"
// 시트 고정(env BRANCH_REV_SHEET_LOCKED_AT, design-1) — 상태 줄 문구의 날짜.
import { formatLockDayLabel } from "@/lib/branch/rev-sheet-lock"
// 장부 오버레이(D1, 시트 행 + 적용 항목 − 상쇄 − 시트 흡수 · 정정 대체)의 정본 — 서버도 같은 함수를 쓴다.
import { buildLedgerOverlay } from "@/lib/branch/ledger-overlay"
import { getBusinessDateParts } from "@/lib/business-time"
import { isZeroLedgerBucket } from "@/lib/branch/computations/revenue-core"
import { dealHasColorData, splitMonthConfidence } from "@/lib/branch/computations/rev-confirmed"
import { formatMoney, formatPercent } from "@/lib/branch/ledger-format"
import { isSheetAheadOfSync } from "@/lib/branch/sheet-freshness"
import LedgerStatusRail from "./ledger/LedgerStatusRail"
import { isPrefetchFresh } from "@/lib/admin/prefetch-freshness"
import { branchTeamLabel, defaultBranchDraftTeam, isLegacyBranchTeam } from "@/lib/branch/current-organization"
// ledger/ 섹션 파일들이 워크벤치를 단일 진입점으로 import — 포매터 SSOT는 lib/branch/ledger-format
export { formatMoney, formatPercent } from "@/lib/branch/ledger-format"
import {
  classifySalesLedgerSoftwareSubtype,
  type SalesLedgerSoftwareSubtype,
} from "@/lib/branch/product-category"
import {
  PERIODS,
  TEAMS,
  type BranchKpiResponse,
  type BranchPipelineResponse,
  type BranchSummaryResponse,
  type Period,
  type Team,
} from "./types"
import type { DshGridView } from "./ledger/DshNumericGrid"
// 웨이브 7 2단(S4): DSH 렌즈 서브트리(수치 그리드·주간 마감)는 초기 렌더(기본 렌즈 REV)에 필요
// 없다 — shared.tsx 차트 dynamic과 동일 관례(ssr:false + LoadingPanel 스켈레톤)로 지연 로드해
// 첫 로드 번들에서 청크를 제외한다. lens 전환(URL ?lens=dsh 포함)은 마운트 후 상태 변경이라
// 서버 렌더 산출물은 원래도 REV 렌즈 — 동작 무변경.
// 장부 건별 시트(기본 화면). 주차 칸 컴포넌트가 ledger/RevMatrix 에 있어, 정적으로 import 하면 그 파일 전체가
// 메인 청크로 딸려 온다(품질 감사 2026-09-10 #2 의 분리가 무효) — 다른 매트릭스 조각과 같은 지연 로드로 둔다.
// 결과 줄 칩 이름 — 접힌 패널의 제품·계약·경로 칩(SW · 신규 · 채널 …)에 시트 열 이름을 붙인다("제품 HW").
const LEDGER_CHIP_DIMENSION_LABEL: Record<(typeof SIMPLE_FILTER_CHIPS)[number]["dimension"], string> = {
  product: "제품",
  contract: "계약",
  channel: "경로",
}
const LedgerSheet = dynamic(() => import("./ledger/LedgerSheet"), {
  ssr: false,
  loading: () => <div role="status" className="min-h-[240px] flex-1 border-t border-[#E8E8E4] bg-white px-4 py-10 text-[13px] text-[#615D59]">장부를 불러오는 중입니다.</div>,
})
const DshNumericGrid = dynamic(() => import("./ledger/DshNumericGrid").then((m) => m.DshNumericGrid), {
  ssr: false,
  loading: () => <LoadingPanel label="DSH 수치 그리드를 불러오는 중" />,
})
// DSH 렌즈 카드들 — 진도 개요(시안 1a, 지표 밴드 대체)·상세 표 접이식 묶음·월별 페이스·팀 그리드도
// 수치 그리드와 동일 관례(ssr:false + LoadingPanel)로 지연 로드해 첫 로드 번들에서 제외한다.
const DshProgressOverview = dynamic(() => import("./ledger/DshProgressOverview").then((m) => m.DshProgressOverview), {
  ssr: false,
  loading: () => <LoadingPanel label="DSH 진도를 불러오는 중" />,
})
const DshDetailFolds = dynamic(() => import("./ledger/DshDetailFolds").then((m) => m.DshDetailFolds), {
  ssr: false,
  loading: () => <LoadingPanel label="DSH 상세 표를 불러오는 중" />,
})
const DshMonthlyPace = dynamic(() => import("./ledger/DshMonthlyPace").then((m) => m.DshMonthlyPace), {
  ssr: false,
  loading: () => <LoadingPanel label="월별 페이스를 불러오는 중" />,
})
const DshTeamGrid = dynamic(() => import("./ledger/DshTeamGrid").then((m) => m.DshTeamGrid), {
  ssr: false,
  loading: () => <LoadingPanel label="팀·멤버 수치를 불러오는 중" />,
})
const WeeklyCloseSection = dynamic(() => import("./ledger/WeeklyCloseSection").then((m) => m.WeeklyCloseSection), {
  ssr: false,
  loading: () => <LoadingPanel label="주간 스냅샷 데이터를 불러오는 중" />,
})
// 주차 Forecast 보드(렌즈 "board", Board-1b 이식) — 기본 렌즈(REV) 첫 로드에 불필요한 서브트리라
// DSH 렌즈와 동일 관례(ssr:false + LoadingPanel)로 지연 로드한다.
const ForecastBoard = dynamic(() => import("./ledger/ForecastBoard").then((m) => m.ForecastBoard), {
  ssr: false,
  loading: () => <LoadingPanel label="주차 Forecast 보드를 불러오는 중" />,
})
// 알림(렌즈 "alerts", 2026-12-05) — 주차 확정 필요 · CRM과 다름. 보기 전용, 보드와 같은 관례로 지연 로드.
const AlertsPanel = dynamic(() => import("./ledger/AlertsPanel").then((m) => m.AlertsPanel), {
  ssr: false,
  loading: () => <LoadingPanel label="알림을 불러오는 중" />,
})
import { RevAuxAnalysisSection } from "./ledger/RevAuxAnalysisSection"
import {
  alertManagerCounts,
  alertsOpenCount,
  buildWeekConfirmAlerts,
  matchCrmDiffsToRows,
  scopeCrmDiffAlerts,
  type CrmDiffAlert,
  type WeekConfirmAlert,
} from "./ledger/alerts-logic"
import type { BranchAlertsResponse } from "@/lib/branch/parsers/crm-check"
import { alertVisibilityFor, canSeeAlertManager, type AlertVisibility } from "@/lib/branch/alert-visibility"
// 콕핏 · 보드 순수 함수(2026-12-04) — 이번 주 확인 고르기 · 옮기기/되돌리기 계획 · 내 기록 · 딜 달 흐름. 화면 컴포넌트는 지연 로드 그대로.
import {
  buildCockpitLog,
  buildCockpitWeekTodo,
  buildDealMonthHistory,
  cockpitDeferTarget,
  cockpitWeekLabel,
  pendingWeekCell,
  planCockpitUndo,
  groupCockpitCommitsByMonth,
  planConfirmCommit,
  planDeferCommits,
  type CockpitCellCommit,
  type CockpitTouchedCell,
  type CockpitWeekItem,
} from "./ledger/cockpit-logic"
import type { CockpitActionRecord, CockpitFocus, CockpitLastSave } from "./ledger/CockpitWorkspace"
import { RevMobileList } from "./ledger/RevMobileList"
import { RevMatrixEditBar } from "./ledger/RevMatrixEditBar"
import { buildCustomerOptions } from "./ledger/customer-suggest"
import { type CrmCoverageResponse } from "./CrmSyncStrip"
import MultiSelect from "./MultiSelect"
// 입력 레일·콕핏 2-pane(~1,350줄)은 기본 화면(REV 렌즈 + 접힌 레일)에서 렌더되지 않는다 —
// DSH/보드/큐와 동일 관례(ssr:false + LoadingPanel)로 지연 로드해 첫 로드 번들에서 청크를 뺀다.
// 레일은 railView==="input" 열림 시, 콕핏(탭 세 개 + 요약)은 lens==="cockpit" 전환 시에만 로드된다.
const InputRailSection = dynamic(() => import("./ledger/InputRailSection").then((m) => m.InputRailSection), {
  ssr: false,
  loading: () => <LoadingPanel label="빠른 입력 폼을 불러오는 중" />,
})
// 콕핏(2026-12-04, Cockpit1 시안) — 이번 주 확인 · 다른 달 고치기 · 내 기록. 예전 "내 딜 목록"(CockpitDealList)을 대신한다.
const CockpitWorkspace = dynamic(() => import("./ledger/CockpitWorkspace").then((m) => m.CockpitWorkspace), {
  ssr: false,
  loading: () => <LoadingPanel label="콕핏을 불러오는 중" />,
})
const CockpitEditor = dynamic(() => import("./ledger/CockpitEditor").then((m) => m.CockpitEditor), {
  ssr: false,
  loading: () => <LoadingPanel label="콕핏 편집기를 불러오는 중" />,
})
// 검토 초안 체크 큐는 ledger/DraftQueue로 물리 이동(웨이브 7 2단 F5 — 기계적 분할, 로직 무변경).
// S4: 큐는 railView === "queue"에서만 렌더된다(기본 "detail") — 지연 로드로 첫 로드 번들에서
// 제외한다. 정적 재수출을 함께 두면 청크 분리가 무효화되므로 draftStatusMeta 재수출은 두지
// 않는다(테스트는 ledger/DraftQueue에서 직접 import).
const DraftQueue = dynamic(() => import("./ledger/DraftQueue").then((m) => m.DraftQueue), {
  ssr: false,
  loading: () => <LoadingPanel label="체크 큐를 불러오는 중" />,
})
// REV 다중월 매트릭스 클러스터 — 품질 감사 2026-09-10 #2: 순수 로직/타입/useMatrixEditor는
// ledger/rev-matrix-logic.ts(JSX 없음)에서 "정적" import한다 — 이 값들은 훅·useMemo 안에서
// 매 렌더 동기적으로 필요해 dynamic() 대상이 될 수 없다. 행/셀/푸터/팝오버 JSX(2,000줄 이상,
// 아이콘·프레젠테이션 포함)만 ledger/RevMatrix에서 next/dynamic으로 지연 로드해, 기본 렌즈(REV)
// 진입 시에도 이 무거운 컴포넌트 트리가 메인 청크를 가르지 않게 한다(다른 렌즈들과 동일 관례).
import {
  buildMatrixPastePlan,
  buildPasteNewRowInputs,
  buildMatrixPendingByCell,
  cellCommitMonthKey,
  cellDraftConfidenceTouched,
  cellDraftSnapshotRow,
  dominantCellConfidence,
  EMPTY_BUCKET,
  findOpenNewRowDuplicate,
  isDraftFormTargetLocked,
  isMatrixCellEditable,
  isMatrixCellLocked,
  isMatrixDensity,
  loadStoredMatrixConfidence,
  lookupMatrixPending,
  matrixCellLockKind,
  MATRIX_ANNUAL_W,
  MATRIX_CUSTOMER_W,
  MATRIX_DENSITY_STORAGE_KEY,
  MATRIX_MONTH_W,
  MATRIX_PRODUCT_W,
  MATRIX_WEEK_W,
  mergeWeekCellCommit,
  pendingCellAmount,
  pendingFromDraftInput,
  pendingWeekAmount,
  pendingWeekConfidence,
  railDedupTarget,
  resolveDraftEditTargetRow,
  rowCommitKind,
  storeMatrixConfidence,
  useMatrixEditor,
  weeklyConfidenceTouchedFromMetadata,
  weeklyEditLockMask,
  type MatrixCellCoord,
  type MatrixDensity,
  type MatrixPastePlan,
  type MatrixPendingDraft,
  type RevMatrixColumn,
} from "./ledger/rev-matrix-logic"
// 회귀 테스트(tests/branch/ledger-cell-dedup·ledger-cell-relock·rail-lock-precheck)가 이 모듈
// 경로에서 import하는 기존 표면 유지용 재수출 — rev-matrix-logic이 진짜 소유 모듈이라 여기서
// 재수출해도(export ... from) 정적 import 그래프에 RevMatrix.tsx(JSX)를 끌어들이지 않는다.
export {
  buildMatrixPendingByCell,
  computeWeekCellStates,
  weeklyEditLockMask,
  findOpenNewRowDuplicate,
  isDraftFormTargetLocked,
  isMatrixCellEditable,
  isMatrixCellLocked,
  lookupMatrixPending,
  matrixCoordKey,
  pendingCellAmount,
  railDedupTarget,
  resolveDraftEditTargetRow,
} from "./ledger/rev-matrix-logic"
export type { MatrixCellCoord, MatrixPendingDraft } from "./ledger/rev-matrix-logic"
// 행/셀/푸터/팝오버/붙여넣기 다이얼로그 JSX만 지연 로드(ssr:false — DSH/콕핏/큐와 동일 관례).
// 로딩 스켈레톤: 뱃지 3종(CrmLinkedBadge·NeedsLinkBadge·MatrixToneLegend)은 작고 없어도 레이아웃이
// 깨지지 않아 null. 행/푸터 4종은 <tbody> 안에 렌더되므로 <tr><td colSpan={99}>만 valid HTML로
// 유지하면서 펄스 플레이스홀더를 준다(colSpan=99는 실제 열 수로 자동 클램프돼 안전).
const RevMatrixSkeletonRow = () => (
  <tr aria-hidden="true">
    <td colSpan={99} className="h-7 animate-pulse bg-[#f6f5f4]" />
  </tr>
)
// 푸터는 <tbody> 밖 <table> 직속(<tfoot>)이라 <tr>만 두면 하이드레이션 에러가 난다 — tfoot으로 감싼다.
const RevMatrixFooterSkeleton = () => (
  <tfoot aria-hidden="true">
    <tr>
      <td colSpan={99} className="h-9 animate-pulse bg-[#f6f5f4]" />
    </tr>
  </tfoot>
)
const CrmLinkedBadge = dynamic(() => import("./ledger/RevMatrix").then((m) => m.CrmLinkedBadge), { ssr: false, loading: () => null })
const MatrixHelpPopover = dynamic(() => import("./ledger/RevMatrix").then((m) => m.MatrixHelpPopover), { ssr: false, loading: () => null })
const NeedsLinkBadge = dynamic(() => import("./ledger/RevMatrix").then((m) => m.NeedsLinkBadge), { ssr: false, loading: () => null })
const RevMatrixCategoryRow = dynamic(() => import("./ledger/RevMatrix").then((m) => m.RevMatrixCategoryRow), {
  ssr: false,
  loading: RevMatrixSkeletonRow,
})
const RevMatrixDealRow = dynamic(() => import("./ledger/RevMatrix").then((m) => m.RevMatrixDealRow), {
  ssr: false,
  loading: RevMatrixSkeletonRow,
})
const RevMatrixFooter = dynamic(() => import("./ledger/RevMatrix").then((m) => m.RevMatrixFooter), {
  ssr: false,
  loading: RevMatrixFooterSkeleton,
})
const RevMatrixGroupRow = dynamic(() => import("./ledger/RevMatrix").then((m) => m.RevMatrixGroupRow), {
  ssr: false,
  loading: RevMatrixSkeletonRow,
})
const RevMatrixPasteDialog = dynamic(() => import("./ledger/RevMatrix").then((m) => m.RevMatrixPasteDialog), {
  ssr: false,
  loading: () => null,
})
import {
  buildRevWeekProjection,
  defaultDraftWeeklyConfidence,
  dominantWeeklyConfidence,
  DRAFT_CONFLICT_MESSAGE,
  DRAFT_DEDUPED_RECENT_NOTICE,
  DRAFT_OPERATIONS,
  DRAFT_STATUS_LABELS,
  draftFormConfidenceTouchedMetadata,
  draftWeeklySaveContract,
  draftWeeklyTotal,
  emptyDraftWeekly,
  formatDateTime,
  formatMonthLabel,
  formatWeekAmount,
  ledgerMonthWeekCount,
  LoadingPanel,
  draftConfidenceFromMetadata,
  draftFormClassificationFromRow,
  draftFormClassificationFromSnapshot,
  mergedWeeklyFromMetadata,
  metadataString,
  weeklyConfidenceFromMetadata,
  operationSupportsWeeklySplit,
  productCategoryFromText,
  productCategoryMeta,
  ProductCategoryPill,
  REV_PRODUCT_FILTERS,
  rowMonthAmount,
  rowMonthConfirmed,
  rowMonthHighConfidence,
  rowMonthNet,
  rowProductCategory,
  rowWeeklyMismatch,
  rowWeeklySplit,
  safeAmount,
  WeekNumbersCell,
  withNewRowClassification,
  type BreakdownNumbersRow,
  type DraftConfidence,
  type DraftForm,
  type DraftKind,
  type DraftOperation,
  type DraftSaveResult,
  type LedgerDraft,
  type LedgerRevenueRow,
  type MonthlyPlanRow,
  type RevCustomerGroup,
  type RevMonthlyBucket,
  type RevProductCategory,
  type RevRowView,
  type WeeklyCloseDiffView,
  type WeeklyCloseRunView,
} from "./ledger/shared"
// 공유 심볼은 ./ledger/shared로 물리 이동 — 기존 소비자의 import 표면 유지를 위한 재수출.
export {
  BreakdownNumbersTable,
  ChartLegend,
  DonutGauge,
  DRAFT_CONFIDENCE_OPTIONS,
  DRAFT_OPERATIONS,
  DshMonthlyNumbersTable,
  formatDateTime,
  formatMonthLabel,
  formatSignedMoney,
  formatWeekAmount,
  KpiActivityChart,
  KpiBottleneckMatrix,
  KpiGapChart,
  KpiRevenueActivityScatter,
  KpiTeamChart,
  kpiStatusTone,
  LoadingPanel,
  MemberBarChart,
  numberCell,
  PacingChart,
  ProductCategoryPill,
  productCategoryMeta,
  REV_PRODUCT_FILTERS,
  RevWeekForecastChart,
  RevWeekNumbersTable,
  safeAmount,
  WEEKLY_CLOSE_BUCKET_META,
  WeeklySourceBadge,
  WeekNumbersCell,
} from "./ledger/shared"
export type {
  BreakdownNumbersRow,
  DraftForm,
  DraftKind,
  DraftOperation,
  DraftQueueMode,
  DraftSaveResult,
  KpiMemberView,
  KpiMetricView,
  LedgerDraft,
  LedgerRevenueRow,
  MonthlyPlanRow,
  RevCustomerGroup,
  RevProductCategory,
  RevRowView,
  RevWeekPoint,
  WeeklyCloseDiffView,
  WeeklyCloseRunView,
} from "./ledger/shared"

// 모듈-레벨 타입·상수·헬퍼·아톰은 ledger/workbench-shared로 물리 이동(2026-08-28 분해).
import {
  addMonthlyBucket,
  aggregatePeriodManagerSummaries,
  alignOpenDraftsToSheetRows,
  buildPeriodMonths,
  buildRevMonthScalars,
  buildRevProductSummary,
  canRunAdminOperationsFromSession,
  categoryRank,
  clearStoredRevDbImport,
  compareText,
  EMPTY_MONTH_SET,
  emptyMonthlyBucket,
  FilterTag,
  fiscalYearLabel,
  handleRovingTabKeyDown,
  isDraftOperation,
  LEDGER_VIEWS,
  LENSES,
  loadStoredRevDbImport,
  MATRIX_TOAST_MAX,
  metadataNumberString,
  MetricTile,
  parseMultiFilterParam,
  periodShortLabel,
  relativeTimeFromNow,
  replaceEquivalentSet,
  REV_FORECAST_FILTERS,
  REV_ORIGIN_FILTERS,
  REV_PAGE_SIZES,
  REV_SORT_LABELS,
  RevSortHeader,
  revSortAriaValue,
  rowHasMonthValue,
  rowMatchesForecastFilterInMonths,
  rowMonthBucket,
  SelectedWeekBars,
  serializeMultiFilterParam,
  shiftMonth,
  storeRevDbImport,
} from "./ledger/workbench-shared"
import type {
  ActiveRevImportStatusResponse,
  DealDetail,
  DealDetailResponse,
  LedgerLens,
  LedgerPipelinePrefetch,
  RailView,
  RevDbImportInfo,
  RevForecastFilter,
  RevManagerSummary,
  RevOriginFilter,
  RevPageSize,
  RevSortDirection,
  RevSortKey,
} from "./ledger/workbench-shared"
// 회귀 테스트(tests/branch/*)·페이지가 이 모듈 경로에서 import하는 기존 표면 유지용 재수출.
export {
  aggregatePeriodManagerSummaries,
  appliedDraftConfidenceMaps,
  buildPeriodMonths,
  buildPrevPeriodComparison,
  isPinSeedEligible,
  parseMultiFilterParam,
  periodShortLabel,
  pipelineUrlForSearchParams,
  serializeMultiFilterParam,
} from "./ledger/workbench-shared"
export type { LedgerPipelinePrefetch, PeriodComparisonChip, RevManagerSummary } from "./ledger/workbench-shared"

// initialPipeline이 없으면(비인증·역할 부족·프리페치 실패) 이 화면은 지금까지와 100% 동일하게
// 마운트 후 클라이언트 페치로만 채워진다.
// POST /api/admin/branch/sync 응답 중 이 화면이 읽는 부분 — 결과 계약(outcome) + 장부 임포트 재캡처 결과.
// 서버가 동기화 직후 REV 장부 임포트를 재캡처하고 그 결과를 싣는다(액티브 임포트가 없으면 inactive).
// 재캡처 결과 유니온(captured·unchanged·kept·inactive)은 공용 타입(./client-api BranchSyncResponseBody) 한 곳에 둔다.
type BranchSyncResponse = BranchSyncResponseBody

// 응답을 기다리는 칸 저장(F-05) — (행, 달, 종류)마다 마지막으로 보낸 입력의 요약과 그 저장이 끝나면 생기는 초안.
// 같은 달 다른 주차를 응답 전에 다시 치면 이 요약이 병합 기준이 되고(mergeWeekCellCommit), 저장은 이 초안의 PATCH 로 잇는다.
interface CellInFlightEntry {
  pending: MatrixPendingDraft
  promise: Promise<LedgerDraft | null>
}

// 칸 커밋 입력(buildCellDraftInput) — 매트릭스 · 시트 칸 저장과 붙여넣기가 같은 입력을 쓴다.
interface CellDraftBuild {
  input: LedgerDraftInput
  /** 같은 칸에 이미 있는 서버 대기 초안 id — 있으면 PATCH. */
  existingId: string | null
  /** cellCommitMonthKey(행, 달, 종류). */
  monthKey: string
  /** 같은 (행, 달)의 응답 전 저장 — 있으면 그 저장 뒤에 잇는다. */
  prior: CellInFlightEntry | null
  /** 금액이 실제로 놓인 주차(2월 W5 → W4). 월 칸이면 null. */
  week: number | null
  /** 시트 쓰기 켜짐(F-35)에서 반영할 때 거절될 주차 칸이면 그 까닭(messages.ts 문구). 아니면 null. */
  sheetBlock: string | null
}

function lensFromParam(value: string | null): LedgerLens {
  return value === "dsh" || value === "rev" || value === "board" || value === "cockpit" || value === "alerts" ? value : "ledger"
}

export default function SalesLedgerWorkbench({
  initialPipeline = null,
  defaultManager = UNMAPPED_BRANCH_MEMBER,
  initialBusinessDate,
  revSheetBaseUrl = null,
}: {
  defaultManager?: string
  initialPipeline?: LedgerPipelinePrefetch | null
  /** 서버가 정한 오늘(KST 'YYYY-MM-DD') — 첫 렌더의 이번 달 · 회계연도를 서버와 같게 연다(F-45). 없으면 브라우저 시계. */
  initialBusinessDate?: string
  /** 매출시트 '2. 매출' 탭 URL(서버가 env 로 만든다, lib/branch/rev-sheet-link). 없으면 콕핏 · 보드의 시트 링크를 숨긴다. */
  revSheetBaseUrl?: string | null
}) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const [team, setTeam] = useState<Team>("ALL")
  const [period, setPeriod] = useState<Period>("Q")
  // 오늘(KST 영업일) — 이번 달 · 회계연도 · 분기 · 이번 주는 모두 이 값에서 나온다(F-10). 첫 값은 서버가 넘긴 날(F-45),
  // 그 뒤로는 1분 틱과 탭 복귀(useVisibleInterval)가 다시 읽는다 — 자정을 넘겨 열어 둔 탭도 다음 날로 넘어간다(F-11).
  const [businessToday, setBusinessToday] = useState(() => ledgerBusinessDate(initialBusinessDate))
  const businessMonth = businessToday.slice(0, 7)
  const [selectedMonth, setSelectedMonth] = useState(() => businessToday.slice(0, 7))
  // 첫 렌더부터 딥링크 렌즈(?lens=rev 등)로 — 기본 장부 화면이 한 번 그려졌다가 바뀌지 않게.
  const [lens, setLens] = useState<LedgerLens>(() => lensFromParam(searchParams.get("lens")))
  // 보드 "콕핏에서 처리 →"가 콕핏에 넘기는 딜 · 달(콕핏이 한 번 읽는다). 탭으로 렌즈를 바꾸면(selectLens) 비운다 — 다시 들어올 때 옛 딜이 열리지 않게.
  const [cockpitFocus, setCockpitFocus] = useState<CockpitFocus | null>(null)
  // 장부 탭 안 보기(2026-11-23) — 건별 시트가 기본, 기관별·매니저별은 조회용. URL `view`.
  const [ledgerView, setLedgerView] = useState<LedgerTableView>(() => ledgerTableViewFromParam(searchParams.get("view")))
  // 건별 시트의 열 필터 — 열 안 OR · 열끼리 AND(필터 기획 F-1). 생략 = 기본("이번 달 계 · 값 있음"). URL `cf`.
  // 열 머리 메뉴가 열고 닫히는 상태는 표(LedgerSheet) 안에 있다 — 주소에 싣지 않는다.
  const [sheetFilters, setSheetFilters] = useState<SheetColumnFilters>(() => parseSheetFilters(searchParams.get("cf")))
  // 지난달 고정 — 켜면 지난달을 회색 묶음 한 열로(기존 "지난달 펼치기"의 반대). URL `past=open` 이 꺼짐.
  const [pastPinned, setPastPinned] = useState(() => searchParams.get("past") !== "open")
  // 요약·필터 펼치기 — 상태 줄·요약 띠·묶기·칩·범례·설명은 이 뒤에 있다. 들어올 때는 늘 접힘.
  const [ledgerFoldOpen, setLedgerFoldOpen] = useState(false)
  // 제품·계약·경로 칩 — 건별 시트와 기관별·매니저별 표가 같은 칩으로 거른다(예전엔 월 요약 화면 안 상태였다).
  const [ledgerChips, setLedgerChips] = useState<Set<string>>(() => new Set())
  // 보드·콕핏 탭은 전체 사이드바 계정에게만 보인다(사이드바와 같은 판정). 주소(?lens=)로는 누구에게나 열린다.
  const { role: navRole, navPreset } = useAdminNavPreferences()
  const fullNav = hasFullAdminNav({ role: navRole, preset: navPreset })
  // DSH 수치 그리드의 Goal/Status/Gap 토글 — 렌즈 로컬 상태.
  const [dshGridView, setDshGridView] = useState<DshGridView>("goal")
  const lensPanelRef = useRef<HTMLDivElement | null>(null)
  // 두 tablist(렌즈 전환, 빠른 작업 보기 전환)의 롤빙 tabIndex 포커스 대상.
  const railTabRefs = useRef<Array<HTMLButtonElement | null>>([])
  // Source(원천) 스트립 상대 시간 표기용 tick — SyncStatusBar와 동일하게 1분마다 갱신.
  // visibility-aware 공용 훅(코덱스 감사 #15) — 백그라운드 탭에서는 멈추고 복귀 즉시 따라잡는다.
  const [sourceStripNow, setSourceStripNow] = useState(() => Date.now())
  // 같은 틱에서 오늘(KST)도 다시 읽는다 — 날이 같으면 같은 값이라 다시 그리지 않는다.
  useVisibleInterval(() => {
    const now = Date.now()
    setSourceStripNow(now)
    setBusinessToday((current) => nextLedgerBusinessDate(current, new Date(now)))
  }, 60_000)
  // 첫 화면은 서버 날짜로 그렸다 — 마운트 직후 브라우저 시계로 한 번 맞춘다(서버 렌더 뒤 자정을 넘겼으면 바로 다음 날).
  useEffect(() => {
    setBusinessToday((current) => nextLedgerBusinessDate(current, new Date()))
  }, [])
  const [query, setQuery] = useState("")
  // 검색 필터링(장부 전체 재계산)은 입력보다 낮은 우선순위로 돌려 타이핑이 막히지 않게 한다.
  const deferredQuery = useDeferredValue(query)
  // 품질 웨이브 7 — 항목 3: 단일 select → MultiSelect(Set) 전환. 빈 Set === "전체"(기존 "ALL"과
  // 동일 의미) — 필터 로직·URL 직렬화·크로스링크 모두 Set 기준으로 다시 쓴다.
  const [managerFilter, setManagerFilter] = useState<Set<string>>(() => new Set(defaultManager ? [defaultManager] : []))
  const [regionFilter, setRegionFilter] = useState<Set<string>>(() => new Set())
  const [productFilter, setProductFilter] = useState<RevProductCategory>("all")
  const [revStatusFilter, setRevStatusFilter] = useState("ALL")
  const [revDealTypeFilter, setRevDealTypeFilter] = useState("ALL")
  const [revOriginFilter, setRevOriginFilter] = useState<RevOriginFilter>("all")
  const [revForecastFilter, setRevForecastFilter] = useState<RevForecastFilter>("all")
  const [advancedFiltersOpen, setAdvancedFiltersOpen] = useState(false)
  const [revSortKey, setRevSortKey] = useState<RevSortKey>("revenue")
  const [revSortDirection, setRevSortDirection] = useState<RevSortDirection>("desc")
  const [revPageSize, setRevPageSize] = useState<RevPageSize>(100)
  const [revPage, setRevPage] = useState(1)
  const [expandedRevGroups, setExpandedRevGroups] = useState<Set<string>>(() => new Set())
  // 카테고리(HW/SW) 합산행 펼침 상태. 키=`${groupKey}::${category}`. 펼치면 그 카테고리 품목행(편집 가능) 노출.
  const [expandedRevCategories, setExpandedRevCategories] = useState<Set<string>>(() => new Set())
  const [expandedRevMonths, setExpandedRevMonths] = useState<Set<string>>(() => defaultExpandedRevMonths(businessToday.slice(0, 7)))
  // 지난 4~9월은 기본 1열 종합으로 접고 필요할 때 월별로 펼친다.
  const [h1Expanded, setH1Expanded] = useState(false)
  // 1열 미연결 칩 팝오버(2단계 공개) — 열림은 매트릭스 전체에서 그룹키/행ID 1개만(동시 다중 열림 금지).
  // 토글/닫기 콜백은 안정 참조로 내려 memo 행 리렌더를 열림이 바뀐 행으로만 좁힌다.
  const [revLinkPopoverKey, setRevLinkPopoverKey] = useState<string | null>(null)
  const toggleRevLinkPopover = useCallback((key: string) => {
    setRevLinkPopoverKey((prev) => (prev === key ? null : key))
  }, [])
  const closeRevLinkPopover = useCallback(() => setRevLinkPopoverKey(null), [])
  // 매트릭스 행 밀도(좁게/보통/넓게). SSR 하이드레이션 안전을 위해 기본값으로 시작하고 마운트 후 복원.
  const [matrixDensity, setMatrixDensity] = useState<MatrixDensity>("regular")
  useEffect(() => {
    if (typeof window === "undefined") return
    const saved = window.localStorage.getItem(MATRIX_DENSITY_STORAGE_KEY)
    if (isMatrixDensity(saved)) setMatrixDensity(saved)
  }, [])
  useEffect(() => {
    if (typeof window === "undefined") return
    window.localStorage.setItem(MATRIX_DENSITY_STORAGE_KEY, matrixDensity)
  }, [matrixDensity])
  // 기존 목표대비/주차별/담당자·상품군 패널은 접이식 보조 패널로 강등(기본 접힘). 1차 뷰는 매트릭스.
  const [revAuxOpen, setRevAuxOpen] = useState(false)
  // 담당자별 월 수치 테이블 top6 캡 해제 토글(항목 6) — 기본은 캡, "전체 보기"로 전체 목록.
  const [revManagerSummaryExpanded, setRevManagerSummaryExpanded] = useState(false)
  // 매트릭스 셀 커밋 실패(로컬 폴백) 등 편집 지점 인근 알림 토스트 — 상단 Source 바만으로는
  // 편집 중 시야 밖이라 침묵 실패가 되던 문제 대응. 각 토스트는 기본 7초(ttlMs) 뒤 자동 소멸.
  // 최대 MATRIX_TOAST_MAX개 스택(품질 웨이브 3, 항목 6) — 이전엔 단일 슬롯이라 에러 표시 도중
  // 뒤이은 info 토스트가 그걸 덮어써 실패 알림을 놓칠 수 있었다. 같은 dedupe 키는 무시(연타 방지),
  // 초과분은 에러를 우선 유지하고 가장 오래된 info부터 밀어낸다(전부 에러면 가장 오래된 에러부터).
  // action(입력 속도 라운드 4 P1-6): 토스트에 버튼 1개를 붙일 수 있다(예: 커밋 직후 "실행 취소").
  // key(같은 라운드): dedupe 판정을 text 대신 key로 한다 — 실행 취소 토스트는 문구가 매번 같아서
  // text로 dedupe하면 두 번째 커밋부터 새 토스트가 버려져 그 초안의 취소 버튼이 아예 안 뜬다.
  // key가 없는 기존 토스트(에러·안내)는 그대로 text로 dedupe(하위 호환).
  const [matrixToasts, setMatrixToasts] = useState<
    Array<{
      id: string
      kind: "error" | "info"
      text: string
      key?: string
      action?: { label: string; onClick: () => void | Promise<void> }
      /** 바로 저장(T-D1) 거절 · 충돌 — "시트에서 열기" 같은 바깥 링크(새 탭). */
      link?: { label: string; href: string }
      ttlMs?: number
    }>
  >([])
  const pushMatrixToast = useCallback(
    (next: {
      kind: "error" | "info"
      text: string
      key?: string
      action?: { label: string; onClick: () => void | Promise<void> }
      link?: { label: string; href: string }
      ttlMs?: number
    }) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
      const dedupeKey = next.key ?? next.text
      setMatrixToasts((current) => {
        if (current.some((toast) => (toast.key ?? toast.text) === dedupeKey)) return current
        const stacked = [...current, { id, ...next }]
        if (stacked.length <= MATRIX_TOAST_MAX) return stacked
        const dropIndex = stacked.findIndex((toast) => toast.kind === "info")
        return stacked.filter((_, index) => index !== (dropIndex !== -1 ? dropIndex : 0))
      })
      window.setTimeout(() => {
        setMatrixToasts((current) => current.filter((toast) => toast.id !== id))
      }, next.ttlMs ?? 7000)
    },
    [],
  )
  const dismissMatrixToast = useCallback((id: string) => {
    setMatrixToasts((current) => current.filter((toast) => toast.id !== id))
  }, [])
  // 토스트 action 버튼 연타 방지(입력 속도 라운드 4 P1-6) — onClick이 비동기(예: 초안 취소 API
  // 호출)라 완료 전 재클릭하면 같은 초안을 두 번 취소 요청하게 된다. 어느 토스트가 처리 중인지만
  // 기록하면 충분해 단일 id로 둔다(여러 액션 토스트를 동시에 연타하는 경우는 실사용에서 없음).
  const [pendingToastActionId, setPendingToastActionId] = useState<string | null>(null)
  const [sidePanelCollapsed, setSidePanelCollapsed] = useState(true)
  const [railView, setRailView] = useState<RailView>("detail")
  const [selectedRow, setSelectedRow] = useState<LedgerRevenueRow | null>(null)
  const [selectedGroupKey, setSelectedGroupKey] = useState<string | null>(null)
  const [detail, setDetail] = useState<DealDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState<string | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const [refreshing, setRefreshing] = useState(false)
  const [syncError, setSyncError] = useState<string | null>(null)
  const [canRunAdminOperations, setCanRunAdminOperations] = useState(false)
  const [draftSaving, setDraftSaving] = useState(false)
  // 시트 → 장부 신선도(P0-4): 서버가 바뀐 시트를 다시 읽었으면 장부 데이터(파이프라인 · 요약)를 다시 읽는다.
  const onSheetChanged = useCallback(() => {
    clearBranchRequestCache()
    setRefreshKey((value) => value + 1)
  }, [])
  const {
    drafts,
    ledgerEntries,
    reversedDraftIds,
    ledgerHealth,
    sheetWrite,
    sheetWrites,
    queueMode,
    queueLoading,
    queueError,
    unsyncedLocalCount,
    recordErrors,
    createDraft,
    updateDraft,
    toggleDraft,
    applyDraft,
    checkDrafts,
    applyDrafts,
    persistDraftsBatch,
    cancelDraft,
    deleteDraft,
    reverseEntry,
    reloadDrafts,
    savingCellKeys,
    applyingIds,
    applyBusy,
    retryUnsentDrafts,
    saveDirect,
    directCells,
    clearDirectCell,
    savedDeals,
    checkRevFreshness,
    sheetReadAt,
  } = useLedgerDraftQueue({ onSheetChanged })
  // 바로 저장(T-D1) 켜짐 — 칸 · 레일 편집이 시트에 바로 쓴다(꺼짐이면 초안 → 체크 → 반영 그대로).
  const directSave = sheetWrite.directSave
  const sheetTabTitle = revTabTitle(sheetWrite)
  // 임시 초안 다시 보내기(F-06 · F-34) — 칸 커밋 토스트의 [다시 보내기]가 부른다. 훅 함수는 목록이 바뀔 때마다 새로 생겨
  // onCommitCell 메모를 깨므로 최신 함수를 참조만 한다(cancelDraftRef 와 같은 이유).
  const retryUnsentRef = useRef(retryUnsentDrafts)
  useEffect(() => {
    retryUnsentRef.current = retryUnsentDrafts
  }, [retryUnsentDrafts])
  // 초안 · 장부 항목 목록을 한 번이라도 다 받았는가(첫 불러오기 전용, F-13). queueLoading 은 적용 · 되돌리기 뒤 다시 읽을 때마다
  // 켜져서 그대로 쓰면 표가 깜빡인다 — 처음 꺼지는 순간만 기억한다.
  const [draftsSettledOnce, setDraftsSettledOnce] = useState(false)
  useEffect(() => {
    if (!queueLoading && !draftsSettledOnce) setDraftsSettledOnce(true)
  }, [queueLoading, draftsSettledOnce])
  // 웨이브 5 — "되돌리기" 결과를 매트릭스 근처 토스트로 알린다(DraftQueue의 인라인 에러 배너와
  // 별개 — 되돌리기는 상태 배지만 남기고 배너를 띄우지 않아 토스트가 유일한 즉시 피드백이다).
  // 에러를 catch 후 다시 던져 DraftQueue의 confirmAndReverse가 다이얼로그를 항상 닫도록 둔다.
  const handleReverseEntry = useCallback(async (draftId: string, reason?: string) => {
    try {
      const entry = await reverseEntry(draftId, reason)
      pushMatrixToast({ kind: "info", text: "적용이 상쇄되었습니다" })
      return entry
    } catch (error) {
      pushMatrixToast({ kind: "error", text: `적용 되돌리기에 실패했습니다. ${errorMessage(error)}` })
      throw error
    }
  }, [reverseEntry, pushMatrixToast])
  // 화면 회계연도 — 선택 달이 든 회계연도(기본 선택 달 = 오늘의 달이라 평소엔 오늘의 회계연도, F-10). 주소의 ?month= 가
  // 다른 회계연도의 달이면 그 회계연도의 열두 달을 연다(F-27 — 선택 달과 표 열이 어긋나지 않게). 회계연도 바꾸기 UI는 없다.
  const viewFiscalYear = ledgerViewFiscalYear(selectedMonth, businessToday)
  const monthOptions = useMemo(() => ledgerFiscalMonthOptions(viewFiscalYear, businessMonth), [viewFiscalYear, businessMonth])
  // 회계연도 라벨(품질 웨이브 3, 항목 4) — 브레드크럼·기간 라벨 2곳이 이 값 하나를 공유한다.
  const fyLabel = useMemo(() => fiscalYearLabel(`${viewFiscalYear}-04`), [viewFiscalYear])
  // 매트릭스 12개 열의 회계월 값(4→3 순서). monthOptions와 동일 순서·동일 배열이나 값만 뽑아
  // 그룹/행 파생값 루프와 컬럼 memo가 공유한다.
  const matrixMonths = useMemo(() => monthOptions.map((option) => option.value), [monthOptions])
  // 웨이브 5 — 항목 2·3: M/Q/Y 토글이 가리키는 회계월 목록(순수 함수는 파일 상단에 export).
  // REV 매트릭스 자체(그리드 열 구성)는 이 값과 무관하게 항상 matrixMonths(FY 12개월) 그대로다 —
  // periodMonths는 보조 분석(담당자별 수치)·전기 대비 칩처럼 "선택 기간"을 반영해야 하는
  // 하위 UI에만 흘려보낸다.
  // 분기(Q)는 오늘(KST)의 회계분기 — 서버 요약 · 파이프라인과 같은 날로 정한다(F-10).
  const periodMonths = useMemo(
    () => buildPeriodMonths(period, selectedMonth, matrixMonths, businessToday),
    [period, selectedMonth, matrixMonths, businessToday],
  )
  // 매트릭스 헤더·열 하이라이트(항목 1)용 Set — Y는 FY 전체가 곧 매트릭스라 강조할 대상이 없다(빈 Set).
  const periodHighlightMonths = useMemo(
    () => (period === "Y" ? EMPTY_MONTH_SET : new Set(periodMonths)),
    [period, periodMonths],
  )
  const periodLabelShort = useMemo(
    () => periodShortLabel(period, selectedMonth, periodMonths, fyLabel),
    [period, selectedMonth, periodMonths, fyLabel],
  )

  // 주간 마감(Weekly Close): 스냅샷 run 목록 + 두 run의 선택 월 diff.
  const [wcRuns, setWcRuns] = useState<WeeklyCloseRunView[]>([])
  const [wcBase, setWcBase] = useState("")
  const [wcHead, setWcHead] = useState("")
  const [wcDiff, setWcDiff] = useState<WeeklyCloseDiffView | null>(null)
  const [wcLoading, setWcLoading] = useState(false)
  const [wcError, setWcError] = useState<string | null>(null)
  const [wcSnapshotting, setWcSnapshotting] = useState(false)
  const [wcNotice, setWcNotice] = useState<string | null>(null)

  const loadWeeklyCloseRuns = useCallback(async () => {
    setWcError(null)
    try {
      const data = await adminFetchJson<{ runs?: WeeklyCloseRunView[] }>(
        "/api/admin/branch/ledger/weekly-close",
        { cache: "no-cache" },
      )
      const runs = data.runs ?? []
      setWcRuns(runs)
      setWcHead((current) => (current && runs.some((run) => run.id === current) ? current : runs[0]?.id ?? ""))
      setWcBase((current) => (current && runs.some((run) => run.id === current) ? current : runs[1]?.id ?? ""))
    } catch (error) {
      setWcError(errorMessage(error))
    }
  }, [])

  useEffect(() => {
    if (lens === "dsh") void loadWeeklyCloseRuns()
  }, [lens, loadWeeklyCloseRuns])

  useEffect(() => {
    if (lens !== "dsh" || !wcBase || !wcHead || wcBase === wcHead) {
      setWcDiff(null)
      return
    }
    let active = true
    setWcLoading(true)
    adminFetchJson<{ diff?: WeeklyCloseDiffView }>(
      `/api/admin/branch/ledger/weekly-close?base=${encodeURIComponent(wcBase)}&head=${encodeURIComponent(wcHead)}&month=${encodeURIComponent(selectedMonth)}`,
      { cache: "no-cache" },
    )
      .then((data) => {
        if (!active) return
        setWcDiff(data.diff ?? null)
        setWcError(null)
      })
      .catch((error) => {
        if (active) setWcError(errorMessage(error))
      })
      .finally(() => {
        if (active) setWcLoading(false)
      })
    return () => {
      active = false
    }
  }, [lens, selectedMonth, wcBase, wcHead])

  const captureWeeklySnapshot = useCallback(async () => {
    setWcSnapshotting(true)
    setWcNotice(null)
    setWcError(null)
    try {
      const result = await adminFetchJson<{ run: WeeklyCloseRunView; unchanged: boolean }>(
        "/api/admin/branch/ledger/weekly-close",
        { method: "POST" },
      )
      setWcNotice(
        result.unchanged
          ? "직전 스냅샷과 동일한 상태라 새로 기록하지 않았습니다."
          : `스냅샷 기록 완료 · 행 ${(result.run.rowCounts?.rev_lines ?? 0).toLocaleString("ko-KR")}건`,
      )
      await loadWeeklyCloseRuns()
      if (!result.unchanged) {
        setWcBase((current) => (current === result.run.id ? "" : current) || wcHead)
        setWcHead(result.run.id)
      }
    } catch (error) {
      setWcError(errorMessage(error))
    } finally {
      setWcSnapshotting(false)
    }
  }, [loadWeeklyCloseRuns, wcHead])

  // REV DB-native 소스 상태. dbImportInfo가 있으면 액티브 소스가 DB 임포트 run이라는 뜻이고,
  // 그때는 시트 동기화만으로는 화면이 안 바뀐다(요약/REV/KPI가 고정 run을 읽음) — 재캡처 필요.
  // SSR 하이드레이션 안전을 위해 null로 시작하고, 마운트 후 localStorage로 선복원한 뒤
  // 서버(GET db-import)로 확정한다. 서버 응답이 도착하면 그 값이 항상 이긴다.
  const [dbImportInfo, setDbImportInfo] = useState<RevDbImportInfo | null>(null)
  const [dbSourceServerState, setDbSourceServerState] = useState<"unknown" | "active" | "inactive">("unknown")
  const [dbImportNotice, setDbImportNotice] = useState<string | null>(null)
  const [dbImportError, setDbImportError] = useState<string | null>(null)
  useEffect(() => {
    setDbImportInfo(loadStoredRevDbImport())
    let cancelled = false
    void (async () => {
      try {
        const status = await adminFetchJson<ActiveRevImportStatusResponse>("/api/admin/branch/ledger/db-import")
        if (cancelled) return
        if (status.active && status.runId) {
          const info = { runId: status.runId, capturedAt: status.capturedAt ?? "" }
          setDbImportInfo(info)
          setDbSourceServerState("active")
          storeRevDbImport(info)
        } else {
          setDbImportInfo(null)
          setDbSourceServerState("inactive")
          clearStoredRevDbImport()
        }
      } catch {
        // 서버 확인 실패(권한/네트워크) — localStorage 폴백을 유지하고 unknown으로 둔다.
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])
  // 서버가 확정한 상태가 항상 이긴다. unknown일 때만 로컬 폴백(localStorage 복원값)과
  // 보조 신호(최신 주간 마감 스냅샷의 dataSource)로 판별한다 — 이 폴백이 시트 모드 배포를
  // DB-native로 뒤집을 수 있으므로, 서버 GET이 inactive를 확인하면 즉시 꺼진다.
  const dbNativeActive =
    dbSourceServerState === "active"
      ? true
      : dbSourceServerState === "inactive"
        ? false
        : Boolean(dbImportInfo) || wcRuns[0]?.dataSource === "db-import"

  // REV 매트릭스 행의 계보 툴팁(항목 2)에서 재사용할 원천 라벨 — Source 스트립(위 4725행대)과
  // 동일한 신호를 그대로 문구화한다. 신규 fetch 없음.
  const revRowSourceLabel = dbImportInfo
    ? `장부 임포트 · ${formatDateTime(dbImportInfo.capturedAt)}`
    : dbSourceServerState === "inactive"
      ? "시트 미러"
      : "미확인"

  // 장부 임포트 재캡처는 서버가 동기화 직후에 한다(runAll → recaptureActiveRevImport, 2026-09-11).
  // 예전엔 이 화면의 새로고침과 'DB 재동기화' 버튼만 재캡처해서 크론·KR Team 동기화 뒤에도
  // 액티브 임포트가 옛 시점에 멈춰 있었다. 여기서는 동기화 응답의 결과만 Source 바에 옮긴다.
  const applySyncRevImport = useCallback((result: BranchSyncResponse | null) => {
    setDbImportNotice(null)
    setDbImportError(null)
    if (!result) return
    if (result.revImportError) {
      setDbImportError(result.revImportError)
      return
    }
    const revImport = result.revImport
    if (!revImport || revImport.status === "inactive") return
    const info = { runId: revImport.runId, capturedAt: revImport.capturedAt }
    setDbImportInfo(info)
    setDbSourceServerState("active")
    storeRevDbImport(info)
    setDbImportNotice(
      revImport.status === "captured"
        ? `새 run 캡처됨 · 행 ${revImport.lineCount.toLocaleString("ko-KR")}건`
        : revImport.status === "kept"
          ? `활성 run 유지 — ${revImport.reason}`
          : "시트 변경 없음 — run 유지",
    )
  }, [])

  // 필터 상태 URL 동기화 — 새로고침/링크 공유 시 렌즈·월·검색·필터·정렬이 유지된다.
  // 복원은 useSearchParams 반응형: 마운트뿐 아니라 same-route 소프트 내비게이션(IntegrityStrip
  // "장부에서 열기" 등 장부 내부 딥링크)과 뒤로/앞으로가기에서도 재실행된다. 계약은 절대적 —
  // 파라미터 생략은 "기본값 복귀"다(아래 writer가 기본값을 URL에서 지우는 규약의 정확한 역방향).
  // writer가 replaceState한 자기 URL이 복원을 되돌리는 self-echo(입력 중 검색어 트림 등)는
  // lastWrittenSearchRef로 차단한다. SSR 기본 렌더(REV 렌즈)와의 하이드레이션 미스매치를 피하기 위해
  // 초기 적용은 lazy useState가 아니라 지금처럼 effect 시점에 한다.
  // 기본 달 = 오늘(KST)의 달. 주소는 기본 달이면 ?month 를 생략한다(아래 writer) — 복원 · writer 가 같은 값을 보도록 ref 로 둔다.
  const defaultMonthRef = useRef(businessMonth)
  // 날짜가 바뀌어 이번 달이 바뀌면(자정을 넘겨 열어 둔 탭, F-11) 기본 달을 보고 있던 화면만 새 달로 옮긴다 — 고른 달이나
  // 주소가 박은 ?month 는 그대로. 주소 writer 보다 먼저 돌아야 "?month 가 있었는가"를 writer 가 지우기 전에 본다.
  // 주차 검수 표의 기본 펼침(이번 달 · 다음 달)도 손대지 않았으면 따라간다. 입력 폼의 달은 폼 선언 뒤의 effect 가 옮긴다.
  useEffect(() => {
    const previous = defaultMonthRef.current
    if (previous === businessMonth) return
    defaultMonthRef.current = businessMonth
    const urlHasMonth = new URLSearchParams(window.location.search).has("month")
    setSelectedMonth((current) => rolledSelectedMonth({ selectedMonth: current, previousDefault: previous, nextDefault: businessMonth, urlHasMonth }))
    setExpandedRevMonths((current) => rolledExpandedRevMonths(current, previous, businessMonth))
  }, [businessMonth])
  const [urlReady, setUrlReady] = useState(false)
  const lastWrittenSearchRef = useRef<string | null>(null)
  // 접속자 기본값은 검증된 서버 계정에서 온다. 역할·이름·브라우저 핀 예외는 없다.
  useEffect(() => {
    const params = new URLSearchParams(searchParams.toString())
    // writer가 방금 기록한 정규형과 같으면 상태가 이미 URL의 원천이므로 재적용하지 않는다.
    if (params.toString() === lastWrittenSearchRef.current) return
    const lensParam = params.get("lens")
    // KPI 렌즈는 KR Team 파이프라인 탭으로 흡수됐다 — 옛 링크(?lens=kpi)는 그리로 리다이렉트.
    if (lensParam === "kpi") {
      router.replace("/admin/branch?tab=pipeline")
      return
    }
    setLens(lensFromParam(lensParam))
    setLedgerView(ledgerTableViewFromParam(params.get("view")))
    const nextSheetFilters = parseSheetFilters(params.get("cf"))
    setSheetFilters((current) => (sameSheetFilters(current, nextSheetFilters) ? current : nextSheetFilters))
    setPastPinned(params.get("past") !== "open")
    const monthParam = params.get("month")
    setSelectedMonth(
      monthParam && /^\d{4}-(0[1-9]|1[0-2])$/.test(monthParam) ? monthParam : defaultMonthRef.current,
    )
    const periodParam = params.get("period")
    setPeriod(periodParam && (PERIODS as string[]).includes(periodParam) ? (periodParam as Period) : "Q")
    const teamParam = params.get("team")
    setTeam(teamParam && (TEAMS as string[]).includes(teamParam) ? (teamParam as Team) : "ALL")
    setQuery(params.get("q") ?? "")
    const nextManagerFilter = params.has("mgr") && params.get("mgr") !== "__me" ? parseMultiFilterParam(params.get("mgr")) : new Set([initialBranchManager(params, defaultManager)].filter(Boolean))
    setManagerFilter((current) => replaceEquivalentSet(current, nextManagerFilter))
    const nextRegionFilter = parseMultiFilterParam(params.get("region"))
    setRegionFilter((current) => replaceEquivalentSet(current, nextRegionFilter))
    const prod = params.get("prod")
    setProductFilter(prod === "software" || prod === "hardware" || prod === "unknown" ? prod : "all")
    setRevStatusFilter(params.get("status") ?? "ALL")
    setRevDealTypeFilter(params.get("type") ?? "ALL")
    const origin = params.get("origin")
    setRevOriginFilter(origin === "sheet" || origin === "draft" ? origin : "all")
    const fc = params.get("fc")
    setRevForecastFilter(
      fc && REV_FORECAST_FILTERS.some((item) => item.id === fc) ? (fc as RevForecastFilter) : "all",
    )
    const sort = params.get("sort")
    setRevSortKey(sort && sort in REV_SORT_LABELS ? (sort as RevSortKey) : "revenue")
    const dir = params.get("dir")
    setRevSortDirection(dir === "asc" || dir === "desc" ? dir : "desc")
    const ps = Number(params.get("ps"))
    setRevPageSize((REV_PAGE_SIZES as readonly number[]).includes(ps) ? (ps as RevPageSize) : 100)
    const pageParam = Number(params.get("p"))
    setRevPage(Number.isInteger(pageParam) && pageParam > 1 ? pageParam : 1)
    setUrlReady(true)
  }, [defaultManager, router, searchParams])

  useEffect(() => {
    if (!urlReady) return
    const params = new URLSearchParams()
    if (lens !== "ledger") params.set("lens", lens)
    if (ledgerView !== "deals") params.set("view", ledgerView)
    const sheetFilterParam = serializeSheetFilters(sheetFilters)
    if (sheetFilterParam) params.set("cf", sheetFilterParam)
    if (!pastPinned) params.set("past", "open")
    if (selectedMonth !== defaultMonthRef.current) params.set("month", selectedMonth)
    if (period !== "Q") params.set("period", period)
    if (team !== "ALL") params.set("team", team)
    if (query.trim()) params.set("q", query.trim())
    const mgrParam = serializeMultiFilterParam(managerFilter)
    params.set("mgr", managerFilter.size === 1 && branchManagerMatches(Array.from(managerFilter)[0], defaultManager) ? "__me" : mgrParam ?? "")
    const regionParam = serializeMultiFilterParam(regionFilter)
    if (regionParam) params.set("region", regionParam)
    if (productFilter !== "all") params.set("prod", productFilter)
    if (revStatusFilter !== "ALL") params.set("status", revStatusFilter)
    if (revDealTypeFilter !== "ALL") params.set("type", revDealTypeFilter)
    if (revOriginFilter !== "all") params.set("origin", revOriginFilter)
    if (revForecastFilter !== "all") params.set("fc", revForecastFilter)
    if (revSortKey !== "revenue") params.set("sort", revSortKey)
    if (revSortDirection !== "desc") params.set("dir", revSortDirection)
    if (revPageSize !== 100) params.set("ps", String(revPageSize))
    // 페이지 번호도 보존 — 3페이지 검수 중 새로고침하면 1페이지로 튕기던 맥락 소실 방지.
    if (revPage > 1) params.set("p", String(revPage))
    const search = params.toString()
    // replaceState 여부와 무관하게 항상 기록 — "URL이 현재 상태의 정규형과 일치"가 복원 스킵 조건이라,
    // 쓰기가 생략된 경우(이미 일치)에도 ref는 최신 정규형을 가리켜야 한다.
    lastWrittenSearchRef.current = search
    const nextUrl = `${window.location.pathname}${search ? `?${search}` : ""}${window.location.hash}`
    const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`
    if (nextUrl !== currentUrl) window.history.replaceState(null, "", nextUrl)
  }, [
    urlReady,
    lens,
    ledgerView,
    sheetFilters,
    pastPinned,
    selectedMonth,
    period,
    team,
    query,
    managerFilter,
    defaultManager,
    regionFilter,
    productFilter,
    revStatusFilter,
    revDealTypeFilter,
    revOriginFilter,
    revForecastFilter,
    revSortKey,
    revSortDirection,
    revPageSize,
    revPage,
  ])

  const defaultDraftForm = useMemo<DraftForm>(() => ({
    operation: "forecast-add",
    customer: "",
    manager: "",
    team: defaultBranchDraftTeam(team),
    productCategory: "software",
    month: selectedMonth,
    fromMonth: selectedMonth,
    week: "month",
    confidence: "expected",
    amount: "",
    quantity: "",
    note: "",
    // 주차 분해 그리드(Ledger-1a/Cockpit-1c)는 기본 꺼짐 — 리셋(저장 성공·편집 취소) 경로가
    // 이 값을 그대로 쓰므로 weekly 버퍼도 여기서 함께 비워진다.
    weeklyMode: false,
    weekly: emptyDraftWeekly(),
    // 라운드 3(P1): 주차별 확도 버퍼도 기본 확도(expected)로 함께 리셋된다.
    weeklyConfidence: defaultDraftWeeklyConfidence("expected"),
    // 신규 행 계약(신규/갱신) · 경로(직접/채널) — 신규 저장은 둘 다 골라야 한다(F-18). 기본은 안 고름.
    contract: null,
    channel: null,
  }), [selectedMonth, team])
  const [draftForm, setDraftForm] = useState<DraftForm>(defaultDraftForm)
  const [editingDraftId, setEditingDraftId] = useState<string | null>(null)
  // 날짜가 바뀌어 이번 달이 바뀌면 손대지 않은 입력 폼(고객 · 금액 · 주차 칸이 빔, 초안 편집 중 아님)의 달도 새 달로(F-11) —
  // 다음 날 아침 레일 입력이 지난달로 저장되지 않게. 쓰던 폼은 그대로 둔다.
  const draftFormMonthRef = useRef(businessMonth)
  useEffect(() => {
    const previous = draftFormMonthRef.current
    if (previous === businessMonth) return
    draftFormMonthRef.current = businessMonth
    setDraftForm((current) => rolledDraftForm(current, previous, businessMonth, editingDraftId != null))
  }, [businessMonth, editingDraftId])

  useEffect(() => {
    setCanRunAdminOperations(canRunAdminOperationsFromSession())
  }, [])

  useEffect(() => {
    setDraftForm((current) => ({
      ...current,
      operation: current.operation || "forecast-add",
      month: current.month || selectedMonth,
      fromMonth: current.fromMonth || selectedMonth,
      week: current.week || "month",
      team: current.team || defaultBranchDraftTeam(team),
    }))
  }, [selectedMonth, team])

  const selectLens = useCallback((nextLens: LedgerLens) => {
    setLens(nextLens)
    setCockpitFocus(null)
    // 콕핏은 들어올 때 내 담당으로. 알림은 볼 수 있는 범위 전체로 — 매니저 = 나, 팀장 = 나 + 팀원, 지사장 · 관리자 = 전체.
    if (nextLens === "cockpit" && lens !== nextLens) {
      setTeam("ALL")
      setManagerFilter(new Set(defaultManager ? [defaultManager] : []))
    }
    if (nextLens === "alerts" && lens !== nextLens) {
      const visibility = alertVisibilityFor({ role: navRole, manager: defaultManager })
      setTeam("ALL")
      setManagerFilter(new Set(visibility.kind === "all" ? [] : visibility.managers))
    }

    if (typeof window === "undefined") return

    window.requestAnimationFrame(() => {
      lensPanelRef.current?.scrollIntoView({
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
        block: "start",
      })
    })
  }, [defaultManager, lens, navRole])

  const onRevSort = useCallback((nextKey: RevSortKey) => {
    setRevSortDirection((currentDirection) => {
      if (revSortKey === nextKey) return currentDirection === "asc" ? "desc" : "asc"
      return nextKey === "revenue" || nextKey === "month" ? "desc" : "asc"
    })
    setRevSortKey(nextKey)
    setRevPage(1)
  }, [revSortKey])

  const resetRevFilters = useCallback(() => {
    setQuery("")
    setManagerFilter(new Set(defaultManager ? [defaultManager] : []))
    setRegionFilter(new Set())
    setProductFilter("all")
    setRevStatusFilter("ALL")
    setRevDealTypeFilter("ALL")
    setRevOriginFilter("all")
    setRevForecastFilter("all")
    setAdvancedFiltersOpen(false)
    setRevSortKey("revenue")
    setRevSortDirection("desc")
    setRevPageSize(100)
    setRevPage(1)
    setExpandedRevMonths(defaultExpandedRevMonths(businessMonth))
    setH1Expanded(false)
  }, [businessMonth, defaultManager])

  useEffect(() => {
    setRevPage(1)
  }, [
    managerFilter,
    period,
    productFilter,
    query,
    regionFilter,
    revDealTypeFilter,
    revForecastFilter,
    revOriginFilter,
    revPageSize,
    revSortDirection,
    revSortKey,
    revStatusFilter,
    selectedMonth,
    team,
  ])

  const editingDraft = useMemo(() => {
    if (!editingDraftId) return null
    return drafts.find((draft) => draft.id === editingDraftId) ?? null
  }, [drafts, editingDraftId])

  useEffect(() => {
    if (editingDraftId && !editingDraft) setEditingDraftId(null)
  }, [editingDraft, editingDraftId])

  // M6: 편집 중인 초안의 작업 유형(metadata.operation, editDraft의 프리필 규약과 동일). 주차 미지원
  // 작업(기간 이동/수량 변경)이면 콕핏 force-weekly coerce·CockpitEditor 폼을 건너뛰어야 한다.
  const editingDraftOperation = useMemo<DraftOperation | null>(() => {
    if (!editingDraft) return null
    return isDraftOperation(editingDraft.metadata?.operation) ? editingDraft.metadata.operation : "forecast-add"
  }, [editingDraft])

  // 콕핏 렌즈는 "항상 주차" — weeklyMode/week 토큰과 주차 지원 작업 유형을 강제해 저장 계약
  // (draftWeeklySaveContract)이 주차 버퍼를 정본으로 쓰게 한다. 이미 정합이면 그대로 둔다(리렌더 루프 방지).
  // draftForm 선언(위) 이후에 둬야 deps의 TDZ 참조를 피한다.
  // M6: 편집 중인 초안이 주차 미지원 작업(기간 이동/수량 변경)이면 coerce하지 않는다 — amount-change로
  // 덮으면 그 초안의 기간이동/수량 의미가 소실된다. 그 경우 CockpitEditor가 폼 대신 안내를 렌더한다.
  useEffect(() => {
    if (lens !== "cockpit") return
    if (editingDraftOperation && !operationSupportsWeeklySplit(editingDraftOperation)) return
    setDraftForm((current) => {
      const nextOperation = operationSupportsWeeklySplit(current.operation) ? current.operation : "amount-change"
      if (current.weeklyMode && current.week === "month" && nextOperation === current.operation) return current
      return { ...current, operation: nextOperation, weeklyMode: true, week: "month" }
    })
  }, [lens, editingDraftOperation, draftForm.operation, draftForm.weeklyMode, draftForm.week])

  const scopedManager = managerFilter.size === 1 ? Array.from(managerFilter)[0] : ""
  const managerQuery = scopedManager ? `&manager=${encodeURIComponent(scopedManager)}` : ""
  const monthQuery = period === "M" ? `&month=${encodeURIComponent(selectedMonth)}` : ""
  // DSH 팀 그리드만 상세 breakdown을 소비한다. 기본 REV 장부는 93%가 미사용인
  // breakdown payload를 받지 않고, DSH 렌즈로 전환할 때 같은 summary 계약을 확장한다.
  const summary = useBranchJson<BranchSummaryResponse>(
    `/api/admin/branch/summary?team=${team}&period=${period}${monthQuery}${lens === "dsh" ? "&breakdown=1" : ""}${managerQuery}`,
    refreshKey, { enabled: urlReady }
  )
  // KPI 응답은 이 화면에서 우측 레일 "행 상세"의 담당자 KPI 박스(selectedMember)에만 쓰인다 —
  // 마운트 즉시 fetch하면 접힌 레일만 보다 떠나는 세션에도 항상 요청이 나간다(코덱스 감사).
  // 레일 열림 + detail 보기 + 행 선택일 때만 시작한다(콕핏은 detail 레일을 렌더하지 않으므로 제외).
  const kpiNeeded = !sidePanelCollapsed && railView === "detail" && selectedRow != null && lens !== "cockpit"
  const kpi = useBranchJson<BranchKpiResponse>(`/api/admin/branch/kpi?team=${team}&period=${period}${monthQuery}${managerQuery}`, refreshKey, { enabled: kpiNeeded && urlReady })
  // 장부 기본 화면의 팀·전체 보기(담당자별 합계)만 쓰는 FY 개인 목표 — 개인 범위에서는 요청하지 않는다.
  const ledgerKpi = useBranchJson<BranchKpiResponse>(`/api/admin/branch/kpi?team=${team}&period=Y`, refreshKey, { enabled: lens === "ledger" && managerFilter.size !== 1 && urlReady })
  const ledgerManagerGoals = useMemo(
    () => (ledgerKpi.data?.members ?? []).map((member) => ({ member: member.member, team: member.team, goal: member.goal })),
    [ledgerKpi.data?.members],
  )
  // fy = 화면 회계연도(F-45) — 서버 프리페치 시드 키에도 같은 값이 들어 있어(app/admin/branch/ledger/page.tsx), 다른 회계연도의
  // 시드를 받아 쓰지 않고, 4/1 에 화면 회계연도가 넘어가면 URL 이 바뀌어 다시 읽는다.
  const pipelineUrl = ledgerPipelineUrl({ team, period, month: selectedMonth, manager: scopedManager, fy: viewFiscalYear })
  // 서버 프리페치 시드 — 페이지(app/admin/branch/ledger/page.tsx)가 라우트와 같은 조립 함수로
  // 만들어 둔 첫 화면 rows다. 지금 URL·refreshKey와 정확히 일치할 때만 쓰고, 그동안
  // useBranchJson은 요청 자체를 만들지 않는다(enabled=false). 필터 변경·새로고침으로 키가 한
  // 번이라도 벗어나면 시드는 폐기되어 다시 살아나지 않는다 — 이후는 전부 기존 페치 경로.
  //
  // 딥링크 플래시 차단: team/period/month 상태는 URL 복원 effect가 마운트 이후에 채우므로
  // 첫 프레임의 pipelineUrl은 항상 기본 조합(ALL·Q)이다. 그래서 ?team=BD&period=M 딥링크에서도
  // 시드 키가 일치해 "다른 팀의 행"이 한 프레임 그려졌다가 교체됐다. 시드를 켤지 말지만
  // URL에서 동기적으로 판정해(상태 흐름·복원 effect는 그대로 둔다) 딥링크면 처음부터 끄고
  // 스켈레톤 → 올바른 데이터로 간다. 이 페이지는 force-dynamic이라 서버 렌더도 같은 파라미터를
  // 보므로(useSearchParams) SSR HTML부터 시드가 빠진다 — 하이드레이션 불일치 없음.
  const pipelineStateKey = `${refreshKey}:${pipelineUrl}`
  const [pipelineSeedLive, setPipelineSeedLive] = useState(
    () =>
      initialPipeline != null &&
      pipelineUrl === initialPipeline.url,
  )
  // 시드 후보 — 아직 promise를 풀지 않은 단계. 딥링크·필터 변경(=애초에 안 맞는 경우)이면
  // 아래 use()를 전혀 호출하지 않는다.
  const pipelineSeedCandidate =
    urlReady && pipelineSeedLive && initialPipeline && `0:${initialPipeline.url}` === pipelineStateKey
      ? initialPipeline
      : null
  // 횡단 인프라 개편(2026-09-10 스트리밍 전환) — pipelineSeedCandidate가 있을 때만 React
  // use()로 promise를 푼다(조건부 호출은 use()에 한해 허용된 패턴). 후보가 없으면 이 줄
  // 자체가 실행되지 않으므로 절대 불필요하게 suspend하지 않는다 — 후보가 있는 첫 렌더(기본
  // 조합 콜드 진입)에서만 부모의 <Suspense>가 settle을 대신 기다린다.
  const pipelineSeedResolved = pipelineSeedCandidate ? use(pipelineSeedCandidate.promise) : null
  useEffect(() => {
    if (urlReady && pipelineSeedLive && pipelineSeedCandidate == null) setPipelineSeedLive(false)
  }, [urlReady, pipelineSeedLive, pipelineSeedCandidate])
  // promise가 null로 settle되면(비인증·역할 부족·ceilingMs 초과) 시드 없음과 동일하게 취급 —
  // 아래 useBranchJson이 기존 클라이언트 페치 경로를 그대로 탄다.
  const pipelineSeed =
    pipelineSeedCandidate && pipelineSeedResolved != null
      ? { url: pipelineSeedCandidate.url, data: pipelineSeedResolved, generatedAt: pipelineSeedCandidate.generatedAt }
      : null
  // T3 — staleTimes.dynamic(180초)로 재사용된 RSC 프리페치는 pipelineSeed가 있어도 최대
  // 180초 전 값일 수 있다(generatedAt은 레인을 연 시각이지 값이 도착한 시각이 아니지만 기존
  // 규약과 동일하게 다룬다). pipelineSeed는(스켈레톤 방지를 위해) 신선도와 무관하게 계속 첫
  // 렌더 값으로 쓰되, useBranchJson의 실제 요청은 신선할 때만 건너뛴다 — 오래됐으면 페치가
  // 그대로 돌아 캐시/네트워크가 최신 여부를 정하고, 응답이 도착하면 아래 병합이 그쪽으로 넘어간다.
  const pipelineSeedFresh = pipelineSeed != null && isPrefetchFresh(pipelineSeed.generatedAt)
  const pipelineFetched = useBranchJson<BranchPipelineResponse>(pipelineUrl, refreshKey, {
    enabled: urlReady && (pipelineSeed == null || !pipelineSeedFresh),
  })
  const pipeline: BranchJsonState<BranchPipelineResponse> =
    pipelineFetched.data != null || pipelineFetched.error != null
      ? pipelineFetched
      : pipelineSeed
        ? { key: pipelineStateKey, data: pipelineSeed.data, error: null, loading: false, stale: false, staleSince: null }
        : pipelineFetched
  // 첫 불러오기(F-13) — 시트 행(파이프라인)이 아직 안 왔거나 초안 · 장부 항목 목록을 아직 한 번도 못 받았다. 그동안 표 · 결과 줄 ·
  // 합계 · 카드는 먼저 온 일부를 끝난 값처럼 보이지 않고 "불러오는 중"이다(동기화 · 범위 바꿈으로 시트 행을 다시 읽을 때도).
  // 시트 행을 못 불러왔으면(파이프라인 실패) pipelinePartial — 장부 입력분만 있다. 표는 "일부 합계", 결과 줄은 합계를 숨긴다.
  const { pending: sheetRowsPending, partial: pipelinePartial } = ledgerSheetLoadState({
    pipelineLoaded: pipeline.data != null,
    pipelineFailed: pipeline.error != null,
    draftsSettledOnce,
  })

  // 하드웨어 콘솔 역링크 게이팅: 하드웨어 원장에 실제 출고 이력이 있는 고객사만 링크로 건다.
  // 출고 목적지(to_location)가 창고/샘플/고객(generic) 등이 아닌 실제 고객사명인 것만 수집.
  const hardware = useBranchJson<{ customers?: Array<{ accountKey: string; name: string }> }>(
    "/api/admin/hardware?scope=customer-links",
    refreshKey
  )
  // 장부 머리 HW 칩 — 최근 30일 출고 · 창고 재고 · 출고 예정(주요 품목 합계). 동기화 후 refreshKey로 다시 읽는다.
  const hwSummary = useBranchJson<BranchHwResponse>("/api/admin/branch/hw", refreshKey)
  const hwChip = useMemo(() => (hwSummary.data ? { label: hwChipLabel(hwTotalsOf(hwSummary.data)), title: hwChipTitle(hwSummary.data), low: hwActiveLowCount(hwSummary.data) > 0 } : null), [hwSummary.data])
  const hardwareCustomerKeys = useMemo(() => {
    const set = new Set<string>()
    for (const customer of hardware.data?.customers ?? []) {
      if (customer.accountKey) set.add(customer.accountKey)
    }
    return set
  }, [hardware.data?.customers])
  // 데이터 로드 전엔 링크 유지(로딩 중 유효 링크가 사라지는 깜빡임 방지), 로드 후엔 연결된 고객만.
  const isHardwareLinked = useCallback(
    (customer: string) => !hardware.data || hardwareCustomerKeys.has(normalizedAccountKey(customer)),
    [hardware.data, hardwareCustomerKeys],
  )

  // SL-4: account-master의 'needs link'(미연결 REV 계정) 판정을 행에 매핑한다. 판정은 서버
  // (lib/repositories/account-master.ts getAccountMaster)의 unmatched 산출을 그대로 소비 —
  // "확정 branch_rev_sheet 링크는 target 종류(딜 포함) 무관 연결됨" 규칙이 리포지토리에 봉인돼
  // 있으므로 클라이언트에서 재판정하지 않는다(확정 링크를 미연결로 오표기하는 회귀 차단).
  // hardwareLinked와 반대로 로딩/실패 중엔 링크를 아예 걸지 않는다(기본 false = 오표기 없음).
  const accountMaster = useBranchJson<{ unmatched?: Array<{ accountKey: string; name: string }> }>(
    "/api/admin/crm/account-master",
    refreshKey,
  )
  const needsLinkKeys = useMemo(() => {
    const set = new Set<string>()
    for (const entry of accountMaster.data?.unmatched ?? []) {
      if (entry.accountKey) set.add(entry.accountKey)
    }
    return set
  }, [accountMaster.data?.unmatched])
  const isNeedsLink = useCallback(
    (customer: string) => needsLinkKeys.size > 0 && needsLinkKeys.has(normalizedAccountKey(customer)),
    [needsLinkKeys],
  )

  // P0-2(호환성 기획 2026-07-18 §4): 연결(linked) 계정 → CRM 진입로. needsLink(account-master
  // unmatched)의 대칭 소스 — 커버리지 확장(/api/admin/crm/coverage revAccounts.linkedTargets)의
  // 우세 확정 링크 target을 계정키로 매핑한다. href 규칙은 rev-sync-health SSOT
  // (revLinkedTargetHref) — deal target은 상세 라우트가 없어 null(링크 미렌더).
  // needsLink와 동일하게 로딩/실패 중엔 링크를 걸지 않는다(기본 없음 = 오표기 없음).
  // 전체 응답 타입(CrmCoverageResponse)으로 받아 상태 줄(LedgerStatusRail)의 CRM 칸에도 주입한다 —
  // 스트립 자체 fetch를 생략시켜 같은 화면에서 커버리지 GET이 한 번만 나간다.
  const crmCoverage = useBranchJson<CrmCoverageResponse>("/api/admin/crm/coverage", refreshKey)
  // 알림 탭(2026-12-05) — 시트 CRM 점검 탭(gid 1900010) 대조 결과. 매니저도 자기 알림을 보므로 탭은 모두에게 보이고 늘 읽는다 —
  // 탭 배지가 열린 건수를 보이려면 렌즈에 들어가기 전에도 필요하다. 서버가 10분 캐시하고 동기화 뒤 만료한다.
  // 보는 범위(매니저 = 자기 · 팀장 = 팀원까지 · 지사장 · 관리자 = 전체)는 서버가 CRM 줄을 걸러 보내고(visibility),
  // 화면은 같은 판정으로 주차 알림을 거른다. 응답 전에는 계정 역할 · 담당으로 같은 판정을 먼저 쓴다(기본 범위 고르기용).
  const alertsTabShown = true
  const alertsFetched = useBranchJson<BranchAlertsResponse>("/api/admin/branch/alerts", refreshKey, { enabled: alertsTabShown && urlReady })
  const alertVisibility = useMemo<AlertVisibility>(
    () => alertsFetched.data?.visibility ?? alertVisibilityFor({ role: navRole, manager: defaultManager }),
    [alertsFetched.data, navRole, defaultManager],
  )
  const crmLinkedTargetByKey = useMemo(() => {
    const map = new Map<string, { href: string; label: string }>()
    for (const target of crmCoverage.data?.revAccounts?.linkedTargets ?? []) {
      if (!target?.accountKey || map.has(target.accountKey)) continue
      const href = revLinkedTargetHref(target)
      if (!href) continue
      map.set(target.accountKey, { href, label: target.label?.trim() || target.name })
    }
    return map
  }, [crmCoverage.data?.revAccounts?.linkedTargets])
  const crmLinkedFor = useCallback(
    (customer: string) => crmLinkedTargetByKey.get(normalizedAccountKey(customer)) ?? null,
    [crmLinkedTargetByKey],
  )

  // 바로 저장(T-D1)이 돌려준 미러 행은 그 자리에 바꿔 끼운다(mergeSavedDeals — 더 새로 읽은 목록이 오면 목록이 이긴다).
  // 시트 위에 초안을 얹지 않는다: 값은 시트 칸에만 있다.
  const sheetRows = useMemo<LedgerRevenueRow[]>(() => {
    return mergeSavedDeals(pipeline.data?.rows ?? [], savedDeals).map((row) => ({
      ...row,
      ledgerOrigin: "sheet" as const,
    }))
  }, [pipeline.data?.rows, savedDeals])
  const members = useMemo(() => kpi.data?.members ?? [], [kpi.data?.members])
  // 장부 오버레이(D1) — 시트 행 + 적용 항목(+항목 없는 적용 초안) − 상쇄 − 시트가 이미 읽은 시트 쓰기 초안.
  // 정정(edit-row)은 원본 시트 행의 그 달을 대체하고(같은 칸 정정이 여럿이면 가장 늦은 것만), 신규는 더한다.
  // 규칙 정본은 lib/branch/ledger-overlay.ts(buildLedgerOverlay) — 서버 집계·DSH·대조 스크립트가 같은 함수를 쓴다.
  // 적용분은 M/Q 토글이 아니라 표시 열(matrixMonths)로 스코프한다(분기 밖 입력이 행째 사라지던 버그).
  // ledgerOverlay.superseded · .drift · .duplicates 는 화면 경고용(같은 칸 겹친 정정 · 정정 뒤 시트 변경 · 신규 이중 입력 의심).
  // 바로 저장(T-D1)으로 시트에 들어간 감사 초안 · 항목은 오버레이에 얹지 않는다 — 그 값은 이미 시트 행(미러)에 있다(P1-8).
  // 스위치와 무관하게 뺀다 — 바로 저장으로 반영된 값은 스위치를 끈 뒤에도 시트에 남아 있다.
  const ledgerOverlay = useMemo(() => {
    const overlayInput = excludeDirectSavedFromOverlay(ledgerEntries, drafts)
    return buildLedgerOverlay({
      sheetRows,
      ledgerEntries: overlayInput.entries,
      drafts: overlayInput.drafts,
      reversedDraftIds,
      sheetWrites,
      lastRevSyncStartedAt: sheetWrite.lastRevSyncStartedAt,
      months: matrixMonths,
      team,
    })
  },
    [sheetRows, ledgerEntries, drafts, reversedDraftIds, sheetWrites, sheetWrite.lastRevSyncStartedAt, matrixMonths, team],
  )
  // 초안 baseline(sourceSnapshot.sheetBaseline)은 오버레이를 얹기 전 시트 행(미러) 그대로에서 만든다 —
  // 반영 직전에 서버가 다시 읽는 매출 탭('2. 매출') 칸과 같은 출처여야 비교가 맞는다. 필터와 무관하게 전 행.
  const sheetRowById = useMemo(() => {
    const map = new Map<string, LedgerRevenueRow>()
    for (const row of sheetRows) map.set(row.id, row)
    return map
  }, [sheetRows])
  const additiveAppliedDraftRows = ledgerOverlay.additiveRows
  const replacementAppliedDraftRows = ledgerOverlay.replacementRows
  // 적용된 수정(edit-row)이 대체하는 원본 시트 행의 달(원본 시트행 id→월집합)과 원본을 못 찾은 정정(화면 경고).
  const correctionTargets = ledgerOverlay
  const editRowOverrideMonths = ledgerOverlay.overrides
  // 바로 저장(T-D1) 잠금 — 지난 달 이전 · 남의 행(관리자가 아니고 로그인 담당자를 알 때) · 빨간(확정) 칸. 꺼짐이면 행 그대로.
  const editPolicy = useMemo(
    () => (directSave
      ? ledgerEditPolicy({
          currentMonth: businessMonth,
          defaultManager,
          isAdmin: canRunAdminOperations,
          lockedConfirmedCells: sheetWrite.lockedConfirmedCells,
        })
      : null),
    [directSave, businessMonth, defaultManager, canRunAdminOperations, sheetWrite.lockedConfirmedCells],
  )
  const rows = useMemo(() => attachDirectLocks(ledgerOverlay.rows, editPolicy), [ledgerOverlay.rows, editPolicy])

  const managerOptions = useMemo(() => {
    return Array.from(new Set(rows.map((row) => row.manager).filter((value): value is string => Boolean(value))))
      .sort((a, b) => a.localeCompare(b, "ko"))
  }, [rows])

  // 매출 장부 입력 속도 라운드 4(2026-09-20, P0-3): 레일 고객/계정 datalist 후보 — managerOptions와
  // 동일한 모집단(rows = 시트 행 + 적용 초안 행)에서 유일·정렬(customer-suggest.buildCustomerOptions).
  const customerOptions = useMemo(() => buildCustomerOptions(rows), [rows])

  const regionOptions = useMemo(() => {
    return Array.from(new Set(rows.map((row) => row.region).filter((value): value is string => Boolean(value))))
      .sort((a, b) => a.localeCompare(b, "ko"))
  }, [rows])

  const revStatusOptions = useMemo(() => {
    return Array.from(new Set(rows.map((row) => row.status).filter((value): value is string => Boolean(value))))
      .sort((a, b) => a.localeCompare(b, "ko"))
  }, [rows])

  const revDealTypeOptions = useMemo(() => {
    return Array.from(new Set(rows.map((row) => row.dealType).filter((value): value is string => Boolean(value))))
      .sort((a, b) => a.localeCompare(b, "ko"))
  }, [rows])

  // 검수(forecast) 필터만 제외한 베이스 — 검수 인박스 칩의 모집단. 칩 카운트와 "칩 클릭 결과
  // 건수"가 일치하려면 다른 필터(담당자/상품/검색 등)는 이미 반영된 상태에서 세야 한다.
  // (기존엔 무필터 rows 기준이라 담당자 필터 중 "불일치 7" 클릭 → 2행만 나오는 불일치가 있었다.)
  const revBaseFilteredRows = useMemo(() => {
    // 다중 토큰 AND 매칭(품질 웨이브 3, 항목 1) — "김민 BD"처럼 서로 다른 필드에 걸친 복합
    // 검색을 지원한다. sheetRow를 필드에 포함(항목 2) — IntegrityStrip의 "장부에서 열기 →"
    // 딥링크(`?lens=rev&q=<sheetRow>`)가 실제로 그 행을 찾아 매칭되게 한다(기존엔 sheetRow가
    // 검색 대상에 없어 링크를 눌러도 검색 결과가 비었다).
    const tokens = tokenize(deferredQuery)
    return rows
      .filter((row) => managerFilter.size === 0 || Array.from(managerFilter).some((manager) => branchManagerMatches(row.manager, manager)))
      .filter((row) => regionFilter.size === 0 || (row.region != null && regionFilter.has(row.region)))
      .filter((row) => productFilter === "all" || rowProductCategory(row) === productFilter)
      .filter((row) => revStatusFilter === "ALL" || row.status === revStatusFilter)
      .filter((row) => revDealTypeFilter === "ALL" || row.dealType === revDealTypeFilter)
      .filter((row) => revOriginFilter === "all" || row.ledgerOrigin === revOriginFilter)
      .filter((row) => {
        if (tokens.length === 0) return true
        const originLabel = row.ledgerOrigin === "draft" ? "장부 입력 applied draft 신규 수정" : "시트 원본 sheet"
        const productMeta = productCategoryMeta(rowProductCategory(row))
        return matchesTokens(tokens, [
          row.customer,
          row.manager,
          row.team,
          row.region,
          row.status,
          row.dealType,
          row.productVersion,
          productMeta.label,
          productMeta.shortLabel,
          originLabel,
          row.draftKind,
          row.draftNote,
          row.draftMonth,
          row.sourceDealId,
          row.sheetRow != null ? String(row.sheetRow) : "",
        ])
      })
  }, [managerFilter, productFilter, deferredQuery, regionFilter, revDealTypeFilter, revOriginFilter, revStatusFilter, rows])

  const filteredRows = useMemo(() => {
    // "연간합계" 헤더 정렬은 표시값과 같은 12개월 전체(모든 확도) 합으로 — period 스코프
    // 확정 전용인 revenue로 정렬하면 눈에 보이는 연간 숫자와 순서가 모순된다. 금액은 화면에 보이는 그대로 부호를 지킨다(D2 —
    // 환불 달은 빼고 센다).
    const annualOf = (row: LedgerRevenueRow) => matrixMonths.reduce((sum, month) => sum + rowMonthNet(row, month), 0)
    return revBaseFilteredRows
      .filter((row) => rowMatchesForecastFilterInMonths(row, matrixMonths, revForecastFilter))
      .sort((a, b) => {
        const direction = revSortDirection === "asc" ? 1 : -1
        let result = 0

        if (revSortKey === "revenue") result = a.revenue - b.revenue
        if (revSortKey === "annual") result = annualOf(a) - annualOf(b)
        if (revSortKey === "month") result = rowMonthNet(a, selectedMonth) - rowMonthNet(b, selectedMonth)
        if (revSortKey === "customer") result = compareText(a.customer, b.customer)
        if (revSortKey === "product") result = compareText(productCategoryMeta(rowProductCategory(a)).label, productCategoryMeta(rowProductCategory(b)).label)
        if (revSortKey === "manager") result = compareText(a.manager, b.manager)
        if (revSortKey === "team") result = compareText(a.team, b.team)
        if (revSortKey === "region") result = compareText(a.region, b.region)
        if (revSortKey === "origin") {
          const aRank = a.ledgerOrigin === "draft" ? 0 : 1
          const bRank = b.ledgerOrigin === "draft" ? 0 : 1
          result = aRank - bRank
        }

        const primary = result * direction
        if (primary !== 0) return primary
        return compareText(a.customer, b.customer) || compareText(a.manager, b.manager)
      })
  }, [revBaseFilteredRows, matrixMonths, revForecastFilter, revSortDirection, revSortKey, selectedMonth])

  const revWeekProjection = useMemo(() => buildRevWeekProjection(filteredRows, selectedMonth), [filteredRows, selectedMonth])
  // 주차 검수 카드 · 레일 확정/고확도 합계는 매트릭스·footer와 같은 장부 매출 버킷(rowMonthBucket — 한 정의, D1·D2)으로
  // 낸다(buildRevMonthScalars). 부호 그대로 — 환불 달은 합계에서 빠지고 빨강 환불은 확정에서 빠진다. 예정은 0 으로 자르지
  // 않아 네 칸(확정 · 고확도 · 월합계만 잔여 · 예정) 합이 언제나 합계다. 양수 달의 예정은 버킷이 이미 0 이상으로 접는다.
  // (projection은 주차 분해 전용 — month-only/inferred 행의 확정을 버킷에서 제외하므로 카드 숫자에 쓰지 않는다.)
  // monthlyOnly는 '주차 미상이면서 미확정'인 잔여만 집계 — covered(확정+고확도)와 겹치지 않는다.
  const revMonthScalars = useMemo(
    () => buildRevMonthScalars(filteredRows, selectedMonth, businessToday),
    [filteredRows, selectedMonth, businessToday],
  )
  const revMonthTotal = revMonthScalars.total
  const revMonthConfirmed = revMonthScalars.confirmed
  const revMonthHighConfidence = revMonthScalars.high
  const revMonthMonthlyOnly = revMonthScalars.monthlyOnlyOpen
  const revMonthOpen = revMonthScalars.open
  const revPeakWeek = revWeekProjection.slice().sort((a, b) => b.total - a.total)[0]
  // 담당자 전체(캡 없음) — top6 캡은 표시 단계(revTopManagers)에서만 건다. "전체 보기" 토글이
  // 캡을 해제할 수 있도록 집계 자체는 항상 전체 담당자를 계산해 둔다(항목 6).
  // 웨이브 5 — 항목 2: selectedMonth 고정이던 집계를 periodMonths(M=선택월/Q=현재 분기 3개월/
  // Y=FY 전체)로 확장 — M은 periodMonths가 [selectedMonth] 단일 원소라 기존과 동일한 결과.
  const revManagersSorted = useMemo<RevManagerSummary[]>(
    () => aggregatePeriodManagerSummaries(filteredRows, periodMonths, businessToday),
    [filteredRows, periodMonths, businessToday],
  )
  const revTopManagers = useMemo(
    () => (revManagerSummaryExpanded ? revManagersSorted : revManagersSorted.slice(0, 6)),
    [revManagersSorted, revManagerSummaryExpanded],
  )
  const revProductSummary = useMemo(
    () => buildRevProductSummary(filteredRows, selectedMonth, businessToday),
    [filteredRows, selectedMonth, businessToday],
  )
  const monthlySeriesRows = useMemo<MonthlyPlanRow[]>(() => {
    const series = summary.data?.monthly_series
    if (!series) return []
    const months = series.months ?? []
    const goals = series.goal_cum ?? []
    const actuals = series.revenue_cum ?? []
    const trends = series.revenue_trend_cum ?? []
    const confirmedThrough = series.confirmed_through_index ?? -1
    return months.map((month, index) => {
      const prevGoal = index > 0 ? goals[index - 1] ?? 0 : 0
      const prevActual = index > 0 ? actuals[index - 1] ?? 0 : 0
      const prevTrend = index > 0 ? trends[index - 1] ?? 0 : 0
      return {
        month,
        goal: (goals[index] ?? 0) - prevGoal,
        actual: (actuals[index] ?? 0) - prevActual,
        trend: (trends[index] ?? 0) - prevTrend,
        goalCum: goals[index] ?? 0,
        actualCum: actuals[index] ?? 0,
        trendCum: trends[index] ?? 0,
        confirmed: index <= confirmedThrough,
      }
    })
  }, [summary.data?.monthly_series])
  const selectedMonthPlan = useMemo(
    () => monthlySeriesRows.find((row) => row.month === selectedMonth) ?? null,
    [monthlySeriesRows, selectedMonth],
  )
  const revMonthGoal = selectedMonthPlan && selectedMonthPlan.goal > 0 ? selectedMonthPlan.goal : null
  // 월 목표(DSH 시리즈)는 팀/기간 축으로만 내려온다(summary API가 team·period만 받음). 분자(확정 등)는
  // 검색/필터를 타므로, 팀 외 필터가 하나라도 걸리면 달성률·부족액이 서로 다른 모집단 비교가 된다
  // → 목표 비교를 생략하고 "필터 중 생략"을 표기한다. 팀·기간·선택월은 목표와 같은 축이라 허용.
  const revGoalComparable =
    query.trim() === "" &&
    managerFilter.size <= 1 &&
    regionFilter.size === 0 &&
    productFilter === "all" &&
    revStatusFilter === "ALL" &&
    revDealTypeFilter === "ALL" &&
    revOriginFilter === "all" &&
    revForecastFilter === "all"
  const revComparableGoal = revGoalComparable ? revMonthGoal : null
  const revGoalMutedByFilter = !revGoalComparable && revMonthGoal !== null
  const revMonthPlanned = revMonthOpen + revMonthMonthlyOnly
  const revMonthCovered = revMonthConfirmed + revMonthHighConfidence
  const revMonthRemaining = revComparableGoal !== null ? revComparableGoal - revMonthConfirmed : null
  const revMonthScale = Math.max(revComparableGoal ?? 0, revMonthTotal, 1)
  // 그 달 값이 있는 행 — 순액 ≠ 0(환불 달 포함, D2).
  const revMonthRowCount = useMemo(
    () => filteredRows.filter((row) => rowHasMonthValue(row, selectedMonth)).length,
    [filteredRows, selectedMonth],
  )
  // 검수 인박스 카운트: 표시 열(회계연도 12개월) 전체를 검사하되, 모집단은 forecast 제외
  // 필터가 반영된 revBaseFilteredRows — 칩 숫자와 "칩 클릭 후 결과 건수"가 항상 일치한다.
  // (무필터 rows 기준이던 시절엔 담당자/상품 필터 활성 시 칩 숫자 > 결과 건수 불일치가 났다.)
  const revInboxCounts = useMemo(() => {
    let weekMismatch = 0
    let monthOnly = 0
    let open = 0
    for (const row of revBaseFilteredRows) {
      if (matrixMonths.some((month) => rowWeeklyMismatch(row, month))) weekMismatch += 1
      if (matrixMonths.some((month) => rowMonthAmount(row, month) > 0 && rowWeeklySplit(row, month).source === "month-only")) monthOnly += 1
      // 미확정 = 고확도 + 예정 ≠ 0(검수 필터 '미확정'과 같은 판정 — 빨강 환불은 확정이라 들지 않는다, D2).
      if (matrixMonths.some((month) => {
        const bucket = rowMonthBucket(row, month, businessToday)
        return bucket.high + bucket.open !== 0
      })) open += 1
    }
    return { weekMismatch, monthOnly, open }
  }, [revBaseFilteredRows, matrixMonths, businessToday])
  const revManagerTableRows = useMemo<BreakdownNumbersRow[]>(() => {
    return revTopManagers.map((row) => ({
      id: row.manager,
      label: row.manager,
      confirmed: row.confirmed,
      highConfidence: row.highConfidence,
      open: row.open,
      total: row.total,
      count: row.rows,
    }))
  }, [revTopManagers])
  const revProductTableRows = useMemo<BreakdownNumbersRow[]>(() => {
    // SW는 과금 리듬(구독/충전·소비)별 하위행으로 분해해 함께 보여준다.
    const subtypeTotals = new Map<SalesLedgerSoftwareSubtype, { confirmed: number; highConfidence: number; open: number; total: number; count: number }>()
    for (const row of filteredRows) {
      if (rowProductCategory(row) !== "software") continue
      // 상품군 합계(buildRevProductSummary)와 같은 버킷 · 같은 규칙 — 부호 그대로, 네 값이 모두 0 인 행만 건너뛴다.
      const bucket = rowMonthBucket(row, selectedMonth, businessToday)
      if (isZeroLedgerBucket(bucket)) continue
      const subtype = classifySalesLedgerSoftwareSubtype({
        product: row.productVersion,
        account: row.customer,
        rawText: row.draftMetadata,
      })
      const current = subtypeTotals.get(subtype) ?? { confirmed: 0, highConfidence: 0, open: 0, total: 0, count: 0 }
      current.confirmed += bucket.confirmed
      current.highConfidence += bucket.high
      current.open += bucket.open
      current.total += bucket.total
      current.count += 1
      subtypeTotals.set(subtype, current)
    }

    const SW_SUBTYPE_LABELS: Array<{ id: SalesLedgerSoftwareSubtype; label: string }> = [
      { id: "subscription", label: "구독" },
      { id: "recharge", label: "충전·소비" },
      { id: "other", label: "기타" },
    ]

    const result: BreakdownNumbersRow[] = []
    for (const row of revProductSummary) {
      result.push({
        id: row.category,
        label: <ProductCategoryPill category={row.category} />,
        confirmed: row.confirmed,
        highConfidence: row.highConfidence,
        open: row.open,
        total: row.total,
        count: row.rows,
      })
      if (row.category !== "software") continue
      for (const subtype of SW_SUBTYPE_LABELS) {
        const totals = subtypeTotals.get(subtype.id)
        if (!totals || totals.count === 0) continue
        result.push({
          id: `software-${subtype.id}`,
          label: <span className="pl-3 text-[10.5px] font-semibold text-[#615D59]">└ {subtype.label}</span>,
          confirmed: totals.confirmed,
          highConfidence: totals.highConfidence,
          open: totals.open,
          total: totals.total,
          count: totals.count,
          excludeFromTotals: true,
        })
      }
    }
    return result
  }, [filteredRows, revProductSummary, selectedMonth, businessToday])

  // filteredRows(정렬 반영)를 고객 단위로 묶는다. Map 삽입 순서 = 정렬상 첫 등장 순서라
  // 그룹 순서도 기존 정렬 UX를 그대로 따른다. 페이지네이션·아코디언은 그룹 단위.
  const revCustomerGroups = useMemo<RevCustomerGroup[]>(() => {
    const groups = new Map<string, RevCustomerGroup>()
    for (const row of filteredRows) {
      const key = normalizedAccountKey(row.customer) || row.id
      let group = groups.get(key)
      if (!group) {
        group = {
          key,
          customer: row.customer || "미지정",
          rows: [],
          monthTotal: 0,
          monthConfirmed: 0,
          revenueTotal: 0,
          weeks: [0, 0, 0, 0, 0],
          hasExplicitWeeks: false,
          monthOnlyAmount: 0,
          categoryTotals: { software: 0, hardware: 0, unknown: 0 },
          categories: [],
          categoryMonthly: {},
          categoryAnnual: {},
          managers: [],
          teams: [],
          regions: [],
          hasDraft: false,
          mismatchCount: 0,
          mismatchMonths: [],
          monthlyTotals: Object.fromEntries(matrixMonths.map((month) => [month, emptyMonthlyBucket()])),
          annualTotal: emptyMonthlyBucket(),
        }
        groups.set(key, group)
      }
      group.rows.push(row)
      const category = rowProductCategory(row)
      // 카테고리별 12개월/연간 소계 버킷 lazy 초기화(HW/SW 합산 1행용).
      let categoryMonthly = group.categoryMonthly[category]
      if (!categoryMonthly) {
        categoryMonthly = Object.fromEntries(matrixMonths.map((month) => [month, emptyMonthlyBucket()]))
        group.categoryMonthly[category] = categoryMonthly
        group.categoryAnnual[category] = emptyMonthlyBucket()
      }
      const categoryAnnual = group.categoryAnnual[category]!
      // 다중월 매트릭스: 12개월 각 셀에 이 행의 확도 분해를 누적(그룹 소계 1패스). 부호 그대로 — 환불 달도 소계에서 뺀다
      // (D2, 네 값이 모두 0 인 달만 건너뛴다). 같은 패스에서 주차↔월 불일치도 12개월 전체로 검사한다(검수 배지 연도화).
      let rowHasMismatch = false
      for (const month of matrixMonths) {
        const bucket = rowMonthBucket(row, month, businessToday)
        if (!isZeroLedgerBucket(bucket)) {
          addMonthlyBucket(group.monthlyTotals[month], bucket)
          addMonthlyBucket(group.annualTotal, bucket)
          addMonthlyBucket(categoryMonthly[month], bucket)
          addMonthlyBucket(categoryAnnual, bucket)
        }
        if (rowWeeklyMismatch(row, month)) {
          rowHasMismatch = true
          if (!group.mismatchMonths.includes(month)) group.mismatchMonths.push(month)
        }
      }
      // 그 달 합계 · 확정은 보이는 값(부호 그대로). 월합계만 잔여는 편집 기준(양수)이다 — month-only 분해는 양수 달에서만 생긴다.
      const monthBucket = rowMonthBucket(row, selectedMonth, businessToday)
      const monthAmount = rowMonthAmount(row, selectedMonth)
      group.monthTotal += monthBucket.total
      group.monthConfirmed += monthBucket.confirmed
      group.revenueTotal += row.revenue
      const split = rowWeeklySplit(row, selectedMonth)
      if (split.source === "explicit" || split.source === "inferred") {
        split.weeks.forEach((value, index) => {
          group!.weeks[index] += value
        })
        if (split.source === "explicit") group.hasExplicitWeeks = true
      } else if (split.source === "month-only") {
        group.monthOnlyAmount += monthAmount
      }
      group.categoryTotals[category] += monthBucket.total
      if (!group.categories.includes(category)) group.categories.push(category)
      if (row.manager && !group.managers.includes(row.manager)) group.managers.push(row.manager)
      if (row.team && !group.teams.includes(row.team)) group.teams.push(row.team)
      if (row.region && !group.regions.includes(row.region)) group.regions.push(row.region)
      if (row.ledgerOrigin === "draft") group.hasDraft = true
      if (rowHasMismatch) group.mismatchCount += 1
    }
    // 고객 펼침 시 HW 합산행을 먼저, 그다음 SW 합산행 순으로 그린다. categories/rows 둘 다
    // HW-first로 정렬(안정 정렬이라 카테고리 내부는 기존 실적 순서 유지).
    for (const group of groups.values()) {
      group.categories.sort((a, b) => categoryRank(a) - categoryRank(b))
      if (group.categories.length > 1) {
        group.rows.sort((a, b) => categoryRank(rowProductCategory(a)) - categoryRank(rowProductCategory(b)))
      }
    }
    // 그룹 정렬은 그룹 대표값(합계·첫 값) 기준으로 다시 계산한다. 첫 등장 순서에 기대면
    // 정렬 키가 합계(월 금액·실적)일 때 그룹 순서가 행 최댓값 기준으로 어긋난다.
    const direction = revSortDirection === "asc" ? 1 : -1
    const dominantCategory = (group: RevCustomerGroup) => {
      const entries = Object.entries(group.categoryTotals) as Array<[Exclude<RevProductCategory, "all">, number]>
      entries.sort((a, b) => b[1] - a[1])
      return productCategoryMeta(entries[0][0]).label
    }
    return Array.from(groups.values()).sort((a, b) => {
      const groupAnnualOf = (group: RevCustomerGroup) =>
        matrixMonths.reduce((sum, month) => sum + (group.monthlyTotals[month]?.total ?? 0), 0)
      let result = 0
      if (revSortKey === "revenue") result = a.revenueTotal - b.revenueTotal
      if (revSortKey === "annual") result = groupAnnualOf(a) - groupAnnualOf(b)
      if (revSortKey === "month") result = a.monthTotal - b.monthTotal
      if (revSortKey === "customer") result = compareText(a.customer, b.customer)
      if (revSortKey === "product") result = compareText(dominantCategory(a), dominantCategory(b))
      if (revSortKey === "manager") result = compareText(a.managers[0], b.managers[0])
      if (revSortKey === "team") result = compareText(a.teams[0], b.teams[0])
      if (revSortKey === "region") result = compareText(a.regions[0], b.regions[0])
      if (revSortKey === "origin") result = (a.hasDraft ? 0 : 1) - (b.hasDraft ? 0 : 1)
      const primary = result * direction
      if (primary !== 0) return primary
      return compareText(a.customer, b.customer)
    })
  }, [filteredRows, matrixMonths, revSortDirection, revSortKey, selectedMonth, businessToday])

  const revTotalPages = Math.max(1, Math.ceil(revCustomerGroups.length / revPageSize))
  const clampedRevPage = Math.min(revPage, revTotalPages)
  const revPageStartIndex = (clampedRevPage - 1) * revPageSize
  const visibleGroups = useMemo(() => {
    return revCustomerGroups.slice(revPageStartIndex, revPageStartIndex + revPageSize)
  }, [revCustomerGroups, revPageSize, revPageStartIndex])
  const revRangeStart = revCustomerGroups.length === 0 ? 0 : revPageStartIndex + 1
  const revRangeEnd = Math.min(revCustomerGroups.length, revPageStartIndex + visibleGroups.length)

  // 모바일 카드 목록과 데스크톱 테이블이 같은 행을 각자 렌더링하면서 draftRow/productCategory/
  // weeklySplit/monthAmount/mismatch를 두 곳에서 따로 계산했다 — 한 번만 계산해 공유한다.
  const revRowViews = useMemo(() => {
    const views = new Map<string, RevRowView>()
    for (const group of visibleGroups) {
      for (const row of group.rows) {
        if (views.has(row.id)) continue
        // 다중월 매트릭스: 현재 페이지에 보이는 행만 12개월 셀 버킷 + 연간 합계를 캐시.
        // 연간 합계는 12개월 버킷을 부호 그대로 더한다(D2 — 환불 달 포함, 시트 행의 FY 합계와 같다).
        const monthlyByMonth: Record<string, RevMonthlyBucket> = {}
        const annual = emptyMonthlyBucket()
        for (const month of matrixMonths) {
          const bucket = rowMonthBucket(row, month, businessToday)
          monthlyByMonth[month] = bucket
          addMonthlyBucket(annual, bucket)
        }
        const monthBucket = monthlyByMonth[selectedMonth] ?? rowMonthBucket(row, selectedMonth, businessToday)
        views.set(row.id, {
          row,
          draftRow: row.ledgerOrigin === "draft",
          productCategory: rowProductCategory(row),
          weeklySplit: rowWeeklySplit(row, selectedMonth),
          monthAmount: monthBucket.total,
          monthConfirmedAmount: monthBucket.confirmed,
          mismatch: rowWeeklyMismatch(row, selectedMonth),
          monthlyByMonth,
          annual,
          // 품질 웨이브 4 — 항목 1: 정정 적용으로 재잠긴 월 집합을 행 뷰에 함께 캐시해
          // RevMatrixDealRow가 매 렌더 별도 Map 조회 없이 소비하게 한다.
          correctedMonths: editRowOverrideMonths.get(row.id) ?? null,
        })
      }
    }
    return views
  }, [visibleGroups, matrixMonths, selectedMonth, editRowOverrideMonths, businessToday])

  // 매트릭스 12개 열의 그랜드토탈(필터 반영, 전체 그룹 기준) + 월 목표. 하단 sticky 합계행이 소비.
  // revCustomerGroups는 이미 월별 소계를 담으므로 그룹 소계만 합산하면 된다(행 재순회 없음).
  const revMatrixColumns = useMemo<RevMatrixColumn[]>(() => {
    const goalByMonth = new Map(monthlySeriesRows.map((planRow) => [planRow.month, planRow.goal]))
    const totals = new Map<string, RevMonthlyBucket>(matrixMonths.map((month) => [month, emptyMonthlyBucket()]))
    for (const group of revCustomerGroups) {
      for (const month of matrixMonths) {
        addMonthlyBucket(totals.get(month)!, group.monthlyTotals[month])
      }
    }
    return monthOptions.map((option) => {
      const bucket = totals.get(option.value)!
      const goal = goalByMonth.get(option.value)
      return {
        ...bucket,
        month: option.value,
        label: option.label,
        current: option.current,
        // 목표는 팀 스코프 고정이라 팀 외 필터가 걸리면 footer '월 목표 대비 %'가 왜곡 — 비교 가능할 때만 전달.
        goal: revGoalComparable && goal && goal > 0 ? goal : null,
      }
    })
  }, [revCustomerGroups, matrixMonths, monthOptions, monthlySeriesRows, revGoalComparable])

  const revMatrixGrand = useMemo<RevMonthlyBucket>(() => {
    const grand = emptyMonthlyBucket()
    for (const column of revMatrixColumns) addMonthlyBucket(grand, column)
    return grand
  }, [revMatrixColumns])

  const isH1Month = useCallback((m: string) => {
    const mon = m.slice(5, 7)
    return mon >= "04" && mon <= "09"
  }, [])

  // 빈 상태 안내 셀 colSpan: 고객+상품+연간(3) + 4~9월(종합 1칸 또는 펼침 시 각 월 칸) + 나머지 월.
  const matrixColSpan = useMemo(() => {
    if (!h1Expanded) {
      const rest = matrixMonths.filter((m) => !isH1Month(m))
      return 3 + 1 + rest.reduce((sum, month) => sum + (expandedRevMonths.has(month) ? 6 : 1), 0)
    }
    return 3 + matrixMonths.reduce((sum, month) => sum + (expandedRevMonths.has(month) ? 6 : 1), 0)
  }, [matrixMonths, expandedRevMonths, h1Expanded, isH1Month])

  // 적용 전(new-row) 초안은 매트릭스에 행 자체가 없어 "초안 넣었는데 표에 없음"이 되던 사각 —
  // 표 상단 요약 스트립으로 노출한다(집계에는 미반영, 적용 후 정식 행으로 합류).
  const pendingNewRowDrafts = useMemo(
    () => drafts.filter((draft) => draft.kind === "new-row" && (draft.status === "draft" || draft.status === "checked")),
    [drafts],
  )

  // ── Phase 2: 매트릭스 인라인 편집 배선 ─────────────────────────────────────
  // 현재 페이지에서 실제로 보이는 딜행(접힌 그룹 하위행 제외)만 대상. row.id로 좌표 부여.
  const visibleDealRows = useMemo(() => {
    // 인라인 편집(엑셀식) 대상 = 실제로 렌더되는 "품목 잎 행"만.
    //  · 단일 품목 고객: 딜행이 바로 렌더 → 편집 대상
    //  · 다중 품목 고객: 그룹 펼침 + 그 카테고리(HW/SW) 합산행까지 펼쳐야 품목행이 나옴 → 그때만 대상
    const list: LedgerRevenueRow[] = []
    for (const group of visibleGroups) {
      if (group.rows.length <= 1) {
        for (const row of group.rows) list.push(row)
        continue
      }
      if (!expandedRevGroups.has(group.key)) continue
      for (const row of group.rows) {
        const category = rowProductCategory(row)
        if (expandedRevCategories.has(`${group.key}::${category}`)) list.push(row)
      }
    }
    return list
  }, [visibleGroups, expandedRevGroups, expandedRevCategories])

  // 칸 편집이 찾는 행 범위. REV 매트릭스는 렌더된 품목 잎 행만, 장부 화면은 접힌 고객의 품목까지
  // 고치므로 범위·검색 필터 반영 행 전체(filteredRows) — 여기서 빠진 행은 저장이 무음으로 실패하고,
  // pendingByCell 에서 빠지면 같은 칸 재편집이 PATCH 대신 새 초안이 되어 이중 계상된다.
  // 콕핏(이번 주 확인 · 다음 주로)과 보드(넘어온 것 · 체크 대기 판정)도 접힌 그룹과 무관하게 범위 행 전체를 본다.
  const cellLookupRows = lens === "ledger" || lens === "cockpit" || lens === "board" || lens === "alerts" ? filteredRows : visibleDealRows
  const rowById = useMemo(() => {
    const map = new Map<string, LedgerRevenueRow>()
    for (const row of cellLookupRows) map.set(row.id, row)
    return map
  }, [cellLookupRows])

  // dealKey(row.sourceDealId ?? row.id) → 그 행(품질 웨이브 3, 항목 3). pendingByCell의 dealKey
  // 판정과 동일 규약 — saveEditedDraft가 editingDraft의 딜 정체성만으로 대응 행을 찾을 때 쓴다
  // (큐에서 바로 "수정" 진입하면 selectedRow가 그 딜과 무관할 수 있어 selectedRow에 기댈 수 없다).
  const rowByDealKey = useMemo(() => {
    const map = new Map<string, LedgerRevenueRow>()
    for (const row of cellLookupRows) map.set(row.sourceDealId ?? row.id, row)
    return map
  }, [cellLookupRows])

  // ── 장부 건별 시트(2026-11-23) — 기준 달·다음 달만 주차로 편 평면 표. 행·필터·합계는 순수 함수
  // (ledger/ledger-sheet-logic.ts)가 정하고, 여기서는 범위·검색 필터가 반영된 filteredRows 를 넘기기만 한다.
  // 다른 렌즈·보기에서는 계산하지 않는다(빈 배열) — 행 수 × 12개월 분해를 화면에 없을 때 돌리지 않는다.
  const sheetActive = lens === "ledger" && ledgerView === "deals"
  const sheetColumns = useMemo(() => buildSheetColumns(matrixMonths, selectedMonth, pastPinned), [matrixMonths, selectedMonth, pastPinned])
  // 표 기준 달이 회계연도 밖이면 표는 가장 가까운 달로 맞춘다(clampSheetAnchor) — 그 달을 선택 달에 되돌려 써서(주소는 writer 가
  // 따라 쓴다) 달 고르기 · 표 · 결과 줄 · 타일이 같은 달을 보게 한다(F-27). 화면 회계연도가 선택 달을 따라가므로 평소엔 할 일이 없다.
  useEffect(() => {
    const correction = sheetAnchorCorrection(selectedMonth, clampSheetAnchor(matrixMonths, selectedMonth))
    if (correction) setSelectedMonth(correction)
  }, [matrixMonths, selectedMonth])
  const sheetAllViews = useMemo(() => {
    if (!sheetActive) return []
    const chipRows = ledgerChips.size === 0 ? filteredRows : filteredRows.filter((row) => rowMatchesChips(row, ledgerChips))
    return sortSheetRows(chipRows).map((row) => buildSheetRowView(row, sheetColumns, editRowOverrideMonths.get(row.id) ?? null, businessToday))
  }, [sheetActive, filteredRows, ledgerChips, sheetColumns, editRowOverrideMonths, businessToday])
  const sheetViews = useMemo(() => filterSheetRows(sheetAllViews, sheetFilters), [sheetAllViews, sheetFilters])
  const sheetTotals = useMemo(() => sumSheetRows(sheetViews, sheetColumns), [sheetViews, sheetColumns])
  const sheetActiveFilters = useMemo(() => describeSheetFilters(sheetFilters, sheetColumns), [sheetFilters, sheetColumns])
  // 열 머리 클릭은 필터 메뉴를 연다(D2) — 적용 · 이 열만 보기 · 풀기는 표(LedgerSheet)가 순수 함수로 계산해
  // 이 setter 로 넘긴다. 기본 필터는 다른 열을 걸어도 자동으로 풀지 않는다(D3 — "이 열만 보기"가 명시적인 길).
  const removeSheetFilter = useCallback((key: string) => {
    setSheetFilters((current) => clearSheetFilter(current, key))
  }, [])

  // 편집가능 셀 좌표(렌더 순서: 행 위→아래, 월 좌→우, 확장월은 w1→w5). 잠금 셀은 제외.
  // 방향키/Tab 순회의 단일 소스. matrixMonths는 4→3 회계연도 순.
  // 확장된 편집가능 월은 주차 5칸으로 분해(Tab이 w1→…→w5→다음 월로 흐름), 비확장 월은 월 요약 셀 1칸.
  // 건별 시트에서는 보이는 행의 주차 칸(기준 달·다음 달)이 그 순서다.
  const editableCells = useMemo<MatrixCellCoord[]>(() => {
    if (sheetActive) return sheetEditableCells(sheetViews)
    const cells: MatrixCellCoord[] = []
    for (const row of visibleDealRows) {
      const correctedMonths = editRowOverrideMonths.get(row.id)
      for (const month of matrixMonths) {
        if (!isMatrixCellEditable(row, month, correctedMonths)) continue
        if (expandedRevMonths.has(month)) {
          // 2월은 W4 까지(F-31) — 없는 W5 칸으로 방향키 · Tab 이 가지 않는다.
          const weekCount = ledgerMonthWeekCount(month)
          for (let week = 0; week < weekCount; week += 1) cells.push({ rowId: row.id, month, week })
        } else {
          cells.push({ rowId: row.id, month })
        }
      }
    }
    return cells
  }, [sheetActive, sheetViews, visibleDealRows, matrixMonths, expandedRevMonths, editRowOverrideMonths])

  // 미검수(draft|checked) 초안 → 셀 낙관적 표시. drafts에서 파생(별도 버퍼 없음).
  // 매칭: 초안 sourceDealId == 행 sourceDealId(또는 id) && 초안 month == 셀 month.
  // 월 키(`rowId::month`)와 주차 키(`rowId::month::wN`)를 각각 채운다:
  //   - 월 키: 그 달에 걸린 최신 초안(주차 초안 포함) → 접힌 월 셀 앰버 점.
  //   - 주차 키: metadata.week가 wN인 초안만 → 확장 주차 칸 앰버 점.
  // 같은 키에 여러 초안이 있으면 가장 최근(drafts 앞쪽) 것을 표시.
  // 순수 함수(ledger/RevMatrix buildMatrixPendingByCell) 단일 소스 — 회귀 테스트(셀 dedup·relock)가
  // 검증하는 그 함수를 그대로 소비한다. 이전엔 동일 로직 인라인 사본이 있어 드리프트 위험이 있었다
  // (라운드 4 최적화에서 통합 — 주차별 확도 weeklyConfidence 동봉도 순수 함수 한 곳에서만 관리).
  // 시트를 다시 가져와 행 id 가 바뀌어도 열린 수정 초안이 지금 행에 걸리도록 원천 딜 id 를 맞춘 사본으로 매칭한다.
  const pendingMatchDrafts = useMemo(() => alignOpenDraftsToSheetRows(drafts, sheetRows), [drafts, sheetRows])
  const pendingByCell = useMemo(() => buildMatrixPendingByCell(pendingMatchDrafts, cellLookupRows), [pendingMatchDrafts, cellLookupRows])
  // 응답을 기다리는 칸 저장(F-05 · F-19). ref 는 저장 경로(병합 기준 · 이어 보내기)가 이벤트 시점에 읽고, 상태는 칸 표시가 쓴다 —
  // 방금 친 금액이 응답 전에도 대기 스타일로 보이고(displayPendingByCell) 그 주차 칸은 '저장 중…'이다(savingCellsByRow).
  // 저장 대상(PATCH · POST) 판정은 서버 목록 지도(pendingByCell) 그대로 — 진행 중 저장의 id 는 아직 서버 id 가 아닐 수 있다.
  const cellInFlightRef = useRef(new Map<string, CellInFlightEntry>())
  const [inFlightCells, setInFlightCells] = useState<ReadonlyMap<string, InFlightCell>>(() => new Map())
  const displayPendingByCell = useMemo(() => overlayInFlightPending(pendingByCell, inFlightCells), [pendingByCell, inFlightCells])
  const cellSavingByRow = useMemo(
    () => savingCellsByRow(cellLookupRows, savingCellKeys, inFlightCells),
    [cellLookupRows, savingCellKeys, inFlightCells],
  )

  // 커밋 기준값(원 단위): 편집 진입 초기값·fill-down·중복 판정 소스.
  // 그 셀에 미검수(draft|checked) 초안이 있으면 시트 원값 대신 그 초안 금액을 우선한다 — 그래야
  // 재편집 시작값이 "이미 대기 중인 값"이 되어 (a) 같은 값 재입력이 중복 초안을 만들지 않고
  // (b) 값을 바꿔도 onCommitCell이 새 초안 대신 이 초안을 PATCH한다(이중계상 방지, P0).
  // pending이 없으면 기존 규약: 주차 셀은 그 주차의 현재 표시값, 아니면 그 달 표시 금액.
  const matrixCellValue = useCallback(
    (coord: MatrixCellCoord) => {
      const row = rowById.get(coord.rowId)
      // 이 칸 커밋과 같은 종류의 초안만 시작값이 된다 — 이름으로 걸린 신규 초안 금액이 기존 딜 칸 값처럼 보이지 않게.
      // 응답을 기다리는 저장도 시작값이다(칸에 보이는 값 그대로, F-05) — 같은 값을 다시 쳐도 저장을 또 보내지 않는다.
      const pending = lookupMatrixPending(displayPendingByCell, coord, row ? rowCommitKind(row) : undefined)
      // R-16: 주차 칸은 대기 초안이 그 주차를 실을 때만 그 값이 시작값이다(주차 병합 · 그 주차 초안). 월 금액 초안은 주차를 모른다 —
      // 그 월 금액을 빈 주차 칸의 시작값으로 쓰면 확도 키(E/H/C) · Ctrl+D 가 월 금액을 그 주차에 다시 실어 달을 키운다.
      if (pending && coord.week == null) return pendingCellAmount(pending)
      const pendingWeek = pending && coord.week != null ? pendingWeekAmount(pending, coord.week) : null
      if (pendingWeek != null) return pendingWeek
      if (!row) return 0
      if (coord.week != null) return rowWeeklySplit(row, coord.month).weeks[coord.week] ?? 0
      return rowMonthAmount(row, coord.month)
    },
    [displayPendingByCell, rowById],
  )

  // 셀 우세 확도 → 편집 팝오버 기본 선택. 미검수 초안이 있으면 그 확도 우선.
  // 주차 셀은 슬롯 우선(라운드 3 P1 잔여 폴리시): pending의 그 주차 상태 → pending 초안 확도 →
  // 적용 초안 행(draftMetadata)의 그 주차 상태 → 월 버킷 우세 확도 순으로 폴백한다 — 주차별
  // 확도가 기록된 셀을 재편집할 때 기본값이 이웃 주차의 우세치로 뭉개지지 않는다.
  const matrixCellConfidence = useCallback(
    (coord: MatrixCellCoord): DraftConfidence => {
      const kindRow = rowById.get(coord.rowId)
      const pending = lookupMatrixPending(displayPendingByCell, coord, kindRow ? rowCommitKind(kindRow) : undefined)
      if (pending && coord.week == null) return pending.confidence
      // R-16: 주차 칸은 대기 초안이 그 주차를 실을 때만 그 확도 — 아니면 아래 행 판정(그 주차의 시트 확도).
      const pendingWeek = pending && coord.week != null ? pendingWeekConfidence(pending, coord.week) : null
      if (pendingWeek) return pendingWeek
      const row = rowById.get(coord.rowId)
      if (!row) return "expected"
      if (coord.week != null && row.draftMonth === coord.month) {
        const slot = weeklyConfidenceFromMetadata(row.draftMetadata)?.[coord.week]
        if (slot) return slot
      }
      return dominantCellConfidence(rowMonthBucket(row, coord.month))
    },
    [displayPendingByCell, rowById],
  )

  // REV 시트 쓰기 켜짐(ADR-011) — 칸 아래 힌트(기관별 칸 편집)와 주차 칸 커밋 판정(F-35)이 켜짐일 때만 돈다.
  const sheetWriteOn = sheetWrite.mode === "on"
  // 셀 커밋 입력 빌더(입력 속도 라운드 4 — docs/active/sales-ledger-input-speed-plan-2026-09-20.md P0-1·P0-2).
  // 단건 셀 커밋(onCommitCell)과 붙여넣기 배치(confirmMatrixPaste → persistDraftsBatch)가 같은 초안
  // 입력을 만들도록 onCommitCell 본문에서 분리했다 — 셀당 초안 1건·같은 셀 재편집은 PATCH·주차 병합·
  // 자가 체크 규약이 두 경로에서 문자 그대로 같아야 한다. buildDraftInput(레일)의 metadata 키·단위
  // 규약을 그대로 따른다.
  // kind: sourceDealId 있으면 edit-row(항상 있음, 시트 딜행), 없으면 new-row.
  // operation: 기존 금액 있으면 amount-change, 없던 칸이면 forecast-add.
  //   - 월 셀: 기준 = 그 달 표시 금액. 주차 셀: 기준 = 그 주차 표시 금액(월 기준과 동일 분기 규약).
  // week: 주차 칸이면 "w1".."w5", 월 셀이면 "month". 저장은 커밋 시 metadata.week만 넣으면 끝(target_week 승격 완료).
  // 주차 병합(F-02): 주차 칸 커밋은 그 달 주차 5칸을 늘 metadata.weekly 로 싣고 amount=주차 합으로 재기재한다 — 같은 달에 대기
  // 초안이 있으면 그 초안의 주차(없으면 행의 시트 주차) 위에 이번 주차를 얹는다(mergeWeekCellCommit). 같은 달 두 번째 주차 입력이
  // 첫 주차를 지우지 않는다. 응답 전에 같은 달을 다시 치면(F-05) 그 저장의 입력이 기준이다(cellInFlightRef).
  // (일자 추정 · 월합계만 행은 보존할 실주차가 없어 그 달은 주차 합으로 바뀐다 — 팝오버가 알린다.)
  //
  // 자가 체크(P0-2, 결정 D1(a)): 매트릭스 셀 커밋은 시트 행을 눈으로 보며 치는 동작이라 별도 검수
  // 이득이 작다 — 저장 시점에 status:"checked"로 올려 3단(입력→체크→적용)을 2단으로 줄인다. 2단
  // 게이트를 없앤 게 아니라 체크 시점을 입력 시점으로 당긴 것: 적용은 그대로 큐의 명시적 액션이고,
  // 서버가 checked_by=작성자를 기록해 큐가 "자가 체크" 배지(ledger/self-check.ts)로 남의 체크와
  // 구분한다. 자가 체크된 초안을 같은 셀에서 다시 고치면 PATCH에도 status:"checked"가 실려 서버가
  // 잠금 해제→갱신→재체크를 한 요청 안에서 처리한다(남이 체크한 초안이면 409 reason=checked-by-other,
  // 큐 행 배지로 안내). 레일 폼(buildDraftInput)은 시트에 없는 행을 만드는 동작이라 3단을 유지한다.
  //
  // 반환: null이면 행 없음. existingId는 같은 셀(월/주차)에 이미 대기 중(draft|checked)인 초안 id —
  // sourceDealId+month에 DB 유일성이 없어, 재편집 때마다 새 초안을 만들면 둘 다 적용됐을 때 같은 셀
  // 매출이 이중 계상된다(P0). 호출부는 있으면 updateDraft(PATCH), 없으면 createDraft(POST)로 나눈다.
  //
  // REV 시트 쓰기(ADR-011): edit-row 면 그 시트 행(미러)의 그 달 주차 칸을 sourceSnapshot.sheetBaseline 으로
  // 싣는다 — 반영 직전에 서버가 시트를 다시 읽어 이 값과 같을 때만 쓴다(시트 우선). confidenceTouched 는
  // 사용자가 확도를 직접 골랐는지(metadata.confidenceTouched) — 고르지 않았으면 서버가 값 있는 칸의 색을 그대로 둔다.
  // 기본은 false: 팝오버 기본 확도는 그 달 우세 확도라 시작 전 빨강 주차를 '예정'으로, 주차 칸에도 달 전체 확도를
  // 보인다 — 그 값을 고른 것으로 실으면 금액만 고쳐도 시트 글자색이 바뀐다. 호출부가 "명시 선택"(팝오버 확도·E/H/C·
  // 편집 바·붙여넣기 확도 고르기)을 넘기고, 여기서 화면이 보이던 확도와 같으면 고르지 않은 것으로 본다. 같은 칸의
  // 대기 초안이 앞서 고른 표시는 이어 받는다(PATCH 가 그 선택을 지우지 않게). 주차 병합이면 주차별 표시
  // (metadata.weeklyConfidenceTouched)를 싣는다 — 편집한 주차만, 나머지는 대기 초안의 표시 그대로.
  // 첫 결제일(row.firstPayment)도 싣는다 — 빈 달 주차 고르기에서 칸 아래 힌트와 서버가 같은 주차를 고른다.
  const buildCellDraftInput = useCallback(
    (
      rowId: string,
      month: string,
      amount: number,
      confidence: DraftConfidence,
      week?: number,
      confidencePicked = false,
    ): CellDraftBuild | null => {
      const row = rowById.get(rowId)
      if (!row) return null
      const sourceDealId = row.sourceDealId ?? (row.ledgerOrigin === "sheet" ? row.id : undefined)
      const kind: DraftKind = sourceDealId ? "edit-row" : "new-row"
      // 같은 종류(수정이면 수정, 신규면 신규)의 대기 초안만 이어서 고친다 — 이름으로 걸린 신규 초안을 수정으로 덮지 않는다.
      // 저장 대상(PATCH)은 서버 목록의 대기 초안(serverPending)이다. 같은 (행, 달)의 저장이 아직 응답을 기다리면 그 입력이 병합 ·
      // 확도 표시의 기준(pending)이다(F-05).
      // 바로 저장(T-D1)이면 큐의 대기 초안은 병합 기준도 저장 대상도 아니다 — 시트 행(미러)이 기준이고, 같은 달의 응답 전 저장만 잇는다.
      // (대기 초안을 얹으면 체크 큐의 남은 초안 값이 시트에 함께 쓰인다.)
      const serverPending = directSave ? null : lookupMatrixPending(pendingByCell, { rowId, month, week }, kind)
      const monthKey = cellCommitMonthKey(rowId, month, kind)
      const prior = cellInFlightRef.current.get(monthKey) ?? null
      const pending: MatrixPendingDraft | null = prior?.pending ?? serverPending
      const sheetBaseline = kind === "edit-row" && sourceDealId
        ? sheetBaselineForRow(sheetRowById.get(sourceDealId), month, new Date().toISOString())
        : null
      const weekSplit = week != null ? rowWeeklySplit(row, month) : null
      const priorAmount = week != null ? (weekSplit?.weeks[week] ?? 0) : rowMonthAmount(row, month)
      const operation: DraftOperation = priorAmount > 0 ? "amount-change" : "forecast-add"
      let draftAmount = amount
      let mergedWeekly: number[] | null = null
      // 주차 병합이면 확도도 병렬 — 편집 주차는 팝오버 선택 확도, 나머지 주차는 대기 초안(없으면 이 행 draftMetadata)의 주차 확도
      // (없으면 null — 확도 미기록). 금액 0 인 주차는 스키마 계약대로 null 이다.
      let mergedWeeklyConfidence: Array<DraftConfidence | null> | null = null
      let placedWeek: number | null = null
      if (week != null) {
        const merged = mergeWeekCellCommit({ pendingDraft: pending, sheetRow: row, month, week, amount, confidence, today: businessToday })
        mergedWeekly = merged.weekly
        mergedWeeklyConfidence = merged.weeklyConfidence
        draftAmount = merged.amount
        placedWeek = merged.week
      }
      // 2월 W5 처럼 그 달에 없는 주차는 마지막 주차로 놓인다 — 토큰도 그 주차로.
      const weekToken = placedWeek != null ? `w${placedWeek + 1}` : "month"
      const touched = cellDraftConfidenceTouched({
        picked: confidencePicked,
        confidence,
        shownConfidence: matrixCellConfidence({ rowId, month, week }),
        pending,
        week,
        mergedWeekly,
      })
      const draftConfidence = mergedWeekly && mergedWeeklyConfidence
        ? dominantWeeklyConfidence(mergedWeekly, mergedWeeklyConfidence)
        : confidence
      // 시트 쓰기 켜짐(F-35): 주차 칸 커밋을 서버 반영과 같은 판정(planWeekWrites)으로 미리 돌려, 반영할 때 거절될 칸(지난 주차 등)은
      // 저장하지 않는다. 꺼짐(지금 · 시트 고정 뒤)이면 판정하지 않는다.
      // 바로 저장(T-D1)이면 이 미리 판정을 하지 않는다 — 새 규칙(이번 달 지난 주 · 옮기기 · 비우기 허용, 빨강 잠금)은 서버가 정하고,
      // 화면은 잠금(ledger-direct-locks)으로 미리 막는다. 예전 판정은 지난 주차 · 비우기를 막는다.
      const sheetHint = sheetWriteOn && !directSave && week != null
        ? cellSheetWriteHint({
            kind,
            sheetRow: sourceDealId ? sheetRowById.get(sourceDealId) : null,
            month,
            amount: draftAmount,
            confidence: draftConfidence,
            confidenceTouched: touched.confidenceTouched,
            today: getBusinessDateParts().date,
            weekly: mergedWeekly,
            weeklyConfidence: mergedWeeklyConfidence,
            weeklyConfidenceTouched: touched.weeklyConfidenceTouched,
            week: placedWeek,
          })
        : null
      const productCategory = rowProductCategory(row)
      const input: LedgerDraftInput = {
        kind,
        sourceDealId,
        sourceSheetRow: row.sheetRow ?? null,
        sourceSnapshot: {
          capturedAt: new Date().toISOString(),
          origin: "rev-matrix-cell",
          selectedMonth: month,
          week: weekToken,
          // 행 요약 — 계약 · 경로 · 계약 목표 · 중요도와 첫 결제일까지 싣는다(F-17 · F-18): 12/1 뒤에는 시트 행을 다시 읽을 수 없어
          // 정정 · 장부 행이 자기 분류를 들고 있어야 신규/갱신 · 직접/채널 · DSH 실적 분해에서 '기타'로 빠지지 않는다.
          // monthAmount = 주차 커밋이면 그 주차의 직전 값.
          row: cellDraftSnapshotRow(row, priorAmount),
          ...(sheetBaseline ? { sheetBaseline } : {}),
        },
        customer: row.customer.trim(),
        manager: (row.manager ?? "").trim(),
        team: (row.team ?? defaultBranchDraftTeam(team)).trim(),
        month,
        amount: draftAmount,
        note: "",
        // 자가 체크(P0-2) — 위 빌더 주석 참조. 서버가 checked_by=작성자를 함께 기록한다.
        status: "checked",
        metadata: {
          source: "sales-ledger-workbench",
          origin: "rev-matrix-cell",
          lens,
          period,
          team,
          operation,
          productCategory,
          fromMonth: month,
          week: weekToken,
          weekly: mergedWeekly,
          // 라운드 3(P1): 주차 병합이면 확도 병렬 배열 + 초안 단위 확도는 우세 확도 자동 기록
          // (dominantWeeklyConfidence(mergedWeekly, mergedWeeklyConfidence)). 월 셀은 weekly 와 같이 null 명시(잔존 제거 규약).
          weeklyConfidence: mergedWeeklyConfidence,
          confidence: draftConfidence,
          confidenceTouched: touched.confidenceTouched,
          weeklyConfidenceTouched: touched.weeklyConfidenceTouched,
          quantity: null,
          sourceDealId: sourceDealId ?? null,
          // 바로 저장(T-D1) 표지 — 서버 직접 저장 경로의 감사 초안 · 항목이 이것을 들고 오면 오버레이에서 뺀다(excludeDirectSavedFromOverlay).
          // 금액 0 = 그 칸(주차 칸이면 그 주차, 월 칸이면 그 달) 비우기 — 같은 달 안에서 옮기기는 비우기 + 다른 주차 입력이다.
          ...(directSave ? { saveMode: DIRECT_SAVE_MODE, ...(amount === 0 ? { clear: week != null ? weekToken : "month" } : {}) } : {}),
        },
      }
      return {
        input,
        existingId: serverPending?.id ?? null,
        monthKey,
        prior,
        week: placedWeek,
        sheetBlock: sheetHint?.tone === "block" ? sheetHint.text : null,
      }
    },
    [businessToday, directSave, lens, matrixCellConfidence, pendingByCell, period, rowById, sheetRowById, sheetWriteOn, team],
  )

  // 실행 취소(입력 속도 라운드 4 P1-6) — cancelDraft(useLedgerDraftQueue)는 drafts를 의존성으로 갖고
  // 있어 초안이 바뀔 때마다 함수 identity가 새로 생긴다. onCommitCell deps에 cancelDraft를 그대로
  // 넣으면 onCommitCell identity도 매 초안 변경마다 바뀌어 수백 개 매트릭스 셀의 memo가 깨진다 —
  // latest-ref로 감싸 "최신 함수를 참조만" 하고, 그 갱신 자체는 onCommitCell의 의존성이 되지 않게 한다.
  const cancelDraftRef = useRef(cancelDraft)
  useEffect(() => {
    cancelDraftRef.current = cancelDraft
  }, [cancelDraft])
  // 방금 만든 초안을 취소(cancelled 전이 — 하드 삭제 아님, 2026-09-10 #8 감사 추적 결정과 동일)한다.
  // pushMatrixToast에만 의존해 identity가 고정되므로 onCommitCell deps에 넣어도 drafts 변경으로
  // 흔들리지 않는다. cancelDraft 자체는 서버/네트워크 실패를 큐 강등·queueError로 흡수하고 예외를
  // 던지지 않는 계약이라(useLedgerDraftQueue.ts), 아래 catch는 예상 밖 예외에 대한 방어선이다.
  const undoCellDraft = useCallback(async (id: string) => {
    try {
      // cancelDraft는 실패를 예외가 아니라 불리언으로 알린다(큐 상태로 흡수하는 훅 계약) — 서버가
      // 거부했는데 "취소됨"이라고 말하지 않도록 반환값으로 분기한다. 구체 사유는 큐 배너/행 배지에 있다.
      const cancelled = await cancelDraftRef.current(id)
      if (cancelled) {
        pushMatrixToast({ kind: "info", text: "초안 취소됨 — 셀은 시트 값으로 돌아갑니다." })
      } else {
        pushMatrixToast({ kind: "error", text: "초안 취소가 반영되지 않았습니다 — 체크 큐에서 상태를 확인한 뒤 다시 시도하세요." })
      }
    } catch (error) {
      pushMatrixToast({ kind: "error", text: `초안 취소에 실패했습니다 — 다시 시도하세요. ${errorMessage(error)}` })
    }
  }, [pushMatrixToast])

  // ── 바로 저장(T-D1) 칸 커밋 ────────────────────────────────────────────────────────────────
  // 시트에서 그 행 열기(딥링크) — 화면은 시트 열 배치(✓ 열이 끼어 있다)를 모르므로 그 행의 A 열로 연다.
  const sheetHrefForRow = useCallback(
    (rowId: string) => sheetCellHref(sheetWrite.sheetUrl, rowById.get(rowId)?.sheetRow ?? sheetRowById.get(rowId)?.sheetRow ?? null),
    [rowById, sheetRowById, sheetWrite.sheetUrl],
  )
  // "새로 읽기" — 칸 상태를 지우고, 시트가 바뀌었으면 서버가 다시 읽게 한 뒤(간격 무시) 장부 데이터 · 초안 목록을 다시 읽는다.
  const reloadAfterDirectRefusal = useCallback(async () => {
    clearDirectCell()
    await checkRevFreshness(true)
    clearBranchRequestCache()
    setRefreshKey((value) => value + 1)
    void reloadDrafts({ quiet: true })
  }, [checkRevFreshness, clearDirectCell, reloadDrafts])
  // 바로 저장 결과 → 토스트. 저장됨은 칸 테두리가 말하므로 조용한 한 줄(같은 문구는 겹치지 않는다). 거절 · 충돌 · 응답 없음은
  // 서버 문구 그대로 + [새로 읽기] + 시트에서 열기. 꺼짐(queued)이면 예전 큐 흐름 문구.
  const announceDirectResult = useCallback(
    (rowId: string, result: DirectSaveResult, silent: boolean) => {
      if (silent) return
      if (result.queued) {
        pushMatrixToast({ kind: "info", text: "시트 쓰기가 꺼져 있어 체크 큐에 넣었습니다 — 체크 큐에서 반영해야 장부에 들어갑니다." })
        return
      }
      if (result.ok) {
        pushMatrixToast({ kind: "info", key: "direct-saved", ttlMs: 2500, text: `'${sheetTabTitle}' 시트에 저장했습니다` })
        return
      }
      const href = sheetHrefForRow(rowId)
      pushMatrixToast({
        kind: "error",
        text: result.conflict ? `시트에서 먼저 바뀌었습니다 — 칸에 새 시트 값을 보였습니다. 확인한 뒤 다시 입력하세요 (${result.message})` : result.message,
        ttlMs: 12_000,
        action: { label: DIRECT_RELOAD_LABEL, onClick: reloadAfterDirectRefusal },
        ...(href ? { link: { label: DIRECT_OPEN_IN_SHEET_LABEL, href } } : {}),
      })
    },
    [pushMatrixToast, reloadAfterDirectRefusal, sheetHrefForRow, sheetTabTitle],
  )
  // 칸 하나를 시트에 바로 쓴다 — 초안 → 체크 → 반영 대신 서버 한 호출(useLedgerDraftQueue.saveDirect). 응답 전에는 친 값을 칸에
  // 보이고(cellInFlightRef — 같은 달의 다음 주차 입력도 이 입력 위에 얹는다), 끝나면 서버가 돌려준 미러 행이 그 자리에 들어간다.
  // 거절되면 친 값은 칸에 남고(Danger 테두리) 서버 문구가 툴팁 · 토스트에 있다. 로컬 임시 초안은 만들지 않는다.
  const commitCellDirect = useCallback(
    (rowId: string, month: string, amount: number, built: CellDraftBuild, silent: boolean): Promise<CellCommitResult> => {
      const persist = saveDirect(built.input, { attemptedAmount: amount })
      const entry: CellInFlightEntry = {
        pending: pendingFromDraftInput(built.input, "in-flight"),
        promise: persist.then(() => null, () => null),
      }
      cellInFlightRef.current.set(built.monthKey, entry)
      setInFlightCells((current) =>
        new Map(current).set(built.monthKey, { rowId, month, kind: built.input.kind, week: built.week, pending: entry.pending }),
      )
      const settle = () => {
        if (cellInFlightRef.current.get(built.monthKey) !== entry) return
        cellInFlightRef.current.delete(built.monthKey)
        setInFlightCells((current) => {
          if (!current.has(built.monthKey)) return current
          const next = new Map(current)
          next.delete(built.monthKey)
          return next
        })
      }
      return persist
        .then((result): CellCommitResult => {
          announceDirectResult(rowId, result, silent)
          return result.ok || result.queued
        })
        .finally(settle)
    },
    [announceDirectResult, saveDirect],
  )

  // 셀 커밋 1건 = 초안 1건(POST; 같은 셀에 대기 초안이 있으면 그 초안을 PATCH). 입력 조립은 위
  // buildCellDraftInput — 붙여넣기 배치(confirmMatrixPaste)와 공유한다.
  // 같은 (행, 달)의 저장이 아직 응답을 기다리면(F-05) 그 저장이 끝난 뒤 그 초안을 PATCH 한다 — 응답 전에 다음 주차를 쳐도 초안이
  // 하나 더 생기지 않는다. 앞 저장이 로컬 임시 초안으로 끝났으면 그 임시 초안을 고친다(다시 보낼 때 한 건으로 간다).
  // 반환값(CellCommitResult): 서버에 반영됐으면 true, 로컬 임시 초안이면 "local"(장부 적용 불가 — 칸 편집기가 "아직 안 보냄 ·
  // 다시 시도"를 보인다, F-34), 반영되지 않았으면 false(충돌 · 검증 거부 · 서버 실패 · 행 없음 · 시트 쓰기 거절).
  // options.silent=true면 개별 실패 토스트를 억제한다(상위에서 집계 토스트를 낼 때).
  // options.confidenceTouched(REV 시트 쓰기): 사용자가 확도를 직접 골랐는지 — 생략하면 false(buildCellDraftInput 주석).
  const onCommitCell = useCallback(
    (
      rowId: string,
      month: string,
      amount: number,
      confidence: DraftConfidence,
      week?: number,
      options?: { silent?: boolean; confidenceTouched?: boolean },
    ): Promise<CellCommitResult> => {
      const built = buildCellDraftInput(rowId, month, amount, confidence, week, options?.confidenceTouched ?? false)
      if (!built) return Promise.resolve(false)
      // 바로 저장(T-D1) — 큐(초안 → 체크 → 반영)를 거치지 않고 시트에 바로 쓴다. 잠긴 칸(지난 달 · 남의 행 · 빨강)은 칸이 이미 막는다.
      if (directSave) return commitCellDirect(rowId, month, amount, built, Boolean(options?.silent))
      // 시트 쓰기 켜짐(F-35): 반영할 때 서버가 거절할 주차 칸(지난 주차 등)은 저장하지 않고 그 까닭을 그대로 알린다.
      if (built.sheetBlock) {
        if (!options?.silent) pushMatrixToast({ kind: "error", text: built.sheetBlock })
        return Promise.resolve(false)
      }
      const { persist, chained } = chainCellCommit({
        existingId: built.existingId,
        prior: built.prior,
        input: built.input,
        updateDraft,
        createDraft,
      })
      // 응답 전 칸 표시(방금 친 금액 · 저장 중)와 다음 커밋의 병합 기준 — 이 저장이 끝나면(그 사이 더 새 저장이 없으면) 지운다.
      const entry: CellInFlightEntry = {
        pending: pendingFromDraftInput(built.input, built.existingId ?? "in-flight"),
        promise: persist.then((result) => result.draft ?? null, () => null),
      }
      cellInFlightRef.current.set(built.monthKey, entry)
      setInFlightCells((current) =>
        new Map(current).set(built.monthKey, { rowId, month, kind: built.input.kind, week: built.week, pending: entry.pending }),
      )
      const settle = () => {
        if (cellInFlightRef.current.get(built.monthKey) !== entry) return
        cellInFlightRef.current.delete(built.monthKey)
        setInFlightCells((current) => {
          if (!current.has(built.monthKey)) return current
          const next = new Map(current)
          next.delete(built.monthKey)
          return next
        })
      }
      return persist.then((result): CellCommitResult => {
        // 낙관적 잠금 충돌(웨이브 7 2단, I4) 또는 남이 체크한 초안(checked-by-other): 이번 수정은 반영되지
        // 않았고, 해당 초안은 훅이 서버 현재본으로 이미 새로고침했다(로컬 낙관 반영 없음). 구체 사유는
        // 큐 행 배지(recordErrors)에 있다 — 토스트는 공통 충돌 문구로 정확히 "반영 안 됨"만 알린다.
        if (result.conflict) {
          if (!options?.silent) pushMatrixToast({ kind: "error", text: DRAFT_CONFLICT_MESSAGE })
          return false
        }
        // 서버 검증 거부(400, 감액 양수 검증 등) — 서버 문구를 그대로 노출한다. 로컬 임시 저장도
        // 되지 않았다(유효하지 않은 입력을 로컬 큐에 남기지 않는 훅 계약).
        if (result.validationMessage) {
          if (!options?.silent) pushMatrixToast({ kind: "error", text: result.validationMessage })
          return false
        }
        // 서버 · 네트워크 실패로 고친 값을 못 보냈다(F-06) — 그 초안의 행 오류로 남았고 로컬 임시 저장도 아니다. 다시 치면 다시 보낸다.
        if (result.error) {
          if (!options?.silent) pushMatrixToast({ kind: "error", text: result.error })
          return false
        }
        const draft = result.draft
        // 초안이 사라졌다(404 — 큐 행 배지가 알린다) — 저장되지 않았다.
        if (!draft) {
          if (!options?.silent) pushMatrixToast({ kind: "error", text: "저장되지 않았습니다 — 체크 큐에서 그 초안의 상태를 확인한 뒤 다시 입력하세요." })
          return false
        }
        // createDraft는 서버에 못 보내면 그 한 건만 local-* 임시 초안으로 남긴다(큐는 서버 모드 그대로, F-06).
        const usedLocalFallback = draft.id.startsWith("local-")
        if (usedLocalFallback && !options?.silent) {
          pushMatrixToast({
            kind: "error",
            text: "서버 저장 실패 — 로컬 임시 초안으로만 저장됐습니다(장부 적용 불가). [다시 보내기]로 서버에 보내세요.",
            action: {
              label: "다시 보내기",
              onClick: async () => {
                const sent = await retryUnsentRef.current()
                pushMatrixToast(
                  sent
                    ? { kind: "info", text: "임시 초안을 서버에 보냈습니다 — 체크 큐에서 적용하면 장부에 반영됩니다." }
                    : { kind: "error", text: "아직 서버에 보내지 못했습니다 — 잠시 뒤 다시 시도하세요." },
                )
              },
            },
          })
        }
        // 직전 60초 내 동일 입력 재사용(POST 200, 더블클릭/더블탭 방어) — 저장은 유효하지만 새
        // 초안이 생긴 게 아니라는 사실을 알려 중복 생성 오인을 막는다(웨이브 7 2단, I4 항목 3).
        if (result.dedupedRecent && !usedLocalFallback && !options?.silent) {
          pushMatrixToast({ kind: "info", text: DRAFT_DEDUPED_RECENT_NOTICE })
        } else if (!usedLocalFallback && !options?.silent) {
          // 자가 체크(라운드 4 P0-2): 셀 커밋은 저장 시점에 체크까지 끝난다 — 남은 단계는 큐의 "적용"
          // 하나뿐임을 토스트가 정확히 말해야 "저장됨=반영됨" 오인도, "체크하러 가야 하나" 헛걸음도 없다.
          // pushMatrixToast는 동일 문구를 dedupe하므로 연속 입력에서도 토스트가 쌓이지 않는다.
          //
          // 실행 취소(라운드 4 P1-6): 새로 만들어진 초안(built.existingId 없음)에만 붙인다. 같은
          // 셀 재편집으로 기존 대기 초안을 PATCH한 경로(existingId 있음)는 취소하면 그 전 대기값까지
          // 통째로 사라져 "방금 입력만 되돌리기"가 아니게 되므로 제외한다. 응답 전 저장에 이은 PATCH(chained)도 같은 이유로
          // 제외한다 — 앞 주차까지 함께 사라진다. dedupe key를 draft.id로
          // 고정해 문구가 매번 같은 이 토스트가 text 기준 dedupe에 걸려 두 번째 커밋부터 취소
          // 버튼이 사라지는 문제를 막는다.
          if (!built.existingId && draft) {
            if (chained) {
              pushMatrixToast({ kind: "info", text: "자가 체크로 저장됨 — 체크 큐에서 적용해야 장부에 반영됩니다." })
            } else {
              pushMatrixToast({
                kind: "info",
                key: `undo:${draft.id}`,
                ttlMs: 6000,
                text: "자가 체크로 저장됨 — 체크 큐에서 적용해야 장부에 반영됩니다.",
                action: { label: "실행 취소", onClick: () => undoCellDraft(draft.id) },
              })
            }
          } else {
            pushMatrixToast({ kind: "info", text: "자가 체크로 저장됨 — 체크 큐에서 적용해야 장부에 반영됩니다." })
          }
        }
        return usedLocalFallback ? "local" : true
      }).finally(settle)
    },
    // undoCellDraft 추가(라운드 4 P1-6) — cancelDraft를 latest-ref로 감쌌으므로 drafts 변경에는
    // 반응하지 않는다(위 cancelDraftRef 주석 참조). 이 배열 문자열은
    // tests/branch/ledger-draft-optimistic-lock.test.ts의 onCommitCell 슬라이스 종료 마커이기도
    // 하다 — 다시 바꾸면 그 테스트의 마커도 함께 갱신할 것.
    [buildCellDraftInput, commitCellDirect, createDraft, directSave, pushMatrixToast, undoCellDraft, updateDraft],
  )

  // 장부 화면(A안) 칸 수정 계약 — 매트릭스 칸 커밋과 같은 값·확도·잠금·저장 경로를 그대로 쓴다.
  // sheetHint(REV 시트 쓰기): 켜짐일 때만 — 서버 반영과 같은 판정(planWeekWrites)을 미러 값으로 미리 돌려
  // 칸 아래 한 줄로 보인다. 꺼짐이면 넘기지 않는다(지금과 같은 화면).
  const ledgerCellEdit = useMemo<LedgerCellEditApi>(() => ({
    editable: (row, month) => isMatrixCellEditable(row, month, editRowOverrideMonths.get(row.id)),
    value: (row, month) => matrixCellValue({ rowId: row.id, month }),
    confidence: (row, month) => matrixCellConfidence({ rowId: row.id, month }),
    pending: (row, month) => lookupMatrixPending(pendingByCell, { rowId: row.id, month }, rowCommitKind(row)),
    commit: (rowId, month, amount, confidence, confidenceTouched) =>
      onCommitCell(rowId, month, amount, confidence, undefined, { confidenceTouched }),
    sheetHint: sheetWriteOn
      ? (row, month, amount, confidence, confidenceTouched) => {
          const sourceDealId = row.sourceDealId ?? (row.ledgerOrigin === "sheet" ? row.id : undefined)
          // 저장(buildCellDraftInput)과 같은 판정 — 보이던 확도와 같으면 고르지 않은 것, 대기 초안의 선택은 이어 받는다.
          const coord = { rowId: row.id, month }
          const touched = cellDraftConfidenceTouched({
            picked: confidenceTouched,
            confidence,
            shownConfidence: matrixCellConfidence(coord),
            pending: lookupMatrixPending(pendingByCell, coord, rowCommitKind(row)),
            mergedWeekly: null,
          }).confidenceTouched
          return cellSheetWriteHint({
            kind: sourceDealId ? "edit-row" : "new-row",
            sheetRow: sourceDealId ? sheetRowById.get(sourceDealId) : null,
            month,
            amount,
            confidence,
            confidenceTouched: touched,
            today: getBusinessDateParts().date,
          })
        }
      : undefined,
  }), [editRowOverrideMonths, matrixCellConfidence, matrixCellValue, onCommitCell, pendingByCell, sheetRowById, sheetWriteOn])
  // 칸 편집기의 "아직 안 보냄 · 다시 시도"(F-34) — 서버에 못 보낸 임시 초안을 지금 다시 보낸다(훅 retryUnsentDrafts).
  const ledgerCellEditApi = useMemo<LedgerCellEditApi>(
    () => ({ ...ledgerCellEdit, retryUnsent: retryUnsentDrafts }),
    [ledgerCellEdit, retryUnsentDrafts],
  )

  const onMatrixAmountClamped = useCallback(() => {
    pushMatrixToast({ kind: "info", text: "음수는 0으로 처리됩니다 — 감액은 장부 가감 입력 사용" })
  }, [pushMatrixToast])

  const matrixEditor = useMatrixEditor({
    editableCells,
    cellValue: matrixCellValue,
    cellConfidence: matrixCellConfidence,
    onCommitCell,
    onAmountClamped: onMatrixAmountClamped,
    // 바로 저장(T-D1): 선택한 칸 Delete · Backspace = 비우기(서버가 같은 달 안 옮기기 · 비우기를 받는다).
    allowClear: directSave,
  })

  // 딜행별 편집 prop — selected/editing 좌표를 이 행 스코프로 좁힌다. actions·selected·editing은
  // 안정 참조라, 이 행이 선택/편집 중이 아니면 매 렌더 같은 값(null/""/"expected")이 되어 RevMatrixDealRow
  // memo가 스킵된다. 선택·타이핑이 관여하는 행만 리렌더 → 수백 셀 재렌더 없앰. (반환 객체는 매 렌더
  // 새로 만들어지지만 memo 셀에 직접 넘어가지 않고 개별 prop으로 펼쳐지므로 문제 없음.)
  const matrixRowEditorProps = (rowId: string) => {
    const isEditingRow = matrixEditor.editing?.rowId === rowId
    return {
      actions: matrixEditor.actions,
      selectedCoord: matrixEditor.selected?.rowId === rowId ? matrixEditor.selected : null,
      editingCoord: isEditingRow ? matrixEditor.editing : null,
      editBuffer: isEditingRow ? matrixEditor.buffer : "",
      editConfidence: isEditingRow ? matrixEditor.editConfidence : "expected",
    }
  }

  // ── SL-2: 클립보드 붙여넣기 상태 — 프리뷰 확인 전에는 아무 초안도 만들지 않는다. ─────────
  const [pastePlan, setPastePlan] = useState<MatrixPastePlan | null>(null)
  const [pasteConfidence, setPasteConfidence] = useState<DraftConfidence>("expected")
  // 붙여넣기 프리뷰에서 확도를 직접 골랐는가(REV 시트 쓰기) — 고르지 않았으면 기억된 기본 확도라 시트 글자색을 쓰지 않는다.
  const [pasteConfidencePicked, setPasteConfidencePicked] = useState(false)
  const pickPasteConfidence = useCallback((next: DraftConfidence) => {
    setPasteConfidence(next)
    setPasteConfidencePicked(true)
  }, [])

  // 편집 바(UX 감사 §8.3 A안의 대체 — ledger/RevMatrixEditBar.tsx 헤더 주석 참조) 배선.
  // 확도 버튼 클릭: 편집 중이면 팝오버와 같은 setEditConfidence(명시 선택 → localStorage 기억까지 동일),
  // 선택만 된 셀이면 E/H/C 단축키(useMatrixEditor.onSelectedKeyDown의 확도 분기)와 동등하게 "금액은
  // 그대로, 확도만" 커밋한다 — 빈 칸·같은 확도면 초안을 만들지 않는 조건도 그대로.
  const pickConfidenceFromEditBar = useCallback(
    (next: DraftConfidence) => {
      if (matrixEditor.editing) {
        matrixEditor.actions.setEditConfidence(next)
        return
      }
      const coord = matrixEditor.selected
      if (!coord) return
      const value = matrixCellValue(coord)
      if (value > 0 && next !== matrixCellConfidence(coord)) {
        void onCommitCell(coord.rowId, coord.month, value, next, coord.week, { confidenceTouched: true })
      }
    },
    [matrixCellConfidence, matrixCellValue, matrixEditor.actions, matrixEditor.editing, matrixEditor.selected, onCommitCell],
  )
  const editBarContext = useMemo(() => {
    const coord = matrixEditor.editing ?? matrixEditor.selected
    if (!coord) return null
    const row = rowById.get(coord.rowId)
    if (!row) return null
    return {
      customer: row.customer,
      monthLabel: formatMonthLabel(coord.month),
      weekLabel: coord.week != null ? `W${coord.week + 1}` : undefined,
      currentAmount: matrixCellValue(coord),
    }
  }, [matrixCellValue, matrixEditor.editing, matrixEditor.selected, rowById])
  // 바가 보여줄 확도: 편집 중이면 편집 버퍼의 확도, 선택만 됐으면 그 셀의 우세 확도(E/H/C가 바꿀 기준값).
  const editBarConfidence: DraftConfidence = matrixEditor.editing
    ? matrixEditor.editConfidence
    : matrixEditor.selected
      ? matrixCellConfidence(matrixEditor.selected)
      : "expected"

  const handleMatrixPaste = useCallback(
    (event: React.ClipboardEvent<HTMLDivElement>) => {
      // 편집 중(input 포커스)이면 input의 기본 붙여넣기를 존중한다. 선택 셀이 없으면 대상 불명 → 무시.
      if (matrixEditor.editing) return
      const anchor = matrixEditor.selected
      if (!anchor) return
      const text = event.clipboardData?.getData("text/plain") ?? ""
      if (!text.trim()) return
      event.preventDefault()
      if (anchor.week != null) {
        // 주차 칸 붙여넣기는 B1 주차 병합 규약과 얽혀 파괴 위험 — 월 셀만 지원(잠금과 같은 안전 규약).
        pushMatrixToast({ kind: "info", text: "주차 칸에는 붙여넣기를 지원하지 않습니다 — 월 셀을 선택한 뒤 붙여넣으세요." })
        return
      }
      const plan = buildMatrixPastePlan(text, anchor, visibleDealRows, matrixMonths, editRowOverrideMonths)
      if (!plan) {
        pushMatrixToast({ kind: "info", text: "붙여넣을 숫자 값을 찾지 못했습니다 — 엑셀에서 금액 셀 범위를 복사해 주세요." })
        return
      }
      setPasteConfidence(loadStoredMatrixConfidence() ?? "expected")
      setPasteConfidencePicked(false)
      setPastePlan(plan)
    },
    [matrixEditor.editing, matrixEditor.selected, matrixMonths, pushMatrixToast, visibleDealRows, editRowOverrideMonths],
  )

  // 프리뷰 확인 → 셀 편집과 같은 입력 빌더(buildCellDraftInput)로 초안 입력을 만들어 배치 1회(200건
  // 청크)로 저장한다(입력 속도 라운드 4 P0-1). 이전엔 셀당 onCommitCell → 요청 1건이라 붙여넣기 상한
  // 600칸이 곧 동시 요청 600건이었다. 셀당 초안 1건·같은 셀 대기 초안은 갱신(existingId)·자가 체크는
  // 단건 경로와 문자 그대로 같은 규약이다(빌더 공유). 결과는 항목별로 돌아오므로 성공/충돌/거부/로컬
  // 폴백을 나눠 한 번의 집계 토스트로 요약한다 — 부분 실패를 전체 성공으로 뭉개지 않는다.
  // 라운드 4 P1-5: 프리뷰에서 승인한 미매칭 고객(newRowNames)은 새 행 초안으로 함께 저장한다 —
  // 월당 1건, kind=new-row, status 없음(시트에 없는 행을 만드는 동작이라 3단 게이트 유지: 레일
  // new-row와 같은 이유, P0-2 결정). 담당·팀은 화면 컨텍스트에서 추론한다: 팀은 현재 팀 필터
  // (ALL이면 기본 BD — defaultDraftForm과 동일), 담당자는 담당자 필터가 정확히 1명일 때만 그 사람
  // (여럿·없음이면 빈 값 — 큐에서 채운다), 상품군은 defaultDraftForm 기본값(software).
  const confirmMatrixPaste = useCallback(async (options?: { newRowNames?: string[] }) => {
    if (!pastePlan) return
    storeMatrixConfidence(pasteConfidence)
    const applyCells = pastePlan.cells.filter((cell) => cell.status === "apply")
    const newRowNames = options?.newRowNames ?? []
    const newRowInputs = newRowNames.length > 0
      ? buildPasteNewRowInputs(pastePlan, newRowNames, {
          team: defaultBranchDraftTeam(team),
          manager: managerFilter.size === 1 && !managerFilter.has(UNMAPPED_BRANCH_MEMBER) ? Array.from(managerFilter)[0] : "",
          productCategory: "software",
          confidence: pasteConfidence,
          lens,
          period,
        })
      : []
    setPastePlan(null)
    if (applyCells.length === 0 && newRowInputs.length === 0) return
    // 바로 저장(T-D1) — 칸마다 시트에 바로 쓴다(같은 (딜, 달)은 훅이 차례로 보낸다). 새 행도 같은 경로로 시트에 넣는다.
    if (directSave) {
      const cellResults = await Promise.all(applyCells.map((cell) => {
        const built = buildCellDraftInput(cell.rowId, cell.month, cell.next, pasteConfidence, undefined, pasteConfidencePicked)
        return built ? commitCellDirect(cell.rowId, cell.month, cell.next, built, true) : Promise.resolve(false as CellCommitResult)
      }))
      const rowResults = await Promise.all(newRowInputs.map((input) =>
        saveDirect({ ...input, metadata: { ...(input.metadata ?? {}), saveMode: DIRECT_SAVE_MODE } }).then((result) => result.ok || result.queued),
      ))
      const saved = cellResults.filter((value) => value === true).length + rowResults.filter(Boolean).length
      const total = cellResults.length + rowResults.length
      const fmt = (value: number) => value.toLocaleString("ko-KR")
      pushMatrixToast(saved === total
        ? { kind: "info", text: `${fmt(saved)}칸을 '${sheetTabTitle}' 시트에 저장했습니다.` }
        : {
            kind: "error",
            text: `${fmt(saved)}칸 저장 · ${fmt(total - saved)}칸 미반영 — 빨간 테두리 칸의 툴팁에서 까닭을 확인한 뒤 다시 입력하세요.`,
            action: { label: DIRECT_RELOAD_LABEL, onClick: reloadAfterDirectRefusal },
          })
      return
    }
    const items: Array<{ id?: string; input: LedgerDraftInput }> = []
    let missingRows = 0
    for (const cell of applyCells) {
      const built = buildCellDraftInput(cell.rowId, cell.month, cell.next, pasteConfidence, undefined, pasteConfidencePicked)
      if (!built) {
        missingRows += 1
        continue
      }
      items.push(built.existingId ? { id: built.existingId, input: built.input } : { input: built.input })
    }
    // 새 행 초안은 셀 항목 뒤에 이어 붙인다 — 결과 배열이 items와 같은 순서라 이 경계(cellItemCount)
    // 이후의 성공만 세면 "새 행 N건"을 따로 말할 수 있다.
    const cellItemCount = items.length
    for (const input of newRowInputs) items.push({ input })
    const results = items.length > 0 ? await persistDraftsBatch(items) : []
    let committed = 0
    let newRowsCommitted = 0
    let conflicts = 0
    let rejected = 0
    let localOnly = 0
    let failed = missingRows
    results.forEach((result, index) => {
      if (result.conflict) conflicts += 1
      else if (result.validationMessage) rejected += 1
      else if (result.draft && result.draft.id.startsWith("local-")) localOnly += 1
      else if (result.draft) {
        committed += 1
        if (index >= cellItemCount) newRowsCommitted += 1
      } else failed += 1
    })
    const problems = conflicts + rejected + localOnly + failed
    const fmt = (value: number) => value.toLocaleString("ko-KR")
    // 새 행 초안은 자가 체크가 아니라 draft로 열린다 — 셀 초안("적용만 하면 됨")과 다음 단계가
    // 달라 토스트가 둘을 구분해 말한다.
    const newRowNote = newRowsCommitted > 0
      ? ` · 새 행 초안 ${fmt(newRowsCommitted)}건(체크 큐에서 체크 → 적용)`
      : ""
    if (problems === 0) {
      pushMatrixToast({
        kind: "info",
        text: `자가 체크 초안 ${fmt(committed - newRowsCommitted)}건 저장${newRowNote} — 체크 큐에서 적용하면 장부에 반영됩니다.`,
      })
      return
    }
    const detail = [
      conflicts > 0 ? `충돌 ${fmt(conflicts)}` : null,
      rejected > 0 ? `거부 ${fmt(rejected)}` : null,
      localOnly > 0 ? `로컬 임시 ${fmt(localOnly)}(장부 적용 불가)` : null,
      failed > 0 ? `실패 ${fmt(failed)}` : null,
    ]
      .filter((part): part is string => part !== null)
      .join(" · ")
    pushMatrixToast({
      kind: "error",
      text: `${fmt(committed)}건 저장${newRowNote} · ${fmt(problems)}건 미반영(${detail}) — 미반영 셀은 체크 큐 행 배지를 확인한 뒤 다시 붙여넣으세요.`,
    })
  }, [buildCellDraftInput, commitCellDirect, directSave, lens, managerFilter, pasteConfidence, pasteConfidencePicked, pastePlan, period, persistDraftsBatch, pushMatrixToast, reloadAfterDirectRefusal, saveDirect, sheetTabTitle, team])

  const toggleRevMonth = useCallback((month: string) => {
    setExpandedRevMonths((prev) => {
      const next = new Set(prev)
      if (next.has(month)) next.delete(month)
      else next.add(month)
      return next
    })
  }, [])

  const toggleRevGroup = useCallback((key: string) => {
    setExpandedRevGroups((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }, [])

  const toggleRevCategory = useCallback((groupKey: string, category: Exclude<RevProductCategory, "all">) => {
    const key = `${groupKey}::${category}`
    setExpandedRevCategories((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }, [])


  // 그룹 헤더 클릭 = 우측 상세 패널에 고객 통합(HW+SW 합산) 요약만 로드.
  // 하위 행 펼침은 셰브론/펼치기 버튼(toggleRevGroup)으로만 — 접힘=우측 요약, 펼침=아래 행.
  const selectRevGroup = useCallback((key: string) => {
    setSelectedGroupKey(key)
    setSelectedRow(null)
    setDetail(null)
    setDetailError(null)
    setSidePanelCollapsed(false)
    setRailView("detail")
  }, [])

  const selectedGroup = useMemo(
    () => (selectedGroupKey ? revCustomerGroups.find((group) => group.key === selectedGroupKey) ?? null : null),
    [revCustomerGroups, selectedGroupKey],
  )
  const revControlsDirty = Boolean(query.trim()) ||
    managerFilter.size > 0 ||
    regionFilter.size > 0 ||
    productFilter !== "all" ||
    revStatusFilter !== "ALL" ||
    revDealTypeFilter !== "ALL" ||
    revOriginFilter !== "all" ||
    revForecastFilter !== "all" ||
    revSortKey !== "revenue" ||
    revSortDirection !== "desc" ||
    revPageSize !== 100

  useEffect(() => {
    // 데이터 로드 전(revTotalPages가 아직 1)에는 클램프하지 않는다 — URL로 복원한 p가
    // 마운트 레이스로 1페이지에 깎여 소실되던 문제 방지. 로드 후 초과분만 보정한다.
    if (!pipeline.data) return
    if (revPage > revTotalPages) setRevPage(revTotalPages)
  }, [pipeline.data, revPage, revTotalPages])

  const selectedMember = useMemo(() => {
    if (!selectedRow?.manager) return null
    // 담당 이름은 별칭 · 대소문자를 같은 사람으로 본다(branchManagerMatches — 요약 · 표와 같은 판정, F-42).
    const manager = selectedRow.manager
    return members.find((row) => branchManagerMatches(row.member, manager)) ?? null
  }, [members, selectedRow])

  const selectedMonthAmounts = useMemo(() => {
    if (!detail && selectedRow) {
      return monthOptions.map((month) => {
        // 장부 매출 버킷 그대로(D1·D2) — 환불 달은 합계 · 확정이 음수, 예정에 가짜 +가 생기지 않는다.
        const bucket = rowMonthBucket(selectedRow, month.value, businessToday)
        return {
          ...month,
          amount: bucket.total,
          confirmed: bucket.confirmed,
          highConfidence: bucket.high,
          red: Boolean(selectedRow.monthlyRed?.[month.value]),
        }
      })
    }
    if (!detail) return []
    // 상세 응답(REV 원천 snake_case)도 같은 캐논 산식으로 분해한다 — 상세 로딩 전
    // (rowMonth* 경유)과 후(detail)의 확도 스택이 같은 정의(red 전액·무색상 폴백·읽는 날의 확도)를
    // 공유해야 같은 행이 로딩 시점에 따라 다른 분해를 보여주지 않는다. 0 · 음수 달도 캐논이 부호 그대로 나눈다(D2).
    const detailHasColor = dealHasColorData(detail)
    return monthOptions.map((month) => {
      const amount = Number(detail.monthly_payments?.[month.value] ?? 0)
      const split = splitMonthConfidence(detail, month.value, amount, detailHasColor, businessToday)
      return {
        ...month,
        amount,
        confirmed: split.confirmed,
        highConfidence: split.highConfidence,
        red: Boolean(detail.monthly_red?.[month.value]),
      }
    })
  }, [detail, monthOptions, selectedRow, businessToday])

  const selectedRowWeekProjection = useMemo(() => {
    if (!selectedRow) return []
    return buildRevWeekProjection([selectedRow], draftForm.month || selectedMonth)
  }, [draftForm.month, selectedMonth, selectedRow])

  // 편집 기준 금액(양수만) — 입력 폼 · 콕핏의 "지금 금액"(currentMonthAmount)에만 쓴다.
  const selectedRowMonthTotal = selectedRow ? rowMonthAmount(selectedRow, draftForm.month || selectedMonth) : 0
  // "{달} 분해" 네 칸은 장부 매출 버킷 그대로(D1·D2) — 환불 달이면 합계 · 확정이 음수이고 예정은 0(가짜 + 예정 없음).
  const selectedRowMonthBucket = selectedRow ? rowMonthBucket(selectedRow, draftForm.month || selectedMonth, businessToday) : EMPTY_BUCKET
  const selectedCustomerProductSummary = useMemo(() => {
    if (!selectedRow) return []
    const month = draftForm.month || selectedMonth
    return buildRevProductSummary(rows.filter((row) => row.customer === selectedRow.customer), month, businessToday)
  }, [draftForm.month, rows, selectedMonth, selectedRow, businessToday])

  // monthOverride: 폼 타겟 달 — 콕핏이 "그 딜 · 그 달"을 열 때 넘긴다(생략하면 선택 달, 장부 입력 행은 자기 달).
  const loadDealDetail = useCallback(async (row: LedgerRevenueRow, monthOverride?: string) => {
    setSelectedRow(row)
    setSelectedGroupKey(null)
    setSidePanelCollapsed(false)
    setRailView("detail")
    setDetail(null)
    setDetailError(null)
    setDetailLoading(true)
    const operation: DraftOperation = row.ledgerOrigin === "draft" && isDraftOperation(metadataString(row.draftMetadata, "operation"))
      ? metadataString(row.draftMetadata, "operation") as DraftOperation
      : "amount-change"
    const formMonth = row.draftMonth ?? monthOverride ?? selectedMonth
    // 주차 프리필(Ledger-1a): 폼 타겟 월에 explicit 주차 입력이 있으면 5칸을 채워 주차 분해
    // 모드로 연다 — inferred(일자 추정)/month-only는 실주차 입력이 아니라 월합계 모드 유지.
    // week 토큰은 저장 계약(week:"month")·이중계상 dedup 좌표와 일치하도록 month로 고정한다.
    const weeklySplit = rowWeeklySplit(row, formMonth)
    const weeklyPrefill = weeklySplit.source === "explicit" && operationSupportsWeeklySplit(operation)
    // 라운드 3(P1) 주차별 확도 시드: 시트 행은 주차별 기록이 없어 전 주차를 폼 확도로 시드한다.
    // 적용 초안 파생 행이 weeklyConfidence를 갖고 있으면 그대로 복원(null 칸은 폼 확도로 채움 —
    // 버퍼는 빈 칸 없는 DraftConfidence 5칸).
    const rowConfidence = draftConfidenceFromMetadata(row.draftMetadata)
    const storedWeeklyConfidence = weeklyConfidenceFromMetadata(row.draftMetadata)
    setDraftForm({
      operation,
      customer: row.customer,
      manager: row.manager ?? "",
      team: row.team ?? defaultBranchDraftTeam(team),
      productCategory: rowProductCategory(row),
      month: formMonth,
      fromMonth: metadataString(row.draftMetadata, "fromMonth") ?? row.draftMonth ?? monthOverride ?? selectedMonth,
      week: weeklyPrefill ? "month" : metadataString(row.draftMetadata, "week") ?? "month",
      confidence: rowConfidence,
      amount: row.revenue ? String(Math.round(row.revenue)) : "",
      quantity: metadataNumberString(row.draftMetadata, "quantity"),
      note: row.draftNote ?? "",
      weeklyMode: weeklyPrefill,
      weekly: weeklyPrefill
        ? weeklySplit.weeks.map((value) => (value > 0 ? String(Math.round(value)) : ""))
        : emptyDraftWeekly(),
      weeklyConfidence: weeklyPrefill && storedWeeklyConfidence
        ? storedWeeklyConfidence.map((state) => state ?? rowConfidence)
        : defaultDraftWeeklyConfidence(rowConfidence),
      // 같은 고객의 "신규 입력"이 이 행의 계약 · 경로(REV Status · Type)로 시작한다(F-18) — 시트 어휘가 아니면 안 고름.
      ...draftFormClassificationFromRow(row),
    })
    const detailId = row.ledgerOrigin === "draft" ? row.sourceDealId : row.id
    if (!detailId) {
      setDetailLoading(false)
      return
    }
    try {
      const data = await adminFetchJson<DealDetailResponse>(`/api/admin/branch/deals/${encodeURIComponent(detailId)}`)
      if (data.error) throw new Error(data.error)
      setDetail(data.deal ?? null)
      if (data.deal) {
        setDraftForm((current) => {
          // 금액 갱신 기준 월은 폼의 타겟 월(current.month) — selectedMonth로 고정하면 초안 파생
          // 행(draftMonth ≠ selectedMonth)을 열었을 때 원천 딜의 '다른 달' 금액이 폼 금액을 덮어썼다.
          const monthAmount = Number(data.deal?.monthly_payments?.[current.month] ?? row.revenue ?? 0)
          return {
            ...current,
            customer: data.deal?.customer_name ?? row.customer,
            manager: data.deal?.manager ?? row.manager ?? "",
            team: data.deal?.team ?? row.team ?? current.team,
            productCategory: productCategoryFromText(data.deal?.product_version, data.deal?.customer_name, row.customer),
            amount: monthAmount ? String(Math.round(monthAmount)) : current.amount,
            note: data.deal?.note ?? "",
          }
        })
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      // 딜 상세 API의 raw 리터럴("not_found")을 그대로 노출하지 않는다 — 재동기화(시트 미러
      // 교체·DB 재임포트)로 행 id가 바뀐 뒤 이전 화면의 행을 누르면 나는 상태라, 원인과 복구
      // 동작(새로고침)을 함께 안내한다.
      setDetailError(
        message === "not_found"
          ? "행 원천 딜을 찾을 수 없습니다 — 재동기화로 원천 데이터가 바뀌었을 수 있어요. 화면을 새로고침한 뒤 다시 선택해 주세요."
          : message,
      )
    } finally {
      setDetailLoading(false)
    }
  }, [selectedMonth, team])

  // 입력 진입 동선 라운드(2026-09-20 기획 §4 P2-7/§8.4 "레일·상세") — 모바일 REV 리스트에서
  // 금액을 탭하면 상세가 아니라 레일 "입력/수정"으로 직행한다. loadDealDetail이 행 선택·폼
  // 프리필과 함께 setRailView("detail")을 먼저 실행하므로, 완료(await) 뒤에
  // setRailView("input")으로 덮어써야 상세가 아닌 입력 폼이 열린다(순서 중요).
  // InputRailSection은 마운트 시 데스크톱 폭(640px 이상)에서만 금액 input에 자동 포커스한다
  // (이미 구현됨) — 모바일은 포커스가 곧장 키보드를 띄워 화면을 가리므로 여기서 별도 포커스
  // 호출을 얹지 않는다.
  const openQuickInputForRow = useCallback(async (row: LedgerRevenueRow) => {
    await loadDealDetail(row)
    setRailView("input")
    setSidePanelCollapsed(false)
  }, [loadDealDetail])

  // M13: 콕핏 딜 선택 전용 진입 — loadDealDetail(REV·보드 공용, 시트 행을 항상 "예정"으로 시드)
  // 뒤에 편집기 확도를 리스트 톤과 일치시킨다. 톤 규약은 cockpit-logic.rowConfidenceTone과 동일
  // (전액 확정=확정, 고확도 보유=고확도, 나머지=예정 — 부분 확정은 올리지 않음). loadDealDetail의
  // 동기 setDraftForm(전체 교체) 뒤에 함수형 갱신으로 얹혀 confidence/weeklyConfidence만 덮는다
  // (후속 fetch setDraftForm은 확도를 건드리지 않아 이 시드가 살아남는다). 리스트와 동일하게
  // selectedMonth 기준으로 판정한다.
  // month: 콕핏이 연 달(이번 주 확인 · 다른 달 고치기 · 보드에서 온 달). 생략하면 선택 달.
  const onSelectCockpitDeal = useCallback((row: LedgerRevenueRow, month?: string) => {
    const targetMonth = month ?? selectedMonth
    void loadDealDetail(row, targetMonth)
    const amount = rowMonthAmount(row, targetMonth)
    const confirmed = rowMonthConfirmed(row, targetMonth)
    const high = rowMonthHighConfidence(row, targetMonth)
    const tone: DraftConfidence =
      amount <= 0 ? "expected" : confirmed >= amount - 1 ? "confirmed" : high > 0 ? "high-confidence" : "expected"
    setDraftForm((current) => ({
      ...current,
      confidence: tone,
      weeklyConfidence: defaultDraftWeeklyConfidence(tone),
    }))
  }, [loadDealDetail, selectedMonth])

  // 콕핏 편집기는 이제 줄 바로 아래에 열린다(이번 주 확인 · 다른 달 고치기) — 예전 2-pane 의 모바일 스크롤 보정은 필요 없다.

  const onRefresh = useCallback(async () => {
    setSyncError(null)
    setRefreshing(true)
    try {
      if (canRunAdminOperations) {
        // 응답을 결과 계약으로 읽는다 — 예전엔 다른 동기화가 잠금을 잡아 건너뛴 200 { skipped }도
        // 아무 말 없이 새로고침만 해서 "눌렀는데 그대로"로 보였고, 부분 실패(500)는 본문을 버렸다.
        // REV와 HW(하드웨어 시트)를 함께 동기화한다(2026-11-25) — KR Team 머리줄의 실행 버튼을 장부로 모았다.
        const { status, body } = await postBranchSync(["rev", "hw"])
        applySyncRevImport(body)
        const outcome = describeSyncOutcome(body, { httpStatus: status })
        if (outcome.tone === "error") setSyncError(outcome.message)
        else if (outcome.tone !== "success") {
          pushMatrixToast({ kind: "info", text: outcome.message, key: "branch-sync-outcome", ttlMs: 10_000 })
        }
      }
    } catch (error) {
      setSyncError(error instanceof Error ? error.message : String(error))
    } finally {
      clearBranchRequestCache()
      setRefreshKey((value) => value + 1)
      setRefreshing(false)
    }
  }, [applySyncRevImport, canRunAdminOperations, pushMatrixToast])

  // 시트 고정 뒤 "12/1 스냅샷 다시 읽기"(관리자, design-1) — 고정된 '2. REV'를 다시 읽는 유일한 길(서버가 revSnapshotReread:true 와
  // 관리자 역할을 다시 확인한다). 확인 한 줄은 머리 줄(LedgerTopBar)이 먼저 띄운다. 결과 문구는 동기화와 같은 결과 계약
  // (describeSyncOutcome — 다시 읽었으면 "12/1 스냅샷을 다시 읽었습니다 …"). 끝나면 초안 목록도 다시 읽는다 — 머리 줄 툴팁의
  // "마지막으로 시트를 읽은 시각"(sheetWrite.lastRevSyncStartedAt)이 방금으로 바뀐다.
  const [rereading, setRereading] = useState(false)
  const onSnapshotReread = useCallback(async () => {
    setSyncError(null)
    setRereading(true)
    try {
      const { status, body } = await postBranchSync(["rev", "hw"], { revSnapshotReread: true })
      applySyncRevImport(body)
      const outcome = describeSyncOutcome(body, { httpStatus: status })
      if (outcome.tone === "error") setSyncError(outcome.message)
      else pushMatrixToast({ kind: "info", text: outcome.message, key: "branch-sync-outcome", ttlMs: 10_000 })
    } catch (error) {
      setSyncError(error instanceof Error ? error.message : String(error))
    } finally {
      clearBranchRequestCache()
      setRefreshKey((value) => value + 1)
      void reloadDrafts({ quiet: true })
      setRereading(false)
    }
  }, [applySyncRevImport, pushMatrixToast, reloadDrafts])
  // 다시 읽기만(동기화 없음) — 시트 고정 중 오류 띠의 [다시 시도]가 쓴다(고정 뒤에는 그 버튼이 POST 하지 않는다, design-1).
  const reloadLedgerData = useCallback(() => {
    clearBranchRequestCache()
    setRefreshKey((value) => value + 1)
  }, [])

  const buildDraftInput = useCallback((kind: DraftKind, base?: LedgerDraft | null): LedgerDraftInput => {
    const sourceDealId = kind === "edit-row" ? (selectedRow?.sourceDealId ?? selectedRow?.id ?? base?.sourceDealId) : undefined
    // REV 시트 쓰기(ADR-011): 레일이 가리키는 시트 행(미러)의 대상 달 주차 칸을 baseline 으로 싣는다 — 저장할 때마다
    // 다시 잡는다(재편집에서 달을 바꿔도 그 달 기준). 시트 행이 아니면 싣지 않는다(서버가 no_baseline 으로 막는다).
    const sheetBaseline = sourceDealId ? sheetBaselineForRow(sheetRowById.get(sourceDealId), draftForm.month, new Date().toISOString()) : null
    const snapshot = kind === "edit-row" && selectedRow ? {
      capturedAt: new Date().toISOString(),
      selectedMonth,
      row: selectedRow,
      detail: detail ? {
        id: detail.id,
        sheetRow: detail.sheet_row,
        customerName: detail.customer_name,
        manager: detail.manager,
        team: detail.team,
        region: detail.region,
        status: detail.status,
        dealType: detail.deal_type,
        productVersion: detail.product_version,
        productCategory: draftForm.productCategory,
        contractTarget: detail.contract_target,
        firstPayment: detail.first_payment,
        monthAmount: Number(detail.monthly_payments?.[draftForm.month] ?? 0),
      } : null,
    } : base?.sourceSnapshot
    // 신규 행(F-18)은 폼의 계약 · 경로를 시트 어휘 그대로 싣는다 — sourceSnapshot.status 'New'|'Renew' · dealType 'Direct'|'Channel'.
    // 신규/갱신 · 직접/채널 합계와 12/1 뒤 DSH 실적 분해(D4)가 이 값을 읽는다. 수정(edit-row)은 대상 시트 행의 분류를 그대로 쓴다.
    const sourceSnapshot = kind === "new-row"
      ? withNewRowClassification(snapshot, draftForm)
      : sheetBaseline ? { ...(snapshot ?? {}), sheetBaseline } : snapshot

    // 주차 분해 저장 계약(shared.draftWeeklySaveContract): weeklyMode + 지원 작업 유형(forecast-add·
    // amount-change 한정 — 기간 이동/수량 변경은 단일 금액 UX 유지) + 주차 합>0이면
    // amount=주차 합(draftForm.amount 무시)·metadata.weekly=5칸 숫자·metadata.week="month"로 싣는다 —
    // onCommitCell의 주차 병합 초안과 동일한 metadata 키 규약이라 서버 스키마·적용(주차 복원) 경로 호환.
    const weeklyContract = draftWeeklySaveContract(draftForm)
    // REV 시트 쓰기: 폼에서 확도 버튼을 직접 누른 칸만 "고른 것" — 폼을 연 시드(시트 행은 늘 '예정', 콕핏은 리스트 톤)는
    // 시트 글자색과 다를 수 있어 고른 것으로 실으면 손대지 않은 칸 색을 덮는다(sheet-writeback/target.ts).
    const touchedMetadata = draftFormConfidenceTouchedMetadata(draftForm, weeklyContract ? weeklyContract.weeklyConfidence : null)
    return {
      kind,
      sourceDealId,
      sourceSheetRow: kind === "edit-row" ? (selectedRow?.sheetRow ?? detail?.sheet_row ?? base?.sourceSheetRow ?? null) : null,
      sourceSnapshot,
      customer: draftForm.customer.trim(),
      manager: draftForm.manager.trim(),
      team: draftForm.team.trim(),
      month: draftForm.month,
      amount: weeklyContract ? weeklyContract.amount : safeAmount(draftForm.amount),
      note: draftForm.note.trim(),
      metadata: {
        ...(base?.metadata ?? {}),
        source: "sales-ledger-workbench",
        lens,
        period,
        team,
        operation: draftForm.operation,
        productCategory: draftForm.productCategory,
        fromMonth: draftForm.fromMonth,
        week: weeklyContract ? weeklyContract.week : draftForm.week,
        // 단일 금액 경로에서는 null을 명시해 base(재편집 초안)의 이전 weekly 잔존을 지운다 —
        // 주차 분해를 껐다 저장하면 단일 금액 초안으로 되돌아간다(onCommitCell의 weekly: null 규약과 동일).
        weekly: weeklyContract ? weeklyContract.weekly : null,
        // 라운드 3(P1): 주차별 확도 병렬 배열(금액>0 주차만 값, 나머지 null). 단일 금액 경로는
        // weekly와 동일하게 null 명시 — 재편집 시 이전 weeklyConfidence 잔존을 지운다.
        weeklyConfidence: weeklyContract ? weeklyContract.weeklyConfidence : null,
        // 주차 분해 저장의 초안 단위 확도는 우세 확도(금액 합 최대 버킷, 동률은 낮은 확도) 자동 기록 —
        // 큐 배지·매트릭스 pending 등 기존 metadata.confidence 소비자의 의미를 보존한다.
        confidence: weeklyContract ? weeklyContract.dominantConfidence : draftForm.confidence,
        confidenceTouched: touchedMetadata.confidenceTouched,
        weeklyConfidenceTouched: touchedMetadata.weeklyConfidenceTouched,
        quantity: draftForm.quantity.trim() ? safeAmount(draftForm.quantity) : null,
      },
    }
  }, [detail, draftForm, lens, period, selectedMonth, selectedRow, sheetRowById, team])

  // 반환값(DraftSaveResult): persisted는 서버에 실제로 저장됐으면 true, 로컬 폴백(장부 적용 불가)이면
  // false — InputRailSection이 이 값으로 저장 성공/실패 인라인 메시지를 낸다(항목 5). deduped는
  // 이중계상 가드(품질 웨이브 3, 항목 3)가 새 POST 대신 기존 초안을 PATCH로 갱신했으면 true.
  //
  // 이중계상 가드: 매트릭스 셀 재편집(onCommitCell)과 동일한 lookupMatrixPending 판정을 여기서도
  // 쓴다 — kind==="edit-row"이고 선택된 행이 있을 때, 그 행·타겟 월/주차에 이미 열린 초안이
  // 있으면 새 초안을 만들지 않고 그 초안을 PATCH한다(railDedupTarget이 정확히 그 좌표만 비교하므로,
  // 기간이동처럼 타겟 월이 실제로 다른 정당한 별건 초안은 막지 않는다 — 차단이 아니라 타겟 재지정).
  // new-row(신규 고객)는 아직 매트릭스에 대응 행이 없어 이 재지정 판정 대상이 아니다 — 대신
  // duplicateWarning(품질 웨이브 4, 항목 2)으로 같은 고객명·월 조합의 열린 초안이 있으면 경고만 낸다.
  const saveDraft = useCallback(async (kind: DraftKind): Promise<DraftSaveResult> => {
    setDraftSaving(true)
    try {
      // 바로 저장(T-D1) — 레일 입력(새 고객 행 · 기존 행 금액)도 시트에 바로 쓴다. 지난 달 · 남의 행은 서버도 막지만 먼저 말한다.
      if (directSave) {
        const lockedBy = kind === "edit-row" && selectedRow ? directMonthLock(selectedRow, draftForm.month) : null
        if (lockedBy) return { persisted: false, deduped: false, directOutcome: { ok: false, message: DIRECT_LOCK_MESSAGES[lockedBy] } }
        const base = buildDraftInput(kind)
        const result = await saveDirect({ ...base, metadata: { ...(base.metadata ?? {}), saveMode: DIRECT_SAVE_MODE } })
        if (!result.ok && !result.queued && selectedRow) announceDirectResult(selectedRow.id, result, false)
        if (kind === "new-row" && (result.ok || result.queued)) {
          setDraftForm(defaultDraftForm)
          setSelectedRow(null)
        }
        return {
          persisted: result.ok || result.queued,
          deduped: false,
          directOutcome: { ok: result.ok, queued: result.queued, message: result.ok ? `'${sheetTabTitle}' 시트에 저장했습니다.` : result.message },
        }
      }
      const dedupTarget = kind === "edit-row" && selectedRow
        ? railDedupTarget(pendingByCell, selectedRow.id, draftForm.month, draftForm.week, null)
        : null
      // 저장 전에 판정해둔다 — new-row 저장 성공 시 draftForm이 defaultDraftForm으로 리셋되므로
      // 저장 후에는 이 시점의 customer/month를 다시 읽을 수 없다.
      const duplicate = kind === "new-row" ? findOpenNewRowDuplicate(drafts, draftForm.customer, draftForm.month) : null
      const result = dedupTarget
        ? await updateDraft(dedupTarget.id, buildDraftInput(kind))
        : await createDraft(buildDraftInput(kind))
      const draft = result.draft
      // 웨이브 7 2단(I4): 검증 거부(400)·충돌(409)이면 폼을 리셋하지 않는다 — 사용자가 입력값을
      // 보존한 채 고쳐서 재시도해야 한다. (기존 경로는 실패해도 로컬 폴백 draft가 non-null이라
      // 이 가드로 동작이 바뀌지 않는다.)
      if (kind === "new-row" && draft) {
        setDraftForm(defaultDraftForm)
        // M5: new-row 저장 성공 시 선택 딜도 함께 비운다 — 폼이 defaultDraftForm으로 리셋되므로
        // 콕핏 편집기 dealContext 칩·리스트 하이라이트가 빈 폼과 어긋나지 않게(onNewDeal과 동일 규약).
        setSelectedRow(null)
      }
      return {
        persisted: Boolean(draft && !draft.id.startsWith("local-")),
        deduped: Boolean(dedupTarget),
        duplicateWarning: Boolean(duplicate),
        conflict: result.conflict,
        dedupedRecent: result.dedupedRecent,
        validationMessage: result.validationMessage,
      }
    } finally {
      setDraftSaving(false)
    }
  }, [announceDirectResult, buildDraftInput, createDraft, defaultDraftForm, directSave, draftForm.customer, draftForm.month, draftForm.week, drafts, pendingByCell, saveDirect, selectedRow, sheetTabTitle, updateDraft])

  const editDraft = useCallback((draft: LedgerDraft) => {
    setEditingDraftId(draft.id)
    setSidePanelCollapsed(false)
    setRailView("input")
    const operation: DraftOperation = isDraftOperation(draft.metadata?.operation) ? draft.metadata.operation : "forecast-add"
    // 주차 병합 초안(metadata.weekly — 레일 주차 분해 저장·onCommitCell 주차 병합 공통 규약)을
    // 재편집하면 5칸을 그대로 프리필해 주차 분해 모드로 연다(월 합=주차 합 불변식 유지).
    const mergedWeekly = mergedWeeklyFromMetadata(draft.metadata)
    const weeklyPrefill = mergedWeekly != null && operationSupportsWeeklySplit(operation)
    // 라운드 3(P1): 주차별 확도 복원 — metadata.weeklyConfidence가 있으면 그대로(null 칸은 초안
    // 단위 확도로 채움), 없으면(기존 초안) 전 주차를 초안 단위 확도로 시드한다.
    const draftConfidence = draftConfidenceFromMetadata(draft.metadata)
    const storedWeeklyConfidence = weeklyConfidenceFromMetadata(draft.metadata)
    setDraftForm({
      operation,
      customer: draft.customer,
      manager: draft.manager,
      team: draft.team || defaultBranchDraftTeam(team),
      productCategory: draft.metadata?.productCategory === "hardware" ? "hardware" : "software",
      month: draft.month,
      fromMonth: metadataString(draft.metadata, "fromMonth") ?? draft.month,
      week: weeklyPrefill ? "month" : metadataString(draft.metadata, "week") ?? "month",
      confidence: draftConfidence,
      amount: draft.amount ? String(Math.round(draft.amount)) : "",
      quantity: metadataNumberString(draft.metadata, "quantity"),
      note: draft.note,
      weeklyMode: weeklyPrefill,
      weekly: weeklyPrefill && mergedWeekly
        ? mergedWeekly.map((value) => (value > 0 ? String(Math.round(value)) : ""))
        : emptyDraftWeekly(),
      weeklyConfidence: weeklyPrefill && storedWeeklyConfidence
        ? storedWeeklyConfidence.map((state) => state ?? draftConfidence)
        : defaultDraftWeeklyConfidence(draftConfidence),
      // REV 시트 쓰기: 다시 고치는 초안이 앞서 고른 확도 표시를 이어 받는다(다시 저장해도 그 선택이 지워지지 않게).
      confidenceTouched: draft.metadata?.confidenceTouched === true,
      weeklyConfidenceTouched: weeklyConfidenceTouchedFromMetadata(draft.metadata) ?? undefined,
      // 신규 행 초안이 저장해 둔 계약 · 경로(sourceSnapshot.status · dealType, F-18)를 다시 연다.
      ...draftFormClassificationFromSnapshot(draft.sourceSnapshot),
    })
  }, [team])

  const cancelDraftEdit = useCallback(() => {
    setEditingDraftId(null)
    setDraftForm(defaultDraftForm)
  }, [defaultDraftForm])

  // saveEditedDraft는 항상 editingDraft.id를 PATCH 대상으로 삼는다(새 POST가 아니므로 그 자체로
  // 이중계상을 만들지 않는다). 다만 편집 중 타겟 월/주차를 바꿔 "다른" 열린 초안과 같은 셀을
  // 가리키게 될 수 있다 — 이 경우 저장을 막지 않고(정당한 편집일 수 있음), deduped=true로
  // InputRailSection에 "이미 대기 초안 있음" 안내만 얹는다(항목 3, 판단은 사용자에게 맡긴다).
  const saveEditedDraft = useCallback(async (): Promise<DraftSaveResult> => {
    if (!editingDraft) return { persisted: false, deduped: false }
    setDraftSaving(true)
    try {
      const dealKey = editingDraft.kind === "edit-row"
        ? editingDraft.sourceDealId ?? metadataString(editingDraft.metadata, "sourceDealId")
        : null
      const dedupRow = dealKey ? rowByDealKey.get(dealKey) : undefined
      const dedupTarget = dedupRow
        ? railDedupTarget(pendingByCell, dedupRow.id, draftForm.month, draftForm.week, editingDraft.id)
        : null
      const result = await updateDraft(editingDraft.id, buildDraftInput(editingDraft.kind, editingDraft))
      const draft = result.draft
      // 웨이브 7 2단(I4): 충돌(409)·검증 거부(400)면 편집 상태를 유지한다 — 폼의 입력값을 보존한 채
      // (충돌이면 큐 카드가 서버 현재본으로 새로고침된 걸 확인하고) 바로 재시도할 수 있게 한다.
      // 편집 상태를 여기서 닫으면 editingDraft 전환 시 인라인 피드백도 함께 초기화돼 안내가 사라진다.
      if (!result.conflict && !result.validationMessage) {
        setEditingDraftId(null)
        setDraftForm(defaultDraftForm)
      }
      return {
        persisted: Boolean(draft && !draft.id.startsWith("local-")),
        deduped: Boolean(dedupTarget),
        conflict: result.conflict,
        validationMessage: result.validationMessage,
      }
    } finally {
      setDraftSaving(false)
    }
  }, [buildDraftInput, defaultDraftForm, draftForm.month, draftForm.week, editingDraft, pendingByCell, rowByDealKey, updateDraft])

  const revenue = summary.data?.revenue
  // 첫 로드 중 타일이 가짜 ¥0을 보여주지 않도록 — 값이 오기 전에는 대시로 정직하게.
  const summaryPending = summary.loading && !summary.data
  const openDrafts = drafts.filter((draft) => draft.status === "draft" || draft.status === "checked")
  const railViewItems = useMemo(() => [
    {
      id: "detail" as const,
      label: "상세",
      shortLabel: "상세",
      title: "행 상세",
      description: selectedRow ? selectedRow.customer : "REV 행을 선택하면 상세가 열립니다.",
      badge: selectedRow ? "선택됨" : "대기",
      icon: ListChecks,
    },
    {
      id: "input" as const,
      label: "입력 / 수정",
      shortLabel: "입력",
      title: "빠른 입력",
      description: "예상 추가, 업셀, 주차 이동, 확정 전환을 빠르게 남깁니다.",
      badge: queueMode === "server" ? "서버 큐" : "로컬",
      icon: Pencil,
    },
    {
      id: "queue" as const,
      label: "체크 큐",
      shortLabel: "큐",
      title: "검토 대기",
      // 품질 웨이브 7 — 항목 4: "초안/체크"라는 산재 표현 대신 DRAFT_STATUS_LABELS SSOT 용어로.
      description: `${openDrafts.length}건의 ${DRAFT_STATUS_LABELS.draft}/${DRAFT_STATUS_LABELS.checked} 항목을 확인합니다.`,
      badge: `${openDrafts.length}건`,
      icon: AlertTriangle,
    },
  ], [openDrafts.length, queueMode, selectedRow])
  const currentRailView = railViewItems.find((item) => item.id === railView) ?? railViewItems[0]
  const CurrentRailIcon = currentRailView.icon
  const selectRailView = useCallback((nextView: RailView) => {
    setRailView(nextView)
    setSidePanelCollapsed(false)
  }, [])
  const draftTotal = openDrafts.reduce((sum, draft) => sum + draft.amount, 0)
  // 장부 입력(초안·적용)이 한 건도 없으면 "장부 가감"·"입력 큐" 타일은 항상 0이다 — 접어서 목표·확정·Gap만
  // 남긴다(건수는 원천 스트립의 "입력 큐·내부 원장"에 그대로 있다). 입력이 생기면 자동으로 다시 보인다.
  const showLedgerInputTiles =
    openDrafts.length > 0 || additiveAppliedDraftRows.length > 0 || replacementAppliedDraftRows.length > 0
  const periodLabel = period === "M" ? formatMonthLabel(selectedMonth) : period === "Q" ? "현재 분기" : fyLabel
  // 머리 타일(목표 · 확정 매출 · 장부 가감 · Gap · 전기 대비) — 숫자는 전부 서버 요약(D1: 시트 행 + 적용 장부 항목)에서 온다.
  // 범위는 목표와 같은 축(팀 ∩ 담당 1명 — 표와 같은 교집합, F-41)이고 검색 · 속성 필터는 타지 않는다. 장부 가감 = 같은 기간 ·
  // 범위의 (장부 포함 확정 − 시트만 확정)(D3), 전기 대비는 서버의 같은 정의 · 같은 범위 전기 확정과 비교한다(F-40).
  // 장부 가감 힌트의 건수만 화면이 센다 — 입력한 달이 이 기간이고 팀 · 담당(branchManagerMatches)이 같은 적용 신규 · 정정 행
  // (0 으로 고친 정정도 한 건이다).
  const tileLedgerCounts = useMemo(() => {
    const inTileScope = (row: LedgerRevenueRow) =>
      row.draftMonth != null &&
      periodMonths.includes(row.draftMonth) &&
      (team === "ALL" || row.team === team) &&
      (!scopedManager || branchManagerMatches(row.manager, scopedManager))
    return {
      added: additiveAppliedDraftRows.filter(inTileScope).length,
      corrected: replacementAppliedDraftRows.filter(inTileScope).length,
    }
  }, [additiveAppliedDraftRows, replacementAppliedDraftRows, periodMonths, team, scopedManager])
  const revenueTiles = buildLedgerRevenueTiles({
    revenue,
    pending: summaryPending,
    period,
    periodLabel,
    matrixMonths,
    periodMonths,
    added: tileLedgerCounts.added,
    corrected: tileLedgerCounts.corrected,
  })
  const revPrevPeriodComparison = revenueTiles.prev
  // 파이프라인 탭 딥링크(품질 웨이브 3, 항목 9 → 웨이브 6, 항목 4) — 지금 보고 있는 team/period
  // 컨텍스트를 동봉해 "KPI 보기" 클릭 후에도 같은 팀/기간을 유지한다. q(검색어)·mgr(담당자 필터)도
  // 함께 동봉 — BranchDashboardClient가 이번 웨이브에서 q/mgr 파싱을 추가할 예정이라 파라미터 이름은
  // 이 파일의 자체 URL 동기화(setUrl, 위 q/mgr set 참조)와 동일하게 맞춘다. 기본값(ALL/Q/빈 검색어)은
  // 그 페이지도 기본값이라 생략(URL 동기화 규약과 동일하게 diff만 반영).
  const pipelineHref = useMemo(() => {
    const params = new URLSearchParams({ tab: "pipeline" })
    if (team !== "ALL") params.set("team", team)
    if (period !== "Q") params.set("period", period)
    // 항목 3 수정 — period==="M"일 때 month를 동봉하지 않으면 BranchDashboardClient가 URL의
    // month를 못 읽어(그 파일 line 119 searchParams.get("month")) selectedMonth가 기본값(이번
    // 달)으로 되돌아간다 — 다른 달을 보다가 링크를 눌러도 이번 달로 튕기는 버그. PipelineTable의
    // ledgerHref(sections/PipelineTable.tsx)와 동일 규약.
    if (period === "M") params.set("month", selectedMonth)
    if (query.trim()) params.set("q", query.trim())
    // BranchDashboardClient의 mgr는 단일 select(pipelineManager) 기준이다(그 파일은 이 웨이브에서
    // 수정 금지) — 장부가 여러 담당자를 골랐어도 PipelineTable.ledgerHref와 동일한 "첫 값 규약"으로
    // 하나만 동봉한다.
    const [firstManager] = managerFilter
    if (firstManager) params.set("mgr", firstManager)
    return `/admin/branch?${params.toString()}`
  }, [team, period, selectedMonth, query, managerFilter])
  const canCreateEditDraft = Boolean(selectedRow && (selectedRow.ledgerOrigin === "sheet" || selectedRow.sourceDealId))
  // 품질 웨이브 7 — 항목 1: 레일 폼 잠금 사전검사. 지금 저장하면 targeting할 (행, 월)이 이미
  // isMatrixCellLocked(correctedMonths 포함)면 InputRailSection이 서버로 보내기 전에 인라인
  // 경고로 막는다 — 적용된 정정과 겹쳐 409를 부르는 헛수고 제거(집계·저장 로직은 무변경, 제출
  // 직전 판정만 추가).
  const draftEditTargetRow = resolveDraftEditTargetRow(editingDraft, selectedRow, rowByDealKey)
  const isEditRowSaveTarget = editingDraft ? editingDraft.kind === "edit-row" : canCreateEditDraft
  const rawTargetCellLocked = useMemo(
    () => isDraftFormTargetLocked(
      isEditRowSaveTarget,
      draftEditTargetRow,
      draftForm.month,
      draftEditTargetRow ? editRowOverrideMonths.get(draftEditTargetRow.id) : null,
    ),
    [isEditRowSaveTarget, draftEditTargetRow, draftForm.month, editRowOverrideMonths],
  )
  // Task B(2026-07-23) — "확정 주차 읽기전용, 빈 주차 추가만 허용". 확정으로 잠긴 달의 explicit
  // 주차 중 값이 있는 칸만 잠근다(콕핏/레일 그리드에서 readOnly + 🔒). 매트릭스 주차 셀 수정(per-week
  // 초안)과 규약을 맞춰, 콕핏/레일에서도 아직 안 지난 주차(빈 칸)를 확정 달에 새로 넣을 수 있게 한다.
  const weeklyLockMask = useMemo<boolean[]>(() => {
    if (!isEditRowSaveTarget || !draftEditTargetRow) return [false, false, false, false, false]
    const corrected = editRowOverrideMonths.get(draftEditTargetRow.id)
    const monthLocked = isMatrixCellLocked(draftEditTargetRow, draftForm.month, corrected)
    const split = rowWeeklySplit(draftEditTargetRow, draftForm.month)
    return weeklyEditLockMask(monthLocked, split.source === "explicit", split.weeks)
  }, [isEditRowSaveTarget, draftEditTargetRow, draftForm.month, editRowOverrideMonths])
  // 폼 전체 잠금 완화: 주차 분해 모드 + 확정 explicit 주차가 하나라도 있으면(=추가만 허용 케이스)
  // 폼을 막지 않는다 — 확정 주차칸은 위 마스크로 읽기전용이라 덮어쓰기가 불가하고, 저장은 병합이라
  // 확정 주차가 보존된다. 단일 금액 경로·월합계만 확정 달은 mask가 전 false라 잠금이 그대로 유지된다.
  const weeklyAddUnlocked =
    draftForm.weeklyMode && operationSupportsWeeklySplit(draftForm.operation) && weeklyLockMask.some(Boolean)
  const targetCellLocked = rawTargetCellLocked && !weeklyAddUnlocked
  const draftAmountValue = safeAmount(draftForm.amount)
  // 주차 분해 모드(지원 작업 유형 한정)에서는 단일 금액(draftForm.amount) 대신 주차 자동합계가
  // 저장 금액이므로 "고객명 + 주차 합>0"이 유효 조건이다 — 음수/비숫자 칸은 draftWeeklyAmounts가
  // 0 처리해 합계에서 자연히 빠진다(buildDraftInput의 draftWeeklySaveContract 게이트와 동일 판정).
  const draftWeeklySplitActive = draftForm.weeklyMode && operationSupportsWeeklySplit(draftForm.operation)
  const draftAmountInvalid = draftWeeklySplitActive
    ? draftWeeklyTotal(draftForm.weekly) <= 0
    : !draftForm.amount.trim() || draftAmountValue <= 0
  const draftQuantityInvalid = draftForm.operation === "quantity-change" && draftForm.quantity.trim() !== "" && safeAmount(draftForm.quantity) <= 0
  const draftFormInvalid = !draftForm.customer.trim() || draftAmountInvalid || draftQuantityInvalid
  const selectedProductCategory = selectedRow ? rowProductCategory(selectedRow) : "software"
  const selectedDraftOperation = DRAFT_OPERATIONS.find((item) => item.id === draftForm.operation) ?? DRAFT_OPERATIONS[0]
  const prepareDraftOperation = useCallback((operation: DraftOperation) => {
    const operationLabel = DRAFT_OPERATIONS.find((item) => item.id === operation)?.label ?? "입력"
    setSidePanelCollapsed(false)
    setRailView("input")
    setDraftForm((current) => ({
      ...current,
      operation,
      productCategory: selectedRow ? rowProductCategory(selectedRow) : current.productCategory,
      fromMonth: current.fromMonth || current.month || selectedMonth,
      // 주차 분해 유지 중 다른 작업 유형을 오갔다 돌아오면 그 사이 고른 week 토큰이 남을 수 있다 —
      // 주차 분해가 다시 활성화되는 순간 저장 계약(week:"month")·dedup 좌표와 재일치시킨다.
      week: current.weeklyMode && operationSupportsWeeklySplit(operation) ? "month" : current.week || "month",
      note: current.note || operationLabel,
    }))
  }, [selectedMonth, selectedRow])

  // 콕핏 인라인 편집기(2-pane 우측)와 우측 플로팅 레일이 같은 InputRailSection을 공유한다 —
  // props 단일 정의로 두 소비처가 동일 draftForm·저장 계약을 쓰게 한다(로직 중복 금지).
  const inputRailProps = {
    editingDraft,
    queueMode,
    draftForm,
    setDraftForm,
    selectedDraftOperation,
    monthOptions,
    selectedMonth,
    managerOptions,
    customerOptions,
    draftAmountInvalid,
    draftQuantityInvalid,
    draftFormInvalid,
    draftSaving,
    canCreateEditDraft,
    targetCellLocked,
    lockedWeeks: weeklyLockMask,
    saveEditedDraft,
    cancelDraftEdit,
    saveDraft,
  }

  // ── 장부 머리 두 줄(ledger/LedgerTopBar)·접힌 패널에 넘기는 값 ───────────────────────────────
  // 시트 고정(design-1) — GET ledger-drafts 의 sheetWrite.lock 과 화면 관리자 역할(canRunAdminOperations = ADMIN · SUPER_ADMIN,
  // SESSION_SHEET_SYNC_ROLES 와 같다)로 정한다. 고정이 없거나 예정이면 지금과 같은 화면('동기화' 버튼, 줄 없음).
  // 적용 중이면 조용한 한 줄 · 'DSH·HW 동기화'(서버가 rev 를 dsh 로 바꾼다) · 관리자만 '12/1 스냅샷 다시 읽기'.
  const revSheetLocked = isSheetLockActive(sheetWrite)
  // 고정이 없으면 그 줄에 '시트 기준 HH:mm'(마지막으로 시트를 읽은 시각 — GET 의 동기화 시각과 신선도 응답 중 새것, P0-4).
  const lockView = ledgerTopBarLockView(sheetWrite.lock, {
    canRereadSnapshot: canRunAdminOperations,
    lastRevReadLabel: sheetWrite.lastRevSyncStartedAt ? formatDateTime(sheetWrite.lastRevSyncStartedAt) : null,
    tabTitle: sheetTabTitle,
    sheetReadLabel: sheetReadAtLabel(sheetReadAt),
  })
  // 바로 저장(T-D1) 칸 문맥 — 칸이 행마다 props 를 더 받지 않고 저장 상태 · 시트에서 열기 주소를 읽는다.
  const directCellStatusByRow = useMemo(() => directStatusByRow(cellLookupRows, directCells), [cellLookupRows, directCells])
  const directView = useMemo<LedgerDirectView>(
    () => ({ sheetHrefOf: sheetHrefForRow, statusByRow: directCellStatusByRow }),
    [sheetHrefForRow, directCellStatusByRow],
  )
  // 우측 레일 — 선택 행의 시트 속성 칸(Remark · Importance · Location · Scale · Branch · Type · Product · First Payment)을 바로 저장으로.
  // 미러가 싣는 값만 채운다(Remark · Scale · Branch 는 미러에 없어 비어 보인다 — 바뀐 칸만 보낸다).
  const selectedRowAttributes = useMemo<DirectAttributes>(
    () => (selectedRow
      ? {
          importance: selectedRow.importance ?? "",
          location: selectedRow.region ?? "",
          type: selectedRow.dealType ?? "",
          product: selectedRow.productVersion ?? "",
          firstPayment: selectedRow.firstPayment ?? "",
        }
      : {}),
    [selectedRow],
  )
  const saveSelectedRowAttributes = useCallback(async (attributes: DirectAttributes): Promise<{ ok: boolean; message: string }> => {
    const row = selectedRow
    if (!row) return { ok: false, message: "행을 먼저 고르세요" }
    const month = selectedMonth
    const monthAmount = rowMonthAmount(row, month)
    const capturedAt = new Date().toISOString()
    // 서버가 고객 이름이 아니라 Row ID(raw.rowId)로 행을 정확히 찾게 baseline 을 싣는다(같은 이름 행 · 이름 변경에도 안전).
    const sheetBaseline = attributeEditBaseline(sheetRowById.get(row.sourceDealId ?? row.id), row, month, capturedAt)
    const input: LedgerDraftInput = {
      kind: "edit-row",
      sourceDealId: row.sourceDealId ?? row.id,
      sourceSheetRow: row.sheetRow ?? null,
      sourceSnapshot: {
        capturedAt,
        origin: "rail-attributes",
        selectedMonth: month,
        row: cellDraftSnapshotRow(row, monthAmount),
        // 고치기 전 값(화면이 본 미러 값) — 서버가 시트를 다시 읽어 비교할 기준.
        attributesBefore: selectedRowAttributes,
        ...(sheetBaseline ? { sheetBaseline } : {}),
      },
      customer: row.customer.trim(),
      manager: (row.manager ?? "").trim(),
      team: (row.team ?? defaultBranchDraftTeam(team)).trim(),
      month,
      amount: monthAmount,
      note: attributes.remark ?? "",
      metadata: {
        source: "sales-ledger-workbench",
        origin: "rail-attributes",
        operation: "attribute-edit",
        attributes,
        sourceDealId: row.sourceDealId ?? row.id,
        saveMode: DIRECT_SAVE_MODE,
      },
    }
    const result = await saveDirect(input)
    if (!result.ok && !result.queued) announceDirectResult(row.id, result, false)
    return result.ok
      ? { ok: true, message: `'${sheetTabTitle}' 시트에 저장했습니다.` }
      : { ok: false, message: result.queued ? "시트 쓰기가 꺼져 있어 속성은 시트에서 직접 고쳐 주세요." : result.message }
  }, [announceDirectResult, saveDirect, selectedMonth, selectedRow, selectedRowAttributes, sheetRowById, sheetTabTitle, team])
  // 시트 쓰기에서 막힌 체크완료(시트 잠김 · 권한, F-07) — 행마다 다시 누를 일이 아니라 화면 한 줄로 한 번만 말한다.
  // 시트 쓰기 꺼짐 · 시트 고정 중이면 null(다시 반영하면 장부에만 기록된다).
  const sheetProblem = sheetWritePageProblem(sheetWrites, drafts, sheetWrite)
  // 탭 줄: [DSH | 장부] 순서(기본 렌즈는 장부 그대로). 보드·콕핏은 전체 사이드바 계정만, 단 지금 그 렌즈면 줄에 남긴다.
  const lensTabs = visibleLensTabIds({ fullNav, activeLens: lens }).map((id) => {
    const item = LENSES.find((entry) => entry.id === id)
    return { id, label: item?.label ?? id, title: item?.description }
  })
  // 주차 검수(rev) 보기에서 장부 탭을 누르면 건별 시트로 돌아간다 — 탭이 곧 "장부 첫 화면"이다.
  const selectLensTab = (id: LensTabId) => selectLens(id)
  const ledgerViewOptions = [
    ...LEDGER_TABLE_VIEWS.map((view) => ({ id: view.id as string, label: view.label, title: view.description })),
    // 주차 검수는 접힌 패널의 버튼(또는 ?lens=rev)으로 연다. 그 보기 중에는 현재 위치가 보이게 칸을 하나 더 둔다.
    ...(lens === "rev" ? LEDGER_VIEWS.filter((view) => view.id === "rev").map((view) => ({ id: view.id as string, label: view.label, title: view.description })) : []),
  ]
  const selectLedgerView = (id: string) => {
    if (id === "rev") {
      setLens("rev")
      return
    }
    setLedgerView(ledgerTableViewFromParam(id))
    if (lens !== "ledger") setLens("ledger")
  }
  const ledgerMonthLabel = (ym: string) =>
    matrixMonths.includes(ym) ? `${fyLabel.slice(0, 4)} · ${Number(ym.slice(5, 7))}월` : formatMonthLabel(ym)
  // 월 이동은 회계연도 안에서만(예전 주차 검수의 이전/다음 달 버튼과 같은 규칙).
  const stepSelectedMonth = (delta: -1 | 1) =>
    setSelectedMonth((month) => {
      const first = matrixMonths[0]
      const last = matrixMonths[matrixMonths.length - 1]
      if (matrixMonths.includes(month)) return shiftMonth(month, delta)
      return delta < 0 ? (month < first ? first : last) : (month > last ? last : first)
    })
  const teamPeriodControls = (
    <>
      <SegmentedButtons
        label="팀 필터"
        value={team}
        options={TEAMS.map((value) => ({ id: value, label: branchTeamLabel(value) }))}
        onChange={(value) => { setTeam(value); setManagerFilter(new Set()) }}
      />
      <SegmentedButtons label="기간 필터" value={period} options={PERIODS.map((value) => ({ id: value, label: value }))} onChange={setPeriod} />
    </>
  )
  // 숫자가 틀리거나 빠질 수 있는 상황 — 접지 않고 표 위에 그대로 보인다.
  // 오버레이 경고(원래 행 못 찾은 정정 · 같은 칸 겹친 정정 · 정정 뒤 시트 변경 · 신규 이중 입력 의심)는 0 이 아닐 때만 한 줄씩,
  // 시트 행을 다 불러온 뒤에만 — 시트 행이 없으면 모든 정정이 "원래 행 못 찾음"으로 세진다(F-13).
  // 시트 행을 못 불러왔으면(파이프라인 실패) 장부 입력분만 보인다는 줄 — 건별 시트는 표가 같은 줄을 직접 그린다.
  const ledgerNotices = [
    queueError ?? (ledgerHealth?.ok === false ? ledgerHealth.message ?? "내부 원본 준비 필요" : null),
    ...ledgerOverlayNotices({
      unresolved: correctionTargets.unresolved.length,
      superseded: ledgerOverlay.superseded.length,
      drift: ledgerOverlay.drift.length,
      duplicates: ledgerOverlay.duplicates.length,
      sheetRowsReady: pipeline.data != null,
    }),
    pipelinePartial && !sheetActive ? SHEET_PARTIAL_NOTICE : null,
  ].filter((notice): notice is string => Boolean(notice))
  // 시트 행 memo 가 타이핑마다 깨지지 않게 참조를 고정한다.
  const openLedgerRow = useCallback((row: LedgerRevenueRow) => void loadDealDetail(row), [loadDealDetail])
  // ── 결과 줄의 걸린 필터(필터 기획 F-2 — 숨은 필터 0) ─────────────────────────────────────────
  // 장부 탭에서 행을 줄이는 것은 전부 칩으로 보인다: 열 필터(건별 시트만) · 접힌 패널의 제품·계약·경로 칩 · 팀 ·
  // 상품군 · 지역 · 주차 검수 표에서 건 상태·유형·원천·검수 필터(장부에도 그대로 걸린다) · 검색어 · 버튼으로 못 나타내는
  // 담당자 선택. [내 담당 | 전체 담당자] 자체는 1줄 토글이 보여 칩으로 만들지 않는다.
  const customManagerSelection = managerFilter.size > 0 && scopedManager !== defaultManager
  const sheetColumnChips: LedgerFilterChip[] = sheetActive
    ? sheetActiveFilters.map((chip) => ({
        key: `cf:${chip.key}`,
        label: chip.label,
        onRemove: () => removeSheetFilter(chip.key),
        inactive: !chip.applies,
        title: chip.applies ? undefined : `${chip.label} — 이 달에는 그 열이 없어 지금은 거르지 않습니다. 누르면 풉니다`,
      }))
    : []
  const ledgerRowFilterChips: LedgerFilterChip[] = lens !== "ledger" ? [] : [
    ...SIMPLE_FILTER_CHIPS.filter((chip) => ledgerChips.has(chipKey(chip))).map((chip) => {
      const key = chipKey(chip)
      return {
        key: `chip:${key}`,
        label: `${LEDGER_CHIP_DIMENSION_LABEL[chip.dimension]} ${chip.label}`,
        onRemove: () => setLedgerChips((current) => {
          const next = new Set(current)
          next.delete(key)
          return next
        }),
      }
    }),
    ...(team !== "ALL" ? [{ key: "team", label: `팀 ${branchTeamLabel(team)}`, onRemove: () => setTeam("ALL") }] : []),
    ...(productFilter !== "all" ? [{ key: "prod", label: `상품군 ${productCategoryMeta(productFilter).label}`, onRemove: () => setProductFilter("all") }] : []),
    ...Array.from(regionFilter).map((name) => ({
      key: `region:${name}`,
      label: `지역 ${name}`,
      onRemove: () => setRegionFilter((current) => {
        const next = new Set(current)
        next.delete(name)
        return next
      }),
    })),
    ...(revStatusFilter !== "ALL" ? [{ key: "status", label: `상태 ${revStatusFilter}`, onRemove: () => setRevStatusFilter("ALL") }] : []),
    ...(revDealTypeFilter !== "ALL" ? [{ key: "type", label: `유형 ${revDealTypeFilter}`, onRemove: () => setRevDealTypeFilter("ALL") }] : []),
    ...(revOriginFilter !== "all"
      ? [{ key: "origin", label: REV_ORIGIN_FILTERS.find((item) => item.id === revOriginFilter)?.label ?? "원천", onRemove: () => setRevOriginFilter("all") }]
      : []),
    ...(revForecastFilter !== "all"
      ? [{ key: "fc", label: REV_FORECAST_FILTERS.find((item) => item.id === revForecastFilter)?.label ?? "검수", onRemove: () => setRevForecastFilter("all") }]
      : []),
    ...(query.trim() ? [{ key: "q", label: `검색: ${query.trim()}`, onRemove: () => setQuery("") }] : []),
  ]
  // 담당자 칩은 [모두 풀기]가 건드리지 않는다(범위는 1줄 토글의 일) — × 를 누르면 전체 담당자로.
  const managerChips: LedgerFilterChip[] = lens === "ledger" && customManagerSelection
    ? [{
        key: "mgr",
        label: `담당 ${Array.from(managerFilter).map(branchManagerLabel).join(", ")}`,
        title: "버튼으로 나타낼 수 없는 담당자 선택입니다 — 누르면 전체 담당자로 돌아갑니다",
        onRemove: () => setManagerFilter(new Set()),
      }]
    : []
  const ledgerFilterChips = [...sheetColumnChips, ...ledgerRowFilterChips, ...managerChips]
  const canClearLedgerFilters = sheetColumnChips.length + ledgerRowFilterChips.length > 0
  // 0행 안내 옆 [모두 풀기]는 풀어서 행이 돌아올 수 있을 때만 — 열 필터 전 행이 있는데 열 필터가 0을 만들었거나,
  // 검색·속성 필터가 행을 줄였을 때. 범위 자체가 비었으면(이번 회계연도 매출 없음 · 담당자 미연결) 풀어도 0행이고
  // 기본 필터만 꺼져 주소에 cf=none 으로 남는다. 결과 줄의 [모두 풀기]는 그대로 canClearLedgerFilters 를 따른다.
  // 시트 행이 아직 없으면(불러오는 중 · 실패) 0행이 필터 때문인지 알 수 없다 — 공유받은 필터 링크(cf)를 지우지 않게 끈다(F-13).
  const emptySheetCanClear =
    pipeline.data != null &&
    scopedManager !== UNMAPPED_BRANCH_MEMBER &&
    ((sheetAllViews.length > 0 && sheetColumnChips.length > 0) || ledgerRowFilterChips.length > 0)
  // [모두 풀기] — 열 필터(건별 시트일 때) · 속성 칩 · 팀 · 상품군 · 지역 · 검수 필터 · 검색어. 내 담당 · 전체 담당자 범위는 그대로.
  // 다른 보기(기관별 · 매니저별)에서는 열 필터가 보이지도 걸리지도 않으므로 건드리지 않는다.
  const clearLedgerFilters = () => {
    if (sheetActive) setSheetFilters(NO_SHEET_FILTERS)
    setLedgerChips(new Set())
    setTeam("ALL")
    setProductFilter("all")
    setRegionFilter(new Set())
    setRevStatusFilter("ALL")
    setRevDealTypeFilter("ALL")
    setRevOriginFilter("all")
    setRevForecastFilter("all")
    setQuery("")
  }
  // 결재 바 · 체크 큐 일괄이 세는 범위(F-21) — 담당 1명이면 그 사람(branchManagerMatches), 아니면 팀. 두 곳이 같은 건수를 말한다.
  const draftInLedgerScope = useCallback(
    (draft: LedgerDraft) => (scopedManager ? branchManagerMatches(draft.manager, scopedManager) : team === "ALL" || draft.team === team),
    [scopedManager, team],
  )

  // ── 콕핏 · 보드(2026-12-04, Cockpit1 · Cockpit2 시안) ──────────────────────────────────────────────────
  // "무조건 매출시트가 우선": 콕핏의 확정 · 다음 주로 · 금액 고치기는 기존 칸 저장(onCommitCell)과 편집기 저장(saveDraft)으로만
  // 체크 큐 초안을 만든다 — 시트 값 · 장부 항목 병합 규칙(buildLedgerOverlay)은 건드리지 않는다. 보드는 보기 전용이다.
  // 그 칸(행 · 달 · 주차)에 걸린 대기 초안의 그 주차 값 — 응답 전 저장까지 본다(displayPendingByCell).
  const cockpitPendingCell = useCallback(
    (rowId: string, month: string, week: number) => {
      const row = rowById.get(rowId)
      return pendingWeekCell(lookupMatrixPending(displayPendingByCell, { rowId, month, week }, row ? rowCommitKind(row) : undefined), week)
    },
    [displayPendingByCell, rowById],
  )
  // 칸을 고칠 수 없는 까닭 — 매트릭스 칸 잠금(matrixCellLockKind)과 같은 판정이다.
  const cockpitLockReason = useCallback(
    (row: LedgerRevenueRow, month: string): string | null => {
      const kind = matrixCellLockKind(row, month, editRowOverrideMonths.get(row.id))
      if (kind === "corrected") return "장부 정정이 이 달을 대체했다 — 체크 큐에서 고친다"
      if (kind === "refund") return "환불 — 시트 값이라 장부에서 고치지 않는다"
      if (kind === "ledger") return "장부에서 넣은 행 — 체크 큐에서 고친다"
      if (kind === "confirmed") return "확정으로 잠긴 달 — 시트에서 고친다"
      return null
    },
    [editRowOverrideMonths],
  )
  const cockpitWeekTodo = useMemo(
    () =>
      lens === "cockpit" || lens === "board"
        ? buildCockpitWeekTodo({ rows: filteredRows, today: businessToday, pendingCell: cockpitPendingCell, lockReason: cockpitLockReason })
        : { month: businessMonth, week: 0, items: [] as CockpitWeekItem[] },
    [lens, filteredRows, businessToday, businessMonth, cockpitPendingCell, cockpitLockReason],
  )
  // 보드 카드 메모 · 위 띠 "지난 주에서 넘어옴" — 콕핏 이번 주 확인과 같은 목록에서 아직 처리 안 된 넘어온 것.
  const boardCarriedKeys = useMemo(
    () => new Set(cockpitWeekTodo.items.filter((item) => item.carried && !item.queued).map((item) => item.key)),
    [cockpitWeekTodo.items],
  )
  // 알림 탭 — 주차 확정 필요(끝난 주차의 확정 안 된 금액, 이번 달 · 지난달)는 콕핏 · 보드와 같은 범위 행(filteredRows)과 같은
  // 보드 모델에서 고른다. CRM과 다름은 시트 대조 결과를 장부 행(전체 rows)에 이름 키로 맞춘 뒤 담당 범위 · 검색으로 거른다.
  const weekConfirmAlerts = useMemo<WeekConfirmAlert[]>(
    () =>
      alertsTabShown
        ? buildWeekConfirmAlerts({ rows: filteredRows, today: businessToday, pendingCell: cockpitPendingCell }).filter((item) =>
            canSeeAlertManager(alertVisibility, item.manager),
          )
        : [],
    [alertsTabShown, filteredRows, businessToday, cockpitPendingCell, alertVisibility],
  )
  const crmDiffAlerts = useMemo<CrmDiffAlert[]>(() => {
    const diffs = alertsFetched.data?.crm.diffs
    if (!alertsTabShown || !diffs) return []
    return scopeCrmDiffAlerts(matchCrmDiffsToRows(diffs, rows), managerFilter, deferredQuery)
  }, [alertsTabShown, alertsFetched.data, rows, managerFilter, deferredQuery])
  const alertsBadge = alertsOpenCount(weekConfirmAlerts, crmDiffAlerts)
  const alertManagerSummary = useMemo(() => alertManagerCounts(weekConfirmAlerts, crmDiffAlerts), [weekConfirmAlerts, crmDiffAlerts])
  // 내 기록 범위 — 장부 결재 바 · 체크 큐 일괄과 같은 판정(draftInLedgerScope: 담당 1명이면 그 사람, 아니면 팀). 작성자(created_by)가
  // 아니라 담당 범위로 고른다: 화면이 아는 것은 로그인 계정의 담당자 이름뿐이고 작성자 표기는 서버 계정 이름이라 맞출 수 없다.
  const cockpitInScope = useCallback(
    (item: { manager: string; team: string }) => (scopedManager ? branchManagerMatches(item.manager, scopedManager) : team === "ALL" || item.team === team),
    [scopedManager, team],
  )
  const cockpitLogItems = useMemo(
    () => (lens === "cockpit" ? buildCockpitLog({ drafts, entries: ledgerEntries, reversedDraftIds, inScope: cockpitInScope }) : []),
    [lens, drafts, ledgerEntries, reversedDraftIds, cockpitInScope],
  )
  // 보드 카드 팝오버의 그 딜 · 그 달 흐름 — 이 화면이 가진 초안 · 장부 항목에서만(새 조회 없음).
  const dealMonthHistory = useCallback(
    (row: LedgerRevenueRow, month: string) => buildDealMonthHistory({ row, month, drafts, entries: ledgerEntries, reversedDraftIds }),
    [drafts, ledgerEntries, reversedDraftIds],
  )
  // 처리 전 칸 모습(되돌리기용). hadPending: 그 (행, 달)에 이미 대기 초안이 있었다 — 이번 저장은 그 초안에 합쳐진다.
  const cockpitTouched = useCallback(
    (rowId: string, cells: Array<{ month: string; week: number; confidence?: DraftConfidence }>): CockpitTouchedCell[] => {
      const row = rowById.get(rowId)
      const kind = row ? rowCommitKind(row) : undefined
      return cells.map(({ month, week, confidence }) => ({
        month,
        week,
        prevAmount: matrixCellValue({ rowId, month, week }),
        prevConfidence: confidence ?? matrixCellConfidence({ rowId, month, week }),
        // 바로 저장(T-D1)이면 취소할 초안이 없다 — 되돌리기는 늘 처리 전 값을 시트에 다시 쓴다(recommit).
        hadPending: directSave || lookupMatrixPending(displayPendingByCell, { rowId, month }, kind) != null,
      }))
    },
    [directSave, displayPendingByCell, matrixCellConfidence, matrixCellValue, rowById],
  )
  // 칸 저장 여러 번 — 같은 틱에 모두 부른다. 같은 (행, 달)은 onCommitCell 이 응답 전 저장에 이어 붙여(F-05) 초안 한 건이 된다.
  // 로컬 임시 저장("local")도 저장으로 센다(그 까닭은 onCommitCell 토스트가 말한다).
  // 바로 저장(T-D1)은 이어 붙이지 않고 요청마다 시트에 쓴다 — 서버가 그 달 주차 칸 전체를 baseline 과 비교하므로 같은 (행, 달)의
  // 두 요청은 뒤의 것이 conflict 다(같은 달 [다음 주로] · 되돌리기). 그래서 달마다 묶어, 앞 칸들은 병합 기준(cellInFlightRef)에만
  // 올리고 마지막 칸 저장 한 건이 그 달 주차 칸을 한 번에 쓴다(옮기기 = 받는 칸 쓰기 + 보낸 칸 비우기).
  const commitCockpitCells = useCallback(
    async (rowId: string, commits: CockpitCellCommit[]) => {
      const send = (commit: CockpitCellCommit) =>
        onCommitCell(rowId, commit.month, commit.amount, commit.confidence, commit.week, { confidenceTouched: commit.confidenceTouched })
      const sendMonthGroup = async (group: CockpitCellCommit[]) => {
        const cleanups: Array<() => void> = []
        try {
          for (const commit of group.slice(0, -1)) {
            const built = buildCellDraftInput(rowId, commit.month, commit.amount, commit.confidence, commit.week, commit.confidenceTouched)
            if (!built) return false
            const staged: CellInFlightEntry = { pending: pendingFromDraftInput(built.input, "in-flight"), promise: Promise.resolve(null) }
            cellInFlightRef.current.set(built.monthKey, staged)
            cleanups.push(() => {
              if (cellInFlightRef.current.get(built.monthKey) === staged) cellInFlightRef.current.delete(built.monthKey)
            })
          }
          return await send(group[group.length - 1])
        } finally {
          for (const cleanup of cleanups) cleanup()
        }
      }
      const results = await Promise.all(directSave ? groupCockpitCommitsByMonth(commits).map(sendMonthGroup) : commits.map(send))
      return results.every((result) => result !== false)
    },
    [buildCellDraftInput, directSave, onCommitCell],
  )
  // [들어옴 · 확정] — 지금 칸 값 그대로, 확도만 확정(기존 칸 저장 경로 · 대기 초안과 병합).
  // 바로 저장(T-D1)이면 앱은 확정(빨강)을 쓰지 않는다 — 콕핏은 이 버튼 대신 시트 링크를 보인다. 만일 불려도 시트에 보내지 않는다.
  const cockpitConfirm = useCallback(
    async (item: CockpitWeekItem): Promise<CockpitActionRecord | null> => {
      if (directSave) {
        pushMatrixToast({ kind: "error", text: SHEET_WRITE_MESSAGES.confirm_in_sheet })
        return null
      }
      const amount = matrixCellValue({ rowId: item.rowId, month: item.month, week: item.week })
      if (!(amount > 0)) return null
      const touched = cockpitTouched(item.rowId, [{ month: item.month, week: item.week, confidence: item.pending?.confidence ?? item.confidence }])
      const ok = await commitCockpitCells(item.rowId, [planConfirmCommit(item, amount)])
      if (!ok) return null
      return { id: `confirm-${item.key}-${Date.now()}`, kind: "confirm", item, label: "확정", touched, undoable: true, sheetRow: item.sheetRow }
    },
    [cockpitTouched, commitCockpitCells, directSave, matrixCellValue, pushMatrixToast],
  )
  // [다음 주로] — 오늘 기준 다음 주차로 옮긴다(planDeferCommits). 받는 칸이 잠겼으면(정정 · 환불 · 장부 행 · 값 있는 확정 칸) 옮기지 않는다.
  const cockpitDefer = useCallback(
    async (item: CockpitWeekItem): Promise<CockpitActionRecord | null> => {
      const row = rowById.get(item.rowId)
      if (!row) return null
      const target = cockpitDeferTarget(businessToday)
      const amount = matrixCellValue({ rowId: item.rowId, month: item.month, week: item.week })
      const targetCoord = { rowId: item.rowId, month: target.month, week: target.week }
      const targetExisting = matrixCellValue(targetCoord)
      const targetLock = matrixCellLockKind(row, target.month, editRowOverrideMonths.get(row.id))
      if (targetLock && !(targetLock === "confirmed" && targetExisting <= 0)) {
        pushMatrixToast({ kind: "error", text: `${cockpitWeekLabel(target.month, target.week)} 칸이 잠겨 있어 옮길 수 없습니다 — [금액 고치기]로 처리하세요.` })
        return null
      }
      const movedConfidence = item.pending?.confidence ?? item.confidence
      const targetConfidence = targetExisting > 0 ? matrixCellConfidence(targetCoord) : null
      const plan = planDeferCommits({ month: item.month, week: item.week, amount, confidence: movedConfidence, target, targetExisting, targetConfidence })
      if (plan.commits.length === 0) return null
      const touched = cockpitTouched(item.rowId, [
        { month: target.month, week: target.week, confidence: targetConfidence ?? movedConfidence },
        { month: item.month, week: item.week, confidence: movedConfidence },
      ])
      const ok = await commitCockpitCells(item.rowId, plan.commits)
      if (!ok) {
        pushMatrixToast({ kind: "error", text: directSave ? "다음 주로 옮기기가 다 저장되지 않았습니다 — 시트에서 그 행을 확인하세요." : "다음 주로 옮기기가 다 저장되지 않았습니다 — 체크 큐에서 그 딜 초안을 확인하세요." })
        return null
      }
      return {
        id: `defer-${item.key}-${Date.now()}`,
        kind: "defer",
        item,
        label: `${cockpitWeekLabel(target.month, target.week)}로 옮김${plan.crossMonth ? " · 초안 2건" : ""}`,
        touched,
        undoable: true,
        sheetRow: item.sheetRow,
      }
    },
    [businessToday, cockpitTouched, commitCockpitCells, directSave, editRowOverrideMonths, matrixCellConfidence, matrixCellValue, pushMatrixToast, rowById],
  )
  // 되돌리기 — 새로 만든 초안은 취소(기존 칸 '실행 취소'와 같은 cancelDraft 경로), 있던 초안에 합쳐졌으면 처리 전 값을 다시 쓴다.
  const cockpitUndo = useCallback(
    async (record: CockpitActionRecord): Promise<boolean> => {
      const rowId = record.item.rowId
      const row = rowById.get(rowId)
      const kind = row ? rowCommitKind(row) : undefined
      const plan = planCockpitUndo(record.touched)
      const cancels = plan.cancelMonths.map((month) => {
        const pending = lookupMatrixPending(pendingByCell, { rowId, month }, kind)
        return pending ? cancelDraftRef.current(pending.id) : Promise.resolve(false)
      })
      const [cancelResults, recommitOk] = await Promise.all([
        Promise.all(cancels),
        plan.recommits.length > 0 ? commitCockpitCells(rowId, plan.recommits) : Promise.resolve(true),
      ])
      const ok = cancelResults.every(Boolean) && recommitOk
      pushMatrixToast(
        ok
          ? { kind: "info", text: "되돌렸습니다 — 그 칸은 처리 전 값으로 돌아갑니다." }
          : { kind: "error", text: directSave ? "되돌리기가 다 저장되지 않았습니다 — 시트에서 그 칸을 확인하세요." : "되돌리기가 다 반영되지 않았습니다 — 체크 큐에서 그 초안 상태를 확인하세요." },
      )
      return ok
    },
    [commitCockpitCells, directSave, pendingByCell, pushMatrixToast, rowById],
  )
  // 편집기 저장 결과를 콕핏에 알린다(처리 기록 · 확인 링크) — 저장 자체는 saveDraft · saveEditedDraft 그대로.
  const [cockpitLastSave, setCockpitLastSave] = useState<CockpitLastSave | null>(null)
  const cockpitSaveDraft = useCallback(
    async (kind: DraftKind): Promise<DraftSaveResult> => {
      const rowId = kind === "edit-row" ? selectedRow?.id ?? null : null
      const sheetRow = kind === "edit-row" ? selectedRow?.sheetRow ?? null : null
      const month = draftForm.month
      const result = await saveDraft(kind)
      setCockpitLastSave({ nonce: Date.now(), rowId, month, sheetRow, persisted: result.persisted, deduped: Boolean(result.deduped) })
      return result
    },
    [draftForm.month, saveDraft, selectedRow],
  )
  const cockpitSaveEditedDraft = useCallback(async (): Promise<DraftSaveResult> => {
    const rowId = selectedRow?.id ?? null
    const sheetRow = editingDraft?.sourceSheetRow ?? selectedRow?.sheetRow ?? null
    const month = draftForm.month
    const result = await saveEditedDraft()
    // 이미 있던 초안을 고친 것이라 되돌리기 대상이 아니다(deduped: true).
    setCockpitLastSave({ nonce: Date.now(), rowId, month, sheetRow, persisted: result.persisted, deduped: true })
    return result
  }, [draftForm.month, editingDraft, saveEditedDraft, selectedRow])
  // 보드 "콕핏에서 처리 →" — 콕핏으로 가서 그 딜 · 그 달 편집기를 연다. 범위는 바꾸지 않는다(selectLens("cockpit")은 내 담당으로
  // 되돌린다) — 보드에서 고른 다른 담당자 딜도 콕핏 목록에 그대로 남는다. 포커스 상태(cockpitFocus)는 렌즈 상태 옆에 있다.
  const openCockpitForDeal = useCallback(
    (row: LedgerRevenueRow, month: string) => {
      setLens("cockpit")
      setEditingDraftId(null)
      onSelectCockpitDeal(row, month)
      setCockpitFocus({ nonce: Date.now(), rowId: row.id, month })
      if (typeof window === "undefined") return
      window.requestAnimationFrame(() => {
        lensPanelRef.current?.scrollIntoView({
          behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
          block: "start",
        })
      })
    },
    [onSelectCockpitDeal],
  )
  const boardScopeLabel = scopedManager
    ? scopedManager === defaultManager
      ? "내"
      : branchManagerLabel(scopedManager)
    : branchTeamLabel(team)
  // 기관별·매니저별 표와, 건별 시트의 접힌 요약(요약 띠·칩)이 같은 값을 쓴다.
  const ledgerSimpleProps = {
    notices: ledgerNotices,
    rows: filteredRows,
    months: matrixMonths,
    currentMonth: businessMonth,
    monthlyGoals: revGoalComparable ? new Map(monthlySeriesRows.map((row) => [row.month, row.goal])) : null,
    // 첫 불러오기(시트 행 · 초안 목록, F-13) 또는 목표(요약)를 기다리는 중.
    loading: sheetRowsPending || summaryPending,
    edit: ledgerCellEditApi,
    pendingDrafts: openDrafts.filter(draftInLedgerScope),
    serverQueue: queueMode === "server",
    // 다른 곳(큐 일괄 · 줄 적용)에서 반영 요청이 나가 있으면 결재 바를 잠근다(F-20).
    applyBusy,
    sheetWriteMode: sheetWrite.mode,
    sheetWriteHealthMessage: sheetWrite.healthMessage,
    sheetTabTitle,
    onCheckDrafts: checkDrafts,
    onApplyDrafts: applyDrafts,
    onShowQueue: () => selectRailView("queue"),
    personal: managerFilter.size === 1,
    managerGoals: ledgerManagerGoals,
    onOpenRow: openLedgerRow,
    // 매니저별 표에서 이름을 누르면 그 사람의 건별 시트로 간다.
    onOpenManager: (manager: string) => { setManagerFilter(new Set([manager])); setLedgerView("deals") },
    chips: ledgerChips,
    onChipsChange: setLedgerChips,
  }

  return (
    <LedgerDirectContext.Provider value={directView}>
    <div
      data-ledger-sheet={sheetActive ? "" : undefined}
      className={sheetActive ? "flex min-h-0 flex-1 flex-col bg-[#FAFAF8] text-[#111110]" : "min-h-screen bg-[#FAFAF8] pb-24 text-[#111110]"}
    >
      {/* 머리 두 줄(2026-11-23) — 표 위는 이 두 줄이 전부다. 예전 머리줄(브레드크럼·제목·설명)·범위 줄·상태 줄·
          렌즈 탭 줄·요약 띠·묶기·칩·범례는 지우지 않고 "요약·필터 펼치기" 뒤로 접었다. */}
      <LedgerTopBar
        tabs={lensTabs.map((tab) => (tab.id === "alerts" ? { ...tab, badge: sheetRowsPending ? null : alertsBadge } : tab))}
        activeTab={lensTabOf(lens)}
        onSelectTab={selectLensTab}
        month={{
          value: selectedMonth,
          label: ledgerMonthLabel(selectedMonth),
          options: monthOptions.map((option) => ({ value: option.value, label: ledgerMonthLabel(option.value), current: option.current })),
          canPrev: matrixMonths.indexOf(selectedMonth) !== 0,
          canNext: matrixMonths.indexOf(selectedMonth) !== matrixMonths.length - 1,
        }}
        onMonthChange={setSelectedMonth}
        onMonthStep={stepSelectedMonth}
        sheet={sheetActive ? {
          pastPinned,
          onTogglePastPinned: () => setPastPinned((value) => !value),
          hasPast: sheetColumns.pastMonths.length > 0,
          result: {
            shown: sheetViews.length,
            total: sheetAllViews.length,
            monthLabel: `${sheetColumns.blocks[0]?.label ?? `${Number(sheetColumns.anchor.slice(5, 7))}월`} 계`,
            sum: sheetTotals.blocks[0]?.bucket.total ?? 0,
            // 시트 행을 못 불러와 장부 입력분만 있다 — 행 수만, 합계는 숨긴다(F-13).
            partial: pipelinePartial,
          },
        } : null}
        // 첫 불러오기 중에는 결과 줄이 행 수 · 합계 대신 "불러오는 중"(F-13).
        loading={sheetRowsPending}
        filterLine={lens === "ledger" ? { chips: ledgerFilterChips, onClearAll: canClearLedgerFilters ? clearLedgerFilters : null } : null}
        refreshing={refreshing}
        onRefresh={() => void onRefresh()}
        // 시트 고정(design-1) — 없으면 지금과 같은 '동기화' 버튼 · 줄 없음(ledgerTopBarLockView).
        sync={lockView.sync}
        sheetLock={lockView.sheetLock}
        snapshotReread={lockView.snapshotReread ? { ...lockView.snapshotReread, onClick: () => void onSnapshotReread(), busy: rereading } : null}
        hw={hwChip}
        // 보드는 보기 전용 — 새 입력 버튼을 두지 않는다(고치는 일은 콕핏 · 장부에서).
        onNewEntry={lens !== "cockpit" && lens !== "board" && lens !== "alerts" ? () => selectRailView("input") : null}
        scope={{
          mine: Boolean(defaultManager) && scopedManager === defaultManager,
          all: managerFilter.size === 0,
          // 장부 탭에서는 버튼으로 못 나타내는 담당자 선택이 결과 줄 칩("담당 …")으로 보여 여기서는 다른 렌즈만 적는다.
          hint: scopedManager === UNMAPPED_BRANCH_MEMBER
            ? "로그인 계정의 담당자 연결이 필요합니다."
            : lens !== "ledger" && customManagerSelection
              ? Array.from(managerFilter).map(branchManagerLabel).join(", ")
              : null,
        }}
        onScopeMine={defaultManager ? () => { setTeam("ALL"); setManagerFilter(new Set([defaultManager])) } : undefined}
        onScopeAll={() => setManagerFilter(new Set())}
        tableViews={lens === "ledger" || lens === "rev" ? ledgerViewOptions : null}
        tableView={lens === "ledger" ? ledgerView : lens === "rev" ? "rev" : null}
        onTableViewChange={selectLedgerView}
        query={query}
        onQueryChange={setQuery}
        lensControls={lens === "ledger" ? undefined : teamPeriodControls}
        foldOpen={ledgerFoldOpen}
        onToggleFold={() => setLedgerFoldOpen((value) => !value)}
        foldPanelId="sales-ledger-fold"
      />

      {/* 오류·경고는 접지 않는다(동기화가 멈췄을 때의 띠는 page.tsx 의 SyncHealthBannerServer 가 이 위에 그린다). */}
      {(syncError || summary.error || kpi.error || pipeline.error) && (
        <div
          role="alert"
          className="mx-4 mb-1.5 flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-[#F2B8B8] bg-[#FCE9E9] px-4 py-2 text-[12px] font-semibold text-[#8F2C2C]"
        >
          <span>{syncError ?? summary.error ?? kpi.error ?? pipeline.error}</span>
          <button
            type="button"
            // 시트 고정 중에는 다시 읽기만 한다 — 동기화(POST)는 머리 줄 버튼으로만(design-1).
            onClick={() => (revSheetLocked ? reloadLedgerData() : void onRefresh())}
            disabled={refreshing}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-[#B43E3E] bg-white px-2.5 text-[11px] font-bold text-[#B43E3E] transition hover:bg-[#FCE9E9] disabled:cursor-not-allowed disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
            다시 시도
          </button>
        </div>
      )}
      {/* 시트 쓰기에서 막힌 체크완료(시트 잠김 · 권한, F-07) — 행마다가 아니라 화면 한 줄. 관리자가 시트 쓰기를 꺼야 풀린다. */}
      {sheetProblem ? (
        <p role="alert" className="mx-4 mb-1.5 shrink-0 rounded-lg border border-[#F2B8B8] bg-[#FCE9E9] px-4 py-2 text-[12px] font-semibold text-[#8F2C2C]">
          체크완료 {sheetProblem.count.toLocaleString("ko-KR")}건이 시트 쓰기에서 막혔습니다 — {sheetProblem.message}
        </p>
      ) : null}
      {/* 서버에 못 보낸 임시 초안(F-06 · F-34) — 한 번 저장이 실패하면 바로 보인다. 다시 보내기 전에는 장부에 적용할 수 없다. */}
      {queueMode === "server" && unsyncedLocalCount > 0 ? (
        <div role="alert" className="mx-4 mb-1.5 flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-[#F2B8B8] bg-[#FCE9E9] px-4 py-2">
          <p className="min-w-0 text-[12px] font-semibold text-[#8F2C2C]">
            로컬 초안 {unsyncedLocalCount.toLocaleString("ko-KR")}건 아직 안 보냄 — 서버에 저장하지 못해 이 브라우저에만 있습니다. 장부에 적용할 수 없습니다.
          </p>
          <button
            type="button"
            onClick={() => void retryUnsentDrafts()}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-[#B43E3E] bg-white px-2.5 text-[11px] font-bold text-[#B43E3E] transition hover:bg-[#FCE9E9]"
          >
            <Send className="h-3.5 w-3.5" />
            다시 보내기
          </button>
        </div>
      ) : null}
      {isLegacyBranchTeam(team) ? <p role="status" className="mx-4 mb-1.5 shrink-0 text-[12px] text-[#A8741A]">이전 조직 CSM의 장부 이력입니다. 현재 조직은 BD · MKT이며 기존 팀 귀속은 보존됩니다.</p> : null}

      {ledgerFoldOpen && (
        <div
          id="sales-ledger-fold"
          role="region"
          aria-label="요약·필터"
          className={`shrink-0 space-y-3 border-t border-[#E8E8E4] bg-[#FAFAF8] px-4 py-3 ${sheetActive ? "max-h-[48dvh] overflow-y-auto" : ""}`}
        >
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold uppercase tracking-[0.08em] text-[#615D59]">
              <Link
                href="/admin/branch"
                className="underline-offset-2 transition hover:text-[#084734] hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#084734]"
              >
                KR Team
              </Link>
              <ChevronRight className="h-3.5 w-3.5" />
              <span>{fyLabel}</span>
              <ChevronRight className="h-3.5 w-3.5" />
              {/* 구 IA 시절 영문 라벨("Sales Ledger") 잔재 — 현재 admin-nav 섹션 라벨(sales="영업·매출")로 정정. */}
              <span>영업·매출</span>
            </div>
            <p className="text-[12.5px] text-[#615D59]">
              월별 금액을 비교하고, 선택한 매출을 확인·입력합니다. 통화 ¥ · 본사 보고 기준.
            </p>
            <span className="flex-1" />
            {lens === "ledger" ? teamPeriodControls : null}
            {lens === "ledger" ? (
              <button
                type="button"
                title={LEDGER_VIEWS.find((view) => view.id === "rev")?.description}
                onClick={() => selectLens("rev")}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#E8E8E4] bg-white px-3 text-[12.5px] text-[#31302E] transition hover:bg-[#F6F5F4] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#084734]"
              >
                <Table2 className="h-3.5 w-3.5 text-[#615D59]" />
                주차 검수 표 열기
              </button>
            ) : null}
            <Link
              href="/admin/branch"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#E8E8E4] bg-white px-3 text-[12.5px] text-[#31302E] transition hover:bg-[#F6F5F4] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#084734]"
            >
              <LayoutDashboard className="h-3.5 w-3.5 text-[#615D59]" />
              KR Team 대시보드
            </Link>
          </div>
          {/* 상태 한 줄(2026-09-14) — 동기화·정합 체크·CRM 연결을 칸 하나씩, 누른 칸만 아래로 펼친다.
              예전엔 정합 스트립·CRM 싱크 스트립·동기화 배너가 각자 한 줄씩 쌓여 표보다 먼저 세 줄을 읽어야 했다. */}
          <LedgerStatusRail
            syncHealth={summary.data?.sync_health?.rev}
            lastSyncAttemptLabel={relativeTimeFromNow(summary.data?.lastSync, sourceStripNow)}
            now={sourceStripNow}
            crmCoverage={{ data: crmCoverage.data, loading: crmCoverage.loading, error: crmCoverage.error }}
            refreshKey={refreshKey}
            canRunAdminOperations={canRunAdminOperations}
            // 시트 고정 중 — "REV는 12월 1일 기준 고정 · DSH·KPI·하드웨어는 …"(없으면 지금 문구).
            revLockedDayLabel={sheetWrite.lock?.active ? formatLockDayLabel(sheetWrite.lock.lockedAt) : null}
          />
          {sheetActive ? (
            <>
              <LedgerSimpleView {...ledgerSimpleProps} view="none" />
              <p className="text-[12px] text-[#615D59]">
                <span>
                  주차 칸을 누르고 숫자를 친 뒤 Enter 로 저장합니다(E·H·C 확도, Tab·방향키 이동, Esc 취소). 자물쇠 칸은 확정이라 잠겼고, 밑줄 친 칸은 아직 반영 전입니다.
                  월 계·주차 열 머리를 누르면 필터 메뉴가 열립니다 — 값 있음 · 확도 · 값 없음을 골라 [적용](다른 열과 겹침)하거나 [이 열만 보기]. # 은 시트 행 번호이고, 고객 이름은 상세를 엽니다.
                </span>
              </p>
            </>
          ) : null}
        </div>
      )}

      {/* Desktop: table and sticky detail/input pane share a grid. Smaller screens keep
          the existing floating panel; cockpit has its own editor, except when the queue opens. */}
      <main
        className={`grid grid-cols-1 gap-x-6${sheetActive ? " min-h-0 flex-1 grid-rows-[minmax(0,1fr)]" : " items-start px-4 pt-5 sm:px-6 lg:px-9"}${!sidePanelCollapsed && lens !== "board" && lens !== "alerts" && (lens !== "cockpit" || railView === "queue") ? " xl:grid-cols-[minmax(0,1fr)_360px]" : ""}`}
      >
        <div className={sheetActive ? "flex min-h-0 min-w-0 flex-col" : "min-w-0 space-y-5"}>
        <aside className={lens === "ledger" ? "hidden" : "flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between"}>
          {lens !== "cockpit" && lens !== "ledger" && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-lg border border-[rgba(0,0,0,0.08)] bg-white px-3 py-2 text-[11px] text-[#615D59]">
              <span className="flex items-center gap-1.5 font-bold text-[#111110]">
                <Database className="h-3.5 w-3.5 text-[#084734]" />
                원천
              </span>
              <span>
                마지막 성공{" "}
                <span
                  className="font-semibold text-[#111110]"
                  title={`마지막 성공 ${formatDateTime(summary.data?.sync_health?.rev.lastSuccessAt ?? summary.data?.lastSync)} · 마지막 시도 ${formatDateTime(summary.data?.lastSync)}`}
                >
                  {relativeTimeFromNow(summary.data?.sync_health?.rev.lastSuccessAt ?? summary.data?.lastSync, sourceStripNow)}
                </span>
              </span>
              <span>
                시트수정{" "}
                <span className="font-semibold text-[#111110]" title={formatDateTime(summary.data?.sheetModifiedAt)}>
                  {relativeTimeFromNow(summary.data?.sheetModifiedAt, sourceStripNow)}
                </span>
              </span>
              {!summary.error && summary.data?.sheetFreshnessError && (
                <span
                  className="rounded-full border border-[#ECD29C] bg-[#FBF1E0] px-2 py-0.5 text-[10.5px] font-semibold text-[#7A520F]"
                  title="Google Drive에서 시트 수정 시각을 가져오지 못했습니다(권한/네트워크). 시트가 DB보다 앞서 있어도 이 경고가 뜨지 않을 수 있습니다."
                >
                  시트 신선도 확인 불가
                </span>
              )}
              {!summary.error && !summary.data?.sheetFreshnessError && isSheetAheadOfSync(summary.data?.sheetModifiedAt, summary.data?.lastSync) && (
                <span className="rounded-full border border-[#ECD29C] bg-[#FBF1E0] px-2 py-0.5 text-[10.5px] font-semibold text-[#7A520F]">
                  시트가 더 새로움 — 동기화 필요
                </span>
              )}
              <span>입력 큐 <span className="font-semibold text-[#111110]">{queueMode === "server" ? "서버" : "로컬"} · {openDrafts.length}건</span></span>
              <span>내부 원본 <span className="font-semibold text-[#111110]">{ledgerHealth?.ok === false ? "준비 필요" : `${ledgerEntries.length}건`}</span></span>
              <span className="flex items-center gap-1.5">
                REV 원천{" "}
                <span
                  className="font-semibold text-[#111110]"
                  title={dbImportInfo ? `액티브 DB 임포트 run ${dbImportInfo.runId} · ${formatDateTime(dbImportInfo.capturedAt)}` : undefined}
                >
                  {dbImportInfo
                    ? `DB run ${dbImportInfo.runId.slice(0, 8)}${dbImportInfo.capturedAt ? ` · ${relativeTimeFromNow(dbImportInfo.capturedAt, sourceStripNow)}` : ""}`
                    : dbNativeActive
                      ? "DB 임포트 · run 미확인"
                      : dbSourceServerState === "inactive"
                        ? "시트 미러 (DB 임포트 비활성)"
                        : "미확인 (시트 폴백 가능)"}
                </span>
              </span>
              {(queueError || ledgerHealth?.ok === false) && (
                <span className="rounded border border-[#ECD29C] bg-[#FBF1E0] px-1.5 py-0.5 text-[10px] font-semibold text-[#7A520F]">
                  ⚠ {queueError ?? ledgerHealth?.message ?? "내부 원본 준비 필요"}
                </span>
              )}
              {(dbImportError || dbImportNotice) && (
                <span
                  className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                    dbImportError
                      ? "border-[#F2B8B8] bg-[#FCE9E9] text-[#8F2C2C]"
                      : "border-[#084734]/15 bg-gradient-to-r from-[#F2FAF6] via-[#EBF7F1] to-[#F2FAF6] text-[#084734] shadow-xs"
                  }`}
                >
                  {dbImportError ? `⚠ 장부 임포트 재캡처 실패 — 이전 캡처 표시 중: ${dbImportError}` : dbImportNotice}
                </span>
              )}
            </div>
          )}
        </aside>

        <section className={sheetActive ? "flex min-h-0 min-w-0 flex-1 flex-col" : "min-w-0 space-y-5"}>
          {lens === "ledger" ? null : lens === "rev" ? (
            <div className="border-b border-[rgba(0,0,0,0.08)] py-3.5 space-y-3.5" aria-label="선택 월 매출 확도 요약">
              {/* 회계월 이동 스위처 바 */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="inline-flex items-center gap-0.5 rounded-lg border border-[rgba(0,0,0,0.08)] bg-white p-0.5 shadow-2xs">
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedMonth((month) =>
                          matrixMonths.includes(month) ? shiftMonth(month, -1) : month < matrixMonths[0] ? matrixMonths[0] : matrixMonths[matrixMonths.length - 1],
                        )
                      }
                      disabled={matrixMonths.indexOf(selectedMonth) === 0}
                      aria-label="이전 달"
                      title="이전 달 (회계연도 안에서만 이동)"
                      className="flex h-7 w-7 items-center justify-center rounded-md text-[#615D59] transition hover:bg-[#F6F5F4] hover:text-[#111110] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#084734]/30 disabled:cursor-not-allowed disabled:opacity-30"
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </button>
                    <span className="min-w-[70px] px-1 text-center text-[13px] font-bold text-[#111110]">
                      {formatMonthLabel(selectedMonth)}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedMonth((month) =>
                          matrixMonths.includes(month) ? shiftMonth(month, 1) : month > matrixMonths[matrixMonths.length - 1] ? matrixMonths[matrixMonths.length - 1] : matrixMonths[0],
                        )
                      }
                      disabled={matrixMonths.indexOf(selectedMonth) === matrixMonths.length - 1}
                      aria-label="다음 달"
                      title="다음 달 (회계연도 안에서만 이동)"
                      className="flex h-7 w-7 items-center justify-center rounded-md text-[#615D59] transition hover:bg-[#F6F5F4] hover:text-[#111110] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#084734]/30 disabled:cursor-not-allowed disabled:opacity-30"
                    >
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  </div>

                  <label className="sr-only" htmlFor="rev-matrix-month-jump">회계월 직접 선택</label>
                  <select
                    id="rev-matrix-month-jump"
                    value={selectedMonth}
                    onChange={(event) => setSelectedMonth(event.target.value)}
                    title="회계월 직접 선택"
                    className="h-8 rounded-lg border border-[rgba(0,0,0,0.08)] bg-white px-2.5 text-[12px] font-semibold text-[#111110] shadow-2xs outline-none transition hover:border-[#084734]/40 focus:border-[#084734]"
                  >
                    {monthOptions.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}{option.current ? " · 현재" : ""}
                      </option>
                    ))}
                  </select>

                  {/* 이번 달 = 오늘(KST)의 달(F-10) — 매월 1일 새벽에도 지난달로 돌아가지 않는다. */}
                  {selectedMonth !== businessMonth && (
                    <button
                      type="button"
                      onClick={() => setSelectedMonth(businessMonth)}
                      className="rounded-md border border-[#084734]/15 bg-gradient-to-b from-[#F2FAF6] to-[#E6F5ED] px-2.5 py-1 text-[11px] font-bold text-[#084734] shadow-2xs transition hover:bg-[#E2F4EB]"
                    >
                      이번 달로
                    </button>
                  )}
                </div>
              </div>

              {/* 확정 / 고확도 / 예정 3단 요약 카드 */}
              <div className="flex flex-wrap items-start gap-x-8 sm:gap-x-12 gap-y-4">
                {([
                  ["confirmed", revMonthConfirmed],
                  ["high-confidence", revMonthHighConfidence],
                  ["expected", revMonthPlanned],
                ] as const).map(([confidence, amount], idx) => (
                  <div key={confidence} className={idx > 0 ? "sm:border-l sm:border-[rgba(0,0,0,0.08)] sm:pl-8 sm:lg:pl-10" : ""}>
                    <p className={`text-[12.5px] font-semibold ${CONFIDENCE_TOKENS[confidence].textClass}`}>{CONFIDENCE_TOKENS[confidence].label}</p>
                    <p className={`mt-1.5 text-[24px] font-bold tracking-[-0.02em] tabular-nums ${amount < 0 ? "text-[#31302E]" : "text-[#111110]"}`}>{sheetRowsPending ? "–" : formatMoney(amount)}</p>
                    <p className="mt-0.5 text-[11px] text-[#615D59]">{formatMonthLabel(selectedMonth)} · 현재 필터 기준</p>
                  </div>
                ))}
              </div>
            </div>
          ) : lens === "cockpit" || lens === "board" || lens === "alerts" ? null : (
          <div className={`grid gap-3 ${showLedgerInputTiles ? "sm:grid-cols-2 xl:grid-cols-5" : "sm:grid-cols-3"}`}>
            <MetricTile
              label="목표"
              value={revenueTiles.goal.value}
              hint={revenueTiles.goal.hint}
              icon={<Target className="h-3.5 w-3.5" />}
            />
            <MetricTile
              label="확정 매출"
              value={revenueTiles.confirmed.value}
              hint={revenueTiles.confirmed.hint}
              tone={revenueTiles.confirmed.tone}
              icon={<CheckCircle2 className="h-3.5 w-3.5" />}
              chip={
                revPrevPeriodComparison && (
                  <span
                    className={`inline-flex items-center gap-1 text-[10.5px] font-bold ${
                      revPrevPeriodComparison.deltaPct >= 0 ? "text-[#084734]" : "text-[#B43E3E]"
                    }`}
                  >
                    {revPrevPeriodComparison.deltaPct >= 0 ? (
                      <ArrowUpRight className="h-3 w-3" />
                    ) : (
                      <ArrowDownRight className="h-3 w-3" />
                    )}
                    {/* % 자리수는 formatPercent SSOT(최대 1자리)로 통일 — REV 렌즈의 다른 달성률 표기와 동일 규칙. */}
                    {revPrevPeriodComparison.label} {revPrevPeriodComparison.deltaPct >= 0 ? "+" : ""}
                    {formatPercent(revPrevPeriodComparison.deltaPct)}
                  </span>
                )
              }
            />
            {showLedgerInputTiles && (
              // 장부 가감 = 같은 기간 · 범위의 (장부 포함 확정 − 시트만 확정)(D3). 서버 확정이 이미 장부를 담아 화면은 더하지 않는다(F-23).
              <MetricTile
              label="장부 가감"
              value={revenueTiles.ledgerDelta.value}
              hint={revenueTiles.ledgerDelta.hint}
              tone={revenueTiles.ledgerDelta.tone}
              icon={<Send className="h-3.5 w-3.5" />}
            />
            )}
            <MetricTile
              label="Gap"
              value={revenueTiles.gap.value}
              hint={revenueTiles.gap.hint}
              tone={revenueTiles.gap.tone}
              icon={revenueTiles.gap.reached ? <ArrowUpRight className="h-3.5 w-3.5" /> : <ArrowDownRight className="h-3.5 w-3.5" />}
            />
            {showLedgerInputTiles && (
            <MetricTile
              label="입력 큐"
              value={queueLoading && drafts.length === 0 ? "–" : formatMoney(draftTotal)}
              hint={queueLoading && drafts.length === 0 ? "불러오는 중" : `${openDrafts.length}건 ${queueMode === "server" ? "서버 큐" : "로컬 fallback"} 검토 대기`}
              tone="text-[#A8741A]"
              icon={<Pencil className="h-3.5 w-3.5" />}
            />
            )}
          </div>

          )}
          <div
            ref={lensPanelRef}
            id="sales-ledger-lens-panel"
            role="tabpanel"
            aria-labelledby={`sales-ledger-lens-${lens === "rev" ? "ledger" : lens}`}
            tabIndex={-1}
            className={sheetActive ? "relative flex min-h-0 flex-1 flex-col focus:outline-none" : "scroll-mt-24 space-y-5 focus:outline-none"}
          >
            {sheetActive && (
              <>
                {ledgerNotices.length > 0 ? (
                  <div role="status" className="mx-4 mb-1.5 shrink-0 space-y-1 rounded-lg border border-[#ECD29C] bg-[#FBF1E0] px-4 py-2 text-[12.5px] font-semibold text-[#7A520F]">
                    {ledgerNotices.map((notice) => <p key={notice}>⚠ {notice}</p>)}
                  </div>
                ) : null}
                <LedgerSheet
                  tabTitle={sheetTabTitle}
                  columns={sheetColumns}
                  views={sheetViews}
                  allViews={sheetAllViews}
                  totals={sheetTotals}
                  filters={sheetFilters}
                  onFiltersChange={setSheetFilters}
                  currentMonth={businessMonth}
                  // 이번 주 열(D-3)은 오늘(KST) 상태로 — 자정 · 주가 바뀌면 따라간다(F-11).
                  today={businessToday}
                  // 첫 불러오기(시트 행 · 초안 목록)가 끝나야 행 · 합계를 그린다(F-13) — 목표(요약 띠)는 기다리지 않는다.
                  loading={sheetRowsPending}
                  // 시트 행을 못 불러왔으면 장부 입력분만 — 표 위 한 줄 + [다시 시도](다시 읽기만, 동기화는 하지 않는다).
                  partialNotice={pipelinePartial ? SHEET_PARTIAL_NOTICE : null}
                  onRetry={() => {
                    clearBranchRequestCache()
                    setRefreshKey((value) => value + 1)
                  }}
                  emptyText={
                    scopedManager === UNMAPPED_BRANCH_MEMBER
                      ? "로그인 계정에 담당자가 연결돼 있지 않아 내 담당 행이 없습니다 — [전체 담당자]로 바꿔 보세요."
                      : sheetAllViews.length > 0
                        ? "걸린 필터에 맞는 행이 없습니다."
                        : ledgerRowFilterChips.length > 0
                          ? "검색·필터에 맞는 행이 없습니다."
                          : "이 범위에 이번 회계연도 매출이 없습니다."
                  }
                  onClearFilters={emptySheetCanClear ? clearLedgerFilters : undefined}
                  activeRowId={selectedRow?.id ?? null}
                  onOpenRow={openLedgerRow}
                  editor={matrixEditor}
                  // 대기 초안 + 응답을 기다리는 저장(F-19 · F-05) — 방금 친 금액이 응답 전에도 대기 스타일로, 그 주차 칸은 '저장 중…'.
                  pendingByCell={displayPendingByCell}
                  savingCells={cellSavingByRow}
                />
                {/* 변경 대기 줄 — 대기 중인 변경이 있을 때만 표 아래에 한 줄(표를 가리지 않는다). 오른쪽은 빠른 작업 버튼 자리라 비운다. */}
                <div className={`shrink-0 px-4 empty:hidden [&>*]:my-1.5${sidePanelCollapsed ? " sm:pr-52" : ""}`}>
                  <ApprovalBar
                    drafts={ledgerSimpleProps.pendingDrafts}
                    serverQueue={ledgerSimpleProps.serverQueue}
                    sheetWriteMode={sheetWrite.mode}
                    applyBusy={applyBusy}
                    onCheck={checkDrafts}
                    onApply={applyDrafts}
                    onShowAll={ledgerSimpleProps.onShowQueue}
                  />
                </div>
              </>
            )}

            {lens === "ledger" && !sheetActive && (
              <LedgerSimpleView
                {...ledgerSimpleProps}
                view={ledgerView === "managers" ? "managers" : "accounts"}
                chrome={ledgerFoldOpen}
              />
            )}

            {lens === "dsh" && (
              <div className="space-y-5">
                {/* DSH 렌즈 배치(시안 "매출시트 DSH 1a", 2026-10): 진도 개요(히어로 → 월별 막대·기간
                    카드 → 구성별·팀/멤버 달성) → 상세 표 접이식 묶음(수치 그리드·월별 페이스·
                    팀·멤버 수치·주간 스냅샷, 기본 접힘). 개요·수치 그리드·페이스는 dsh_breakdown
                    클라이언트 파생, 팀 쪽은 dsh_rows(같은 ?breakdown=1 opt-in)를 소비한다. */}
                <DshProgressOverview
                  breakdown={summary.data?.dsh_breakdown ?? []}
                  rows={summary.data?.dsh_rows ?? []}
                  loading={summary.loading && !summary.data}
                  dataSource={summary.data?.data_sources?.dsh ?? null}
                  // 히어로 "주" 원천 — deal_mix(week_actual)는 summary 팀 필터를 따르므로 team도
                  // 함께 넘겨 캡션이 스코프를 정직하게 표기하게 한다(M/Q/Y는 시트 기준).
                  dealMix={summary.data?.deal_mix ?? null}
                  team={team}
                  personalManager={scopedManager || undefined}
                  // 시트 고정 뒤 장부에서 나온 달의 DSH 실적(D4) — 표시(장부 표 · 고정 달 시트 비교)만 바뀐다. 없으면 지금과 같다.
                  ledger={summary.data?.dsh_ledger ?? null}
                />

                <DshDetailFolds
                  numericGrid={
                    <DshNumericGrid
                      breakdown={summary.data?.dsh_breakdown ?? []}
                      view={dshGridView}
                      onViewChange={setDshGridView}
                      loading={summary.loading && !summary.data}
                      ledger={summary.data?.dsh_ledger ?? null}
                    />
                  }
                  monthlyPace={
                    <DshMonthlyPace
                      breakdown={summary.data?.dsh_breakdown ?? []}
                      loading={summary.loading && !summary.data}
                      ledger={summary.data?.dsh_ledger ?? null}
                    />
                  }
                  teamGrid={
                    <DshTeamGrid
                      personalManager={scopedManager || undefined}
                      rows={summary.data?.dsh_rows ?? []}
                      loading={summary.loading && !summary.data}
                      ledger={summary.data?.dsh_ledger ?? null}
                    />
                  }
                  weeklySnapshot={
                    <WeeklyCloseSection
                      selectedMonth={selectedMonth}
                      captureWeeklySnapshot={captureWeeklySnapshot}
                      wcSnapshotting={wcSnapshotting}
                      wcNotice={wcNotice}
                      wcError={wcError}
                      wcRuns={wcRuns}
                      wcBase={wcBase}
                      setWcBase={setWcBase}
                      wcHead={wcHead}
                      setWcHead={setWcHead}
                      wcLoading={wcLoading}
                      wcDiff={wcDiff}
                    />
                  }
                  weeklyState={{ runs: wcRuns, base: wcBase, head: wcHead, diff: wcDiff, loading: wcLoading, error: wcError }}
                />
              </div>
            )}

            {lens === "rev" && (
              <section className="rounded-xl border border-[rgba(0,0,0,0.08)] bg-white shadow-xs overflow-hidden">
                {/* [Row 1] 타이틀, 정렬 드롭다운 & 방향, 도움말 가이드 호버 */}
                <div className="relative z-30 flex flex-wrap items-center justify-between gap-3.5 border-b border-[rgba(0,0,0,0.08)] px-5 py-3.5 bg-[#FAFAF8]/50">
                  <div className="flex items-center gap-2">
                    <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#084734]/15 bg-gradient-to-b from-[#F2FAF6] to-[#E6F5ED] text-[#084734] shadow-2xs">
                      <FileSpreadsheet className="h-4 w-4" />
                    </div>
                    <h2 className="text-[16px] font-bold text-[#111110] tracking-tight">주차 검수 <span className="text-[12px] font-semibold text-[#615D59]">REV 표</span></h2>
                  </div>

                  {/* 우측: 정렬 & 도움말 가이드 팝오버 */}
                  <div className="flex items-center gap-2.5">
                    {/* 정렬 드롭다운 & 방향 */}
                    <div className="inline-flex items-center gap-1 rounded-full bg-white border border-[rgba(0,0,0,0.08)] pl-2.5 pr-1 py-0.5 shadow-2xs">
                      <label htmlFor="rev-sort-key" className="sr-only">정렬 기준</label>
                      <select
                        id="rev-sort-key"
                        value={revSortKey}
                        onChange={(event) => onRevSort(event.target.value as RevSortKey)}
                        className="h-6 rounded-full border-0 bg-transparent pr-1 text-[11.5px] font-bold text-[#615D59] outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#084734]"
                      >
                        {(Object.keys(REV_SORT_LABELS) as RevSortKey[]).map((key) => (
                          <option key={key} value={key}>{REV_SORT_LABELS[key]}</option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => onRevSort(revSortKey)}
                        aria-label={`정렬 방향 전환 (현재 ${revSortDirection === "asc" ? "오름차순" : "내림차순"})`}
                        title="정렬 방향 전환"
                        className="flex h-5 w-5 items-center justify-center rounded-full text-[#615D59] transition hover:bg-[#F6F5F4] hover:text-[#111110] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#084734]"
                      >
                        {revSortDirection === "asc" ? (
                          <ArrowUpNarrowWide className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <ArrowDownNarrowWide className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                      </button>
                    </div>

                    {/* 도움말 호버 (도움말 st) */}
                    <MatrixHelpPopover />
                  </div>
                </div>

                {/* [Row 2] 사용자 작업 경로에 따른 통합 필터 바 (검색 / 상품군 / 담당자 / 지역 / 빠른 검수 토글 / 고급 / 초기화) */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[rgba(0,0,0,0.08)] px-5 py-3 bg-white">
                  {/* 좌측: 검색 -> 상품군 -> 담당자 -> 지역 -> 빠른 검수 토글 -> 고급필터 */}
                  <div className="flex flex-wrap items-center gap-2.5">
                    {/* 통합 검색창 & 토글 */}
                    <div className="relative flex items-center">
                      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#A39E98]" />
                      <input
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                        placeholder="고객·담당자·지역 검색"
                        className="h-9 w-44 sm:w-56 rounded-lg border border-[rgba(0,0,0,0.08)] bg-[#FAFAF8] pl-8 pr-7 text-[12px] font-semibold text-[#111110] placeholder:text-[#A39E98] outline-none transition focus:border-[#084734] focus:bg-white focus:ring-2 focus:ring-[#084734]/15 shadow-2xs"
                      />
                      {query && (
                        <button
                          type="button"
                          onClick={() => setQuery("")}
                          aria-label="검색어 지우기"
                          className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full p-0.5 text-[#A39E98] hover:bg-[#F6F5F4] hover:text-[#111110]"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>

                    <span aria-hidden className="h-5 w-px bg-[rgba(0,0,0,0.1)]" />

                    {/* 상품군 세그먼트 */}
                    <div className="inline-flex rounded-lg border border-[rgba(0,0,0,0.08)] bg-[#F6F5F4] p-0.5" aria-label="상품군 필터">
                      {REV_PRODUCT_FILTERS.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => setProductFilter(item.id)}
                          className={`rounded-md px-3 py-1.5 text-[12px] font-bold transition ${
                            productFilter === item.id
                              ? "bg-white text-[#111110] shadow-xs"
                              : "text-[#615D59] hover:text-[#111110]"
                          }`}
                        >
                          {item.label}
                        </button>
                      ))}
                    </div>

                    <span aria-hidden className="h-5 w-px bg-[rgba(0,0,0,0.1)]" />

                    {/* 담당자 MultiSelect */}
                    <MultiSelect
                      label="담당자"
                      options={managerOptions}
                      selected={managerFilter}
                      onChange={setManagerFilter}
                      placeholder="전체"
                      width="w-44"
                    />

                    {/* 지역 MultiSelect */}
                    <MultiSelect
                      label="지역"
                      options={regionOptions}
                      selected={regionFilter}
                      onChange={setRegionFilter}
                      placeholder="전체"
                      width="w-40"
                    />

                    <span aria-hidden className="h-5 w-px bg-[rgba(0,0,0,0.1)]" />

                    {/* 빠른 상태 검수 토글 뱃지들 */}
                    <div className="flex flex-wrap items-center gap-1.5" aria-label="검수 인박스">
                      {openDrafts.length > 0 && (
                        <button
                          type="button"
                          onClick={() => selectRailView("queue")}
                          title="체크 큐 열기 — 체크·적용 대기 초안"
                          className="inline-flex h-8 items-center gap-1 rounded-full border border-[#ECD29C] bg-[#FFFCF5] px-2.5 text-[11px] font-bold tabular-nums text-[#7A520F] transition hover:bg-[#FBF1E0]"
                        >
                          미적용 {openDrafts.length.toLocaleString("ko-KR")}
                        </button>
                      )}
                      {([
                        ["week-mismatch", "불일치", revInboxCounts.weekMismatch, "border-[#F2B8B8] bg-[#FCE9E9] text-[#B43E3E]"],
                        ["month-only", "월합계만", revInboxCounts.monthOnly, "border-[#ECD29C] bg-[#FBF1E0] text-[#7A520F]"],
                        ["open", "예정 남음", revInboxCounts.open, CONFIDENCE_TOKENS["high-confidence"].chipClass],
                      ] as Array<[RevForecastFilter, string, number, string]>).map(([id, label, count, tone]) => (
                        <button
                          key={id}
                          type="button"
                          onClick={() => setRevForecastFilter((current) => (current === id ? "all" : id))}
                          aria-pressed={revForecastFilter === id}
                          title={`${label} 행만 보기 (다시 누르면 해제)`}
                          className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-bold tabular-nums transition ${
                            revForecastFilter === id ? "ring-2 ring-[#084734]/25 shadow-xs" : ""
                          } ${count > 0 ? tone : "border-[rgba(0,0,0,0.08)] bg-white text-[#A39E98]"}`}
                        >
                          {label} {count.toLocaleString("ko-KR")}
                        </button>
                      ))}
                    </div>

                    {/* 고급 필터 버튼 */}
                    <button
                      type="button"
                      onClick={() => setAdvancedFiltersOpen((value) => !value)}
                      aria-expanded={advancedFiltersOpen}
                      className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-[12px] font-bold transition ${
                        advancedFiltersOpen || revStatusFilter !== "ALL" || revDealTypeFilter !== "ALL" || revOriginFilter !== "all" || revForecastFilter !== "all"
                          ? "border-[#084734]/20 bg-gradient-to-b from-[#F2FAF6] to-[#E6F5ED] text-[#084734] shadow-xs"
                          : "border-[rgba(0,0,0,0.08)] bg-white text-[#615D59] hover:bg-[#F6F5F4] hover:text-[#111110]"
                      }`}
                    >
                      <SlidersHorizontal className="h-3.5 w-3.5" />
                      고급
                    </button>
                  </div>

                  {/* 우측: 초기화 */}
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={resetRevFilters}
                      disabled={!revControlsDirty}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[rgba(0,0,0,0.08)] bg-white px-3 text-[12px] font-bold text-[#615D59] transition hover:bg-[#F6F5F4] hover:text-[#111110] disabled:cursor-not-allowed disabled:opacity-40"
                      aria-label="REV 검색, 필터, 정렬 초기화"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      초기화
                    </button>
                  </div>
                </div>

                {/* [고급 필터 옵션 패널] */}
                {advancedFiltersOpen && (
                  <div className="grid gap-3 border-b border-[rgba(0,0,0,0.08)] bg-[#FAFAF8] p-4 sm:grid-cols-2 xl:grid-cols-4">
                    <label className="block text-[11px] font-bold text-[#615D59]">
                      상태
                      <select
                        value={revStatusFilter}
                        onChange={(event) => setRevStatusFilter(event.target.value)}
                        className="mt-1 h-9 w-full rounded-md border border-[rgba(0,0,0,0.08)] bg-white px-2.5 text-[12px] font-semibold text-[#111110] outline-none"
                      >
                        <option value="ALL">상태 전체</option>
                        {revStatusOptions.map((value) => <option key={value} value={value}>{value}</option>)}
                      </select>
                    </label>
                    <label className="block text-[11px] font-bold text-[#615D59]">
                      유형
                      <select
                        value={revDealTypeFilter}
                        onChange={(event) => setRevDealTypeFilter(event.target.value)}
                        className="mt-1 h-9 w-full rounded-md border border-[rgba(0,0,0,0.08)] bg-white px-2.5 text-[12px] font-semibold text-[#111110] outline-none"
                      >
                        <option value="ALL">유형 전체</option>
                        {revDealTypeOptions.map((value) => <option key={value} value={value}>{value}</option>)}
                      </select>
                    </label>
                    <label className="block text-[11px] font-bold text-[#615D59]">
                      원천
                      <select
                        value={revOriginFilter}
                        onChange={(event) => setRevOriginFilter(event.target.value as RevOriginFilter)}
                        className="mt-1 h-9 w-full rounded-md border border-[rgba(0,0,0,0.08)] bg-white px-2.5 text-[12px] font-semibold text-[#111110] outline-none"
                      >
                        {REV_ORIGIN_FILTERS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                      </select>
                    </label>
                    <label className="block text-[11px] font-bold text-[#615D59]">
                      주차/확도
                      <select
                        value={revForecastFilter}
                        onChange={(event) => setRevForecastFilter(event.target.value as RevForecastFilter)}
                        className="mt-1 h-9 w-full rounded-md border border-[rgba(0,0,0,0.08)] bg-white px-2.5 text-[12px] font-semibold text-[#111110] outline-none"
                      >
                        {REV_FORECAST_FILTERS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                      </select>
                    </label>
                  </div>
                )}

                {/* [활성 필터 태그 바] (적용된 필터가 있을 때만 노출) */}
                {(query.trim() ||
                  managerFilter.size > 0 ||
                  regionFilter.size > 0 ||
                  productFilter !== "all" ||
                  revStatusFilter !== "ALL" ||
                  revDealTypeFilter !== "ALL" ||
                  revOriginFilter !== "all" ||
                  revForecastFilter !== "all" ||
                  h1Expanded) && (
                  <div className="flex flex-wrap items-center gap-1.5 border-b border-[rgba(0,0,0,0.08)] px-5 py-2 bg-[#FAFAF8]/40">
                    {query.trim() && <FilterTag label={`검색 ${query.trim()}`} onClear={() => setQuery("")} />}

                    {Array.from(managerFilter).map((name) => (
                      <FilterTag
                        key={`mgr-${name}`}
                        label={`담당자 ${branchManagerLabel(name)}`}
                        onClear={() => setManagerFilter((current) => {
                          const next = new Set(current)
                          next.delete(name)
                          return next
                        })}
                      />
                    ))}

                    {Array.from(regionFilter).map((name) => (
                      <FilterTag
                        key={`region-${name}`}
                        label={`지역 ${name}`}
                        onClear={() => setRegionFilter((current) => {
                          const next = new Set(current)
                          next.delete(name)
                          return next
                        })}
                      />
                    ))}

                    {productFilter !== "all" && (
                      <FilterTag label={`상품 ${productCategoryMeta(productFilter).label}`} onClear={() => setProductFilter("all")} />
                    )}
                    {revStatusFilter !== "ALL" && <FilterTag label={`상태 ${revStatusFilter}`} onClear={() => setRevStatusFilter("ALL")} />}
                    {revDealTypeFilter !== "ALL" && <FilterTag label={`유형 ${revDealTypeFilter}`} onClear={() => setRevDealTypeFilter("ALL")} />}
                    {revOriginFilter !== "all" && (
                      <FilterTag label={REV_ORIGIN_FILTERS.find((item) => item.id === revOriginFilter)?.label ?? "원천"} onClear={() => setRevOriginFilter("all")} />
                    )}
                    {revForecastFilter !== "all" && (
                      <FilterTag label={REV_FORECAST_FILTERS.find((item) => item.id === revForecastFilter)?.label ?? "검수"} onClear={() => setRevForecastFilter("all")} />
                    )}
                    {h1Expanded && (
                      <FilterTag label="4~9월 월별 펼침 (종합 접기)" onClear={() => setH1Expanded(false)} />
                    )}
                  </div>
                )}
            {pipeline.loading && !pipeline.data ? (
              <div className="p-4"><LoadingPanel label="REV 행을 불러오는 중" /></div>
            ) : pipelinePartial ? (
              // API 실패를 "필터 결과 없음" 빈 상태로 위장하지 않는다 — 원인 표기 + 제자리 재시도.
              <div className="p-6">
                <div className="mx-auto max-w-md rounded-lg border border-[#F2B8B8] bg-[#FCE9E9] p-4 text-center">
                  <p className="text-[13px] font-bold text-[#B43E3E]">REV 데이터를 불러오지 못했습니다</p>
                  <p className="mt-1 break-all text-[11px] leading-relaxed text-[#B43E3E] opacity-80">{pipeline.error}</p>
                  <button
                    type="button"
                    onClick={() => setRefreshKey((value) => value + 1)}
                    className="mt-3 rounded-md border border-[#B43E3E] bg-white px-3 py-1.5 text-[11px] font-bold text-[#B43E3E] transition hover:bg-[#FCE9E9]"
                  >
                    다시 불러오기
                  </button>
                </div>
              </div>
            ) : (
              <>
                {/* 로컬 큐 모드: 서버 저장 불가 상태를 매트릭스 근처에서 명시 — 입력이 쌓이는 막다른 길 방지 */}
                {queueMode === "local" && (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#ECD29C] bg-[#FBF1E0] px-4 py-2.5">
                    <p className="min-w-0 text-[11.5px] font-bold leading-relaxed text-[#7A520F]">
                      로컬 큐 모드 — 서버 입력 큐 연결이 끊겨, 지금 만드는 초안은 임시 저장이며 장부에 적용할 수 없습니다.
                      {queueError ? <span className="ml-1 font-semibold">({queueError})</span> : null}
                    </p>
                    <button
                      type="button"
                      onClick={() => void reloadDrafts()}
                      className="shrink-0 rounded-md border border-[#ECD29C] bg-white px-2.5 py-1 text-[11px] font-bold text-[#7A520F] transition hover:bg-[#FBF1E0]"
                    >
                      서버 재연결
                    </button>
                  </div>
                )}
                {/* 서버 모드인데 못 보낸 임시 초안은 화면 위 한 줄(다시 보내기)이 알린다 — 모든 보기에서 같은 자리(F-06). */}
                <RevAuxAnalysisSection
                  revAuxOpen={revAuxOpen}
                  setRevAuxOpen={setRevAuxOpen}
                  selectedMonth={selectedMonth}
                  revComparableGoal={revComparableGoal}
                  revGoalMutedByFilter={revGoalMutedByFilter}
                  revMonthTotal={revMonthTotal}
                  revMonthConfirmed={revMonthConfirmed}
                  revMonthPlanned={revMonthPlanned}
                  revMonthHighConfidence={revMonthHighConfidence}
                  revMonthCovered={revMonthCovered}
                  revMonthMonthlyOnly={revMonthMonthlyOnly}
                  revMonthRemaining={revMonthRemaining}
                  revMonthScale={revMonthScale}
                  revMonthOpen={revMonthOpen}
                  revPeakWeek={revPeakWeek}
                  revWeekProjection={revWeekProjection}
                  revMonthRowCount={revMonthRowCount}
                  revManagerTableRows={revManagerTableRows}
                  revManagerTotalCount={revManagersSorted.length}
                  revManagerSummaryExpanded={revManagerSummaryExpanded}
                  onToggleManagerSummaryExpanded={() => setRevManagerSummaryExpanded((value) => !value)}
                  onManagerRowClick={(manager) => setManagerFilter(new Set([manager]))}
                  revProductTableRows={revProductTableRows}
                  revManagerPeriodLabel={periodLabelShort}
                />

                <RevMobileList
                  filteredRows={filteredRows}
                  revControlsDirty={revControlsDirty}
                  resetRevFilters={resetRevFilters}
                  visibleGroups={visibleGroups}
                  expandedRevGroups={expandedRevGroups}
                  toggleRevGroup={toggleRevGroup}
                  revRowViews={revRowViews}
                  selectedRow={selectedRow}
                  loadDealDetail={loadDealDetail}
                  onQuickInput={openQuickInputForRow}
                />

                {/* 편집 바(§8.3 A안 대체) — 셀 팝오버가 이웃 셀·아래 행을 가리던 문제를 "셀 밖 상시 표면"으로
                    푼다. 스크롤 컨테이너 밖(위)에 두어 가로·세로 스크롤과 무관하게 항상 보이고, 매트릭스의
                    sticky z-서열(z-10/20/30/40)과도 겹치지 않는다. */}
                <RevMatrixEditBar
                  editing={matrixEditor.editing}
                  selected={matrixEditor.selected}
                  context={editBarContext}
                  buffer={matrixEditor.buffer}
                  confidence={editBarConfidence}
                  onPickConfidence={pickConfidenceFromEditBar}
                  disabled={!matrixEditor.editing && !matrixEditor.selected}
                />
                {/* 세로 스크롤을 이 컨테이너 안으로 한정해야 thead sticky top / tfoot sticky bottom이
                    실제로 붙는다 — 페이지 스크롤 + overflow-x-auto 조합에서는 세로 sticky가 무효였음.
                    onPaste: 선택 셀(포커스된 td)에서 버블된 Ctrl+V를 받아 TSV 벌크 프리뷰를 연다(SL-2). */}
                <div
                  className="relative hidden max-h-[calc(100vh-13rem)] min-h-[320px] overflow-auto md:block"
                  onPaste={handleMatrixPaste}
                >
                  <table role="grid" aria-label="REV 매출 매트릭스" className="w-max min-w-full border-collapse text-left text-[12px]">
                    <thead className="text-[10px] uppercase tracking-[0.06em] text-[#615D59]">
                      <tr role="row" className="h-auto border-b border-[#CBD5E1] bg-[#F8F8F7]">
                        <th
                          aria-sort={revSortAriaValue(revSortKey === "customer", revSortDirection)}
                          className="sticky left-0 top-0 z-40 border-r border-[#E5E7EB] bg-[#F8F8F7] px-3 py-2 text-left align-middle shadow-[4px_0_12px_-2px_rgba(0,0,0,0.06)]"
                          style={{ width: MATRIX_CUSTOMER_W, minWidth: MATRIX_CUSTOMER_W, maxWidth: MATRIX_CUSTOMER_W }}
                        >
                          <RevSortHeader label="고객/계정" sortKey="customer" activeKey={revSortKey} direction={revSortDirection} onSort={onRevSort} />
                        </th>
                        <th
                          className="sticky top-0 z-20 border-l border-[#EDECE8] border-r border-[#EDECE8] bg-[#F8F8F7] px-1 py-2 text-center align-middle font-bold text-[11px] text-[#4B5563]"
                          style={{ width: MATRIX_PRODUCT_W, minWidth: MATRIX_PRODUCT_W, maxWidth: MATRIX_PRODUCT_W }}
                        >
                          상품
                        </th>
                        {!h1Expanded && (
                          <th
                            key="h1-summary"
                            className="sticky top-0 z-20 border-l border-[#EDECE8] bg-[#F4F4F2] px-1 py-2 text-center align-middle"
                            style={{ width: MATRIX_MONTH_W, minWidth: MATRIX_MONTH_W, maxWidth: MATRIX_MONTH_W }}
                          >
                            <button
                              type="button"
                              onClick={() => setH1Expanded(true)}
                              title="4~9월(상반기) 월별 실적으로 펼치기 (클릭)"
                              className="inline-flex w-full items-center justify-center gap-1 rounded py-1 font-bold text-[#615D59] transition hover:bg-[#EBE9E5] hover:text-[#084734]"
                            >
                              <span className="text-[11px]">4~9월 종합</span>
                              <ChevronRight className="h-3 w-3 shrink-0 text-[#084734]" />
                            </button>
                          </th>
                        )}
                        {(h1Expanded ? revMatrixColumns : revMatrixColumns.filter((col) => !isH1Month(col.month))).map((column) => {
                          const isExpanded = expandedRevMonths.has(column.month)
                          const width = isExpanded ? MATRIX_WEEK_W * 5 + MATRIX_MONTH_W : MATRIX_MONTH_W
                          const isSelectedMonth = column.month === selectedMonth
                          const isPeriodColumn = periodHighlightMonths.has(column.month)
                          return (
                            <th
                              key={column.month}
                              colSpan={isExpanded ? 6 : 1}
                              className={`sticky top-0 z-20 border-l border-[#EDECE8] p-0 text-center align-middle transition-colors ${
                                isSelectedMonth
                                  ? isExpanded
                                    ? "bg-[#E6F7F0] border-t-2 border-t-[#084734]"
                                    : "bg-gradient-to-b from-[#F2FAF6] to-[#E8F6EF] border-t-2 border-t-[#084734]"
                                  : isExpanded
                                    ? "bg-[#F4F9F6]"
                                    : column.current
                                      ? "bg-[#F0FDF4]"
                                      : isPeriodColumn
                                        ? "bg-[#F2FAF6]/60"
                                        : "bg-[#F8F8F7] hover:bg-[#F0EFEB]"
                              }`}
                              style={{ width, minWidth: width }}
                            >
                              {isExpanded ? (
                                <div className="flex flex-col">
                                  {/* 상단: 월 타이틀 & 접기 버튼 */}
                                  <div className="flex items-center justify-between px-2.5 py-1.5 border-b border-[#084734]/15">
                                    <div className="flex items-center gap-1.5">
                                      <span className={`text-[11.5px] ${isSelectedMonth ? "font-extrabold text-[#084734]" : "font-bold text-[#084734]"}`}>
                                        {column.label}
                                      </span>
                                      {isSelectedMonth && (
                                        <span className="rounded-full bg-[#084734] px-1.5 py-0.2 text-[8px] font-extrabold text-white leading-tight">
                                          기준
                                        </span>
                                      )}
                                      <span className="rounded border border-[#084734]/15 bg-gradient-to-b from-[#F2FAF6] to-[#E6F5ED] px-1 py-0.2 text-[9px] font-bold text-[#084734] shadow-2xs">
                                        주차 상세
                                      </span>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => toggleRevMonth(column.month)}
                                      title={`${formatMonthLabel(column.month)} 주차 접기`}
                                      className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[9.5px] font-bold text-[#084734] bg-white border border-[#084734]/20 hover:bg-[#F2FAF6] transition shadow-xs"
                                    >
                                      <span>접기</span>
                                      <ChevronDown className="h-3 w-3 rotate-180 text-[#084734]" />
                                    </button>
                                  </div>
                                  {/* 하단: W1~W5 및 월계 서브헤더 (하단 셀과 정확히 1:1 수직 라인 매칭) */}
                                  <div
                                    className="grid gap-0 text-[10px] font-bold normal-case tracking-normal"
                                    style={{ gridTemplateColumns: `repeat(5, ${MATRIX_WEEK_W}px) ${MATRIX_MONTH_W}px` }}
                                  >
                                    {["W1", "W2", "W3", "W4", "W5"].map((week, idx) => {
                                      // 2월은 시트에 W4 까지만 있다(F-31) — 없는 W5 머리는 흐리게(칸은 비활성).
                                      const absentWeek = idx >= ledgerMonthWeekCount(column.month)
                                      return (
                                        <span
                                          key={week}
                                          title={absentWeek ? `${Number(column.month.slice(5, 7))}월은 시트에 W${ledgerMonthWeekCount(column.month)}까지만 있습니다` : undefined}
                                          className={`py-1 text-center ${absentWeek ? "text-[#C9C5C0]" : "text-[#4B5563]"} ${idx > 0 ? "border-l border-[#EDECE8]" : ""}`}
                                        >
                                          {week}
                                        </span>
                                      )
                                    })}
                                    <span className="border-l border-[#084734]/15 bg-gradient-to-b from-[#F2FAF6] to-[#E8F6EF] py-1 text-center font-bold text-[#084734]">
                                      월계
                                    </span>
                                  </div>
                                </div>
                              ) : (
                                <div className="flex h-full min-h-[46px] w-full flex-col items-center justify-center gap-1 px-1 py-1 font-bold">
                                  {/* 종합 접기 버튼은 화면 회계연도의 첫 달(4월) 열 머리에 — 회계연도가 바뀌어도 따라간다(F-27). */}
                                  {h1Expanded && column.month === matrixMonths[0] && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation()
                                        setH1Expanded(false)
                                      }}
                                      title="4~9월 종합 1열로 다시 접기"
                                      className="inline-flex items-center gap-1 rounded-full border border-[#ECD29C] bg-[#FFFCF5] px-2 py-0.5 text-[9.5px] font-bold text-[#7A520F] shadow-xs transition hover:bg-[#FBF1E0] hover:text-[#084734]"
                                    >
                                      <ChevronLeft className="h-2.5 w-2.5" />
                                      <span>종합 접기</span>
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => toggleRevMonth(column.month)}
                                    aria-expanded={false}
                                    title={`클릭: 주차(w1~w5) 펼치기 · ${formatMonthLabel(column.month)} 합계 ${formatMoney(column.total)}${
                                      isSelectedMonth ? " · 기준 월" : isPeriodColumn ? ` · 현재 선택 기간(${periodLabelShort})` : ""
                                    }`}
                                    className="group/btn flex items-center justify-center gap-1 font-bold transition"
                                  >
                                    <span className={`text-[11.5px] transition-colors ${
                                      isSelectedMonth
                                        ? "font-extrabold text-[#084734]"
                                        : column.current
                                          ? "font-bold text-[#166534]"
                                          : isPeriodColumn
                                            ? "font-bold text-[#084734]"
                                            : "font-bold text-[#374151] group-hover/btn:text-[#084734]"
                                    }`}>
                                      {column.label}
                                    </span>
                                    {isSelectedMonth && (
                                      <span className="rounded-full bg-[#084734] px-1 py-0.2 text-[8px] font-extrabold text-white leading-tight">
                                        기준
                                      </span>
                                    )}
                                    {column.current && !isSelectedMonth && (
                                      <span className="h-1.5 w-1.5 rounded-full bg-[#166534]" title="현재(당월)" />
                                    )}
                                    <span className={`inline-flex items-center text-[9px] ${
                                      isSelectedMonth ? "text-[#084734]" : "text-[#9CA3AF] group-hover/btn:text-[#084734]"
                                    }`}>
                                      <ChevronDown className="h-2.5 w-2.5" />
                                    </span>
                                  </button>
                                </div>
                              )}
                            </th>
                          )
                        })}
                        <th
                          aria-sort={revSortAriaValue(revSortKey === "annual", revSortDirection)}
                          className="sticky right-0 top-0 z-40 border-l border-[#E5E7EB] bg-[#F8F8F7] px-3 py-2 text-right align-middle shadow-[-4px_0_12px_-2px_rgba(0,0,0,0.06)]"
                          style={{ width: MATRIX_ANNUAL_W, minWidth: MATRIX_ANNUAL_W, maxWidth: MATRIX_ANNUAL_W }}
                        >
                          <RevSortHeader label="연간합계" sortKey="annual" activeKey={revSortKey} direction={revSortDirection} onSort={onRevSort} align="right" />
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredRows.length === 0 && (
                        <tr role="row">
                          <td colSpan={matrixColSpan} className="p-4">
                            <div className="rounded-lg border border-dashed border-[rgba(0,0,0,0.12)] bg-[#FAFAF8] p-6 text-center text-[12px] text-[#615D59]">
                              <p>조건에 맞는 REV 행이 없습니다 · 필터/검색을 초기화해 보세요</p>
                              {revControlsDirty && (
                                <button
                                  type="button"
                                  onClick={resetRevFilters}
                                  className="mt-2 inline-flex items-center gap-1.5 rounded-md border border-[rgba(0,0,0,0.08)] bg-white px-3 py-1.5 text-[12px] font-bold text-[#615D59] transition hover:bg-[#F6F5F4] hover:text-[#111110]"
                                >
                                  <RotateCcw className="h-3.5 w-3.5" />
                                  초기화
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      )}
                      {pendingNewRowDrafts.length > 0 && (
                        <tr role="row" className="border-t border-dashed border-[#ECD29C] bg-[#FFFCF5]">
                          <td colSpan={matrixColSpan} className="px-3 py-2">
                            <button
                              type="button"
                              onClick={() => selectRailView("queue")}
                              title="체크 큐 열기 — 신규 초안 검수"
                              className="flex w-full flex-wrap items-center gap-x-2 gap-y-1 text-left text-[11px] font-semibold text-[#7A520F]"
                            >
                              <span className="rounded-full border border-[#ECD29C] bg-[#FBF1E0] px-2 py-0.5 font-bold">
                                미적용 신규 초안 {pendingNewRowDrafts.length}건
                              </span>
                              {pendingNewRowDrafts.slice(0, 3).map((draft) => (
                                <span key={draft.id} className="max-w-[220px] truncate">
                                  {draft.customer || "고객명 미입력"} · {formatMonthLabel(draft.month)} · {formatMoney(draft.amount)}
                                </span>
                              ))}
                              {pendingNewRowDrafts.length > 3 && <span>외 {pendingNewRowDrafts.length - 3}건</span>}
                              <span className="inline-flex items-center gap-1 font-bold text-[#084734] sm:ml-auto">
                                체크 큐에서 검수
                                <ChevronRight className="h-3 w-3" />
                              </span>
                            </button>
                          </td>
                        </tr>
                      )}
                      {visibleGroups.map((group) => {
                        const grouped = group.rows.length > 1
                        const expanded = expandedRevGroups.has(group.key)
                        return (
                          <Fragment key={group.key}>
                            {grouped ? (
                              <RevMatrixGroupRow
                                group={group}
                                months={matrixMonths}
                                expandedMonths={expandedRevMonths}
                                expanded={expanded}
                                selected={selectedGroup?.key === group.key}
                                needsLink={false}
                                linkPopoverOpen={revLinkPopoverKey === group.key}
                                onLinkPopoverToggle={toggleRevLinkPopover}
                                onLinkPopoverClose={closeRevLinkPopover}
                                onSelect={selectRevGroup}
                                onToggle={toggleRevGroup}
                                density={matrixDensity}
                                periodMonths={periodHighlightMonths}
                                h1Expanded={h1Expanded}
                              />
                            ) : null}
                            {grouped
                              ? expanded &&
                                // 고객 펼침: 카테고리(HW/SW)별 합산 1행. ▸로 펼치면 그 카테고리 품목행(엑셀식 편집)이 나온다.
                                group.categories.map((category) => {
                                  const catRows = group.rows.filter((row) => rowProductCategory(row) === category)
                                  const products = Array.from(new Set(catRows.map((row) => row.productVersion).filter((value): value is string => Boolean(value))))
                                  const catExpanded = expandedRevCategories.has(`${group.key}::${category}`)
                                  const catEditable = catRows.some((row) => matrixMonths.some((month) => isMatrixCellEditable(row, month, editRowOverrideMonths.get(row.id))))
                                  return (
                                    <Fragment key={`cat-${group.key}-${category}`}>
                                      <RevMatrixCategoryRow
                                        category={category}
                                        customer={group.customer}
                                        products={products}
                                        monthlyByMonth={group.categoryMonthly[category] ?? {}}
                                        annual={group.categoryAnnual[category] ?? EMPTY_BUCKET}
                                        rows={catRows}
                                        months={matrixMonths}
                                        expandedMonths={expandedRevMonths}
                                        expanded={catExpanded}
                                        editable={catEditable}
                                        hardwareLinked={isHardwareLinked(group.customer)}
                                        onToggle={() => toggleRevCategory(group.key, category)}
                                        onOpen={() => selectRevGroup(group.key)}
                                        density={matrixDensity}
                                        periodMonths={periodHighlightMonths}
                                        h1Expanded={h1Expanded}
                                      />
                                      {catExpanded &&
                                        category !== "hardware" &&
                                        catRows.map((row) => {
                                          const view = revRowViews.get(row.id)
                                          if (!view) return null
                                          return (
                                            <RevMatrixDealRow
                                              key={row.id}
                                              view={view}
                                              grouped
                                              nested
                                              months={matrixMonths}
                                              expandedMonths={expandedRevMonths}
                                              active={selectedRow?.id === row.id}
                                              selectedMonth={selectedMonth}
                                              onOpen={loadDealDetail}
                                              {...matrixRowEditorProps(row.id)}
                                              pendingByCell={displayPendingByCell}
                                              savingCells={cellSavingByRow.get(row.id) ?? null}
                                              density={matrixDensity}
                                              periodMonths={periodHighlightMonths}
                                              h1Expanded={h1Expanded}
                                            />
                                          )
                                        })}
                                    </Fragment>
                                  )
                                })
                              : // 단일 품목 고객: 편집 가능한 딜행 그대로.
                                group.rows.map((row) => {
                                  const view = revRowViews.get(row.id)
                                  if (!view) return null
                                  return (
                                    <RevMatrixDealRow
                                      key={row.id}
                                      view={view}
                                      grouped={false}
                                      needsLink={false}
                                      linkPopoverOpen={revLinkPopoverKey === row.id}
                                      onLinkPopoverToggle={toggleRevLinkPopover}
                                      onLinkPopoverClose={closeRevLinkPopover}
                                      months={matrixMonths}
                                      expandedMonths={expandedRevMonths}
                                      active={selectedRow?.id === row.id}
                                      selectedMonth={selectedMonth}
                                      onOpen={loadDealDetail}
                                      {...matrixRowEditorProps(row.id)}
                                      // 대기 초안 + 응답을 기다리는 저장(F-19 · F-05) — 그 주차 칸은 '저장 중…'.
                                      pendingByCell={displayPendingByCell}
                                      savingCells={cellSavingByRow.get(row.id) ?? null}
                                      density={matrixDensity}
                                      periodMonths={periodHighlightMonths}
                                      h1Expanded={h1Expanded}
                                    />
                                  )
                                })}
                          </Fragment>
                        )
                      })}
                    </tbody>
                    {filteredRows.length > 0 && (
                      <RevMatrixFooter
                        columns={revMatrixColumns}
                        grand={revMatrixGrand}
                        months={matrixMonths}
                        expandedMonths={expandedRevMonths}
                        periodMonths={periodHighlightMonths}
                        h1Expanded={h1Expanded}
                      />
                    )}
                  </table>
                </div>
                <div className="flex flex-col gap-3 border-t border-[rgba(0,0,0,0.08)] px-5 py-3 text-[12px] text-[#615D59] sm:flex-row sm:items-center sm:justify-between bg-white">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-[#615D59]">
                      결과 <b className="text-[#111110]">{filteredRows.length.toLocaleString("ko-KR")}</b>행
                      {" "}· 고객 <b className="text-[#111110]">{revCustomerGroups.length.toLocaleString("ko-KR")}</b>곳
                      {" "}· {revRangeStart.toLocaleString("ko-KR")}-{revRangeEnd.toLocaleString("ko-KR")}곳 표시
                    </span>
                    {additiveAppliedDraftRows.length > 0 && (
                      <span className="inline-flex items-center rounded-full border border-[#084734]/15 bg-gradient-to-b from-[#F2FAF6] to-[#E6F5ED] px-2 py-0.5 text-[11px] font-bold text-[#084734] shadow-2xs">
                        DB 신규 반영 {additiveAppliedDraftRows.length.toLocaleString("ko-KR")}건
                      </span>
                    )}
                  </div>
                  {revTotalPages > 1 && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setRevPage((page) => Math.max(1, page - 1))}
                        disabled={clampedRevPage <= 1}
                        className="inline-flex h-8 items-center gap-1 rounded-md border border-[rgba(0,0,0,0.08)] bg-white px-2.5 font-bold text-[#615D59] transition hover:bg-[#F6F5F4] hover:text-[#111110] disabled:cursor-not-allowed disabled:opacity-40 shadow-xs"
                      >
                        <ChevronLeft className="h-3.5 w-3.5" />
                        이전
                      </button>
                      <span className="min-w-[64px] rounded-md border border-[rgba(0,0,0,0.08)] bg-white px-2 py-1 text-center font-bold text-[#111110] shadow-xs">
                        {clampedRevPage} / {revTotalPages}
                      </span>
                      <button
                        type="button"
                        onClick={() => setRevPage((page) => Math.min(revTotalPages, page + 1))}
                        disabled={clampedRevPage >= revTotalPages}
                        className="inline-flex h-8 items-center gap-1 rounded-md border border-[rgba(0,0,0,0.08)] bg-white px-2.5 font-bold text-[#615D59] transition hover:bg-[#F6F5F4] hover:text-[#111110] disabled:cursor-not-allowed disabled:opacity-40 shadow-xs"
                      >
                        다음
                        <ChevronRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              </>
            )}
              </section>
            )}

            {/* 보드(2026-12-04, Cockpit2 시안) — 보기 전용 진행 상황. REV와 같은 filteredRows 모집단(검색·담당자·지역·
                상품 필터 반영)을 주차 칸으로 재배열한다. 카드를 누르면 읽기 전용 흐름 팝오버만 열린다 — 편집기 · 입력 레일 ·
                초안 만들기 경로는 없다("보드는 수정 안 됨"). 고치는 일은 "콕핏에서 처리 →"로 콕핏에 넘긴다. */}
            {lens === "board" && (
              <ForecastBoard
                rows={filteredRows}
                selectedMonth={selectedMonth}
                today={businessToday}
                goal={revComparableGoal}
                scopeLabel={boardScopeLabel}
                goalNote={revGoalComparable
                  ? "승인 DSH 목표 · 시트+적용 장부 기준. 미적용 초안은 제외합니다."
                  : "검색·담당자 등 필터 중에는 팀 목표와 모집단이 달라 목표 비교를 생략합니다."}
                showOwners={managerFilter.size !== 1}
                queueCount={openDrafts.filter(draftInLedgerScope).length}
                carriedKeys={boardCarriedKeys}
                history={dealMonthHistory}
                revSheetBaseUrl={revSheetBaseUrl}
                onOpenCockpit={openCockpitForDeal}
                selectedRowId={selectedRow?.id ?? null}
                loading={sheetRowsPending}
              />
            )}

            {/* 콕핏(2026-12-04, Cockpit1 시안) — 이번 주 확인 · 다른 달 고치기 · 내 기록 + 오른쪽 요약. 확정 · 다음 주로는 기존 칸
                저장(onCommitCell → 체크 큐 초안), 금액 고치기 · 새 딜은 기존 콕핏 편집기(CockpitEditor → saveDraft)를 그대로 쓴다 —
                편집기는 줄 바로 아래에 열린다. 콕핏에서는 우측 플로팅 레일·FAB를 렌더하지 않는다(체크 큐만 예외). */}
            {lens === "cockpit" && (
              <CockpitWorkspace
                today={businessToday}
                rows={filteredRows}
                monthOptions={monthOptions}
                weekTodo={cockpitWeekTodo}
                logItems={cockpitLogItems}
                openDraftCount={openDrafts.length}
                revSheetBaseUrl={revSheetBaseUrl}
                aside={{
                  monthLabel: formatMonthLabel(selectedMonth),
                  goal: revComparableGoal,
                  goalNote: revGoalMutedByFilter ? "필터 중에는 목표와 모집단이 달라 목표 비교를 생략합니다." : null,
                  confirmed: revMonthConfirmed,
                  high: revMonthHighConfidence,
                  expected: revMonthPlanned,
                  total: revMonthTotal,
                  loading: sheetRowsPending,
                }}
                editor={
                  <CockpitEditor
                    editingDraft={editingDraft}
                    dealContext={
                      selectedRow
                        ? {
                            status: selectedRow.status,
                            dealType: selectedRow.dealType,
                            region: selectedRow.region,
                            productVersion: selectedRow.productVersion,
                            firstPayment: selectedRow.firstPayment,
                            contractTarget: selectedRow.contractTarget,
                          }
                        : null
                    }
                    draftForm={draftForm}
                    setDraftForm={setDraftForm}
                    monthOptions={monthOptions}
                    managerOptions={managerOptions}
                    draftFormInvalid={draftFormInvalid}
                    draftSaving={draftSaving}
                    canCreateEditDraft={canCreateEditDraft}
                    targetCellLocked={targetCellLocked}
                    lockedWeeks={weeklyLockMask}
                    currentMonthAmount={selectedRowMonthTotal}
                    saveEditedDraft={cockpitSaveEditedDraft}
                    cancelDraftEdit={cancelDraftEdit}
                    saveDraft={cockpitSaveDraft}
                    onSwitchToRev={() => selectLens("rev")}
                  />
                }
                lastSave={cockpitLastSave}
                focus={cockpitFocus}
                onOpenEditor={(row, month) => {
                  setEditingDraftId(null)
                  onSelectCockpitDeal(row, month)
                }}
                onNewDeal={() => {
                  setEditingDraftId(null)
                  setSelectedRow(null)
                  setDraftForm(defaultDraftForm)
                }}
                onConfirm={cockpitConfirm}
                onDefer={cockpitDefer}
                onUndo={cockpitUndo}
                directSave={directSave}
                onOpenQueue={() => selectRailView("queue")}
                onShowInLedger={(customer, month) => {
                  setQuery(customer)
                  setSelectedMonth(month)
                  selectLens("ledger")
                }}
                onOpenBoard={() => selectLens("board")}
                narrow={!sidePanelCollapsed && railView === "queue"}
              />
            )}
            {/* 알림(2026-12-05) — 보기 전용. 고치는 일은 시트(행 딥링크)와 콕핏("콕핏에서 처리 →" — 보드와 같은 openCockpitForDeal)이다. */}
            {lens === "alerts" && (
              <AlertsPanel
                visibility={alertVisibility}
                rowsLoading={sheetRowsPending}
                weekItems={weekConfirmAlerts}
                crm={{
                  items: crmDiffAlerts,
                  monthTotals: alertsFetched.data?.crm.monthTotals ?? [],
                  baseAt: alertsFetched.data?.crm.baseAt ?? null,
                  loading: alertsFetched.loading && !alertsFetched.data,
                  error: alertsFetched.data?.crm.error ?? (alertsFetched.error ? `요청 실패 — ${alertsFetched.error}` : null),
                  warnings: alertsFetched.data?.crm.warnings ?? [],
                }}
                readAt={alertsFetched.data?.readAt ?? null}
                managerCounts={alertManagerSummary}
                selectedManager={scopedManager && scopedManager !== UNMAPPED_BRANCH_MEMBER ? scopedManager : null}
                onSelectManager={(manager) => { setTeam("ALL"); setManagerFilter(new Set([manager])) }}
                onShowAll={managerFilter.size > 0 ? () => setManagerFilter(new Set()) : null}
                revSheetBaseUrl={revSheetBaseUrl}
                onOpenCockpit={(rowId, month) => {
                  const row = rowById.get(rowId)
                  if (row) openCockpitForDeal(row, month)
                }}
              />
            )}
            {/* KPI 렌즈는 KR Team 파이프라인 탭으로 흡수됐다(2026-07-16 역할 재배분) — LENSES에서
                제거됐고 ?lens=kpi는 마운트 시 /admin/branch?tab=pipeline로 리다이렉트된다. */}
          </div>
        </section>

        {pastePlan && (
          <RevMatrixPasteDialog
            plan={pastePlan}
            confidence={pasteConfidence}
            onPickConfidence={pickPasteConfidence}
            onCancel={() => setPastePlan(null)}
            onConfirm={confirmMatrixPaste}
          />
        )}

        {matrixToasts.length > 0 && (
          <div className="fixed bottom-20 left-1/2 z-50 flex w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 flex-col gap-2">
            {matrixToasts.map((toast) => {
              // 지역 변수로 좁혀서 아래 action.onClick/label 접근에 non-null 단언 없이 타입이 좁혀지게 한다.
              const action = toast.action
              const actionPending = pendingToastActionId === toast.id
              return (
                <div
                  key={toast.id}
                  role="alert"
                  className={`flex items-start gap-2 rounded-lg border px-4 py-2.5 text-[12px] font-bold shadow-[0_18px_48px_rgba(17,17,16,0.18)] ${
                    toast.kind === "error"
                      ? "border-[#F2B8B8] bg-[#FCE9E9] text-[#B43E3E]"
                      : "border-[#ECD29C] bg-[#FBF1E0] text-[#7A520F]"
                  }`}
                >
                  <span className="pt-0.5">{toast.text}</span>
                  {toast.link && (
                    <a
                      href={toast.link.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex h-6 shrink-0 items-center justify-center gap-1 rounded px-2 underline underline-offset-2 opacity-80 transition hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-current"
                    >
                      <ExternalLink aria-hidden className="h-3 w-3" />
                      {toast.link.label}
                    </a>
                  )}
                  {action && (
                    <button
                      type="button"
                      disabled={actionPending}
                      onClick={async () => {
                        // 더블클릭 방지: 이미 처리 중인 토스트면 재실행하지 않는다(disabled 로컬 상태).
                        if (pendingToastActionId === toast.id) return
                        setPendingToastActionId(toast.id)
                        try {
                          await action.onClick()
                        } finally {
                          setPendingToastActionId(null)
                        }
                        dismissMatrixToast(toast.id)
                      }}
                      className="flex h-6 shrink-0 items-center justify-center rounded px-2 opacity-70 transition hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-current disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      {action.label}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => dismissMatrixToast(toast.id)}
                    aria-label="알림 닫기"
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded opacity-70 transition hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-current"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )
            })}
          </div>
        )}

        {/* 보드는 보기 전용이라 빠른 작업(상세 · 입력) 버튼을 두지 않는다 — 체크 큐는 콕핏 · 장부에서 연다. */}
        {sidePanelCollapsed && lens !== "cockpit" && lens !== "board" && lens !== "alerts" && (
          <button
            type="button"
            onClick={() => setSidePanelCollapsed(false)}
            className="fixed bottom-4 right-4 z-40 inline-flex max-w-[calc(100vw-2rem)] items-center gap-3 rounded-full border border-[rgba(0,0,0,0.08)] bg-[#111110] px-4 py-3 text-left text-white shadow-[0_18px_48px_rgba(17,17,16,0.24)] transition hover:bg-[#084734] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#084734] sm:bottom-5 sm:right-5"
            aria-label="빠른 작업 패널 열기"
            title="빠른 작업 패널 열기"
          >
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/12">
              <CurrentRailIcon className="h-4 w-4" />
            </span>
            <span className="min-w-0">
              <span className="block text-[10px] font-bold text-white/60">빠른 작업</span>
              <span className="block truncate text-[12px] font-bold">{currentRailView.label}</span>
            </span>
            {openDrafts.length > 0 && (
              <span className="flex h-6 min-w-6 items-center justify-center rounded-full bg-[#FBF1E0] px-1.5 text-[10px] font-bold text-[#7A520F]">
                {openDrafts.length}
              </span>
            )}
          </button>
        )}

        </div>
        {/* M3: 콕핏은 플로팅 레일·FAB를 숨기지만, 헤더 "체크 큐" 버튼으로 연 큐(railView==="queue")만
            예외로 이 패널을 허용한다 — 큐 진입은 헤더 버튼으로 일원화하고 FAB(위)는 계속 콕핏에서 숨긴다. */}
        {/* 큐 보기는 레일을 flex 열로 둔다 — 레일 높이 안에서 큐 패널이 줄고 큐 목록 혼자 스크롤한다(머리 · 상태 탭 ·
            일괄 띠는 고정, DraftQueue 주석). 상세 · 입력 보기는 예전처럼 레일 전체가 스크롤한다. */}
        {/* 보드는 보기 전용 — 상세 · 입력 · 체크 큐 레일을 모두 두지 않는다(큐의 적용 · 수정도 편집이다). */}
        {!sidePanelCollapsed && lens !== "board" && lens !== "alerts" && (lens !== "cockpit" || railView === "queue") && (
        <aside className={`${railView === "queue" ? "flex flex-col " : ""}fixed inset-x-3 bottom-3 top-auto z-50 max-h-[86dvh] overflow-y-auto rounded-xl border border-[rgba(0,0,0,0.08)] bg-[#FAFAF8] p-2 shadow-[0_24px_70px_rgba(17,17,16,0.22)] sm:inset-x-auto sm:bottom-4 sm:right-4 sm:top-4 sm:w-[min(440px,calc(100vw-2rem))] sm:max-h-[calc(100dvh-2rem)] xl:sticky xl:inset-auto xl:z-10 xl:col-start-2 xl:row-start-1 xl:w-full ${sheetActive ? "xl:top-0 xl:max-h-full xl:self-stretch" : "xl:top-6 xl:max-h-[calc(100dvh-3rem)]"} xl:rounded-none xl:border-0 xl:border-l xl:bg-white xl:p-2.5 xl:shadow-none`} aria-label="선택 매출 작업면">
          <>
          <div className="rounded-lg border border-[rgba(0,0,0,0.08)] bg-white p-1.5">
            <div className="mb-1.5 flex items-center justify-between gap-2 px-1">
              <span className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#A39E98]">빠른 작업</span>
              <button
                type="button"
                onClick={() => setSidePanelCollapsed(true)}
                className="flex h-6 w-6 items-center justify-center rounded-md text-[#A39E98] transition hover:bg-[#F6F5F4] hover:text-[#111110] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#084734]"
                aria-label="빠른 작업 패널 닫기"
                title="빠른 작업 패널 닫기"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="flex items-center gap-0.5 rounded-lg bg-[#F6F5F4] p-[3px]" role="tablist" aria-label="빠른 작업 보기 전환">
              {railViewItems.map((item, index) => {
                const Icon = item.icon
                const active = railView === item.id
                const showQueueBadge = item.id === "queue" && openDrafts.length > 0
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    id={`ledger-rail-tab-${item.id}`}
                    aria-controls={`ledger-rail-panel-${item.id}`}
                    aria-selected={active}
                    tabIndex={active ? 0 : -1}
                    ref={(node) => { railTabRefs.current[index] = node }}
                    onClick={() => selectRailView(item.id)}
                    onKeyDown={(event) => handleRovingTabKeyDown(event, index, railViewItems, railTabRefs, (nextItem) => selectRailView(nextItem.id))}
                    title={item.description}
                    className={`relative flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-[11.5px] font-bold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#084734] ${
                      active ? "bg-white text-[#111110] shadow-[0_1px_2px_rgba(0,0,0,0.08)]" : "text-[#615D59] hover:text-[#111110]"
                    }`}
                  >
                    <Icon className={`h-3.5 w-3.5 shrink-0 ${active ? "text-[#084734]" : ""}`} />
                    <span className="truncate">{item.shortLabel}</span>
                    {showQueueBadge && (
                      <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-[#FBF1E0] px-1 text-[9px] font-bold text-[#7A520F]">
                        {openDrafts.length}
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
          </div>

          {railView === "detail" && (
          <section
            id="ledger-rail-panel-detail"
            role="tabpanel"
            aria-labelledby="ledger-rail-tab-detail"
            className="rounded-lg border border-[rgba(0,0,0,0.08)] bg-white"
          >
            <div className="border-b border-[rgba(0,0,0,0.08)] px-4 py-3">
              <p className="text-[13px] font-bold text-[#111110]">행 상세</p>
              <p className="mt-1 text-[11px] text-[#615D59]">REV 행 선택 시 월별 금액과 수정 초안 입력</p>
            </div>
            <div className="p-4">
              {selectedGroup && !selectedRow ? (
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <p className="min-w-0 truncate text-[15px] font-bold tracking-[-0.01em] text-[#111110]">{selectedGroup.customer}</p>
                    <span className="shrink-0 rounded-full border border-[#084734]/15 bg-gradient-to-b from-[#F2FAF6] to-[#E6F5ED] px-2 py-0.5 text-[10.5px] font-bold text-[#084734] shadow-2xs">
                      {selectedGroup.rows.length}건 통합
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] font-semibold text-[#615D59]">
                    {[selectedGroup.managers.join(", "), selectedGroup.teams.join("·"), selectedGroup.regions.join("·")]
                      .filter(Boolean)
                      .join(" · ") || "-"}
                  </p>
                  {(isNeedsLink(selectedGroup.customer) || crmLinkedFor(selectedGroup.customer)) && (
                    <p className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      {isNeedsLink(selectedGroup.customer) && <NeedsLinkBadge customer={selectedGroup.customer} />}
                      <CrmLinkedBadge customer={selectedGroup.customer} link={crmLinkedFor(selectedGroup.customer)} />
                    </p>
                  )}
                  <div className="mt-3 rounded-lg border border-[rgba(0,0,0,0.08)] bg-[#FAFAF8] p-3">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <p className="text-[11.5px] font-bold text-[#111110]">HW+SW 합산 · {formatMonthLabel(selectedMonth)}</p>
                      <span className="text-[10px] font-bold text-[#615D59]">선택 월</span>
                    </div>
                    <div className="space-y-1.5">
                      {selectedGroup.categories.map((category) => (
                        <div key={category} className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="flex min-w-0 items-center gap-1.5">
                            <ProductCategoryPill category={category} compact />
                            {category === "hardware" && isHardwareLinked(selectedGroup.customer) && (
                              <Link
                                href={`/admin/hardware?customer=${encodeURIComponent(selectedGroup.customer)}`}
                                title={`${selectedGroup.customer} 하드웨어 거래이력 열기`}
                                className="shrink-0 text-[10px] font-bold text-[#7A520F] underline-offset-2 transition hover:text-[#A8741A] hover:underline"
                              >
                                하드웨어 ↗
                              </Link>
                            )}
                          </span>
                          <span className="font-bold tabular-nums text-[#111110]">{formatMoney(selectedGroup.categoryTotals[category])}</span>
                        </div>
                      ))}
                      <div className="flex items-center justify-between gap-2 border-t border-[rgba(0,0,0,0.08)] pt-1.5 text-[11.5px]">
                        <span className="font-bold text-[#615D59]">월 합계</span>
                        <span className="font-bold tabular-nums text-[#111110]">{formatMoney(selectedGroup.monthTotal)}</span>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="font-semibold text-[#615D59]">확정</span>
                        <span className={`font-bold tabular-nums ${CONFIDENCE_TOKENS.confirmed.textClass}`}>{formatMoney(selectedGroup.monthConfirmed)}</span>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="font-semibold text-[#615D59]">실적 합계</span>
                        <span className="font-bold tabular-nums text-[#111110]">{formatMoney(selectedGroup.revenueTotal)}</span>
                      </div>
                    </div>
                  </div>
                  <div className="mt-3 rounded-lg border border-[rgba(0,0,0,0.08)] bg-[#FAFAF8] p-3">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <p className="text-[11.5px] font-bold text-[#111110]">주차 합산</p>
                      {selectedGroup.mismatchCount > 0 && (
                        <span className="inline-flex items-center gap-0.5 rounded-full bg-[#FCE9E9] px-1.5 py-0.5 text-[10px] font-bold text-[#B43E3E]">
                          <AlertTriangle className="h-2.5 w-2.5" />
                          불일치 {selectedGroup.mismatchCount}행 <span className="font-semibold text-[#A39E98]">(12개월 기준)</span>
                        </span>
                      )}
                    </div>
                    <div className="mb-1 grid grid-cols-5 gap-1 text-right text-[9.5px] font-bold text-[#A39E98]">
                      {["W1", "W2", "W3", "W4", "W5"].map((week) => (
                        <span key={week}>{week}</span>
                      ))}
                    </div>
                    <WeekNumbersCell
                      weeks={selectedGroup.weeks}
                      inferred={!selectedGroup.hasExplicitWeeks}
                      monthOnlyAmount={selectedGroup.monthOnlyAmount}
                    />
                    {selectedGroup.monthOnlyAmount > 0 && selectedGroup.weeks.some((value) => value > 0) && (
                      <p className="mt-1 text-right text-[9.5px] font-semibold text-[#7A520F]">+월합계만 {formatWeekAmount(selectedGroup.monthOnlyAmount)}</p>
                    )}
                  </div>
                  <div className="mt-3 rounded-lg border border-[rgba(0,0,0,0.08)] bg-white">
                    <p className="border-b border-[rgba(0,0,0,0.08)] px-3 py-2 text-[11.5px] font-bold text-[#111110]">구성 행 {selectedGroup.rows.length}건</p>
                    <div className="max-h-[260px] overflow-y-auto">
                      {selectedGroup.rows.map((row) => (
                        <button
                          key={row.id}
                          type="button"
                          onClick={() => void loadDealDetail(row)}
                          className="flex w-full items-center justify-between gap-2 border-t border-[#F0F0EC] px-3 py-2 text-left transition first:border-t-0 hover:bg-[#FAFAF8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#084734]/30"
                        >
                          <span className="flex min-w-0 items-center gap-1.5">
                            <ProductCategoryPill category={rowProductCategory(row)} compact />
                            <span className="min-w-0 truncate text-[11px] font-semibold text-[#615D59]">
                              {row.productVersion || row.dealType || row.status || "-"}
                            </span>
                          </span>
                          <span className="flex shrink-0 items-center gap-1.5">
                            <span className="text-[11.5px] font-bold tabular-nums text-[#111110]">
                              {formatMoney(rowMonthAmount(row, selectedMonth) || row.revenue)}
                            </span>
                            <ChevronRight className="h-3 w-3 text-[#A39E98]" />
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              ) : !selectedRow ? (
                <div className="rounded-lg border border-dashed border-[rgba(0,0,0,0.12)] bg-[#FAFAF8] p-4 text-[12px] leading-relaxed text-[#615D59]">
                  왼쪽 REV 행을 선택하면 상세 데이터, 월별 금액, 담당자 KPI와 수정 입력 폼이 열립니다. 고객 묶음 헤더를 누르면 HW+SW 통합 요약이 열립니다.
                </div>
              ) : detailLoading ? (
                <LoadingPanel label="행 상세를 불러오는 중" />
              ) : (
                <div>
                  {/* 딜 원천 조회 실패가 패널 전체를 막지 않는다 — 아래 상세는 전부
                      detail ?? selectedRow 폴백이라 행 기반 월 분해·주차 바·빠른 액션이 그대로
                      동작한다. 경고 스트립만 얹어 사이드탭 데드엔드(과거 raw not_found 전면
                      ErrorPanel)를 해소한다. */}
                  {detailError && (
                    <div
                      role="alert"
                      className="mb-3 rounded-lg border border-[#ECD29C] bg-[#FBF1E0] px-3 py-2 text-[11px] font-semibold leading-relaxed text-[#7A520F]"
                    >
                      {detailError} 아래 정보는 화면 행 데이터 기준으로 표시합니다.
                    </div>
                  )}
                  <div className="flex items-start justify-between gap-3">
                    <p className="min-w-0 text-[15px] font-bold tracking-[-0.01em] text-[#111110]">
                      {detail?.customer_name ?? selectedRow.customer}
                    </p>
                    <span className="flex shrink-0 flex-col items-end gap-1">
                      <ProductCategoryPill category={selectedProductCategory} />
                      {selectedProductCategory === "hardware" && isHardwareLinked(detail?.customer_name ?? selectedRow.customer) && (
                        <Link
                          href={`/admin/hardware?customer=${encodeURIComponent(detail?.customer_name ?? selectedRow.customer)}`}
                          title={`${detail?.customer_name ?? selectedRow.customer} 하드웨어 거래이력 열기`}
                          className="text-[10px] font-bold text-[#7A520F] underline-offset-2 transition hover:text-[#A8741A] hover:underline"
                        >
                          하드웨어 ↗
                        </Link>
                      )}
                      {/* P0-2: 연결 확정 고객만 CRM 진입 — '하드웨어 ↗'와 같은 톤/크기(inline). */}
                      <CrmLinkedBadge
                        customer={detail?.customer_name ?? selectedRow.customer}
                        link={crmLinkedFor(detail?.customer_name ?? selectedRow.customer)}
                        variant="inline"
                      />
                    </span>
                  </div>
                  {/* 계보(1열 다이어트로 매트릭스 ⓘ 배지에서 이동) — 시트 N행·원천 라벨을 뮤트 라인으로.
                      sheetRow 없는 행(장부 신규 등)은 생략한다. */}
                  {selectedRow.sheetRow != null && (
                    <p className="mt-1 flex flex-wrap items-center gap-x-2 text-[10px] font-semibold text-[#A39E98]">
                      <span>{`시트 '${sheetTabTitle}' ${selectedRow.sheetRow}행 · 원천 ${revRowSourceLabel}`}</span>
                      {sheetHrefForRow(selectedRow.id) ? (
                        <a
                          href={sheetHrefForRow(selectedRow.id) ?? undefined}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-0.5 text-[#084734] underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#084734]"
                        >
                          <ExternalLink aria-hidden className="h-3 w-3" />
                          {DIRECT_OPEN_IN_SHEET_LABEL}
                        </a>
                      ) : null}
                    </p>
                  )}
                  {/* 바로 저장(T-D1) — 시트 행의 속성 칸을 여기서 고친다(펼치기 전에는 한 줄). */}
                  {directSave && selectedRow.ledgerOrigin === "sheet" && selectedRow.sheetRow != null && (
                    <DirectAttributeEditor
                      key={selectedRow.id}
                      initial={selectedRowAttributes}
                      lockedReason={directMonthLock(selectedRow, businessMonth) === "other-manager" ? DIRECT_LOCK_MESSAGES["other-manager"] : null}
                      sheetHref={sheetHrefForRow(selectedRow.id)}
                      onSave={saveSelectedRowAttributes}
                    />
                  )}
                  {selectedRow.ledgerOrigin === "draft" && (
                    <div className="mt-3 rounded-lg border border-[#ECD29C] bg-[#FBF1E0] p-3 text-[11.5px] leading-relaxed text-[#7A520F]">
                      {selectedRow.draftKind === "edit-row"
                        ? "수정 적용 엔트리입니다. replacement/delta 계약이 확정되기 전까지 확정 매출 합계에는 더하지 않습니다."
                        : "DB 장부 신규 입력입니다. 시트 원천 갱신 전까지 이 화면에서 별도 합산해 확인합니다."}
                    </div>
                  )}
                  {selectedCustomerProductSummary.length > 0 && (
                    <div className="mt-3 rounded-lg border border-[rgba(0,0,0,0.08)] bg-[#FAFAF8] p-3">
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <p className="text-[11.5px] font-bold text-[#111110]">고객별 SW/HW 추정</p>
                        <span className="text-[10px] font-bold text-[#615D59]">현재 선택 월</span>
                      </div>
                      <div className="space-y-2">
                        {selectedCustomerProductSummary.map((item) => (
                          <div key={item.category} className="flex items-center justify-between gap-2 text-[11px]">
                            <ProductCategoryPill category={item.category} compact />
                            <span className="font-bold tabular-nums text-[#111110]">{formatMoney(item.total)}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  <div className="mt-3 rounded-lg border border-[rgba(0,0,0,0.08)] bg-[#FAFAF8] p-3">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <p className="flex items-center gap-1.5 text-[12px] font-bold text-[#111110]">
                        <CalendarDays className="h-3.5 w-3.5 text-[#084734]" />
                        {formatMonthLabel(draftForm.month || selectedMonth)} 분해
                      </p>
                      <span className="text-[10.5px] font-bold text-[#615D59]">선택 월</span>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      {[
                        ["합계", selectedRowMonthBucket.total, "text-[#111110]"],
                        [CONFIDENCE_TOKENS.confirmed.label, selectedRowMonthBucket.confirmed, CONFIDENCE_TOKENS.confirmed.textClass],
                        [CONFIDENCE_TOKENS["high-confidence"].label, selectedRowMonthBucket.high, CONFIDENCE_TOKENS["high-confidence"].textClass],
                        [CONFIDENCE_TOKENS.expected.label, selectedRowMonthBucket.open, CONFIDENCE_TOKENS.expected.textClass],
                      ].map(([label, value, tone]) => (
                        <div key={String(label)} className="rounded-md bg-white px-2.5 py-2">
                          <p className="text-[10px] font-bold text-[#A39E98]">{label}</p>
                          {/* 음수(환불)는 빼기 부호 · 중립 글자색 — 확도 색은 양수에만(D2). */}
                          <p className={`mt-0.5 text-[12px] font-bold ${Number(value) < 0 ? "text-[#31302E]" : tone}`}>{formatMoney(Number(value))}</p>
                        </div>
                      ))}
                    </div>
                    <div className="mt-3">
                      <p className="mb-2 flex items-center gap-1.5 text-[11px] font-bold text-[#615D59]">
                        <ListChecks className="h-3.5 w-3.5" />
                        주차별 입력
                      </p>
                      <SelectedWeekBars weeks={selectedRowWeekProjection} />
                    </div>
                  </div>

                  <div className="mt-3 grid grid-cols-2 gap-2">
                    {/* KPI 렌즈는 KR Team 파이프라인 탭으로 이동 — 페이지 내 전환 대신 그 탭으로 링크.
                        team/period 컨텍스트를 동봉(항목 9) — 필터를 좁혀 보던 도중에도 그대로 이어진다. */}
                    <Link
                      href={pipelineHref}
                      className="inline-flex h-9 items-center justify-center gap-1.5 rounded-md border border-[#084734]/20 bg-gradient-to-b from-[#F2FAF6] to-[#E6F5ED] px-3 text-[11px] font-bold text-[#084734] shadow-xs transition hover:bg-[#E2F4EB] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#084734]"
                    >
                      <Users className="h-3.5 w-3.5" />
                      KPI 보기 →
                    </Link>
                    <button
                      type="button"
                      onClick={() => {
                        setQuery("")
                        setManagerFilter(selectedRow.manager ? new Set([selectedRow.manager]) : new Set())
                        setRegionFilter(new Set())
                        setRevPage(1)
                      }}
                      disabled={!selectedRow.manager}
                      className="inline-flex h-9 items-center justify-center gap-1.5 rounded-md border border-[rgba(0,0,0,0.08)] bg-white px-3 text-[11px] font-bold text-[#615D59] transition hover:bg-[#F6F5F4] hover:text-[#111110] disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <Table2 className="h-3.5 w-3.5" />
                      담당 REV
                    </button>
                    {/* 렌즈 교차 점프(라운드 2 Track C) — 같은 행 맥락을 유지한 채 다른 렌즈로 이동.
                        REV에서 열었으면 보드(선택월 카드가 selectedRowId 링으로 하이라이트),
                        그 외(보드/DSH)에서 열었으면 REV 매트릭스로 고객 검색을 걸어 그 행을 좁힌다.
                        URL 반영은 렌즈 절대 계약(반응형 복원·writer)이 알아서 처리한다. */}
                    {lens === "rev" ? (
                      <button
                        type="button"
                        onClick={() => selectLens("board")}
                        className="col-span-2 inline-flex h-9 items-center justify-center gap-1.5 rounded-md border border-[rgba(0,0,0,0.08)] bg-white px-3 text-[11px] font-bold text-[#615D59] transition hover:bg-[#F6F5F4] hover:text-[#111110]"
                      >
                        <Columns3 className="h-3.5 w-3.5" />
                        보드에서 보기 — {formatMonthLabel(selectedMonth)} 주차 카드
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setQuery(selectedRow.customer)
                          setManagerFilter(new Set())
                          setRegionFilter(new Set())
                          setRevPage(1)
                          selectLens("rev")
                        }}
                        className="col-span-2 inline-flex h-9 items-center justify-center gap-1.5 rounded-md border border-[rgba(0,0,0,0.08)] bg-white px-3 text-[11px] font-bold text-[#615D59] transition hover:bg-[#F6F5F4] hover:text-[#111110]"
                      >
                        <Table2 className="h-3.5 w-3.5" />
                        REV 매트릭스에서 보기 — 고객 검색 적용
                      </button>
                    )}
                  </div>

                  <div className="mt-3 grid grid-cols-2 gap-2">
                    {DRAFT_OPERATIONS.slice(0, 4).map((operation) => (
                      <button
                        key={operation.id}
                        type="button"
                        onClick={() => prepareDraftOperation(operation.id)}
                        className="inline-flex min-h-9 items-center justify-center rounded-md border border-[rgba(0,0,0,0.08)] bg-white px-2.5 py-1.5 text-[11px] font-bold text-[#615D59] transition hover:bg-[#F6F5F4] hover:text-[#111110] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#084734]"
                      >
                        {operation.label}
                      </button>
                    ))}
                  </div>

                  <div className="mt-3 grid grid-cols-2 gap-2 text-[11px]">
                    {[
                      ["담당자", detail?.manager ?? selectedRow.manager ?? "-"],
                      ["팀", detail?.team ?? selectedRow.team ?? "-"],
                      ["지역", detail?.region ?? selectedRow.region ?? "-"],
                      ["유형", detail?.status ?? selectedRow.status ?? "-"],
                      ["채널", detail?.deal_type ?? selectedRow.dealType ?? "-"],
                      ["제품", detail?.product_version ?? selectedRow.productVersion ?? "-"],
                    ].map(([label, value]) => (
                      <div key={label} className="rounded-md bg-[#FAFAF8] px-2.5 py-2">
                        <p className="text-[#A39E98]">{label}</p>
                        <p className="mt-1 truncate font-bold text-[#111110]">{value}</p>
                      </div>
                    ))}
                  </div>

                  {selectedMember && (
                    <div className="mt-3 rounded-xl border border-[#084734]/15 bg-gradient-to-b from-[#F2FAF6] to-[#E8F6EF] p-3 shadow-[0_1px_3px_rgba(8,71,52,0.04),inset_0_1px_0_rgba(255,255,255,0.8)]">
                      <p className="text-[12px] font-bold text-[#084734]">{selectedMember.member} KPI</p>
                      <div className="mt-2 grid grid-cols-2 gap-2 text-[11px] font-semibold text-[#084734]">
                        <span>달성률 {formatPercent(selectedMember.achievement_pct)}</span>
                        <span>딜 {selectedMember.deals_confirmed}/{selectedMember.deals_total}</span>
                        <span>신규 {selectedMember.new_renew.new}</span>
                        <span>갱신 {selectedMember.new_renew.renew}</span>
                      </div>
                    </div>
                  )}

                  <div className="mt-4">
                    <p className="mb-2 text-[12px] font-bold text-[#111110]">월별 금액</p>
                    <div className="grid grid-cols-3 gap-1.5">
                      {selectedMonthAmounts.map((month) => (
                        <button
                          key={month.value}
                          type="button"
                          // 입력 금액은 편집 기준(양수)만 옮긴다 — 환불(음수) 달을 누르면 달만 바꾼다(환불은 시트 값, D2).
                          onClick={() => setDraftForm((current) => ({
                            ...current,
                            month: month.value,
                            amount: month.amount > 0 ? String(Math.round(month.amount)) : current.amount,
                          }))}
                          className={`rounded-md border px-2 py-2 text-left transition ${
                            draftForm.month === month.value
                              ? "border-[#084734] bg-gradient-to-b from-[#F2FAF6] to-[#E8F6EF] shadow-2xs"
                              : month.amount !== 0
                                ? "border-[rgba(0,0,0,0.08)] bg-white hover:bg-[#FAFAF8]"
                                : "border-[rgba(0,0,0,0.05)] bg-[#FAFAF8] text-[#A39E98]"
                          }`}
                        >
                          <p className="text-[10px] font-bold text-[#615D59]">{month.label}</p>
                          <p className={`mt-1 text-[11px] font-bold tabular-nums ${month.amount < 0 ? "text-[#31302E]" : "text-[#111110]"}`}>{formatMoney(month.amount)}</p>
                          {month.amount > 0 && (
                            <span className="mt-1 flex h-1.5 overflow-hidden rounded-full bg-[#F0F0EC]" aria-label={`${month.label} 금액 분해`}>
                              <span
                                className={CONFIDENCE_TOKENS.confirmed.bgClass}
                                style={{ width: `${Math.min(100, (month.confirmed / month.amount) * 100)}%` }}
                              />
                              <span
                                className={CONFIDENCE_TOKENS["high-confidence"].bgClass}
                                style={{ width: `${Math.min(100, (month.highConfidence / month.amount) * 100)}%` }}
                              />
                              <span className={`flex-1 ${CONFIDENCE_TOKENS.expected.bgClass}`} />
                            </span>
                          )}
                          {(month.confirmed > 0 || month.highConfidence > 0 || month.red) && (
                            <p className="mt-1 text-[9px] font-bold text-[#084734]">
                              {month.red ? "확정" : month.highConfidence > 0 ? "고확도" : "확인"}
                            </p>
                          )}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </section>
          )}

          {/* InputRailSection 자체 루트(그 컴포넌트 소유 파일)에는 role/id를 직접 못 얹으므로
              스타일 없는 래퍼 div로만 tabpanel 계약(id·role·aria-labelledby)을 덧씌운다 —
              className이 없어 레이아웃(테두리·여백)에는 영향이 없다. */}
          {railView === "input" && (
          <div id="ledger-rail-panel-input" role="tabpanel" aria-labelledby="ledger-rail-tab-input">
            <InputRailSection {...inputRailProps} />
          </div>
          )}

          {railView === "queue" && (
          <section
            id="ledger-rail-panel-queue"
            role="tabpanel"
            aria-labelledby="ledger-rail-tab-queue"
            className="flex min-h-0 flex-col rounded-lg border border-[rgba(0,0,0,0.08)] bg-white"
          >
            {/* 체크 큐 컴팩트(P0-5): "체크 큐 N" · 검색 · 새로고침 머리 한 줄과 여백은 DraftQueue가 그린다 —
                여기서 머리 줄을 한 번 더 그리지 않는다(줄 구분선이 패널 가장자리까지 닿게 안쪽 여백도 두지 않는다). */}
            <DraftQueue
              drafts={drafts}
              mode={queueMode}
              loading={queueLoading}
              error={queueError}
              reversedDraftIds={reversedDraftIds}
              recordErrors={recordErrors}
              sheetWrites={sheetWrites}
              sheetWriteMode={sheetWrite.mode}
              tabTitle={sheetTabTitle}
              onReload={() => void reloadDrafts()}
              onEdit={editDraft}
              onToggle={toggleDraft}
              onApply={applyDraft}
              onCancel={cancelDraft}
              onDelete={deleteDraft}
              onReverse={handleReverseEntry}
              onBulkCheck={checkDrafts}
              onBulkApply={applyDrafts}
              // F-21 일괄 범위 = 결재 바와 같은 담당 · 팀 · F-20 반영 중 잠금 · F-46 회계연도 밖 달에 해 · F-22 고정 뒤 되돌리기 문구.
              bulkScope={draftInLedgerScope}
              applyingIds={applyingIds}
              applyBusy={applyBusy}
              fiscalMonths={matrixMonths}
              sheetLock={sheetWrite.lock}
            />
          </section>
          )}
          </>
        </aside>
        )}
      </main>
    </div>
    </LedgerDirectContext.Provider>
  )
}
