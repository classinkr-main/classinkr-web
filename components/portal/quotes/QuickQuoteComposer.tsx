"use client"

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react"
import { createPortal } from "react-dom"
import {
  AlertCircle,
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Eye,
  EyeOff,
  GripVertical,
  Loader2,
  Mail,
  MessageCircle,
  Minus,
  Plus,
  Printer,
  Send,
  Share2,
  Smartphone,
  Trash2,
  X,
} from "lucide-react"

import QuoteDocumentPreview from "./QuoteDocumentPreview"
import QuoteDisplaySettings, { type QuoteDisplaySettingsProps } from "./QuoteDisplaySettings"
import paperStyles from "./quote-paper.module.css"

import { Button } from "@/components/ui/button"
import {
  buildDistributorLinesFromQuote,
  computeDistributorTotals,
  type DistributorPriceRule,
  type DistributorSettlementLine,
} from "@/lib/distributor-settlements"
import {
  buildCumulativeTierNudge,
  findSupplyTierMismatch,
  type CumulativeTierNudge,
} from "@/lib/hardware-market-price-tiers"
import { getQuoteDetailsFromStructuredJson, normalizeQuoteDetailsFromStructuredJson } from "@/lib/portal/quote-details"
import { portalFetch } from "@/lib/portal/portal-fetch"
import { getProductBySku } from "@/lib/product-templates"
import { quoteComposerMode } from "@/lib/quote-composer-navigation"
import {
  AUTOMATIC_QUOTE_NOTE_IDS,
  getAutomaticQuoteNoteLines,
  QUOTE_PAYMENT_NOTE_DAYS,
  readAutomaticQuoteNotes,
  readQuoteGeneralNotes,
  readQuotePaymentNote,
  removeQuoteNoteLines,
  replaceQuotePaymentNote,
  writeAutomaticQuoteNotes,
  writeQuoteGeneralNotes,
  type AutomaticQuoteNoteId,
} from "@/lib/quote-composer-notes"
import { createQuoteChargeLine, isCustomQuoteCharge, QUOTE_CHARGE_OPTIONS, type QuoteChargeOption } from "@/lib/quote-custom-charges"
import { QUOTE_WORKSPACE_PREVIEW_LIMIT } from "@/lib/quote-workspace-preferences"
import type {
  CustomerListItem,
  Deal,
  DealListItem,
  QuoteDocumentShare,
  QuoteDocumentVersion,
} from "@/lib/portal/types"
import type {
  PartnerQuoteDetailsInput,
  PartnerQuoteLineItemInput,
  QuoteDiscountInput,
} from "@/lib/partners-types"
import {
  INSTALL_FEE_ITEM_CODE,
  INSTALL_FEE_OPTION_ID,
  STANDARD_QUOTE_TEMPLATES,
  appendQuoteNoteLine,
  buildConfigurableStandardQuoteDetails,
  buildStandardQuoteFromPreset,
  buildStandardQuoteTitle,
  calculateStandardQuoteTotals,
  DEFAULT_QUOTE_DISCOUNT_LABEL,
  createInformationalQuoteLine,
  finalizeStandardQuoteDetails,
  formatDefaultQuoteLineDiscount,
  formatStandardQuoteCurrency,
  getOnlineSuiteTermMonths,
  getQuoteLineDiscountRate,
  getQuoteNotePresets,
  getStandardQuoteDefaultSelections,
  getStandardQuoteOptionGroups,
  getStandardQuoteTemplate,
  inferStandardQuoteTemplateId,
  isPendingQuoteLine,
  isRecordingStudioTemplate,
  isRetiredQuoteTemplate,
  isSoftwareQuoteTemplate,
  moveQuoteLine,
  quoteNoteHasLine,
  renumberQuoteLines,
  resolveQuoteSupplier,
  type QuoteNotePresetGroup,
  type QuoteProductLine,
  type StandardQuoteOptionSelections,
  type StandardQuoteTemplateId,
} from "@/lib/standard-quote-template"

type RecentQuoteOption = {
  id: string
  title: string
  customerName: string
  updatedAt: string
  totalAmount: number
  currentVersionLabel: string | null
}

type CreateAction = "save" | "save_and_send"
type QuickQuoteApiBase = "/api/portal"

type ShareLink = {
  url: string
  quoteNumber: string
  /** 링크가 2개일 때 메시지에서 구분하는 이름(예: "HW 견적(퀴드러닝)") */
  supplierLabel: string
}

/** 저장 후 보내기 줄. 공급자가 갈려 2장이 되면 링크 2개를 한 메시지에 담는다. */
type ShareSheetState = {
  customerName: string
  links: ShareLink[]
}

type ErrorToastState = {
  title: string
  message: string
}

export type QuickQuoteCreatedPayload = {
  action: CreateAction
  /** 저장에 사용한 표준 템플릿 — 호출 측이 SW/HW 유형을 추정 없이 알 수 있게 함께 넘긴다. */
  templateId: StandardQuoteTemplateId
  shareUrl?: string | null
  shareError?: string | null
  share?: QuoteDocumentShare | null
  customer: {
    id: string
    name: string
  }
  deal: {
    id: string
    title: string
    deal_code: string
  }
  document: {
    id: string
    quote_number: string
    status: string
    updated_at: string
  }
  version: QuoteDocumentVersion
}

/**
 * 공급자 담당자 드롭다운에 채울 후보. 어드민 화면(HardwareQuotesPanel)이 CRM 매니저 목록을
 * 주입한다 — 포털 번들이 어드민 클라이언트를 끌어오지 않도록 훅을 여기서 부르지 않는다.
 */
export type QuickQuoteManagerOption = {
  /** 견적서에 표기될 담당자명 */
  name: string
  /** 드롭다운 표시용(예: "정규성 · 매니저"). 없으면 name 사용 */
  label?: string
  /** 연락처를 아는 경우에만. 없으면 연락처는 수동 입력으로 남는다 */
  phone?: string | null
}

/**
 * 팀 템플릿(DB) 꽂을 자리. 저장된 견적 구성(quoteDetails 스냅샷)을 그대로 받아
 * 최근 견적 복제와 같은 경로로 펼친다 — 고객은 지우지 않는다.
 */
export type QuickQuoteTeamTemplate = {
  id: string
  label: string
  details: PartnerQuoteDetailsInput
  canDelete?: boolean
}

export type QuickQuoteDraft = {
  document: SavedQuoteDoc["document"]
  version: Pick<QuoteDocumentVersion, "id" | "version_number">
  deal: Deal
  customerName: string
  details: PartnerQuoteDetailsInput
}

type QuickQuoteComposerProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  recentQuotes: RecentQuoteOption[]
  /** 견적 1장마다 한 번씩 호출된다(SW·HW 가 섞이면 2번). */
  onCreated: (payload: QuickQuoteCreatedPayload) => void | Promise<void>
  apiBase?: QuickQuoteApiBase
  portalPartnerAccountId?: string | null
  initialTemplateId?: StandardQuoteTemplateId
  initialPresetId?: string | null
  initialQuantity?: number
  initialDraft?: QuickQuoteDraft | null
  /** 공급자 담당자 드롭다운 후보(비면 기존처럼 자유 텍스트 입력만 노출). */
  supplierManagerOptions?: QuickQuoteManagerOption[]
  /** 팀 템플릿 목록(선택). 비면 코드 상수 템플릿만 보인다. */
  teamTemplates?: QuickQuoteTeamTemplate[]
  /**
   * "이 구성을 템플릿으로 저장"(선택). 견적서 1장의 최종 details 를 넘긴다 — 저장 API 호출은 주입하는 쪽 몫
   * (포털 번들이 어드민 클라이언트를 끌어오지 않도록). 실패하면 throw 해서 메시지를 띄운다.
   */
  onSaveTemplate?: (draft: { name: string; details: PartnerQuoteDetailsInput }) => Promise<void>
  onDeleteTemplate?: (id: string) => Promise<void>
  displaySettings?: QuoteDisplaySettingsProps
  /**
   * 딜/고객 컨텍스트에서 진입할 때 프리필할 대상. 값이 있으면 고객·거래 목록이 로드된 뒤
   * "기존 고객" 모드로 해당 고객·거래를 자동 선택한다. (새 고객 암묵 생성 없음)
   */
  prefill?: QuickQuotePrefill | null
  /**
   * 하드웨어 견적을 저장할 때 총판(퀴드러닝)용 견적서 초안도 같이 만든다(어드민 전용, 선택).
   * 원가와 저장 호출은 주입한다 — 포털 번들에 원가·어드민 클라이언트가 들어가지 않게.
   * 기획: docs/active/distributor-quote-with-customer-quote-plan-2026-11-20.md
   */
  distributorQuote?: QuickQuoteDistributorQuoteOption
  /**
   * 기존 고객이 명확히 매칭됐을 때(수신 칸 = 등록 고객) 그 고객의 승인된 오더 품목별 누적 수량을 읽는다(어드민 전용, 선택).
   * 있으면 누적 대수 기준 시장 구간가를 추천만 한다 — 단가는 작성자가 '적용'을 눌러야 바뀐다.
   */
  loadCustomerUnits?: (customerId: string) => Promise<Record<string, number>>
}

export type QuickQuoteDistributorQuoteOption = {
  /** 품목 코드 × 최소 수량 → 총판 공급가(VAT 포함). */
  rules: readonly DistributorPriceRule[]
  /** 화면 표기용 총판 이름(예: "퀴드러닝 · 배철웅"). */
  distributorLabel: string
  /** 공급가 원천(원가 템플릿) 표기·선택. 템플릿이 없으면 seedAction 으로 정책표를 템플릿으로 저장하게 한다. */
  priceSource?: {
    label: string
    options?: { id: string; label: string }[]
    selectedId?: string | null
    onSelect?: (id: string) => void
    seedAction?: { label: string; busy?: boolean; onClick: () => void }
  }
  /** 고객 견적 저장 직후 호출 — 총판 정산이 없을 때만 초안을 만든다(있으면 created:false, 손대지 않음). 실패하면 throw. */
  onSave: (input: { quoteDocumentId: string; lines: DistributorSettlementLine[] }) => Promise<{ created: boolean }>
}

export type QuickQuotePrefill = {
  dealId?: string | null
  customerId?: string | null
  /** 목록 로드 전에도 수신 칸에 채워둘 이름(선택). */
  customerName?: string | null
}

type QuoteFetchPayload = {
  quote: {
    id: string
    quote_number: string
    status: string
    current_version_id: string | null
  }
  version: {
    id: string
    quote_document_id: string
    version_number: number
    title: string
    structured_json: Record<string, unknown> | null
    valid_until: string | null
    subtotal: number
    discount_amount?: number
    tax_amount: number
    total_amount: number
  } | null
  /** 원시 딜 행이라 customer_name 이 없을 수 있다 — 목록의 고객명으로 폴백한다. */
  deal?: { customer_name?: string | null } | null
}

type CustomerPayload = { customers: CustomerListItem[] }
type DealPayload = { deals: DealListItem[] }
type ResolvedCustomer = {
  id: string
  name: string
  partnerAccountId?: string | null
  listItem?: CustomerListItem
}

/**
 * 견적서 한 장. 공급자는 1장에 1곳(SW=클래스인, HW=퀴드러닝)이라 제품군마다 최대 1장이다.
 * 품목은 템플릿이 만들고(buildConfigurable), 수신·조건·메모는 SharedQuoteFields 로 두 장에 같이 들어간다.
 */
type ComposerSheet = {
  line: QuoteProductLine
  templateId: StandardQuoteTemplateId
  optionSelections: StandardQuoteOptionSelections
  quote: PartnerQuoteDetailsInput
  /** 대표 품목 행을 지운 장. 템플릿이 다시 짜여도 대표 행을 되살리지 않는다(장의 틀은 유지). */
  mainRemoved?: boolean
}

type SharedQuoteFields = {
  issuedAt: string
  validUntil?: string
  referenceName: string
  vatIncluded: boolean
  generalNotes: string
  specialTerms: string
  automaticNotes: AutomaticQuoteNoteId[]
}

type ManagerOverride = { name: string; phone: string; selection: string }

type QuickAddRailItemId =
  | "board_86"
  | "board_75"
  | "camera_t1"
  | "recording_studio"
  | "recording_studio_75"
  | "business_recharge"
  | "stand"
  | "wall_mount"
  | "bundle_86_t1_wall"

type QuickAddRailGroup = "package" | "software" | "panel" | "accessory"

type QuickAddRailItem = {
  id: QuickAddRailItemId
  label: string
  description: string
  price: number
  group: QuickAddRailGroup
  /** 표에 행으로 붙일 때 쓰는 품목 코드 */
  sku: string
  /** 해당 공급자 견적서가 아직 없을 때 새로 여는 템플릿 */
  templateId: StandardQuoteTemplateId
  presetId?: string
  quantityUnit: string
  badge?: string
}

const QUICK_ADD_RAIL_ITEMS: QuickAddRailItem[] = [
  // ── 패키지 상품 (수트 · 번들 · 세트) ─────────────────────────
  {
    id: "recording_studio",
    label: '녹화 세트 86"',
    description: "T1 + 벽걸이 + 녹화 1년",
    price: getProductBySku("ai-studio-recording-set")?.unit_price ?? 8_300_000,
    group: "package",
    sku: "ai-studio-recording-set",
    templateId: "recording_studio",
    presetId: "recording_studio_default",
    quantityUnit: "세트",
    badge: "녹화 패키지",
  },
  {
    id: "recording_studio_75",
    label: '녹화 세트 75"',
    description: "T1 + 벽걸이 + 녹화 1년",
    price: getProductBySku("ai-studio-recording-set-75")?.unit_price ?? 7_400_000,
    group: "package",
    sku: "ai-studio-recording-set-75",
    templateId: "recording_studio_75",
    presetId: "recording_studio_75_default",
    quantityUnit: "세트",
    badge: "녹화 패키지",
  },
  {
    id: "bundle_86_t1_wall",
    label: '86" 번들',
    description: '86" + T1 + 벽걸이 · 녹화 제외',
    price: getProductBySku("bundle-86-t1-wall")?.unit_price ?? 8_000_000,
    group: "package",
    sku: "bundle-86-t1-wall",
    templateId: "board_86",
    presetId: "board_86_bundle",
    quantityUnit: "세트",
    badge: "인기 번들",
  },
  // ── 소프트웨어(SW) 단독 ────────────────────────────────────
  {
    id: "business_recharge",
    label: "ClassIn Business 충전",
    description: "크레딧 충전형 (수정 가능)",
    price: 2_000_000,
    group: "software",
    sku: "classin-business-recharge",
    templateId: "business_recharge",
    presetId: "recharge_200",
    quantityUnit: "식",
    badge: "SW 단독",
  },
  // ── 전자칠판 패널 ──────────────────────────────────────────
  {
    id: "board_86",
    label: '전자칠판 86"',
    description: getStandardQuoteTemplate("board_86").lines[0].itemDescription ?? "대형 패널",
    price: getProductBySku("board-86")?.unit_price ?? 6_300_000,
    group: "panel",
    sku: "board-86",
    templateId: "board_86",
    quantityUnit: "대",
  },
  {
    id: "board_75",
    label: '전자칠판 75"',
    description: getStandardQuoteTemplate("board_75").lines[0].itemDescription ?? "중형 패널",
    price: getProductBySku("board-75")?.unit_price ?? 5_400_000,
    group: "panel",
    sku: "board-75",
    templateId: "board_75",
    quantityUnit: "대",
  },
  // ── 카메라 & 거치 옵션 ─────────────────────────────────────
  {
    id: "camera_t1",
    label: "T1 카메라",
    description: getStandardQuoteTemplate("camera_t1").lines[0].itemDescription ?? "모션트래킹",
    price: getProductBySku("camera-t1")?.unit_price ?? 1_200_000,
    group: "accessory",
    sku: "camera-t1",
    templateId: "camera_t1",
    quantityUnit: "대",
  },
  {
    id: "stand",
    label: "스탠드",
    description: "이동형 거치",
    price: getProductBySku("stand")?.unit_price ?? 500_000,
    group: "accessory",
    sku: "stand",
    templateId: "board_86",
    quantityUnit: "대",
  },
  {
    id: "wall_mount",
    label: "벽걸이",
    description: "벽면 설치",
    price: getProductBySku("wall-mount")?.unit_price ?? 500_000,
    group: "accessory",
    sku: "wall-mount",
    templateId: "board_86",
    quantityUnit: "대",
  },
]

/** 별도 장비 구매 + Business 충전은 공급자가 달라 2장. */
const QUICK_COMBOS: Array<{
  id: string
  label: string
  parts: Array<{ templateId: StandardQuoteTemplateId; presetId: string }>
}> = [
  {
    id: "combo_bundle_recharge",
    label: '86" 번들 + Business 충전',
    parts: [
      { templateId: "board_86", presetId: "board_86_bundle" },
      { templateId: "business_recharge", presetId: "recharge_200" },
    ],
  },
]

const SUPPLIER_SHORT_LABEL: Record<QuoteProductLine, string> = {
  hardware: "퀴드러닝",
  software: "클래스인",
}

const MANAGER_CUSTOM_VALUE = "__custom__"
const EMPTY_MANAGER: ManagerOverride = { name: "", phone: "", selection: "" }
const RECHARGE_ITEM_CODE = "classin-business-recharge"
const RECHARGE_MIN_AMOUNT = 2_000_000

/* ── 종이 위 편집 칸 ────────────────────────────────────────────
 * 평소엔 글자처럼 보이고, 올리면 점선 밑줄, 누르면 초록 밑줄. 채움색은 쓰지 않는다.
 */
const EDITABLE_CLASS =
  "min-w-0 rounded-none border-0 border-b border-dashed border-transparent bg-transparent px-0.5 py-px outline-none transition-colors placeholder:text-[#A39E98] hover:border-[#CFCBC5] hover:bg-[#FCFCFA] focus:border-solid focus:border-[#084734] focus:bg-white"
const PAPER_SELECT_CLASS =
  "h-7 rounded-[4px] border border-transparent bg-transparent px-1 text-[12px] text-[#31302E] outline-none transition-colors hover:border-[#E3E0DB] focus-visible:border-[#084734]"
// 누르는 순간 살짝 눌려 들어가고(scale·inset 그림자) 놓으면 튀어 오르는 손맛. 모션 최소화 설정은 존중한다.
const RAIL_BUTTON_CLASS =
  "flex w-full items-baseline gap-2 rounded-[6px] px-2 py-[7px] text-left text-[#111110] transition-[background-color,box-shadow,transform] duration-150 ease-out hover:bg-white hover:shadow-[0_1px_2px_rgba(17,17,16,0.06)] active:scale-[0.97] active:bg-[#EFEDE8] active:shadow-[inset_0_1px_2px_rgba(17,17,16,0.12)] active:duration-75 disabled:opacity-60 disabled:active:scale-100 motion-reduce:transition-none motion-reduce:active:scale-100"
const RAIL_ACTIVE_CLASS = "bg-white font-semibold shadow-[inset_2px_0_0_#084734]"
const RAIL_HEADING_CLASS = "mx-2 mb-1.5 text-[11.5px] font-semibold text-[#78736D]"
const OPTION_CHIP_CLASS =
  "h-7 rounded-full border px-2.5 text-[11.5px] font-medium transition-colors"
const LINE_MOVE_BUTTON_CLASS =
  "flex h-5 w-6 items-center justify-center rounded-[4px] text-[#615D59] hover:bg-[#F0F0EC] disabled:invisible"
const quoteChargeOptions = Object.entries(QUOTE_CHARGE_OPTIONS) as [
  QuoteChargeOption,
  (typeof QUOTE_CHARGE_OPTIONS)[QuoteChargeOption],
][]

function sheetLineOf(templateId: StandardQuoteTemplateId): QuoteProductLine {
  return isSoftwareQuoteTemplate(templateId) ? "software" : "hardware"
}

/** HW 먼저, SW 다음 — 화면·저장 순서가 항상 같게 */
function withSheet(list: ComposerSheet[], sheet: ComposerSheet) {
  return [...list.filter((item) => item.line !== sheet.line), sheet].sort((left, right) =>
    left.line === right.line ? 0 : left.line === "hardware" ? -1 : 1
  )
}

function buildSheet(
  templateId: StandardQuoteTemplateId,
  presetId?: string | null,
  patch?: Partial<StandardQuoteOptionSelections>,
  baseQuantity = 1,
): ComposerSheet {
  const quote = { ...buildStandardQuoteFromPreset(templateId, presetId, baseQuantity, patch), showDiscountDetails: false }
  return {
    line: sheetLineOf(templateId),
    templateId,
    optionSelections: quote.optionSelections ?? {},
    quote,
  }
}

function buildSharedFields(today: string, generalNotes = ""): SharedQuoteFields {
  return {
    issuedAt: today,
    validUntil: addDays(today, 7),
    referenceName: "",
    vatIncluded: true,
    generalNotes,
    specialTerms: "",
    automaticNotes: [],
  }
}

/** 대표 품목을 지운 채 저장된 견적인지 — 불러온 뒤 옵션을 바꿔도 대표 행이 되살아나지 않게 이어받는다. */
function inferMainRemoved(quote: PartnerQuoteDetailsInput, templateId: StandardQuoteTemplateId) {
  const mainCode = getStandardQuoteTemplate(templateId).lines[0]?.itemCode ?? templateId
  return !(quote.lineItems ?? []).some(
    (item) => item.optionGroupId === "main_product" || item.itemCode === mainCode
  )
}

function restoreSheet(quote: PartnerQuoteDetailsInput): ComposerSheet {
  const templateId = inferStandardQuoteTemplateId(quote)
  return {
    line: sheetLineOf(templateId),
    templateId,
    optionSelections: quote.optionSelections ?? getStandardQuoteDefaultSelections(templateId),
    quote,
    mainRemoved: inferMainRemoved(quote, templateId),
  }
}

function restoreSharedFields(quote: PartnerQuoteDetailsInput, today: string): SharedQuoteFields {
  const automaticNotes = readAutomaticQuoteNotes(quote.optionSelections)
  return {
    issuedAt: quote.issuedAt || today,
    validUntil: quote.validUntil,
    referenceName: quote.referenceName ?? "",
    vatIncluded: quote.vatIncluded ?? true,
    generalNotes: readQuoteGeneralNotes(quote, automaticNotes),
    specialTerms: quote.specialTerms ?? "",
    automaticNotes,
  }
}

function restoreManagers(sheets: ComposerSheet[]) {
  const managers = { hardware: EMPTY_MANAGER, software: EMPTY_MANAGER }
  for (const { line, quote } of sheets) {
    managers[line] = {
      selection: MANAGER_CUSTOM_VALUE,
      name: quote.supplierContactName ?? "",
      phone: quote.supplierContactPhone ?? "",
    }
  }
  return managers
}

type BrowserQuoteDraft = { quotes: PartnerQuoteDetailsInput[]; dealTitle: string }
const BROWSER_QUOTE_DRAFT_KEY = "classin.quote.unlinked.v1"

function readBrowserQuoteDraft(): BrowserQuoteDraft | null {
  try {
    const value = JSON.parse(window.sessionStorage.getItem(BROWSER_QUOTE_DRAFT_KEY) ?? "null") as
      { quotes?: unknown; dealTitle?: unknown } | null
    if (!Array.isArray(value?.quotes) || value.quotes.length < 1 || value.quotes.length > 2) return null
    const quotes = value.quotes.map((item: unknown) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) return null
      return getQuoteDetailsFromStructuredJson({ quoteDetails: item })
    })
    if (quotes.some((quote) => !quote?.lineItems?.length)) return null
    return {
      quotes: quotes.filter((quote): quote is PartnerQuoteDetailsInput => quote !== null),
      dealTitle: typeof value.dealTitle === "string" ? value.dealTitle : "",
    }
  } catch {
    return null
  }
}

function getMainLine(quote: PartnerQuoteDetailsInput) {
  return (
    quote.lineItems?.find((item) => item.optionGroupId === "main_product") ??
    quote.lineItems?.find((item) => item.itemType === "hardware") ??
    quote.lineItems?.[0]
  )
}

function getMainQuantity(sheet: ComposerSheet) {
  return Math.max(1, Number(getMainLine(sheet.quote)?.quantity ?? 1))
}

function isStandOptionLine(line: PartnerQuoteLineItemInput) {
  return line.optionGroupId === "mounting_option" && line.optionId === "stand"
}

function canEditLineQuantity(line: PartnerQuoteLineItemInput) {
  return line.quantity != null && (
    line.quantityLocked !== true ||
    line.optionGroupId === "main_product" ||
    line.optionGroupId === "camera_bundle" ||
    isStandOptionLine(line)
  )
}

/** 녹화 세트·86" 번들처럼 칠판을 이미 품은 장. 여기에 다른 패키지를 누르면 행으로 덧붙인다. */
function isPackageSheet(sheet: ComposerSheet) {
  return isRecordingStudioTemplate(sheet.templateId) || isBundleSheet(sheet)
}

function isBundleSheet(sheet: ComposerSheet) {
  return (
    sheet.templateId === "board_86" &&
    sheet.optionSelections.camera_bundle === true &&
    sheet.optionSelections.mounting_option === "wall_mount"
  )
}

/** 카탈로그 정가. 충전형은 금액 자체가 입력값이라 할인 표시 대상이 아니다. */
function getListPrice(line: PartnerQuoteLineItemInput) {
  if (!line.itemCode || line.itemCode === RECHARGE_ITEM_CODE) return undefined
  return getProductBySku(line.itemCode)?.unit_price
}

function getLineWithDefaultDiscountPrice(line: PartnerQuoteLineItemInput) {
  if (line.originalUnitPrice != null || line.lineStatus === "informational" || isPendingQuoteLine(line)) return line
  const originalUnitPrice = getListPrice(line)
  return getQuoteLineDiscountRate(originalUnitPrice, line.unitPrice) == null ? line : { ...line, originalUnitPrice }
}

/** 대표 품목을 지운 장에서 템플릿이 되살린 대표 행을 걷어낸다. */
function stripRemovedMain(sheet: ComposerSheet): ComposerSheet {
  if (!sheet.mainRemoved) return sheet
  const items = sheet.quote.lineItems ?? []
  if (!items.some((item) => item.optionGroupId === "main_product")) return sheet
  return {
    ...sheet,
    quote: finalizeStandardQuoteDetails(
      { ...sheet.quote, lineItems: renumberQuoteLines(items.filter((item) => item.optionGroupId !== "main_product")) },
      sheet.templateId
    ),
  }
}

/**
 * 견적서로 만들 품목이 있는 장인지. 대표 품목·직접 추가한 품목·금액이 있는 옵션 품목이 하나도 없으면
 * (0원 부속 행·안내 문구만 남은 장) 틀은 화면에 두되 견적서는 생성하지 않는다.
 */
function sheetHasQuotableItems(sheet: ComposerSheet) {
  return (sheet.quote.lineItems ?? []).some((item) => {
    if (item.lineStatus === "informational" || item.itemType === "note_only") return false
    return item.optionGroupId === "main_product" || item.isUserAdded === true || Number(item.unitPrice ?? 0) > 0
  })
}

function sheetSubtotal(sheet: ComposerSheet) {
  return calculateStandardQuoteTotals(sheet.quote.lineItems, true).subtotalAmount
}

function quantityUnitOf(templateId: StandardQuoteTemplateId) {
  return templateId === "online_suite"
    ? "월"
    : isRecordingStudioTemplate(templateId)
      ? "세트"
      : templateId === "business_recharge"
        ? "건"
        : "대"
}

function mergeCustomerListItems(
  preferred: CustomerListItem[],
  fallback: CustomerListItem[]
) {
  const merged = new Map(preferred.map((item) => [item.customer.id, item]))
  for (const item of fallback) {
    if (!merged.has(item.customer.id)) {
      merged.set(item.customer.id, item)
    }
  }
  return Array.from(merged.values())
}

function mergeDealListItems(preferred: DealListItem[], fallback: DealListItem[]) {
  const merged = new Map(preferred.map((item) => [item.id, item]))
  for (const item of fallback) {
    if (!merged.has(item.id)) {
      merged.set(item.id, item)
    }
  }
  return Array.from(merged.values())
}

/** 수신 칸 자동완성 표기 — 같은 이름의 고객을 캠퍼스로 구분한다. */
function customerLabel(customer: CustomerListItem["customer"]) {
  return customer.campus_name ? `${customer.name} (${customer.campus_name})` : customer.name
}

/** 브라우저 현지 날짜(KST). toISOString 은 UTC 라 오전 9시 전엔 어제가 된다. */
function getTodayDateValue() {
  const now = new Date()
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10)
}

function addDays(dateValue: string, days: number) {
  // UTC 로 계산해야 KST 에서 하루 밀리지 않는다(7일 → 6일 되던 문제).
  const base = new Date(`${dateValue}T00:00:00Z`)
  if (Number.isNaN(base.getTime())) return dateValue
  base.setUTCDate(base.getUTCDate() + days)
  return base.toISOString().slice(0, 10)
}

function daysBetween(from?: string, to?: string) {
  if (!from || !to) return null
  const diff = Math.round((Date.parse(`${to}T00:00:00`) - Date.parse(`${from}T00:00:00`)) / 86_400_000)
  return Number.isFinite(diff) && diff > 0 ? diff : null
}

function formatQuickAddPrice(value: number) {
  return `${Math.round(value / 10_000).toLocaleString("ko-KR")}만`
}

type SavedQuoteDoc = {
  dealId: string
  document: { id: string; quote_number: string; status: string; updated_at: string }
  versionNumber: number
  versionId: string
}

type DiscountDraft = { mode: QuoteDiscountInput["mode"]; value: string; label: string }

function discountDraftOf(discount?: QuoteDiscountInput): DiscountDraft {
  return {
    mode: discount?.mode ?? "amount",
    value: discount ? String(discount.value) : "",
    label: discount?.label ?? "",
  }
}

function parseNumericInput(value: string) {
  if (!value.trim()) return undefined
  const parsed = Number(value.replace(/[^\d.-]/g, ""))
  return Number.isFinite(parsed) ? parsed : undefined
}

function buildDefaultDealTitle(sheets: ComposerSheet[], customerName?: string | null) {
  const subject = sheets
    .map((sheet) => {
      const template = getStandardQuoteTemplate(sheet.templateId)
      // 대표 품목을 지운 장은 템플릿 이름 대신 남은 첫 품목으로 부른다(지운 칠판이 제목에 남지 않게).
      if (sheet.mainRemoved) {
        const first = (sheet.quote.lineItems ?? []).find(
          (item) => item.lineStatus !== "informational" && item.itemType !== "note_only"
        )
        return first ? `${first.itemName} ${first.quantity ?? 1}${first.quantityUnit ?? ""}` : template.label
      }
      return `${template.label} ${getMainQuantity(sheet)}${quantityUnitOf(sheet.templateId)}`
    })
    .join(" + ")
  return customerName?.trim() ? `${customerName.trim()} ${subject}` : subject
}

async function copyTextToClipboard(text: string) {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      // Fall through to legacy copy flow.
    }
  }

  if (typeof document === "undefined") {
    return false
  }

  const textarea = document.createElement("textarea")
  textarea.value = text
  textarea.setAttribute("readonly", "true")
  textarea.style.position = "fixed"
  textarea.style.top = "0"
  textarea.style.left = "0"
  textarea.style.opacity = "0"
  document.body.appendChild(textarea)
  textarea.focus()
  textarea.select()

  let copied = false
  try {
    copied = document.execCommand("copy")
  } finally {
    document.body.removeChild(textarea)
  }

  return copied
}

function buildQuoteShareText(share: ShareSheetState) {
  const numbers = share.links.map((link) => link.quoteNumber).join(", ")
  if (share.links.length === 1) {
    return `[견적서] ${numbers}\n${share.customerName}님 견적서입니다.\n${share.links[0].url}`
  }
  return [
    `[견적서] ${numbers}`,
    `${share.customerName}님 견적서 ${share.links.length}장입니다.`,
    ...share.links.map((link) => `${link.supplierLabel}: ${link.url}`),
  ].join("\n")
}

function openKakaoShare(share: ShareSheetState) {
  const text = buildQuoteShareText(share)
  window.open(
    `https://sharer.kakao.com/talk/friends/picker/link?url=${encodeURIComponent(share.links[0].url)}&text=${encodeURIComponent(text)}`,
    "_blank",
    "width=480,height=640"
  )
}

function openSmsShare(share: ShareSheetState) {
  window.location.href = `sms:?body=${encodeURIComponent(buildQuoteShareText(share))}`
}

function openMailShare(share: ShareSheetState) {
  const subject = `[견적서] ${share.links.map((link) => link.quoteNumber).join(", ")}`
  window.location.href = `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(buildQuoteShareText(share))}`
}

function openQuotePreviewUrl(url: string) {
  if (typeof window === "undefined") return false
  const opened = window.open(url, "_blank", "noopener,noreferrer")
  if (opened) return true
  window.location.href = url
  return true
}

function isInputFixMessage(message: string) {
  return ["입력", "선택", "필수", "required"].some((keyword) =>
    message.toLowerCase().includes(keyword.toLowerCase())
  )
}

function getQuoteSubmitErrorMessage(error: unknown) {
  const message =
    error instanceof Error
      ? error.message
      : "견적서 생성에 실패했습니다."
  const normalized = message.toLowerCase()

  if (normalized.includes("deal_id") && normalized.includes("title")) {
    return "거래 또는 견적 제목이 비어 있습니다. 거래 제목을 입력해 주세요."
  }

  if (normalized.includes("title") && normalized.includes("required")) {
    return "견적 제목이 비어 있습니다. 제목을 입력해 주세요."
  }

  if (normalized.includes("deal_id") || message.includes("deal_id 필수")) {
    return "거래 연결이 필요합니다. 기존 거래를 선택하거나 새 거래 제목을 입력해 주세요."
  }

  return message
}

type ShareOptionButtonProps = {
  icon: ReactNode
  label: string
  title: string
  onClick: () => void
}

function ShareOptionButton({
  icon,
  label,
  title,
  onClick,
}: ShareOptionButtonProps) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className="flex h-[52px] w-[64px] flex-col items-center justify-center gap-1 rounded-[8px] text-[#31302E] transition-colors hover:bg-[#F6F5F2] hover:text-[#111110]"
    >
      {icon}
      <span className="whitespace-nowrap text-[11.5px]">{label}</span>
    </button>
  )
}

/** 기타사항·특약사항 문구 선택과 직접 편집. */
function QuoteNoteField({
  id,
  label,
  group,
  value,
  placeholder,
  onChange,
  automatic,
}: {
  id: string
  label: string
  group: QuoteNotePresetGroup
  value: string
  placeholder?: string
  onChange: (next: string) => void
  automatic?: {
    quote: PartnerQuoteDetailsInput
    selected: AutomaticQuoteNoteId[]
    onToggle: (id: AutomaticQuoteNoteId, oldText: string) => void
  }
}) {
  const presets = getQuoteNotePresets(group)
  const automaticLines = automatic?.selected.flatMap((id) => getAutomaticQuoteNoteLines(automatic.quote, id))
  const paymentDays = group === "general" ? readQuotePaymentNote(value) : undefined

  return (
    <div className="grid gap-1.5">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <label htmlFor={id} className="text-[11.5px] font-semibold text-[#78736D]">
          {label}
        </label>
        <div role="group" className="flex flex-wrap items-center gap-1" aria-label={`${label} 문구 선택`}>
          {presets.map((preset) => {
            if (preset.id === "general_payment_terms") {
              return (
                <select
                  key={preset.id}
                  aria-label="세금계산서 발행 후 결제 기한"
                  value={paymentDays ?? ""}
                  onChange={(event) => onChange(replaceQuotePaymentNote(
                    value, QUOTE_PAYMENT_NOTE_DAYS.find((days) => String(days) === event.target.value)
                  ))}
                  className={`${OPTION_CHIP_CLASS} bg-transparent ${paymentDays ? "border-[#084734] text-[#084734]" : "border-[#E3E0DB] text-[#615D59]"}`}
                >
                  <option value="">{paymentDays ? "결제 조건 빼기" : "결제 조건"}</option>
                  {QUOTE_PAYMENT_NOTE_DAYS.map((days) => <option key={days} value={days}>결제 {days}일 이내</option>)}
                </select>
              )
            }

            const automaticId = AUTOMATIC_QUOTE_NOTE_IDS.find((id) => id === preset.id)
            const automaticText = automatic && automaticId
              ? getAutomaticQuoteNoteLines(automatic.quote, automaticId).join("\n")
              : undefined
            const included = automatic && automaticId
              ? automatic.selected.includes(automaticId)
              : quoteNoteHasLine(value, preset.text)
            const unavailable = automaticText === "" && !included

            return (
              <button
                key={preset.id}
                type="button"
                title={automaticText === "" ? "이 견적의 배송·설치 항목이 없습니다." : automaticText ?? preset.text}
                aria-pressed={included}
                disabled={unavailable}
                onClick={() => {
                  if (automatic && automaticId) automatic.onToggle(automaticId, preset.text)
                  else onChange(included ? removeQuoteNoteLines(value, [preset.text]) : appendQuoteNoteLine(value, preset.text))
                }}
                className={`inline-flex h-6 items-center gap-0.5 rounded-full border px-2 text-[11px] transition-colors ${
                  included
                    ? "border-[#084734]/40 text-[#084734]"
                    : "border-[#E3E0DB] text-[#615D59] hover:border-[#084734] hover:text-[#111110]"
                } disabled:opacity-50`}
              >
                {included ? <Check className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
                {preset.label}
              </button>
            )
          })}
        </div>
      </div>
      {automaticLines && automaticLines.length > 0 && (
        <p className="whitespace-pre-line text-[12px] leading-[1.75] text-[#615D59]">{automaticLines.join("\n")}</p>
      )}

      <textarea
        id={id}
        value={value}
        rows={2}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        className={`${EDITABLE_CLASS} w-full resize-y text-[12.5px] leading-[1.75] text-[#31302E]`}
      />
    </div>
  )
}

export default function QuickQuoteComposer({
  open,
  onOpenChange,
  recentQuotes,
  onCreated,
  apiBase = "/api/portal",
  portalPartnerAccountId = null,
  initialTemplateId = "board_86",
  initialPresetId = null,
  initialQuantity = 1,
  initialDraft = null,
  supplierManagerOptions,
  teamTemplates,
  onSaveTemplate,
  onDeleteTemplate,
  displaySettings,
  prefill = null,
  distributorQuote,
  loadCustomerUnits,
}: QuickQuoteComposerProps) {
  const today = getTodayDateValue()
  const isPortalApi = apiBase === "/api/portal"
  const [portalMounted, setPortalMounted] = useState(false)
  const quotePriceFieldId = useId()
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  const [customers, setCustomers] = useState<CustomerListItem[]>([])
  const [deals, setDeals] = useState<DealListItem[]>([])
  const [loadingOptions, setLoadingOptions] = useState(false)
  // 수신 칸 하나로 고객을 정한다: 기존 고객 표기와 정확히 같으면 기존 고객, 아니면 새 고객.
  const [customerMode, setCustomerMode] = useState<"existing" | "new">("new")
  const [selectedCustomerId, setSelectedCustomerId] = useState("")
  const [recipientInput, setRecipientInput] = useState("")
  const [selectedDealId, setSelectedDealId] = useState("")
  const [newDealTitle, setNewDealTitle] = useState("")
  const [sheets, setSheets] = useState<ComposerSheet[]>(() => [
    buildSheet(initialTemplateId, initialPresetId, undefined, initialQuantity),
  ])
  const [shared, setShared] = useState<SharedQuoteFields>(() =>
    buildSharedFields(today, sheets[0]?.quote.generalNotes ?? "")
  )
  // 왼쪽 레일에서 마지막으로 고른 조합/템플릿(강조용). 품목을 손으로 바꾸면 풀린다.
  const [activePick, setActivePick] = useState<string | null>(null)
  const [showAllRecent, setShowAllRecent] = useState(false)
  const [showAllTemplates, setShowAllTemplates] = useState(false)
  const [toolsExpanded, setToolsExpanded] = useState(false)
  // 품목 카탈로그에서 방금 넣은 항목 — 잠깐 초록 체크로 바뀌어 "들어갔다"를 알려준다.
  const [justAddedId, setJustAddedId] = useState<string | null>(null)
  const justAddedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [deletingTemplateId, setDeletingTemplateId] = useState<string | null>(null)
  const [templateDeleteError, setTemplateDeleteError] = useState<string | null>(null)
  // 최근 견적 복제 직후 안내(고객만 비웠음 + 옛 단가 되돌리기)
  const [cloneSource, setCloneSource] = useState<{ customerName: string; title: string } | null>(null)
  // "이 구성을 템플릿으로 저장" 인라인 폼. name=null 이면 닫힘.
  const [templateDraftName, setTemplateDraftName] = useState<string | null>(null)
  const [templateSaveState, setTemplateSaveState] = useState<
    { status: "saving" } | { status: "saved"; name: string } | { status: "error"; message: string } | null
  >(null)
  const [submittingAction, setSubmittingAction] = useState<CreateAction | null>(null)
  const [reuseLoadingId, setReuseLoadingId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [shareSheet, setShareSheet] = useState<ShareSheetState | null>(null)
  const [showPreview, setShowPreview] = useState(false)
  const [browserDraft, setBrowserDraft] = useState<BrowserQuoteDraft | null>(null)
  const browserDraftActive = useRef(false)
  const [linkCopied, setLinkCopied] = useState(false)
  const [saveToast, setSaveToast] = useState<string | null>(null)
  // HW 견적 저장 시 총판 견적서 초안을 같이 만들지(주입됐을 때만 의미가 있다).
  const [distributorEnabled, setDistributorEnabled] = useState(true)
  // 매칭된 고객의 승인 오더 누적 수량(품목 코드별) — 구간가 추천용.
  const [customerUnits, setCustomerUnits] = useState<{ customerId: string; units: Record<string, number> } | null>(null)
  const [errorToast, setErrorToast] = useState<ErrorToastState | null>(null)
  // 공급자 담당자 override(제품군별). 비우면 공급자 블록 기본값(SW=클래스인 매니저, HW=퀴드러닝 담당자).
  const [managers, setManagers] = useState<Record<QuoteProductLine, ManagerOverride>>({
    hardware: EMPTY_MANAGER,
    software: EMPTY_MANAGER,
  })
  // 정보 라인(금액 없는 note_only) 인라인 추가 폼 — 어느 장에 붙일지
  const [noteLineOpenFor, setNoteLineOpenFor] = useState<QuoteProductLine | null>(null)
  const [chargeMenuFor, setChargeMenuFor] = useState<QuoteProductLine | null>(null)
  const draggedLineRef = useRef<{ sheet: QuoteProductLine; index: number; pointerId: number } | null>(null)
  const [dropLine, setDropLine] = useState<{ sheet: QuoteProductLine; index: number } | null>(null)
  // 견적 할인 입력 중인 값(빈 칸·0 도 그대로 둔다). 실제 할인은 sheet.quote.quoteDiscount 에 정리돼 들어간다.
  const [discountDrafts, setDiscountDrafts] = useState<Partial<Record<QuoteProductLine, DiscountDraft>>>({})
  const [noteLineTitle, setNoteLineTitle] = useState("")
  const [noteLineText, setNoteLineText] = useState("")
  // ClassIn Business 충전형: 200만원 미만 예외 발행 확인 모달 상태
  const [underMinModalOpen, setUnderMinModalOpen] = useState(false)
  const [pendingRechargeAmount, setPendingRechargeAmount] = useState<number | null>(null)
  const [underMinConfirmed, setUnderMinConfirmed] = useState(false)
  const [pendingSubmitAction, setPendingSubmitAction] = useState<CreateAction | null>(null)
  const errorToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  // '저장'은 작성 창을 닫지 않는다. 같은 장을 다시 저장·보내면 새 견적이 아니라 그 견적의 다음 버전으로 올린다
  // (예전에는 저장 후 보내기를 누르면 같은 내용의 견적이 2건 생겼다). 창을 새로 열면 비운다.
  const savedDocsRef = useRef<Partial<Record<QuoteProductLine, SavedQuoteDoc>>>({})
  // 프리필은 이번 open 세션에서 한 번만 적용한다(사용자가 이후 수동 변경하면 덮어쓰지 않음).
  const prefillAppliedRef = useRef(false)
  const hasPrefillTarget = Boolean(prefill?.dealId || prefill?.customerId)

  const managerOptions = useMemo(() => supplierManagerOptions ?? [], [supplierManagerOptions])
  const hasManagerOptions = managerOptions.length > 0

  useEffect(() => {
    setPortalMounted(true)
  }, [])

  useEffect(() => {
    if (!open || !portalMounted) return
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    closeButtonRef.current?.focus()
    return () => previousFocus?.focus()
  }, [open, portalMounted])

  useEffect(() => {
    if (!open) return

    const previousBodyOverflow = document.body.style.overflow
    const previousHtmlOverflow = document.documentElement.style.overflow

    document.body.style.overflow = "hidden"
    document.documentElement.style.overflow = "hidden"

    return () => {
      document.body.style.overflow = previousBodyOverflow
      document.documentElement.style.overflow = previousHtmlOverflow
    }
  }, [open])

  // 목록이 도착하면 현재 담당자명을 드롭다운 값과 한 번 맞춘다(사용자가 고르면 그 값을 유지).
  useEffect(() => {
    if (!hasManagerOptions) return
    setManagers((current) => {
      let changed = false
      const next = { ...current }
      for (const line of ["hardware", "software"] as const) {
        const entry = current[line]
        if (entry.selection || !entry.name.trim()) continue
        const matched = managerOptions.find((option) => option.name === entry.name.trim())
        next[line] = { ...entry, selection: matched ? matched.name : MANAGER_CUSTOM_VALUE }
        changed = true
      }
      return changed ? next : current
    })
  }, [hasManagerOptions, managerOptions, managers.hardware.name, managers.software.name])

  function handleManagerSelectionChange(line: QuoteProductLine, value: string) {
    setManagers((current) => {
      const entry = current[line]
      if (value === MANAGER_CUSTOM_VALUE) return { ...current, [line]: { ...entry, selection: value } }
      // "기본 담당자" — override 를 비워 공급자 블록 기본값으로 되돌린다.
      if (!value) return { ...current, [line]: EMPTY_MANAGER }
      const option = managerOptions.find((item) => item.name === value)
      if (!option) return current
      return {
        ...current,
        [line]: {
          selection: value,
          name: option.name,
          phone: option.phone?.trim() || entry.phone,
        },
      }
    })
  }

  function setManagerField(line: QuoteProductLine, field: "name" | "phone", value: string) {
    setManagers((current) => ({ ...current, [line]: { ...current[line], [field]: value } }))
  }

  // 공급자 블록은 템플릿이 정하고(SW=클래스인 / HW=퀴드러닝), 담당자·연락처만 작성자가 덮어쓴다.
  function supplierFor(sheet: ComposerSheet) {
    const defaults = resolveQuoteSupplier(sheet.templateId)
    const override = managers[sheet.line]
    return {
      ...defaults,
      supplierContactName: override.name.trim() || defaults.supplierContactName,
      supplierContactPhone: override.phone.trim() || defaults.supplierContactPhone,
    }
  }

  const sortedCustomers = useMemo(
    () => [...customers].sort((left, right) => left.customer.name.localeCompare(right.customer.name, "ko")),
    [customers]
  )
  const selectedCustomer =
    customerMode === "existing"
      ? sortedCustomers.find((item) => item.customer.id === selectedCustomerId)?.customer ?? null
      : null
  const availableDeals = useMemo(
    () =>
      customerMode === "existing" && selectedCustomerId
        ? deals.filter((deal) => deal.customer_id === selectedCustomerId)
        : [],
    [customerMode, deals, selectedCustomerId]
  )
  const activeCustomerName = initialDraft?.customerName ??
    (customerMode === "existing" ? selectedCustomer?.name ?? "" : recipientInput.trim())
  const customerReady = Boolean(initialDraft ||
    (customerMode === "existing" ? selectedCustomer : recipientInput.trim()))
  // 누적 대수 넛지는 등록 고객과 정확히 매칭됐을 때만(새 고객·부분 일치에는 보이지 않는다).
  const matchedCustomerId = customerMode === "existing" && selectedCustomer ? selectedCustomerId : ""
  // 이 고객이 이전에 산 대수 — 고객 단가 누적 구간가 추천과 총판 공급가 구간이 같은 누적 대수를 본다.
  const priorUnitsByItemCode =
    matchedCustomerId && customerUnits?.customerId === matchedCustomerId ? customerUnits.units : undefined

  useEffect(() => {
    if (!open || !loadCustomerUnits || !matchedCustomerId) return
    if (customerUnits?.customerId === matchedCustomerId) return
    let cancelled = false
    loadCustomerUnits(matchedCustomerId)
      .then((units) => {
        if (!cancelled) setCustomerUnits({ customerId: matchedCustomerId, units })
      })
      .catch(() => {
        // 추천은 보조 기능 — 실패하면 조용히 넘어간다(견적 작성은 그대로).
        if (!cancelled) setCustomerUnits({ customerId: matchedCustomerId, units: {} })
      })
    return () => {
      cancelled = true
    }
  }, [customerUnits?.customerId, loadCustomerUnits, matchedCustomerId, open])

  /** 저장·화면에 쓰는 한 장의 최종 견적(수신·조건·메모·공급자를 합쳐 finalize). */
  function composeSheetQuote(sheet: ComposerSheet) {
    const quote: PartnerQuoteDetailsInput = {
      ...sheet.quote,
      ...supplierFor(sheet),
      lineItems: sheet.quote.lineItems?.map(getLineWithDefaultDiscountPrice),
      templateId: sheet.templateId,
      optionSelections: writeAutomaticQuoteNotes(sheet.optionSelections, shared.automaticNotes),
      recipientCompanyName: activeCustomerName,
      referenceName: shared.referenceName,
      issuedAt: shared.issuedAt || today,
      validUntil: shared.validUntil,
      vatIncluded: shared.vatIncluded,
      vatPolicyLabel: undefined,
      // 공급자·담당자를 변경했으면 이전 담당자 연락처 대신 새 견적 정보로 채운다.
      footerContactText: undefined,
      specialTerms: shared.specialTerms,
    }
    return finalizeStandardQuoteDetails(
      {
        ...quote,
        generalNotes: writeQuoteGeneralNotes(shared.generalNotes, quote, shared.automaticNotes),
      },
      sheet.templateId
    )
  }

  const composedSheets = sheets.map((sheet) => {
    const quote = composeSheetQuote(sheet)
    return { sheet, quote, totals: calculateStandardQuoteTotals(quote.lineItems, quote.vatIncluded ?? true, quote.quoteDiscount) }
  })
  // 품목이 없는 장은 틀만 화면에 남고 생성·저장·장 수 계산에서 빠진다.
  const quotableSheets = composedSheets.filter((entry) => sheetHasQuotableItems(entry.sheet))
  const isSplit = quotableSheets.length > 1
  const composerMode = quoteComposerMode(sheets[0]?.templateId ?? initialTemplateId)
  const hiddenTemplateIds = displaySettings?.preferences.hiddenTemplateIds ?? []
  const showRecentQuotes = displaySettings?.preferences.showRecentQuotes ?? true
  const showTemplates = displaySettings?.preferences.showTemplates ?? true
  const visibleTemplates = STANDARD_QUOTE_TEMPLATES.filter((template) => !isRetiredQuoteTemplate(template.id) && quoteComposerMode(template.id) === composerMode && !hiddenTemplateIds.includes(`base:${template.id}`))
  const hardwareSheet = sheets.find((sheet) => sheet.line === "hardware")
  const quickChargeSheet = hardwareSheet ?? sheets[0]
  const visibleCatalogItems = QUICK_ADD_RAIL_ITEMS.filter((item) =>
    quoteComposerMode(item.templateId) === composerMode
  )
  const visibleTeamTemplates = (teamTemplates ?? []).filter((template) => quoteComposerMode(inferStandardQuoteTemplateId(template.details)) === composerMode && !hiddenTemplateIds.includes(template.id))
  const templateCount = visibleTeamTemplates.length + visibleTemplates.length
  const displayedTeamTemplates = showAllTemplates ? visibleTeamTemplates : visibleTeamTemplates.slice(0, QUOTE_WORKSPACE_PREVIEW_LIMIT)
  const displayedBaseTemplates = showAllTemplates ? visibleTemplates : visibleTemplates.slice(0, Math.max(0, QUOTE_WORKSPACE_PREVIEW_LIMIT - displayedTeamTemplates.length))
  const grandTotalAll = quotableSheets.reduce((sum, entry) => sum + entry.totals.grandTotalAmount, 0)
  const lineItemCount = quotableSheets.reduce((sum, entry) => sum + (entry.sheet.quote.lineItems?.length ?? 0), 0)
  const canCreateQuote = customerReady && lineItemCount > 0
  const hasNoExpiration = !shared.validUntil
  const validityPresetValue = hasNoExpiration
    ? "none"
    : [7, 14, 30].find((days) => shared.validUntil === addDays(shared.issuedAt || today, days))?.toString() ??
      "custom"
  const preflightChecks = [
    { label: customerReady ? "수신" : "수신 비어 있음", ok: customerReady },
    { label: `품목 ${lineItemCount}개`, ok: lineItemCount > 0 },
    { label: isSplit ? "견적서 2장" : quotableSheets.length === 0 ? "견적서 0장" : "견적서 1장", ok: quotableSheets.length > 0 },
    { label: hasNoExpiration ? "유효기한 없음" : "유효기한", ok: true },
  ]
  // 복제해 온 단가 중 지금 정가와 다른 행(옛 단가)
  const staleLines = cloneSource
    ? sheets.flatMap((sheet) =>
        (sheet.quote.lineItems ?? [])
          .map((line, lineIndex) => ({ sheet, line, lineIndex, listPrice: getListPrice(line) }))
          .filter((item) => item.listPrice != null && item.line.unitPrice != null && item.line.unitPrice !== item.listPrice)
      )
    : []

  const rechargeSheet = sheets.find((sheet) => sheet.templateId === "business_recharge") ?? null
  const rechargeLine = (rechargeSheet?.quote.lineItems ?? []).find(
    (line) => line.itemCode === RECHARGE_ITEM_CODE || line.optionGroupId === "main_product"
  )
  const currentRechargeAmount = rechargeLine?.unitPrice ?? RECHARGE_MIN_AMOUNT

  const comboTotals = useMemo(
    () =>
      Object.fromEntries(
        QUICK_COMBOS.map((combo) => [
          combo.id,
          combo.parts.reduce((sum, part) => sum + sheetSubtotal(buildSheet(part.templateId, part.presetId)), 0),
        ])
      ),
    []
  )
  const templateTotals = useMemo(
    () =>
      Object.fromEntries(
        STANDARD_QUOTE_TEMPLATES.map((template) => [
          template.id,
          sheetSubtotal(buildSheet(template.id)),
        ])
      ),
    []
  )

  async function handleDeleteTemplate(template: QuickQuoteTeamTemplate) {
    if (!onDeleteTemplate || deletingTemplateId || !window.confirm(`'${template.label}' 템플릿을 삭제할까요? 이미 만든 견적서는 그대로 유지됩니다.`)) return
    setDeletingTemplateId(template.id)
    setTemplateDeleteError(null)
    try {
      await onDeleteTemplate(template.id)
      setActivePick((current) => current === `team:${template.id}` ? null : current)
    } catch (deleteError) {
      setTemplateDeleteError(deleteError instanceof Error ? deleteError.message : "템플릿을 삭제하지 못했습니다.")
    } finally {
      setDeletingTemplateId(null)
    }
  }

  function showErrorToast(message: string, title?: string) {
    if (errorToastTimerRef.current) {
      clearTimeout(errorToastTimerRef.current)
    }
    setErrorToast({
      title: title ?? (isInputFixMessage(message) ? "입력 확인 필요" : "견적서 생성 실패"),
      message,
    })
    errorToastTimerRef.current = setTimeout(() => setErrorToast(null), 3200)
  }

  useEffect(() => {
    if (!open || initialDraft) return

    let alive = true
    setLoadingOptions(true)
    setError(null)

    Promise.allSettled([
      portalFetch(`${apiBase}/customers`).then(async (response) => {
        if (!response.ok) throw new Error("고객 목록을 불러오지 못했습니다.")
        return (await response.json()) as CustomerPayload
      }),
      portalFetch(`${apiBase}/deals`).then(async (response) => {
        if (!response.ok) throw new Error("거래 목록을 불러오지 못했습니다.")
        return (await response.json()) as DealPayload
      }),
    ]).then((results) => {
      if (!alive) return

      const [customerResult, dealResult] = results
      const nextCustomers =
        customerResult.status === "fulfilled" ? customerResult.value.customers ?? [] : []
      const nextDeals = dealResult.status === "fulfilled" ? dealResult.value.deals ?? [] : []

      setCustomers((current) => mergeCustomerListItems(nextCustomers, current))
      setDeals((current) => mergeDealListItems(nextDeals, current))
      if (customerResult.status === "rejected" || dealResult.status === "rejected") {
        setError("고객 또는 거래 목록 일부를 불러오지 못했습니다. 수신 칸에 이름을 직접 입력하면 새 고객으로 저장됩니다.")
      }
      setLoadingOptions(false)
    })

    return () => {
      alive = false
    }
  }, [apiBase, initialDraft, open])

  useEffect(() => {
    if (!open) return
    prefillAppliedRef.current = false
    savedDocsRef.current = {}
    browserDraftActive.current = false
    setBrowserDraft(initialDraft ? null : readBrowserQuoteDraft())
    setCustomerMode(initialDraft || hasPrefillTarget ? "existing" : "new")
    setSelectedCustomerId(prefill?.customerId ?? "")
    // 신규 고객 모드(딜/고객 타깃 없음)로 진입하면 customerName 프리필을 수신 칸에 1회 채운다.
    setRecipientInput(initialDraft?.customerName ?? prefill?.customerName?.trim() ?? "")
    setSelectedDealId(prefill?.dealId ?? "")
    setNewDealTitle("")
    const initialSheet = initialDraft
      ? restoreSheet(initialDraft.details)
      : buildSheet(initialTemplateId, initialPresetId, undefined, initialQuantity)
    if (initialDraft) {
      savedDocsRef.current[initialSheet.line] = {
        dealId: initialDraft.deal.id,
        document: initialDraft.document,
        versionId: initialDraft.version.id,
        versionNumber: initialDraft.version.version_number,
      }
    }
    setDiscountDrafts({})
    setSheets([initialSheet])
    setShared(initialDraft ? restoreSharedFields(initialSheet.quote, today) : buildSharedFields(today, initialSheet.quote.generalNotes ?? ""))
    setActivePick(null)
    setCloneSource(null)
    setTemplateDraftName(null)
    setTemplateSaveState(null)
    // SW 견적만 클래스인 명의라 로그인 관리자를 자동 채운다.
    // HW는 퀴드러닝 담당자가 기본값이므로 비워둔 채로 시작한다(기존 발행물과 동일).
    const adminName = typeof window === "undefined" ? null : window.sessionStorage.getItem("admin_name")
    setManagers(initialDraft
      ? restoreManagers([initialSheet])
      : { hardware: EMPTY_MANAGER, software: { ...EMPTY_MANAGER, name: adminName ?? "" } })
    setSubmittingAction(null)
    setReuseLoadingId(null)
    setShareSheet(null)
    setShowPreview(false)
    setLinkCopied(false)
    setSaveToast(null)
    setErrorToast(null)
    setNoteLineOpenFor(null)
    setChargeMenuFor(null)
    draggedLineRef.current = null
    setDropLine(null)
    setNoteLineTitle("")
    setNoteLineText("")
    setUnderMinModalOpen(false)
    setPendingRechargeAmount(null)
    setUnderMinConfirmed(false)
    setPendingSubmitAction(null)
    setDistributorEnabled(true)
    setCustomerUnits(null)
    setError(null)
  }, [hasPrefillTarget, initialDraft, initialPresetId, initialQuantity, initialTemplateId, open, prefill?.customerId, prefill?.customerName, prefill?.dealId, today])

  useEffect(() => {
    return () => {
      if (errorToastTimerRef.current) {
        clearTimeout(errorToastTimerRef.current)
      }
      if (justAddedTimerRef.current) {
        clearTimeout(justAddedTimerRef.current)
      }
    }
  }, [])

  function flashCatalogAdded(id: string) {
    if (justAddedTimerRef.current) clearTimeout(justAddedTimerRef.current)
    setJustAddedId(id)
    justAddedTimerRef.current = setTimeout(() => setJustAddedId(null), 900)
  }

  // 딜/고객 프리필 — 목록 로드가 끝난 뒤 한 번만 고객·거래를 선택한다.
  // 자동은 '선택 제안'까지이며, 새 고객을 암묵 생성하지 않는다.
  useEffect(() => {
    if (!open || loadingOptions) return
    if (!hasPrefillTarget || prefillAppliedRef.current) return

    const customerId = prefill?.dealId
      ? deals.find((item) => item.id === prefill.dealId)?.customer_id
      : prefill?.customerId
    // 딜이 아직 안 보이면 다음 로드까지 대기(적용 마킹하지 않음).
    if (!customerId) return
    const customer = customers.find((item) => item.customer.id === customerId)
    if (!customer) return

    prefillAppliedRef.current = true
    setCustomerMode("existing")
    setSelectedCustomerId(customer.customer.id)
    setRecipientInput(customerLabel(customer.customer))
    setSelectedDealId(prefill?.dealId ?? "")
  }, [customers, deals, hasPrefillTarget, loadingOptions, open, prefill?.customerId, prefill?.dealId])

  useEffect(() => {
    if (!open || customerMode !== "existing") return
    // 프리필이 아직 목록에서 딜/고객을 확정하기 전에는 시드된 selectedDealId를 지우지 않는다.
    if (hasPrefillTarget && !prefillAppliedRef.current) return
    if (selectedDealId && !availableDeals.some((deal) => deal.id === selectedDealId)) {
      setSelectedDealId("")
    }
  }, [availableDeals, customerMode, hasPrefillTarget, open, selectedDealId])

  function handleRecipientChange(text: string) {
    setRecipientInput(text)
    const match = sortedCustomers.find((item) => customerLabel(item.customer) === text.trim())
    setCustomerMode(match ? "existing" : "new")
    setSelectedCustomerId(match?.customer.id ?? "")
    setSelectedDealId("")
  }

  function patchShared(patch: Partial<SharedQuoteFields>) {
    setShared((current) => ({ ...current, ...patch }))
  }

  function toggleAutomaticNote(id: AutomaticQuoteNoteId, oldText: string) {
    setShared((current) => current.automaticNotes.includes(id) ? {
      ...current,
      automaticNotes: current.automaticNotes.filter((selected) => selected !== id),
    } : {
      ...current,
      automaticNotes: [...current.automaticNotes, id],
      generalNotes: removeQuoteNoteLines(current.generalNotes, [oldText]),
    })
  }

  function setValidityDays(days: number | null) {
    setShared((current) => ({
      ...current,
      validUntil: days == null ? undefined : addDays(current.issuedAt || today, days),
    }))
  }

  function updateSheet(line: QuoteProductLine, update: (sheet: ComposerSheet) => ComposerSheet | null) {
    setSheets((current) =>
      current.flatMap((sheet) => {
        if (sheet.line !== line) return [sheet]
        const next = update(sheet)
        return next ? [next] : []
      })
    )
  }

  /** 템플릿 기준으로 한 장을 다시 짠다(옵션·대표 수량·대표 단가가 바뀔 때). 사용자 추가 행은 유지된다. */
  function rebuildSheet(
    sheet: ComposerSheet,
    next: {
      optionSelections?: StandardQuoteOptionSelections
      baseQuantity?: number
      lineItems?: PartnerQuoteLineItemInput[]
    } = {}
  ): ComposerSheet {
    const optionSelections = next.optionSelections ?? sheet.optionSelections
    return stripRemovedMain({
      ...sheet,
      optionSelections,
      quote: buildConfigurableStandardQuoteDetails({
        templateId: sheet.templateId,
        input: {
          ...sheet.quote,
          lineItems: next.lineItems ?? sheet.quote.lineItems,
          templateId: sheet.templateId,
          optionSelections,
        },
        optionSelections,
        baseQuantity: next.baseQuantity ?? getMainQuantity(sheet),
      }),
    })
  }

  function withLineItems(sheet: ComposerSheet, lineItems: PartnerQuoteLineItemInput[]): ComposerSheet {
    return {
      ...sheet,
      quote: finalizeStandardQuoteDetails({ ...sheet.quote, lineItems }, sheet.templateId),
    }
  }

  /** 견적 할인 — 입력 칸 값은 draft 로 두고, 정리된 할인만 견적에 넣어 합계를 다시 계산한다. */
  function updateSheetDiscount(line: QuoteProductLine, draft: DiscountDraft | null) {
    setDiscountDrafts((current) => {
      const next = { ...current }
      if (draft) next[line] = draft
      else delete next[line]
      return next
    })
    const value = draft ? parseNumericInput(draft.value) : undefined
    const discount: QuoteDiscountInput | undefined =
      draft && value != null && value > 0
        ? { mode: draft.mode, value, label: draft.label.trim() || undefined }
        : undefined
    updateSheet(line, (sheet) => ({
      ...sheet,
      quote: finalizeStandardQuoteDetails({ ...sheet.quote, quoteDiscount: discount }, sheet.templateId),
    }))
  }

  function setSheetOption(line: QuoteProductLine, groupId: string, value: string | boolean) {
    setActivePick(null)
    updateSheet(line, (sheet) =>
      rebuildSheet(sheet, { optionSelections: { ...sheet.optionSelections, [groupId]: value } })
    )
  }

  function quoteLineFieldId(sheet: QuoteProductLine, itemCode: string, field: "price" | "name") {
    return `${quotePriceFieldId}-${sheet}-${itemCode}-${field}`
  }

  function focusQuoteLineField(sheet: QuoteProductLine, itemCode: string, field: "price" | "name" = "price") {
    window.requestAnimationFrame(() => {
      const input = document.getElementById(quoteLineFieldId(sheet, itemCode, field))
      if (!(input instanceof HTMLInputElement)) return
      input.focus()
      input.select()
    })
  }

  function addQuoteCharge(line: QuoteProductLine, kind: QuoteChargeOption) {
    const presetCode = QUOTE_CHARGE_OPTIONS[kind].itemCode
    const itemCode = kind === "custom" ? `${presetCode}-${crypto.randomUUID()}` : presetCode
    setChargeMenuFor(null)
    setActivePick(null)
    updateSheet(line, (sheet) => {
      const items = sheet.quote.lineItems ?? []
      if (items.some((item) => item.itemCode === itemCode)) return sheet
      return withLineItems(sheet, [...items, createQuoteChargeLine(kind, itemCode, items.length + 1)])
    })
    focusQuoteLineField(line, itemCode, kind === "custom" ? "name" : "price")
  }

  function moveLine(line: QuoteProductLine, from: number, to: number) {
    setActivePick(null)
    updateSheet(line, (sheet) => {
      const items = sheet.quote.lineItems ?? []
      const reordered = moveQuoteLine(items, from, to)
      return reordered === items ? sheet : withLineItems(sheet, reordered)
    })
  }

  function quoteRowAtPoint(sheet: QuoteProductLine, x: number, y: number) {
    const row = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-quote-line-index]")
    return row?.dataset.quoteSheet === sheet ? Number(row.dataset.quoteLineIndex) : undefined
  }

  function clearLineDrag() {
    draggedLineRef.current = null
    setDropLine(null)
  }

  function updateLine(line: QuoteProductLine, lineIndex: number, patch: Partial<PartnerQuoteLineItemInput>) {
    updateSheet(line, (sheet) => {
      const items = sheet.quote.lineItems ?? []
      const target = items[lineIndex]
      if (!target) return sheet
      const updated = { ...target, ...patch }
      const detachCamera = target.optionGroupId === "camera_bundle" && patch.quantity != null
      const updatedLine = detachCamera
        ? { ...updated, optionGroupId: undefined, optionId: undefined, isUserAdded: true, quantityLocked: false }
        : updated
      const nextItems = items.map((item, index) => index === lineIndex ? updatedLine : item)
      if (detachCamera) {
        return rebuildSheet(sheet, {
          lineItems: nextItems,
          optionSelections: { ...sheet.optionSelections, camera_bundle: false },
        })
      }
      // 대표 품목의 수량·단가는 딸린 행(벽걸이 수량, 구독 약정 총액 문구)에 번지므로 템플릿으로 다시 짠다.
      if (target.optionGroupId === "main_product" && (patch.quantity != null || "unitPrice" in patch)) {
        return rebuildSheet(sheet, {
          lineItems: nextItems,
          baseQuantity:
            patch.quantity != null ? Math.max(1, Math.round(Number(patch.quantity) || 1)) : undefined,
        })
      }
      return withLineItems(sheet, nextItems)
    })
  }

  function nudgeLineQuantity(line: QuoteProductLine, lineIndex: number, delta: number) {
    const target = sheets.find((sheet) => sheet.line === line)?.quote.lineItems?.[lineIndex]
    if (!target || !canEditLineQuantity(target)) return
    const current = Math.round(Number(target.quantity ?? 1))
    const quantity = Math.max(1, current + delta)
    if (quantity === current) return
    setActivePick(null)
    updateLine(line, lineIndex, { quantity, ...(isStandOptionLine(target) ? { quantityLocked: false } : {}) })
  }

  /** 옵션에서 생긴 행은 옵션을 끄는 방식으로만 지운다(지워도 다시 생기지 않게). */
  function getOptionOffValue(sheet: ComposerSheet, line: PartnerQuoteLineItemInput) {
    const group = getStandardQuoteOptionGroups(sheet.templateId).find((item) => item.id === line.optionGroupId)
    if (!group) return undefined
    if (group.control === "toggle") return false
    return group.options.some((option) => option.value === "none") ? "none" : undefined
  }

  function canRemoveLine(sheet: ComposerSheet, line: PartnerQuoteLineItemInput) {
    if (line.isUserAdded === true || line.optionGroupId === "main_product") return true
    return getOptionOffValue(sheet, line) !== undefined
  }

  function removeLine(line: QuoteProductLine, lineIndex: number) {
    setActivePick(null)
    updateSheet(line, (sheet) => {
      const items = sheet.quote.lineItems ?? []
      const target = items[lineIndex]
      if (!target) return sheet
      // 대표 품목을 지워도 장(틀)은 남기고 그 행만 뺀다. 품목이 하나도 안 남으면 생성 단계에서 건너뛴다.
      if (target.optionGroupId === "main_product") {
        return withLineItems(
          { ...sheet, mainRemoved: true },
          renumberQuoteLines(items.filter((_, index) => index !== lineIndex))
        )
      }
      if (target.isUserAdded === true) {
        // finalize 는 기존 lineNumber 를 존중하므로 삭제 후 번호를 다시 매긴다(번호 구멍 방지).
        return withLineItems(sheet, renumberQuoteLines(items.filter((_, index) => index !== lineIndex)))
      }
      const offValue = getOptionOffValue(sheet, target)
      if (offValue === undefined || !target.optionGroupId) return sheet
      return rebuildSheet(sheet, {
        optionSelections: { ...sheet.optionSelections, [target.optionGroupId]: offValue },
      })
    })
  }

  /** 품목 카탈로그: 해당 공급자 견적서가 없으면 새 장을 열고, 있으면 그 표에 행을 더한다. */
  function handleCatalogAdd(item: QuickAddRailItem) {
    setActivePick(null)
    const line = sheetLineOf(item.templateId)
    const sheet = sheets.find((entry) => entry.line === line)

    if (!sheet) {
      const mounting = item.id === "stand" || item.id === "wall_mount" ? { mounting_option: item.id } : undefined
      setSheets((current) => withSheet(current, buildSheet(item.templateId, item.presetId, mounting)))
      return
    }

    const isMainOfSheet =
      item.templateId === sheet.templateId &&
      item.id !== "stand" &&
      item.id !== "wall_mount" &&
      (item.id === "bundle_86_t1_wall" ? isBundleSheet(sheet) : !(item.id === "board_86" && isBundleSheet(sheet)))
    if (isMainOfSheet) {
      updateSheet(line, (current) =>
        current.mainRemoved
          ? rebuildSheet({ ...current, mainRemoved: false }, { baseQuantity: 1 })
          : rebuildSheet(current, { baseQuantity: getMainQuantity(current) + 1 })
      )
      return
    }

    // 패키지(녹화 세트·번들)를 단품 장(칠판·카메라)에 누르면 행을 덧붙이지 않고 장을 패키지로 바꾼다.
    // 덧붙이면 시작 장의 칠판과 세트의 칠판이 겹쳐 두 대짜리 견적(630만 + 830만)이 된다.
    // 작성자가 직접 넣은 행이 있거나 이미 패키지 장이면 행으로 덧붙여 세트를 섞을 수 있게 둔다.
    const hasUserRows = (sheet.quote.lineItems ?? []).some((entry) => entry.isUserAdded === true)
    if (item.group === "package" && item.presetId && !isPackageSheet(sheet) && !hasUserRows) {
      const quantity = getMainQuantity(sheet)
      const discount = sheet.quote.quoteDiscount
      const replaced = rebuildSheet(buildSheet(item.templateId, item.presetId), { baseQuantity: quantity })
      setSheets((current) =>
        withSheet(current, {
          ...replaced,
          quote: finalizeStandardQuoteDetails(
            { ...replaced.quote, quoteDiscount: discount, showDiscountDetails: sheet.quote.showDiscountDetails },
            replaced.templateId
          ),
        })
      )
      return
    }

    if ((item.id === "stand" || item.id === "wall_mount") && (sheet.templateId === "board_86" || sheet.templateId === "board_75")) {
      setSheetOption(line, "mounting_option", item.id)
      return
    }

    updateSheet(line, (current) => {
      const items = current.quote.lineItems ?? []
      const existingIndex = items.findIndex(
        (entry) => entry.itemCode === item.sku && entry.isUserAdded === true
      )
      if (existingIndex >= 0) {
        return withLineItems(
          current,
          items.map((entry, index) =>
            index === existingIndex ? { ...entry, quantity: Number(entry.quantity ?? 0) + 1 } : entry
          )
        )
      }
      return withLineItems(
        current,
        renumberQuoteLines([
          ...items,
          {
            sortOrder: items.length + 1,
            lineNumber: items.length + 1,
            itemType: line === "software" ? "service" : "hardware",
            itemCode: item.sku,
            itemName: item.label,
            itemDescription: item.description,
            quantity: 1,
            quantityUnit: item.quantityUnit,
            unitPrice: item.price,
            vatIncluded: true,
            lineStatus: "priced",
            billingMode: "included_in_quote",
            isOptional: true,
            isUserAdded: true,
            priceLocked: false,
            quantityLocked: false,
          },
        ])
      )
    })
  }

  function applyCombo(combo: (typeof QUICK_COMBOS)[number]) {
    setDiscountDrafts({})
    setSheets(combo.parts.reduce<ComposerSheet[]>(
      (list, part) => withSheet(list, buildSheet(part.templateId, part.presetId)),
      []
    ))
    setActivePick(combo.id)
    setCloneSource(null)
    setUnderMinConfirmed(false)
  }

  function applyTemplate(templateId: StandardQuoteTemplateId) {
    setDiscountDrafts({})
    setSheets([buildSheet(templateId)])
    setActivePick(`template:${templateId}`)
    setCloneSource(null)
    setUnderMinConfirmed(false)
  }

  /** 저장된 견적 구성 한 건을 한 장으로 펼친다(최근 견적 복제·팀 템플릿 공용). */
  function loadQuoteDetails(details: PartnerQuoteDetailsInput) {
    const templateId = inferStandardQuoteTemplateId(details)
    const optionSelections =
      (details.optionSelections as StandardQuoteOptionSelections | undefined) ??
      getStandardQuoteDefaultSelections(templateId)
    const quote = finalizeStandardQuoteDetails(
      {
        ...details,
        templateId,
        optionSelections,
        recipientCompanyName: undefined,
        recipientContactName: undefined,
        recipientPhone: undefined,
        recipientEmail: undefined,
      },
      templateId
    )
    setDiscountDrafts({})
    // 대표 품목을 지운 채 저장된 견적이면 그 상태를 이어받는다 — 옵션을 바꿔도 대표 행이 되살아나지 않게.
    const mainRemoved = inferMainRemoved(quote, templateId)
    setSheets([{ line: sheetLineOf(templateId), templateId, optionSelections, quote, mainRemoved }])
    const validityDays = daysBetween(details.issuedAt, details.validUntil)
    const automaticNotes = readAutomaticQuoteNotes(optionSelections)
    setShared((current) => ({
      ...current,
      issuedAt: today,
      validUntil: details.validUntil ? addDays(today, validityDays ?? 7) : undefined,
      vatIncluded: details.vatIncluded ?? true,
      generalNotes: readQuoteGeneralNotes(quote, automaticNotes),
      specialTerms: quote.specialTerms ?? "",
      automaticNotes,
    }))
    setUnderMinConfirmed(false)
  }

  function applyTeamTemplate(template: QuickQuoteTeamTemplate) {
    loadQuoteDetails(template.details)
    setActivePick(`team:${template.id}`)
    setCloneSource(null)
  }

  function resumeBrowserDraft(draft: BrowserQuoteDraft) {
    const restored = draft.quotes.map(restoreSheet)
    setSheets(restored)
    setShared(restoreSharedFields(restored[0].quote, today))
    setManagers(restoreManagers(restored))
    setNewDealTitle(draft.dealTitle)
    setDiscountDrafts({})
    setActivePick(null)
    setCloneSource(null)
    browserDraftActive.current = true
    setBrowserDraft(null)
  }

  async function handleReuseQuote(item: RecentQuoteOption) {
    setReuseLoadingId(item.id)
    setError(null)

    try {
      // include=viewer 여야 version(structured_json)이 함께 온다. 기본 응답은 { quote } 뿐이다.
      const response = await portalFetch(`${apiBase}/quotes/${item.id}?include=viewer`)
      if (!response.ok) {
        throw new Error("기존 견적을 불러오지 못했습니다.")
      }

      const payload = (await response.json()) as QuoteFetchPayload
      const normalized = normalizeQuoteDetailsFromStructuredJson(payload.version?.structured_json, {
        customerName: payload.deal?.customer_name ?? item.customerName,
        validUntil: payload.version?.valid_until,
      })
      // 판매 중단 상품(구독형 AI Suite)은 복제로도 새 견적을 만들지 않는다.
      if (isRetiredQuoteTemplate(inferStandardQuoteTemplateId(normalized))) {
        throw new Error("판매가 중단된 상품(구독형 AI Suite) 견적은 복제할 수 없습니다.")
      }
      loadQuoteDetails({ ...normalized, generatedFromVersionId: payload.version?.id })
      // 품목·단가·조건·메모는 그대로, 고객(수신·참조·거래)만 비운다.
      setCustomerMode("new")
      setSelectedCustomerId("")
      setRecipientInput("")
      setSelectedDealId("")
      setNewDealTitle("")
      patchShared({ referenceName: "" })
      setActivePick(`recent:${item.id}`)
      setCloneSource({
        customerName: payload.deal?.customer_name ?? item.customerName,
        title: payload.version?.title ?? item.title,
      })
    } catch (reuseError) {
      setError(
        reuseError instanceof Error
          ? reuseError.message
          : "최근 견적 복제에 실패했습니다."
      )
    } finally {
      setReuseLoadingId(null)
    }
  }

  function resetStalePrices() {
    for (const stale of staleLines) {
      updateLine(stale.sheet.line, stale.lineIndex, { unitPrice: stale.listPrice })
    }
  }

  function addInformationalLine(line: QuoteProductLine) {
    const itemName = noteLineTitle.trim()
    const itemDescription = noteLineText.trim()
    if (!itemName && !itemDescription) return

    updateSheet(line, (sheet) => {
      const items = sheet.quote.lineItems ?? []
      return withLineItems(
        sheet,
        renumberQuoteLines([
          ...items,
          createInformationalQuoteLine({ itemName, itemDescription, sortOrder: items.length + 1 }),
        ])
      )
    })

    setNoteLineTitle("")
    setNoteLineText("")
    setNoteLineOpenFor(null)
  }

  function applyRechargeAmount(amount: number, isConfirmed = false) {
    const safeAmount = Math.max(0, amount)
    if (safeAmount >= RECHARGE_MIN_AMOUNT) {
      setUnderMinConfirmed(false)
    } else if (isConfirmed) {
      setUnderMinConfirmed(true)
    }

    setSheets((current) =>
      current.map((sheet) =>
        sheet.templateId !== "business_recharge"
          ? sheet
          : withLineItems(
              sheet,
              (sheet.quote.lineItems ?? []).map((line) =>
                line.itemCode === RECHARGE_ITEM_CODE || line.optionGroupId === "main_product"
                  ? { ...line, unitPrice: safeAmount }
                  : line
              )
            )
      )
    )
  }

  function requestSetRechargeAmount(amount: number) {
    const safeAmount = Math.max(0, amount)
    if (safeAmount < RECHARGE_MIN_AMOUNT) {
      if (underMinConfirmed && currentRechargeAmount === safeAmount) return
      setPendingRechargeAmount(safeAmount)
      setUnderMinModalOpen(true)
    } else {
      applyRechargeAmount(safeAmount, false)
    }
  }

  function confirmUnderMinRecharge() {
    setUnderMinModalOpen(false)
    if (pendingRechargeAmount != null) {
      applyRechargeAmount(pendingRechargeAmount, true)
    } else {
      setUnderMinConfirmed(true)
    }
    const targetAction = pendingSubmitAction
    setPendingRechargeAmount(null)
    setPendingSubmitAction(null)

    if (targetAction) {
      setTimeout(() => {
        void executeSubmit(targetAction)
      }, 0)
    }
  }

  function cancelUnderMinRecharge() {
    setUnderMinModalOpen(false)
    setPendingRechargeAmount(null)
    setUnderMinConfirmed(false)
    setPendingSubmitAction(null)
    applyRechargeAmount(RECHARGE_MIN_AMOUNT, false)
  }

  function handleRechargeInputChange(rawValue: string) {
    const parsed = parseNumericInput(rawValue) ?? 0
    applyRechargeAmount(parsed, underMinConfirmed && parsed < RECHARGE_MIN_AMOUNT)
  }

  function handleRechargeInputBlur(rawValue: string) {
    const parsed = parseNumericInput(rawValue) ?? 0
    if (parsed > 0 && parsed < RECHARGE_MIN_AMOUNT && !underMinConfirmed) {
      setPendingRechargeAmount(parsed)
      setUnderMinModalOpen(true)
    }
  }

  // created: 이번 호출에서 고객을 새로 만들었는지(부분 실패 시 롤백 대상 판단용).
  async function resolveCustomer(): Promise<{ customer: ResolvedCustomer; created: boolean }> {
    if (initialDraft) {
      return {
        customer: {
          id: initialDraft.deal.customer_id,
          name: initialDraft.customerName,
          partnerAccountId: initialDraft.deal.partner_account_id,
        },
        created: false,
      }
    }
    if (customerMode === "existing") {
      if (selectedCustomer) {
        return {
          customer: {
            id: selectedCustomer.id,
            name: selectedCustomer.name,
            partnerAccountId: selectedCustomer.partner_account_id,
          },
          created: false,
        }
      }

      throw new Error("수신 고객을 선택해 주세요.")
    }

    const name = recipientInput.trim()
    if (!name) {
      throw new Error("수신 칸에 고객사 이름을 입력해 주세요.")
    }

    const requestBody: {
      name: string
      contact_name?: string
      partner_account_id?: string
    } = { name }
    // 새 고객이면 참조(담당자명)를 고객 담당자로도 남긴다.
    if (shared.referenceName.trim()) {
      requestBody.contact_name = shared.referenceName.trim()
    }
    if (isPortalApi && portalPartnerAccountId) {
      requestBody.partner_account_id = portalPartnerAccountId
    }

    const response = await portalFetch(`${apiBase}/customers`, {
      method: "POST",
      body: JSON.stringify(requestBody),
    })
    const payload = (await response.json().catch(() => null)) as
      | { error?: string; customer?: CustomerListItem["customer"] }
      | null

    if (!response.ok || !payload?.customer) {
      throw new Error(payload?.error ?? "고객 생성에 실패했습니다.")
    }

    return {
      customer: {
        id: payload.customer.id,
        name: payload.customer.name,
        partnerAccountId: payload.customer.partner_account_id ?? portalPartnerAccountId,
        listItem: { customer: payload.customer, summary: null },
      },
      created: true,
    }
  }

  // created: 이번 호출에서 딜을 새로 만들었는지(부분 실패 시 롤백 대상 판단용).
  async function resolveDeal(customer: ResolvedCustomer, targets: ComposerSheet[], expectedAmount: number) {
    if (initialDraft) {
      return {
        deal: {
          ...initialDraft.deal,
          customer_name: initialDraft.customerName,
          customer_contact_name: null,
          customer_region_label: null,
          customer_campus_name: null,
          owner_name: null,
        },
        created: false,
      }
    }
    const existingDeal =
      selectedDealId && deals.find((deal) => deal.id === selectedDealId && deal.customer_id === customer.id)

    if (existingDeal) {
      return { deal: existingDeal, created: false }
    }

    const title = newDealTitle.trim() || buildDefaultDealTitle(targets, customer.name)
    if (!title) {
      throw new Error("거래 제목을 입력해 주세요.")
    }

    const partnerAccountId = customer.partnerAccountId ?? portalPartnerAccountId ?? undefined
    if (isPortalApi && !partnerAccountId) {
      throw new Error("어드민 견적서는 고객의 파트너 계정 연결이 필요합니다.")
    }

    const requestBody: {
      customer_id: string
      title: string
      expected_amount: number
      current_stage: "quote"
      partner_account_id?: string
    } = {
      customer_id: customer.id,
      title,
      expected_amount: expectedAmount,
      current_stage: "quote",
    }
    if (isPortalApi && partnerAccountId) {
      requestBody.partner_account_id = partnerAccountId
    }

    const response = await portalFetch(`${apiBase}/deals`, {
      method: "POST",
      body: JSON.stringify(requestBody),
    })
    const payload = (await response.json().catch(() => null)) as
      | { error?: string; deal?: DealListItem }
      | null

    if (!response.ok || !payload?.deal) {
      throw new Error(payload?.error ?? "거래 생성에 실패했습니다.")
    }

    return {
      deal: {
        ...payload.deal,
        customer_name: payload.deal.customer_name ?? customer.name,
        customer_contact_name: payload.deal.customer_contact_name ?? null,
        customer_region_label: payload.deal.customer_region_label ?? null,
        customer_campus_name: payload.deal.customer_campus_name ?? null,
      },
      created: true,
    }
  }

  // 생성 롤백: 이번 시도에서 새로 만든 딜/고객만 삭제한다(서버가 빈 딜만 지우도록 가드).
  // 딜을 먼저 지운다(고객을 FK 참조). 모두 best-effort — 실패해도 원래 에러를 가리지 않는다.
  async function cleanupCreatedEntities(dealId: string | null, customerId: string | null) {
    if (dealId) {
      try {
        await portalFetch(`${apiBase}/deals/${dealId}`, { method: "DELETE" })
      } catch (cleanupError) {
        console.warn("[quote-composer] orphan deal cleanup skipped", cleanupError)
      }
    }
    if (customerId) {
      try {
        await portalFetch(`${apiBase}/customers/${customerId}`, { method: "DELETE" })
      } catch (cleanupError) {
        console.warn("[quote-composer] orphan customer cleanup skipped", cleanupError)
      }
    }
  }

  function rememberResolvedCustomerAndDeal(customer: ResolvedCustomer, deal: DealListItem) {
    setCustomers((current) => {
      if (current.some((item) => item.customer.id === customer.id)) return current
      return customer.listItem ? mergeCustomerListItems([customer.listItem], current) : current
    })
    setDeals((current) => mergeDealListItems([deal], current))
    setCustomerMode("existing")
    setSelectedCustomerId(customer.id)
    setSelectedDealId(deal.id)
    setNewDealTitle("")
  }

  async function handleSubmit(action: CreateAction) {
    if (submittingAction) return

    if (action === "save" && !customerReady) {
      const quotes = composedSheets.filter(({ quote }) => quote.lineItems?.length).map(({ quote }) => quote)
      if (quotes.length === 0) return
      try {
        window.sessionStorage.setItem(BROWSER_QUOTE_DRAFT_KEY, JSON.stringify({ quotes, dealTitle: newDealTitle }))
        browserDraftActive.current = true
        setBrowserDraft(null)
        setSaveToast("이 탭에 임시 저장했습니다.")
        setTimeout(() => setSaveToast(null), 2000)
      } catch {
        showErrorToast("이 탭에 임시 저장하지 못했습니다.")
      }
      return
    }

    // ClassIn Business 충전형이면서 200만원 미만이고 아직 확인 승인을 받지 않은 경우 확인 창 팝업
    if (action === "save_and_send" && rechargeSheet && currentRechargeAmount < RECHARGE_MIN_AMOUNT && !underMinConfirmed) {
      setPendingRechargeAmount(currentRechargeAmount)
      setPendingSubmitAction(action)
      setUnderMinModalOpen(true)
      return
    }

    await executeSubmit(action)
  }

  async function executeSubmit(action: CreateAction) {
    if (submittingAction) return

    const targets = quotableSheets
    if (targets.length === 0) return

    setSubmittingAction(action)
    setError(null)

    // 부분 실패 시 이번 시도에서 새로 만든 딜/고객을 정리하기 위한 추적.
    let createdCustomerId: string | null = null
    let createdDealId: string | null = null
    const savedLines: QuoteProductLine[] = []
    const links: ShareLink[] = []
    let customerName = ""
    let distributorNotice: string | null = null

    try {
      const { customer, created: customerCreated } = await resolveCustomer()
      if (customerCreated) createdCustomerId = customer.id
      customerName = customer.name
      const { deal, created: dealCreated } = await resolveDeal(
        customer,
        targets.map((entry) => entry.sheet),
        targets.reduce((sum, entry) => sum + (entry.quote.grandTotalAmount ?? 0), 0)
      )
      if (dealCreated) createdDealId = deal.id

      // 공급자가 다르면 견적 2건 — 한 장씩 같은 계약(structured_json.quoteDetails)으로 저장한다.
      for (const { sheet, quote } of targets) {
        const preparedQuote = finalizeStandardQuoteDetails(
          { ...quote, recipientCompanyName: customer.name },
          sheet.templateId
        )

        const versionBody = {
          title: buildStandardQuoteTitle(preparedQuote),
          subtotal: preparedQuote.subtotalAmount ?? 0,
          discount_amount: preparedQuote.discountAmount ?? 0,
          tax_amount: preparedQuote.vatAmount ?? 0,
          total_amount: preparedQuote.grandTotalAmount ?? 0,
          structured_json: {
            quoteDetails: preparedQuote,
          },
          valid_until: preparedQuote.validUntil ?? null,
        }
        const saved = savedDocsRef.current[sheet.line]
        let payload: { document: SavedQuoteDoc["document"]; version: QuoteDocumentVersion }

        if (saved && saved.dealId === deal.id) {
          // 이 창에서 이미 저장한 장 — 같은 견적의 다음 버전으로 올린다.
          const response = await portalFetch(`${apiBase}/quotes/${saved.document.id}/versions`, {
            method: "POST",
            body: JSON.stringify({ ...versionBody, version_number: saved.versionNumber + 1, draft_version_id: saved.versionId }),
          })
          const versionPayload = (await response.json().catch(() => null)) as
            | { error?: string; version?: QuoteDocumentVersion }
            | null
          if (!response.ok || !versionPayload?.version) {
            throw new Error(versionPayload?.error ?? "견적서 저장에 실패했습니다.")
          }
          payload = { document: saved.document, version: versionPayload.version }
        } else {
          const response = await portalFetch(`${apiBase}/quotes`, {
            method: "POST",
            body: JSON.stringify({ deal_id: deal.id, ...versionBody }),
          })

          const created = (await response.json().catch(() => null)) as
            | {
                error?: string
                document?: SavedQuoteDoc["document"]
                version?: QuoteDocumentVersion
              }
            | null

          if (!response.ok || !created?.document || !created?.version) {
            throw new Error(created?.error ?? "견적서 생성에 실패했습니다.")
          }
          payload = { document: created.document, version: created.version }
        }
        savedDocsRef.current[sheet.line] = {
          dealId: deal.id,
          document: payload.document,
          versionId: payload.version.id,
          versionNumber: payload.version.version_number,
        }

        // 견적 문서가 하나라도 생겼으면 이후 실패에서는 딜/고객을 롤백하지 않는다.
        if (savedLines.length === 0) rememberResolvedCustomerAndDeal(customer, deal)
        savedLines.push(sheet.line)

        let shareUrl: string | null = null
        let shareError: string | null = null
        let share: QuoteDocumentShare | null = null

        if (action === "save_and_send") {
          try {
            const shareResponse = await portalFetch(`${apiBase}/quotes/${payload.document.id}/share`, {
              method: "POST",
              headers: { "x-quote-version-id": payload.version.id },
            })
            const sharePayload = (await shareResponse.json().catch(() => null)) as
              | { error?: string; shareUrl?: string; share?: QuoteDocumentShare; document?: SavedQuoteDoc["document"] }
              | null
            if (!shareResponse.ok || !sharePayload?.shareUrl) {
              throw new Error(sharePayload?.error ?? "공유 링크 생성에 실패했습니다.")
            }

            share = sharePayload.share ?? null
            shareUrl = sharePayload.shareUrl
            payload.document = sharePayload.document ?? payload.document
            // 공유 링크가 나간 장은 잊는다 — '편집 계속' 뒤 저장이 이 견적의 다음 버전이 되면 고객 링크(이 버전)와
            // 견적의 현재 버전이 갈라진다. 고객이 옛 링크로 동의하면 오더·총판 정산은 현재 버전 금액을 읽는다
            // (sales-orders getResolvableQuoteVersion). 공유 뒤 고친 내용은 새 견적으로 저장해 다시 보낸다.
            delete savedDocsRef.current[sheet.line]
            links.push({
              url: shareUrl,
              quoteNumber: payload.document.quote_number,
              supplierLabel: `${sheet.line === "software" ? "SW" : "HW"} 견적(${SUPPLIER_SHORT_LABEL[sheet.line]})`,
            })
          } catch (shareIssue) {
            shareError =
              shareIssue instanceof Error
                ? shareIssue.message
                : "공유 링크 생성에 실패했습니다."
            const message = `견적서 ${payload.document.quote_number}는 저장했지만 ${shareError}`
            setError(message)
            showErrorToast(message, "발송 준비 실패")
          }
        }

        // 총판 견적서 초안 — 고객 견적이 저장된 뒤에만, 실패해도 고객 견적은 되돌리지 않는다.
        if (distributorQuote && distributorEnabled && sheet.line === "hardware") {
          const distributorLines = buildDistributorLinesFromQuote(preparedQuote.lineItems, {
            rules: distributorQuote.rules,
            priorUnitsByItemCode,
          })
          const { missingPriceCount, includedCount } = computeDistributorTotals(distributorLines, true)
          if (includedCount > 0) {
            try {
              const { created } = await distributorQuote.onSave({ quoteDocumentId: payload.document.id, lines: distributorLines })
              distributorNotice = !created
                ? "총판 견적서는 이미 있어 그대로 둠 — 견적 상세 › 총판 정산에서 고치세요"
                : missingPriceCount > 0
                  ? `총판 견적서 초안 생성 · 원가 빈 품목 ${missingPriceCount}개`
                  : "총판 견적서 초안 생성"
            } catch (distributorIssue) {
              const reason = distributorIssue instanceof Error ? distributorIssue.message : "알 수 없는 오류"
              showErrorToast(
                `견적서 ${payload.document.quote_number}는 저장했지만 총판 견적서 초안을 만들지 못했습니다: ${reason} — 견적 상세 › 총판 정산에서 다시 저장하세요.`,
                "총판 견적서"
              )
            }
          }
        }

        await onCreated({
          action,
          templateId: sheet.templateId,
          shareUrl,
          shareError,
          share,
          customer,
          deal: {
            id: deal.id,
            title: deal.title,
            deal_code: deal.deal_code,
          },
          document: payload.document,
          version: payload.version,
        })
      }

      if (browserDraftActive.current) {
        try {
          window.sessionStorage.removeItem(BROWSER_QUOTE_DRAFT_KEY)
          setBrowserDraft(null)
          browserDraftActive.current = false
        } catch {
          // 서버 초안은 이미 저장됐다. 브라우저 저장소 오류로 결과를 바꾸지 않는다.
        }
      }

      if (action === "save") {
        // 임시저장 → 토스트 표시, 모달 유지
        const savedLabel = targets.length > 1 ? `견적서 ${targets.length}장 임시 저장 완료` : "임시 저장 완료"
        setSaveToast(distributorNotice ? `${savedLabel} · ${distributorNotice}` : savedLabel)
        setTimeout(() => setSaveToast(null), 2000)
        return
      }

      if (links.length === 0) return

      setShareSheet({ customerName, links })
      setLinkCopied(false)
    } catch (submitError) {
      const reason = getQuoteSubmitErrorMessage(submitError)
      if (savedLines.length === 0) {
        // 견적 생성 전 실패라면 이번 시도에서 새로 만든 딜/고객을 정리한다
        // (best-effort — 브라우저 종료 등은 커버하지 못한다).
        void cleanupCreatedEntities(createdDealId, createdCustomerId)
        setError(reason)
        showErrorToast(reason)
      } else {
        // 2장 중 앞 장만 저장됐다 — 저장된 장은 화면에서 빼서 다시 눌러도 중복 저장되지 않게 한다.
        setSheets((current) => current.filter((sheet) => !savedLines.includes(sheet.line)))
        const message = `견적서 ${savedLines.length}장은 저장했습니다. 남은 장 저장 실패: ${reason}`
        setError(message)
        showErrorToast(message)
      }
    } finally {
      setSubmittingAction(null)
    }
  }

  async function handleSaveTemplate() {
    const name = templateDraftName?.trim()
    const entry = quotableSheets[0]
    if (!onSaveTemplate || !name || !entry || isSplit) return
    setTemplateSaveState({ status: "saving" })
    try {
      await onSaveTemplate({ name, details: entry.quote })
      setTemplateSaveState({ status: "saved", name })
      setTemplateDraftName(null)
    } catch (saveError) {
      setTemplateSaveState({
        status: "error",
        message: saveError instanceof Error ? saveError.message : "템플릿 저장에 실패했습니다.",
      })
    }
  }

  function copyShareLink(share: ShareSheetState) {
    const text = share.links.length === 1 ? share.links[0].url : buildQuoteShareText(share)
    void copyTextToClipboard(text).then(() => {
      setLinkCopied(true)
      setTimeout(() => setLinkCopied(false), 2000)
    })
  }

  if (!open || !portalMounted) return null

  function renderLineRow(sheet: ComposerSheet, line: PartnerQuoteLineItemInput, lineIndex: number) {
    const informational = line.lineStatus === "informational"
    const pending = !informational && (line.unitPrice == null || line.lineStatus === "separate_billing" || line.lineStatus === "pending_price")
    const listPrice = getListPrice(line)
    const priceChanged = listPrice != null && line.unitPrice != null && line.unitPrice !== listPrice
    const changePct = priceChanged ? Math.round((1 - (line.unitPrice ?? 0) / (listPrice ?? 1)) * 1000) / 10 : 0
    const isRechargeLine = sheet.templateId === "business_recharge" && line.itemCode === RECHARGE_ITEM_CODE
    const discountBasis = line.originalUnitPrice ?? listPrice
    const discountRate = !informational && !pending && !isRechargeLine
      ? getQuoteLineDiscountRate(discountBasis, line.unitPrice)
      : undefined
    const defaultDiscountRateText = discountRate == null ? undefined : `${discountRate}% 할인`
    const isInstallation = line.itemType === "installation" || line.optionGroupId === "installation_mode"
    const isCharge = isCustomQuoteCharge(line)
    const installationItemCode = isInstallation ? line.itemCode : undefined
    const editablePriceCode = isCharge ? line.itemCode : installationItemCode
    const quantityEditable = canEditLineQuantity(line)
    const defaultDiscountText = formatDefaultQuoteLineDiscount(getLineWithDefaultDiscountPrice(line))
    const isMain = line.optionGroupId === "main_product"
    const canMove = (sheet.quote.lineItems?.length ?? 0) > 1

    return (
      <div
        key={line.id ?? (line.itemCode ? `${line.itemCode}-${Boolean(line.isUserAdded)}` : `note-${line.lineNumber}`)}
        role="row"
        data-quote-sheet={sheet.line}
        data-quote-line-index={lineIndex}
        className={`group ${paperStyles.itemGrid} ${
          dropLine?.sheet === sheet.line && dropLine.index === lineIndex ? "bg-[#ECFDF5]" : ""
        }`}
      >
        <span role="cell" className="relative grid justify-items-center text-[#78736D] max-sm:self-start">
          <span className={paperStyles.lineNumber}>
            {canMove && (
              <span
                aria-hidden="true"
                title="드래그하여 순서 변경"
                className={`${paperStyles.lineDragHandle} h-5 w-5 shrink-0 cursor-grab touch-none select-none items-center justify-center rounded-[4px] hover:bg-[#F0F0EC] active:cursor-grabbing`}
                onPointerDown={(event) => {
                  if (!event.isPrimary || event.button !== 0) return
                  event.preventDefault()
                  event.currentTarget.setPointerCapture(event.pointerId)
                  draggedLineRef.current = { sheet: sheet.line, index: lineIndex, pointerId: event.pointerId }
                }}
                onPointerMove={(event) => {
                  const dragged = draggedLineRef.current
                  if (dragged?.pointerId !== event.pointerId) return
                  const index = quoteRowAtPoint(dragged.sheet, event.clientX, event.clientY)
                  setDropLine((current) => {
                    if (index === undefined || index === dragged.index) return null
                    return current?.index === index && current.sheet === dragged.sheet
                      ? current
                      : { sheet: dragged.sheet, index }
                  })
                }}
                onPointerUp={(event) => {
                  const dragged = draggedLineRef.current
                  if (dragged?.pointerId !== event.pointerId) return
                  const target = quoteRowAtPoint(dragged.sheet, event.clientX, event.clientY)
                  clearLineDrag()
                  if (target !== undefined && target !== dragged.index) moveLine(dragged.sheet, dragged.index, target)
                }}
                onLostPointerCapture={clearLineDrag}
              >
                <GripVertical className="h-3.5 w-3.5" />
              </span>
            )}
            <span className="tabular-nums">{line.lineNumber}</span>
          </span>
          {canMove && (
            <>
              <button
                type="button"
                aria-label={`${line.itemName} 위로 이동`}
                title="위로 이동"
                disabled={lineIndex === 0}
                onClick={() => moveLine(sheet.line, lineIndex, lineIndex - 1)}
                className={`${LINE_MOVE_BUTTON_CLASS} ${paperStyles.lineMoveButton}`}
              >
                <ChevronUp className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                aria-label={`${line.itemName} 아래로 이동`}
                title="아래로 이동"
                disabled={lineIndex === (sheet.quote.lineItems?.length ?? 0) - 1}
                onClick={() => moveLine(sheet.line, lineIndex, lineIndex + 1)}
                className={`${LINE_MOVE_BUTTON_CLASS} ${paperStyles.lineMoveButton}`}
              >
                <ChevronDown className="h-3.5 w-3.5" />
              </button>
            </>
          )}
        </span>
        <span role="cell" className="grid min-w-0">
          <input
            id={isCharge && line.itemCode ? quoteLineFieldId(sheet.line, line.itemCode, "name") : undefined}
            aria-label="품목명"
            value={line.itemName}
            onChange={(event) => updateLine(sheet.line, lineIndex, { itemName: event.target.value })}
            className={`${EDITABLE_CLASS} w-full font-semibold text-[#111110]`}
          />
          <textarea
            aria-label={`${line.itemName} 세부 내역`}
            rows={1}
            value={line.itemDescription ?? ""}
            placeholder="세부 내역 입력"
            onChange={(event) => updateLine(sheet.line, lineIndex, { itemDescription: event.target.value })}
            className={`${EDITABLE_CLASS} field-sizing-content w-full resize-y text-[11.5px] text-[#78736D]`}
          />
          {defaultDiscountText && (
            <>
              <textarea
                aria-label={`${line.itemName} 할인 표시 문구`}
                title="할인 표시 문구 편집"
                rows={1}
                value={line.discountDisplayText ?? defaultDiscountText}
                onChange={(event) => updateLine(sheet.line, lineIndex, { discountDisplayText: event.target.value })}
                onBlur={(event) => {
                  const text = event.target.value.trim()
                  updateLine(sheet.line, lineIndex, { discountDisplayText: text && text !== defaultDiscountText ? text : undefined })
                }}
                className={`${EDITABLE_CLASS} field-sizing-content w-full resize-y text-[11px] text-[#615D59]`}
              />
              <select
                aria-label={`${line.itemName} 기본 할인 문구 기준`}
                title="기본 할인 문구 기준"
                value={line.discountDisplayBasis ?? "per_unit"}
                onChange={(event) => updateLine(sheet.line, lineIndex, {
                  discountDisplayBasis: event.target.value === "line_total" ? "line_total" : undefined,
                })}
                className={`${PAPER_SELECT_CLASS} w-fit text-[11px]`}
              >
                <option value="per_unit">단위당</option>
                <option value="line_total">품목 합계</option>
              </select>
              {line.discountDisplayText && (
                <button
                  type="button"
                  className="w-fit text-[10.5px] text-[#615D59] underline"
                  onClick={() => updateLine(sheet.line, lineIndex, { discountDisplayText: undefined })}
                >
                  기본 할인 문구로 되돌리기
                </button>
              )}
            </>
          )}
        </span>
        <span role="cell" className="flex flex-col items-end">
          {informational ? (
            <span className="text-[#A39E98]">–</span>
          ) : pending ? (
            <>
              <span className="text-[11.5px] text-[#78736D]">
                {line.lineStatus === "separate_billing" ? "별도 청구" : "협의"}
              </span>
              {line.optionGroupId === "installation_mode" && installationItemCode && (
                <button
                  type="button"
                  onClick={() => {
                    setSheetOption(sheet.line, "installation_mode", "included_quote")
                    focusQuoteLineField(sheet.line, installationItemCode)
                  }}
                  className="text-[11px] font-semibold text-[#084734] underline"
                >
                  가격 입력
                </button>
              )}
            </>
          ) : line.priceLocked === true ? (
            <span className="tabular-nums">{formatStandardQuoteCurrency(line.unitPrice)}</span>
          ) : (
            <input
              id={editablePriceCode ? quoteLineFieldId(sheet.line, editablePriceCode, "price") : undefined}
              aria-label={isRechargeLine ? "충전 금액" : editablePriceCode ? `${line.itemName} 단가` : "단가"}
              inputMode="numeric"
              value={formatStandardQuoteCurrency(line.unitPrice)}
              onChange={(event) => {
                if (isRechargeLine) {
                  handleRechargeInputChange(event.target.value)
                  return
                }
                setActivePick(null)
                const value = parseNumericInput(event.target.value) ?? 0
                updateLine(sheet.line, lineIndex, { unitPrice: isCharge ? Math.max(0, Math.round(value)) : value })
              }}
              onBlur={isRechargeLine ? (event) => handleRechargeInputBlur(event.target.value) : undefined}
              className={`${EDITABLE_CLASS} w-full text-right tabular-nums ${editablePriceCode ? "border-[#CFCBC5]" : ""} ${
                priceChanged ? "font-semibold text-[#7A520F]" : "text-[#31302E]"
              }`}
            />
          )}
          {defaultDiscountRateText && (
            <>
              <textarea
                aria-label={`${line.itemName} 할인율 표시 문구`}
                rows={1}
                value={line.discountRateDisplayText ?? defaultDiscountRateText}
                onChange={(event) => updateLine(sheet.line, lineIndex, { discountRateDisplayText: event.target.value })}
                onBlur={(event) => {
                  const value = event.target.value.trim()
                  updateLine(sheet.line, lineIndex, {
                    discountRateDisplayText: value && value !== defaultDiscountRateText ? value : undefined,
                  })
                }}
                className={`${EDITABLE_CLASS} field-sizing-content w-full resize-y text-right text-[10.5px] font-semibold text-[#7A520F]`}
              />
              {line.discountRateDisplayText && (
                <button
                  type="button"
                  className="text-[10.5px] text-[#615D59] underline"
                  onClick={() => updateLine(sheet.line, lineIndex, { discountRateDisplayText: undefined })}
                >
                  기본 할인율 문구로
                </button>
              )}
              {line.priceLocked !== true && (
                <button type="button" className="text-[10.5px] text-[#615D59] underline" onClick={() => updateLine(sheet.line, lineIndex, { unitPrice: discountBasis })}>
                  정가로
                </button>
              )}
            </>
          )}
          {priceChanged && !defaultDiscountRateText && (
            <button
              type="button"
              title={`정가 ${formatStandardQuoteCurrency(listPrice)}원`}
              onClick={() => updateLine(sheet.line, lineIndex, { unitPrice: listPrice })}
              className="text-[10.5px] font-semibold text-[#7A520F] hover:underline"
            >
              {changePct >= 0 ? `${changePct}% 할인` : `${Math.abs(changePct)}% 인상`} · 정가로
            </button>
          )}
          {!informational && !pending && !isRechargeLine && (
            line.originalUnitPrice == null ? (
              <button type="button" className="text-[10.5px] text-[#78736D] underline"
                onClick={() => updateLine(sheet.line, lineIndex, { originalUnitPrice: Math.max(listPrice ?? 0, line.unitPrice ?? 0) })}>
                할인 내역 추가
              </button>
            ) : (
              <label className="text-[10.5px] text-[#78736D]">
                할인 전 단가
                <input aria-label={`${line.itemName} 할인 전 단가`} inputMode="numeric"
                  value={formatStandardQuoteCurrency(line.originalUnitPrice)}
                  onChange={(event) => updateLine(sheet.line, lineIndex, { originalUnitPrice: parseNumericInput(event.target.value) ?? 0 })}
                  className={`${EDITABLE_CLASS} w-full text-right tabular-nums`} />
                <button type="button" onClick={() => updateLine(sheet.line, lineIndex, {
                  originalUnitPrice: undefined,
                  discountDisplayText: undefined,
                  discountRateDisplayText: undefined,
                  discountDisplayBasis: undefined,
                })}>
                  {getQuoteLineDiscountRate(listPrice, line.unitPrice) == null ? "할인 내역 삭제" : "기본 할인 기준으로"}
                </button>
              </label>
            )
          )}
        </span>
        <span role="cell" className="flex items-center justify-center gap-0.5">
          {quantityEditable ? (
            <>
              <button
                type="button"
                aria-label="수량 줄이기"
                onClick={() => nudgeLineQuantity(sheet.line, lineIndex, -1)}
                className="flex h-6 w-6 items-center justify-center rounded-[4px] text-[#615D59] hover:bg-[#F0F0EC]"
              >
                <Minus className="h-3 w-3" />
              </button>
              <span className="min-w-[30px] whitespace-nowrap text-center font-semibold tabular-nums">
                {line.quantity}
                <span className="text-[10.5px] font-normal text-[#78736D]">{line.quantityUnit}</span>
              </span>
              <button
                type="button"
                aria-label="수량 늘리기"
                onClick={() => nudgeLineQuantity(sheet.line, lineIndex, 1)}
                className="flex h-6 w-6 items-center justify-center rounded-[4px] text-[#615D59] hover:bg-[#F0F0EC]"
              >
                <Plus className="h-3 w-3" />
              </button>
            </>
          ) : (
            <span className="whitespace-nowrap tabular-nums text-[#615D59]">
              {line.quantity == null ? "–" : `${line.quantity}${line.quantityUnit ?? ""}`}
            </span>
          )}
        </span>
        <span role="cell" className="text-right font-semibold tabular-nums">
          {informational || line.lineSupplyAmount == null ? "–" : formatStandardQuoteCurrency(line.lineSupplyAmount)}
        </span>
        {canRemoveLine(sheet, line) ? (
          <button
            type="button"
            aria-label={`${line.itemName} 행 삭제`}
            title={isMain ? "대표 품목 행만 지웁니다 — 견적서 틀은 남고, 품목이 없으면 생성되지 않습니다" : "행 삭제"}
            onClick={() => removeLine(sheet.line, lineIndex)}
            className={`flex h-6 w-6 items-center justify-center rounded-[4px] text-[#78736D] transition-opacity hover:bg-[#F0F0EC] hover:text-[#111110] ${
              line.optionGroupId === "installation_mode" || isCharge ? "" : "opacity-0 focus-visible:opacity-100 group-hover:opacity-100"
            }`}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        ) : (
          <span />
        )}
      </div>
    )
  }

  function renderDiscountEditor(sheet: ComposerSheet, totals: (typeof composedSheets)[number]["totals"]) {
    const stored = sheet.quote.quoteDiscount
    const typed = discountDrafts[sheet.line]
    // 입력값이 있는데 견적에 할인이 없으면(장이 새로 짜인 경우) 남은 입력이다 — 버린다.
    const typedIsStale = typed != null && !stored && (parseNumericInput(typed.value) ?? 0) > 0
    const draft = (typedIsStale ? null : typed) ?? (stored ? discountDraftOf(stored) : null)
    if (!draft) {
      return (
        <div className="px-1">
          <button
            type="button"
            onClick={() => updateSheetDiscount(sheet.line, discountDraftOf())}
            className="text-[12px] text-[#78736D] hover:text-[#084734]"
          >
            + 견적 할인 <span className="text-[#A39E98]">(금액 또는 % · 합계에서 차감)</span>
          </button>
        </div>
      )
    }
    const update = (patch: Partial<DiscountDraft>) => updateSheetDiscount(sheet.line, { ...draft, ...patch })
    return (
      <div role="group" aria-label="견적 할인" className="flex flex-wrap items-center gap-x-2 gap-y-1.5 rounded-[8px] border border-[#E3E0DB] bg-white px-3 py-2 text-[12px]">
        <span className="font-semibold text-[#111110]">견적 할인</span>
        <input
          aria-label="할인 이름"
          value={draft.label}
          maxLength={40}
          placeholder={DEFAULT_QUOTE_DISCOUNT_LABEL}
          onChange={(event) => update({ label: event.target.value })}
          className="h-7 w-[120px] rounded-[6px] border border-[#E3E0DB] px-2 text-[12px] outline-none focus:border-[#084734]"
        />
        <input
          aria-label={draft.mode === "rate" ? "할인율(%)" : "할인 금액(원)"}
          inputMode="decimal"
          value={draft.mode === "amount" && draft.value ? formatStandardQuoteCurrency(parseNumericInput(draft.value) ?? 0) : draft.value}
          placeholder={draft.mode === "rate" ? "10" : "300,000"}
          onChange={(event) => update({ value: event.target.value.replace(/[^\d.]/g, "") })}
          className="h-7 w-[96px] rounded-[6px] border border-[#E3E0DB] px-2 text-right text-[12px] tabular-nums outline-none focus:border-[#084734]"
        />
        <div role="group" aria-label="할인 단위" className="flex">
          {(["amount", "rate"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              aria-pressed={draft.mode === mode}
              onClick={() => update({ mode, value: "" })}
              className={`${OPTION_CHIP_CLASS} ${
                draft.mode === mode
                  ? "border-[#084734] font-semibold text-[#084734]"
                  : "border-[#E3E0DB] text-[#615D59] hover:border-[#CFCBC5] hover:text-[#111110]"
              }`}
            >
              {mode === "amount" ? "원" : "%"}
            </button>
          ))}
        </div>
        <span className="tabular-nums text-[#615D59]">
          {totals.discountAmount > 0
            ? `−${formatStandardQuoteCurrency(totals.discountAmount)}원 · 할인 후 공급가 ${formatStandardQuoteCurrency(totals.discountedSupplyAmount)}원`
            : "금액을 넣으면 합계에서 뺍니다"}
        </span>
        <button
          type="button"
          onClick={() => updateSheetDiscount(sheet.line, null)}
          className="ml-auto h-7 px-1.5 text-[12px] text-[#78736D] hover:text-[#111110]"
        >
          할인 삭제
        </button>
      </div>
    )
  }

  function renderSheet(entry: (typeof composedSheets)[number], index: number) {
    const { sheet, quote, totals } = entry
    const supplier = supplierFor(sheet)
    const supplierDefaults = resolveQuoteSupplier(sheet.templateId)
    const manager = managers[sheet.line]
    const managerManualMode = !hasManagerOptions || manager.selection === MANAGER_CUSTOM_VALUE
    const feeLine = quote.lineItems?.find((line) => line.itemCode === INSTALL_FEE_ITEM_CODE)
    const optionGroups = getStandardQuoteOptionGroups(sheet.templateId)
      .filter((group) => group.id !== INSTALL_FEE_OPTION_ID || (feeLine && !feeLine.isUserAdded))
    const termMonths =
      sheet.templateId === "online_suite"
        ? getOnlineSuiteTermMonths(sheet.optionSelections.contract_term as string)
        : null
    const noteLineOpen = noteLineOpenFor === sheet.line

    return (
      <section key={sheet.line} aria-label={`${sheet.templateId === "online_suite" ? "AI Suite 통합" : sheet.line === "software" ? "SW" : "HW"} 견적서`} className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2">
        {/* 구성 옵션 — 종이에 찍히지 않는 편집 도구 */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-1 text-[12px]">
          <span className="font-semibold text-[#111110]">
            {sheet.templateId === "online_suite" ? "AI Suite · HW+SW" : sheet.line === "software" ? "SW 단독" : "HW"} · {SUPPLIER_SHORT_LABEL[sheet.line]}
          </span>
          <span className="text-[#78736D]">{getStandardQuoteTemplate(sheet.templateId).label} 구성</span>
          {optionGroups.map((group) => (
            <div key={group.id} role="group" aria-label={group.label} className="flex flex-wrap items-center gap-1">
              <span className="text-[11px] text-[#78736D]">{group.label}</span>
              {group.control === "radio" ? (
                group.options.map((option) => {
                  const active = sheet.optionSelections[group.id] === option.value
                  return (
                    <button
                      key={option.value}
                      type="button"
                      title={option.description}
                      aria-pressed={active}
                      onClick={() => setSheetOption(sheet.line, group.id, option.value)}
                      className={`${OPTION_CHIP_CLASS} ${
                        active
                          ? "border-[#084734] font-semibold text-[#084734]"
                          : "border-[#E3E0DB] text-[#615D59] hover:border-[#CFCBC5] hover:text-[#111110]"
                      }`}
                    >
                      {option.label}
                    </button>
                  )
                })
              ) : (
                <button
                  type="button"
                  aria-pressed={sheet.optionSelections[group.id] === true}
                  onClick={() => setSheetOption(sheet.line, group.id, sheet.optionSelections[group.id] !== true)}
                  className={`${OPTION_CHIP_CLASS} ${
                    sheet.optionSelections[group.id] === true
                      ? "border-[#084734] font-semibold text-[#084734]"
                      : "border-[#E3E0DB] text-[#615D59] hover:border-[#CFCBC5] hover:text-[#111110]"
                  }`}
                >
                  {sheet.optionSelections[group.id] === true
                    ? group.enabledLabel ?? "포함"
                    : group.disabledLabel ?? "제외"}
                </button>
              )}
            </div>
          ))}
        </div>

        {sheet.line === "hardware" && renderTierNudges(sheet, quote)}

        {/* 견적 할인 — 견적서 합계에 소계·할인·공급가액 줄로 찍힌다. */}
        {renderDiscountEditor(sheet, totals)}

        {/* ClassIn Business 충전형 — 충전 금액 직접 수정 & 빠른 금액 */}
        {sheet.templateId === "business_recharge" && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-[8px] border border-[#E3E0DB] bg-white px-3 py-2 text-[12px]">
            <span className="font-semibold text-[#111110]">충전 금액 설정</span>
            <span className="text-[11px] text-[#78736D]">가격 직접 수정 가능 · 최소 200만 · 50만 단위 권장</span>
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={() => requestSetRechargeAmount(Math.max(100_000, currentRechargeAmount - 500_000))}
                className={`${OPTION_CHIP_CLASS} border-[#E3E0DB] text-[#615D59] hover:border-[#CFCBC5]`}
              >
                -50만
              </button>
              <button
                type="button"
                onClick={() => requestSetRechargeAmount(currentRechargeAmount + 500_000)}
                className={`${OPTION_CHIP_CLASS} border-[#E3E0DB] text-[#615D59] hover:border-[#CFCBC5]`}
              >
                +50만
              </button>
              {[1_000_000, 2_000_000, 3_500_000, 5_000_000, 10_000_000].map((amount) => (
                <button
                  key={amount}
                  type="button"
                  aria-pressed={currentRechargeAmount === amount}
                  onClick={() => requestSetRechargeAmount(amount)}
                  className={`${OPTION_CHIP_CLASS} ${
                    currentRechargeAmount === amount
                      ? "border-[#084734] font-semibold text-[#084734]"
                      : amount < RECHARGE_MIN_AMOUNT
                        ? "border-[#E3D3B4] text-[#7A520F] hover:border-[#7A520F]"
                        : "border-[#E3E0DB] text-[#615D59] hover:border-[#CFCBC5]"
                  }`}
                >
                  {formatQuickAddPrice(amount)}
                </button>
              ))}
            </div>
            {currentRechargeAmount < RECHARGE_MIN_AMOUNT ? (
              <span className="flex items-center gap-1 text-[11px] font-semibold text-[#7A520F]">
                <AlertTriangle className="h-3 w-3 shrink-0" />
                {underMinConfirmed ? "200만원 미만 예외 발행 (확인 완료)" : "200만원 미만 — 저장 전에 확인 창이 뜹니다"}
              </span>
            ) : currentRechargeAmount % 500_000 !== 0 ? (
              <span className="text-[11px] font-semibold text-[#7A520F]">50만원 단위 권장</span>
            ) : null}
          </div>
        )}

        <div className="grid grid-cols-[56px_minmax(0,1fr)] items-baseline gap-2 px-1 text-xs">
              {/* 거래 연결 — 견적서에는 찍히지 않는 내부 정보 */}
              <span className="text-[11px] text-[#A39E98]">거래</span>
              <div className="flex min-w-0 flex-wrap items-center gap-1 text-[11.5px]">
                {initialDraft && <span>{initialDraft.deal.title}</span>}
                {!initialDraft && availableDeals.length > 0 && (
                  <select
                    aria-label="거래 연결"
                    value={selectedDealId}
                    onChange={(event) => setSelectedDealId(event.target.value)}
                    className={`${PAPER_SELECT_CLASS} max-w-full text-[11.5px]`}
                  >
                    <option value="">새 거래로 생성</option>
                    {availableDeals.map((deal) => (
                      <option key={deal.id} value={deal.id}>
                        {deal.title}
                      </option>
                    ))}
                  </select>
                )}
                {!initialDraft && !selectedDealId && (
                  <input
                    aria-label="새 거래 제목"
                    value={newDealTitle}
                    onChange={(event) => setNewDealTitle(event.target.value)}
                    placeholder={`비우면 "${buildDefaultDealTitle(quotableSheets.map((entry) => entry.sheet), activeCustomerName || null)}"`}
                    className={`${EDITABLE_CLASS} min-w-[180px] flex-1 text-[11.5px] text-[#615D59]`}
                  />
                )}
              </div>
        </div>
        <QuoteDocumentPreview
          quote={quote}
          editing
          slots={{
            issuedAt: (<input
                id={`quote-issued-at-${sheet.line}`}
                type="date"
                aria-label="발행일"
                value={shared.issuedAt}
                onChange={(event) => patchShared({ issuedAt: event.target.value })}
                className={`${EDITABLE_CLASS} w-fit`}
              />),
            recipient: (<div className={paperStyles.fields}>
              <div className="col-span-2 grid min-w-0">
                <input
                  id={`quote-recipient-${sheet.line}`}
                  aria-label="수신 고객사"
                  list={initialDraft ? undefined : "quick-quote-customer-options"}
                  readOnly={Boolean(initialDraft)}
                  value={recipientInput}
                  onChange={(event) => handleRecipientChange(event.target.value)}
                  placeholder="고객명 입력"
                  className={`${EDITABLE_CLASS} w-full text-[12pt] font-semibold text-[#111110] ${
                    customerReady ? "" : "border-b-[1.5px] border-solid border-[#084734]"
                  }`}
                />
                <span className="mt-0.5 text-[11px] text-[#78736D]">
                  {initialDraft ? "연결된 고객" : loadingOptions
                    ? "고객 목록 불러오는 중…"
                    : customerMode === "existing"
                      ? "기존 고객"
                      : recipientInput.trim()
                        ? "새 고객으로 저장됩니다"
                        : "기존 고객은 이름을 치면 목록에 뜹니다"}
                </span>
              </div>
              <label htmlFor={`quote-reference-${sheet.line}`} className="text-[#78736D]">참조</label>
              <input
                id={`quote-reference-${sheet.line}`}
                aria-label="참조"
                value={shared.referenceName}
                onChange={(event) => patchShared({ referenceName: event.target.value })}
                placeholder="담당자명 (선택)"
                className={`${EDITABLE_CLASS} w-full`}
              />
              <label htmlFor={`quote-valid-until-${sheet.line}`} className="text-[#78736D]">유효기한</label>
              <div className="flex min-w-0 flex-wrap items-center gap-1">
                {!hasNoExpiration && (
                  <input
                    id={`quote-valid-until-${sheet.line}`}
                    type="date"
                    aria-label="유효기한"
                    value={shared.validUntil ?? ""}
                    onChange={(event) => patchShared({ validUntil: event.target.value || undefined })}
                    className={`${EDITABLE_CLASS} w-fit`}
                  />
                )}
                <select
                  value={validityPresetValue}
                  aria-label="유효기한 빠른 선택"
                  onChange={(event) => {
                    const next = event.target.value
                    if (next === "none") {
                      setValidityDays(null)
                      return
                    }
                    if (next === "custom") {
                      // 기한 없음 상태에서 직접 지정으로 오면 날짜 입력을 다시 열어준다.
                      if (hasNoExpiration) setValidityDays(7)
                      return
                    }
                    setValidityDays(Number(next))
                  }}
                  className={PAPER_SELECT_CLASS}
                >
                  <option value="7">7일</option>
                  <option value="14">14일</option>
                  <option value="30">30일</option>
                  <option value="custom">직접</option>
                  <option value="none">기한 없음</option>
                </select>
              </div>
</div>),
            supplier: (<div className={paperStyles.fields}>              <p className="col-span-2 mb-1 text-[10.5pt] font-semibold text-[#111110]">{supplier.supplierBusinessName}</p>
              <span className="text-[#78736D]">사업자번호</span>
              <span className="tabular-nums">{supplier.supplierBusinessRegistrationNumber || "-"}</span>
              <span className="text-[#78736D]">대표</span>
              <span>{supplier.supplierRepresentativeName || "-"}</span>
              <span className="text-[#78736D]">주소</span>
              <span className="break-keep">{supplier.supplierAddress || "-"}</span>
              <label htmlFor={`quote-supplier-manager-${sheet.line}`} className="text-[#78736D]">담당</label>
              <div className="flex min-w-0 flex-wrap items-center gap-1">
                {hasManagerOptions && (
                  <select
                    id={`quote-supplier-manager-${sheet.line}`}
                    aria-label="공급자 담당자"
                    value={manager.selection}
                    onChange={(event) => handleManagerSelectionChange(sheet.line, event.target.value)}
                    className={`${PAPER_SELECT_CLASS} max-w-[160px]`}
                  >
                    <option value="">
                      {supplierDefaults.supplierContactName
                        ? `기본 (${supplierDefaults.supplierContactName})`
                        : "담당자 선택"}
                    </option>
                    {managerOptions.map((option) => (
                      <option key={option.name} value={option.name}>
                        {option.label ?? option.name}
                      </option>
                    ))}
                    <option value={MANAGER_CUSTOM_VALUE}>직접 입력</option>
                  </select>
                )}
                {managerManualMode && (
                  <input
                    id={hasManagerOptions ? undefined : `quote-supplier-manager-${sheet.line}`}
                    value={manager.name}
                    onChange={(event) => setManagerField(sheet.line, "name", event.target.value)}
                    placeholder={supplierDefaults.supplierContactName || "담당자명"}
                    className={`${EDITABLE_CLASS} w-20`}
                    aria-label="공급자 담당자명"
                  />
                )}

              </div>
              <span className="text-[#78736D]">연락처</span>
                <input
                  value={manager.phone}
                  onChange={(event) => setManagerField(sheet.line, "phone", event.target.value)}
                  placeholder={supplierDefaults.supplierContactPhone || "연락처"}
                  className={`${EDITABLE_CLASS} w-[118px] tabular-nums`}
                  aria-label="공급자 담당자 연락처"
                /></div>),
            vatPolicy: (            <select
              id={index === 0 ? "quote-vat-policy" : undefined}
              aria-label="부가세 기준"
              value={shared.vatIncluded ? "included" : "excluded"}
              onChange={(event) => patchShared({ vatIncluded: event.target.value === "included" })}
              className={`${PAPER_SELECT_CLASS} text-[11.5px] text-[#78736D]`}
            >
              <option value="included">단위: 원 · VAT 포함</option>
              <option value="excluded">단위: 원 · VAT 별도</option>
            </select>),
            items: (<>
          <label className="mb-2 ml-auto flex w-fit items-center gap-1.5 text-[11.5px] text-[#615D59]">
            <input
              type="checkbox"
              checked={quote.showDiscountDetails !== false}
              onChange={(event) => {
                const showDiscountDetails = event.target.checked
                updateSheet(sheet.line, (current) => ({
                  ...current,
                  quote: { ...current.quote, showDiscountDetails },
                }))
              }}
              className="accent-[#084734]"
            />
            고객용 할인 내역 표시
          </label>
          <div role="table" aria-label="품목" className="overflow-x-auto">
            <div className="sm:min-w-[560px]">
              <div
                role="row"
                className={`${paperStyles.itemGrid} ${paperStyles.itemHead}`}
              >
                <span role="columnheader">No</span>
                <span role="columnheader">품목 / 세부내역</span>
                <span role="columnheader" className="text-right">단가</span>
                <span role="columnheader" className="text-center">수량</span>
                <span role="columnheader" className="text-right">공급가액</span>
                <span />
              </div>
              {(sheet.quote.lineItems ?? []).map((line, lineIndex) => renderLineRow(sheet, line, lineIndex))}
              {!sheetHasQuotableItems(sheet) && (
                <p className="border-b border-[#F0F0EC] py-3 text-center text-[12px] text-[#78736D]">
                  품목이 없어 이 견적서는 생성되지 않습니다. 왼쪽 품목을 눌러 다시 추가하세요.
                </p>
              )}

              <div className="flex flex-wrap items-center gap-2 border-b border-[#F0F0EC] py-2">
                <button
                  type="button"
                  aria-expanded={chargeMenuFor === sheet.line}
                  onClick={() => setChargeMenuFor((current) => current === sheet.line ? null : sheet.line)}
                  className="text-left text-[12px] font-semibold text-[#084734] hover:underline"
                >
                  + 옵션 추가
                </button>
                {chargeMenuFor === sheet.line && quoteChargeOptions.map(([kind, option]) => (
                  <button
                    key={kind}
                    type="button"
                    onClick={() => addQuoteCharge(sheet.line, kind)}
                    className={`${OPTION_CHIP_CLASS} border-[#E3E0DB] text-[#615D59] hover:border-[#084734] hover:text-[#084734]`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>

              {noteLineOpen ? (
                <div className="flex flex-wrap items-center gap-1.5 border-b border-[#F0F0EC] py-2">
                  <input
                    autoFocus
                    value={noteLineTitle}
                    onChange={(event) => setNoteLineTitle(event.target.value)}
                    placeholder="구분(예: 납품 조건)"
                    className={`${EDITABLE_CLASS} w-[140px] border-[#CFCBC5]`}
                  />
                  <input
                    value={noteLineText}
                    onChange={(event) => setNoteLineText(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault()
                        addInformationalLine(sheet.line)
                      }
                    }}
                    placeholder="세부내역(예: 설치 배송비 포함)"
                    className={`${EDITABLE_CLASS} min-w-[180px] flex-1 border-[#CFCBC5]`}
                  />
                  <button
                    type="button"
                    onClick={() => addInformationalLine(sheet.line)}
                    className="h-7 rounded-[6px] border border-[#E3E0DB] px-2.5 text-[12px] text-[#111110] hover:border-[#084734]"
                  >
                    추가
                  </button>
                  <button
                    type="button"
                    onClick={() => setNoteLineOpenFor(null)}
                    className="h-7 px-1.5 text-[12px] text-[#78736D] hover:text-[#111110]"
                  >
                    취소
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setNoteLineOpenFor(sheet.line)
                    setNoteLineTitle("")
                    setNoteLineText("")
                  }}
                  className="w-full border-b border-[#F0F0EC] py-2 text-left text-[12px] text-[#78736D] hover:text-[#084734]"
                >
                  + 정보 라인 추가 <span className="text-[#A39E98]">(금액 없음 · 안내 문구 행)</span>
                </button>
              )}
            </div>
          </div></>),
            addenda: (<>
            {termMonths && (
              <p className="text-right text-[11.5px] text-[#615D59]">
                약정 {termMonths}개월 · 약정 총 공급가{" "}
                <b className="tabular-nums text-[#111110]">
                  {formatStandardQuoteCurrency((totals.subtotalAmount ?? 0) * termMonths)}원
                </b>{" "}
                (VAT 별도)
              </p>
            )}
            {/* 녹화 세트 12개월 할부 월 납입 안내는 견적서 렌더러가 직접 찍는다(고객 문서와 같은 문구). */}</>),
            notes: (<div className="grid gap-4">
            <p className="text-[11.5px] text-[#615D59]">
              고객용 견적 하단 · 공유 링크와 PDF에 표시{isSplit ? " · 직접 입력 문구는 두 견적에 공통" : ""}
            </p>
            <QuoteNoteField
              id={`quote-general-notes-${sheet.line}`}
              label="기타사항"
              group="general"
              value={shared.generalNotes}
              onChange={(next) => patchShared({ generalNotes: next })}
              placeholder="고객에게 안내할 내용을 입력하세요."
              automatic={{ quote, selected: shared.automaticNotes, onToggle: toggleAutomaticNote }}
            />
            <QuoteNoteField
              id={`quote-special-terms-${sheet.line}`}
              label="특약사항"
              group="special"
              value={shared.specialTerms}
              placeholder="필요한 경우에만 입력합니다."
              onChange={(next) => patchShared({ specialTerms: next })}
            />
          </div>),
          }}
        />
        {distributorQuote && sheet.line === "hardware" && sheetHasQuotableItems(sheet) && renderDistributorPanel(quote)}
      </section>
    )
  }

  /** 이미 산 적 있는 고객 — 누적 대수 구간가 추천. 적용은 작성자가 누른다(자동 변경 없음). */
  function renderTierNudges(sheet: ComposerSheet, quote: PartnerQuoteDetailsInput) {
    if (!matchedCustomerId || customerUnits?.customerId !== matchedCustomerId) return null
    const nudges = (quote.lineItems ?? [])
      .map((line, lineIndex) => ({ lineIndex, nudge: buildCumulativeTierNudge(line, customerUnits.units) }))
      .filter((entry): entry is { lineIndex: number; nudge: CumulativeTierNudge } => entry.nudge != null)
    if (nudges.length === 0) return null
    return (
      <div role="note" aria-label="누적 구매 구간가 추천" className="grid gap-1 rounded-[8px] border border-[#D9E7DF] bg-[#F3F9F5] px-3 py-2 text-[12px]">
        {nudges.map(({ lineIndex, nudge }) => (
          <div key={`${nudge.itemCode}-${lineIndex}`} className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-[#31302E]">
              <b>{activeCustomerName}</b> 누적 {nudge.itemName} {nudge.priorQuantity}대 + 이번 {nudge.currentQuantity}대 ={" "}
              <b>{nudge.cumulativeQuantity}대</b> · {nudge.tierLabel} 시장가{" "}
              <b className="tabular-nums">{formatStandardQuoteCurrency(nudge.recommendedUnitPrice)}원</b>
              <span className="text-[#78736D]"> (지금 {formatStandardQuoteCurrency(nudge.currentUnitPrice)}원)</span>
            </span>
            <button
              type="button"
              onClick={() => {
                setActivePick(null)
                updateLine(sheet.line, lineIndex, { unitPrice: nudge.recommendedUnitPrice })
              }}
              className="h-6 rounded-full border border-[#084734] px-2.5 text-[11.5px] font-semibold text-[#084734] transition-[background-color,transform] hover:bg-[#ECFDF5] active:scale-95 motion-reduce:transform-none"
            >
              추천가 적용
            </button>
          </div>
        ))}
      </div>
    )
  }

  /** 총판(퀴드러닝)용 견적서 미리 계산 — 작성자만 보는 편집 도구(종이·공유 링크에는 찍히지 않는다). */
  function renderDistributorPanel(quote: PartnerQuoteDetailsInput) {
    if (!distributorQuote) return null
    const priceSource = distributorQuote.priceSource
    const lines = buildDistributorLinesFromQuote(quote.lineItems, { rules: distributorQuote.rules, priorUnitsByItemCode })
    const included = lines.filter((line) => line.included)
    // 고객 단가와 공급가가 정책표의 다른 구간에서 나왔으면 알린다(자동으로 바꾸지 않는다).
    const tierMismatches = included
      .map((line) =>
        findSupplyTierMismatch(
          line,
          line.quantity + (line.itemCode ? Math.max(0, Math.round(priorUnitsByItemCode?.[line.itemCode] ?? 0)) : 0),
          distributorQuote.rules
        )
      )
      .filter((entry): entry is NonNullable<typeof entry> => entry != null)
    const totals = computeDistributorTotals(lines, true)
    const customerSum = included.reduce(
      (sum, line) => sum + (line.customerUnitPrice == null ? 0 : line.customerUnitPrice * line.quantity),
      0
    )
    const pricedCustomerSum = included.reduce(
      (sum, line) =>
        line.unitPrice == null || line.customerUnitPrice == null ? sum : sum + line.customerUnitPrice * line.quantity,
      0
    )
    return (
      <div role="region" aria-label="총판 견적서" className="grid gap-2 rounded-[8px] border border-[#E3E0DB] bg-white px-3 py-2.5 text-[12px]">
        <label className="flex cursor-pointer flex-wrap items-center gap-x-2 gap-y-0.5">
          <input
            type="checkbox"
            checked={distributorEnabled}
            onChange={(event) => setDistributorEnabled(event.target.checked)}
            className="h-3.5 w-3.5 accent-[#084734]"
          />
          <span className="font-semibold text-[#111110]">총판 견적서 같이 만들기</span>
          <span className="text-[11px] text-[#78736D]">
            {distributorQuote.distributorLabel} · 공급가 VAT 포함 · 저장 시 발행 전 초안만 만들고, 발송은 고객 동의 때
          </span>
        </label>
        {distributorEnabled && priceSource && (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-[#615D59]">
            <span>공급가 기준</span>
            {priceSource.options && priceSource.options.length > 1 && priceSource.onSelect ? (
              <select
                aria-label="공급가 원가 템플릿"
                value={priceSource.selectedId ?? ""}
                onChange={(event) => priceSource.onSelect?.(event.target.value)}
                className={`${PAPER_SELECT_CLASS} border-[#E3E0DB]`}
              >
                {priceSource.options.map((option) => (
                  <option key={option.id} value={option.id}>{option.label}</option>
                ))}
              </select>
            ) : (
              <b className="font-semibold text-[#31302E]">{priceSource.label}</b>
            )}
            {priceSource.seedAction && (
              <button
                type="button"
                disabled={priceSource.seedAction.busy}
                onClick={priceSource.seedAction.onClick}
                className="text-[#084734] underline underline-offset-[3px] disabled:opacity-50"
              >
                {priceSource.seedAction.busy ? "저장 중…" : priceSource.seedAction.label}
              </button>
            )}
          </div>
        )}
        {distributorEnabled && (
          included.length === 0 ? (
            <p className="text-[11.5px] text-[#78736D]">총판에게 청구할 하드웨어 품목이 없습니다.</p>
          ) : (
            <>
              <div role="table" aria-label="총판 공급가" className="grid gap-0.5">
                <div role="row" className="grid grid-cols-[minmax(0,1fr)_44px_88px_88px_88px] gap-2 border-b border-[#F0F0EC] pb-1 text-[11px] text-[#78736D]">
                  <span role="columnheader">품목</span>
                  <span role="columnheader" className="text-right">수량</span>
                  <span role="columnheader" className="text-right">고객 단가</span>
                  <span role="columnheader" className="text-right">공급 단가</span>
                  <span role="columnheader" className="text-right">차액/대</span>
                </div>
                {included.map((line) => (
                  <div key={`${line.sourceLineNumber}-${line.itemCode ?? line.itemName}`} role="row" className="grid grid-cols-[minmax(0,1fr)_44px_88px_88px_88px] gap-2 tabular-nums">
                    <span role="cell" className="truncate">{line.itemName}</span>
                    <span role="cell" className="text-right">{line.quantity}{line.quantityUnit ?? ""}</span>
                    <span role="cell" className="text-right text-[#78736D]">{formatStandardQuoteCurrency(line.customerUnitPrice ?? undefined)}</span>
                    <span role="cell" className={`text-right ${line.unitPrice == null ? "text-[#B85C33]" : "font-semibold"}`}>
                      {line.unitPrice == null ? "원가 없음" : formatStandardQuoteCurrency(line.unitPrice)}
                    </span>
                    <span role="cell" className="text-right text-[#615D59]">
                      {line.unitPrice == null || line.customerUnitPrice == null
                        ? "–"
                        : formatStandardQuoteCurrency(line.customerUnitPrice - line.unitPrice)}
                    </span>
                  </div>
                ))}
              </div>
              <p className="flex flex-wrap justify-end gap-x-4 text-[12px]">
                <span className="text-[#78736D]">고객가 합계 {formatStandardQuoteCurrency(customerSum)}원</span>
                <span className="font-semibold text-[#111110]">총판 공급가 합계 {formatStandardQuoteCurrency(totals.totalAmount)}원</span>
                <span className="text-[#615D59]">차액 {formatStandardQuoteCurrency(pricedCustomerSum - totals.totalAmount)}원</span>
              </p>
              {tierMismatches.map((mismatch) => (
                <p key={`tier-${mismatch.itemCode}`} role="alert" className="text-[11.5px] text-[#B85C33]">
                  {mismatch.itemName} 고객 단가 {formatStandardQuoteCurrency(mismatch.customerUnitPrice)}원은 {mismatch.customerTierLabel}{" "}
                  구간 시장가인데, 공급가는 {mismatch.supplyTierLabel} 구간 {formatStandardQuoteCurrency(mismatch.supplyUnitPrice)}원입니다 —
                  정책표 짝은 {formatStandardQuoteCurrency(mismatch.pairedSupplyUnitPrice)}원. 맞추려면 저장 후 견적 상세 › 총판 정산에서
                  원가를 고치세요.
                </p>
              ))}
              {totals.missingPriceCount > 0 && (
                <p className="text-[11.5px] text-[#B85C33]">
                  정책표에 없는 품목 {totals.missingPriceCount}개는 원가가 비어 있습니다 — 저장 후 견적 상세 › 총판 정산에서 채워야 발행됩니다.
                </p>
              )}
            </>
          )
        )}
      </div>
    )
  }

  // HW·HW+SW 믹스 견적은 품목을 골라 담는 일이 주 작업이라 카탈로그를 레일 맨 위로 올린다.
  const catalogFirst = composerMode === "hardware" || isSplit
  const catalogSection = (
                <section aria-label="품목 카탈로그" className={catalogFirst ? "" : "border-t border-[#E3E0DB] pt-3.5"}>
                  <p className={RAIL_HEADING_CLASS}>품목 · 눌러서 추가</p>
                  {quickChargeSheet && quoteChargeOptions.map(([kind, option]) => (
                    <button
                      key={kind}
                      type="button"
                      onClick={() => addQuoteCharge(quickChargeSheet.line, kind)}
                      aria-label={`${kind === "custom" ? "직접 입력 항목" : option.label} 추가`}
                      className={`${RAIL_BUTTON_CLASS} items-center text-[12.5px] font-semibold`}
                    >
                      <Plus className="h-3.5 w-3.5 text-[#084734]" aria-hidden="true" />
                      {option.label}
                    </button>
                  ))}
                  {visibleCatalogItems.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      title={`${item.label} · ${item.description}`}
                      onClick={() => {
                        handleCatalogAdd(item)
                        flashCatalogAdded(item.id)
                      }}
                      className={`group ${RAIL_BUTTON_CLASS} items-center py-1.5 ${justAddedId === item.id ? "bg-[#ECFDF5] hover:bg-[#ECFDF5] shadow-[inset_2px_0_0_#084734]" : ""}`}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="text-[12.5px] font-semibold">{item.label}</span>{" "}
                        <span className="text-[10.5px] text-[#78736D]">
                          {item.templateId === "online_suite" ? "HW+SW" : isSoftwareQuoteTemplate(item.templateId) ? "SW" : "HW"}
                          {item.badge ? ` · ${item.badge}` : ""}
                        </span>
                        <span className="block text-[11.5px] tabular-nums text-[#78736D]">
                          {formatQuickAddPrice(item.price)}
                        </span>
                      </span>
                      <span
                        aria-hidden="true"
                        className={`flex h-6 w-6 items-center justify-center rounded-[6px] border transition-[background-color,border-color,color,transform] duration-150 ease-out group-hover:scale-110 group-active:scale-90 motion-reduce:transform-none ${
                          justAddedId === item.id
                            ? "border-[#084734] bg-[#084734] text-white"
                            : "border-[#D6D3CE] text-[#615D59] group-hover:border-[#084734] group-hover:text-[#084734] group-active:bg-[#084734] group-active:text-white"
                        }`}
                      >
                        {justAddedId === item.id ? <Check className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                      </span>
                    </button>
                  ))}
                </section>
  )

  const saveDisabled = Boolean(submittingAction) || lineItemCount === 0 || (loadingOptions && customerReady && !initialDraft)
  const submitDisabled = Boolean(submittingAction) || (loadingOptions && !initialDraft) || !canCreateQuote

  return createPortal(
    <div
      data-testid="quick-quote-composer-overlay"
      className="fixed inset-0 z-[120] flex items-start justify-center overflow-y-auto bg-[#111110]/42 p-0 backdrop-blur-[3px] sm:p-4 lg:p-6"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="quick-quote-composer-title"
        onKeyDown={(event) => {
          if (event.key === "Escape" && !event.defaultPrevented && !submittingAction && !underMinModalOpen) {
            event.preventDefault()
            event.stopPropagation()
            if (showPreview) setShowPreview(false)
            else onOpenChange(false)
          }
          if (event.key === "Tab") {
            const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(
              'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex="0"]'
            )).filter((element) => element.getClientRects().length > 0)
            const first = controls[0]
            const last = controls[controls.length - 1]
            if (event.shiftKey && document.activeElement === first) {
              event.preventDefault()
              last?.focus()
            } else if (!event.shiftKey && document.activeElement === last) {
              event.preventDefault()
              first?.focus()
            }
          }
        }}
        className="relative flex h-[100dvh] max-h-[100dvh] w-full flex-col overflow-hidden rounded-none bg-[#F3F2EF] text-[13px] text-[#111110] shadow-[0_24px_80px_rgba(17,17,16,0.28)] sm:h-[calc(100dvh-32px)] sm:max-w-[1480px] sm:rounded-2xl"
      >
        <header className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-[#E8E8E4] bg-white px-4 py-3 sm:px-6">
          <h2 id="quick-quote-composer-title" className="text-[16px] font-bold">
            {initialDraft ? "초안 편집" : "새 견적"}
          </h2>
          <ul aria-label="발송 전 확인" className="flex flex-wrap gap-x-3.5 gap-y-1 text-[12px]">
            {preflightChecks.map((check) => (
              <li
                key={check.label}
                className={check.ok ? "text-[#31302E]" : "font-semibold text-[#7A520F]"}
              >
                <span aria-hidden="true">{check.ok ? "✓" : "!"}</span> {check.label}
              </li>
            ))}
          </ul>
          <span className="flex-1" />
          <div className="grid w-full grid-cols-3 gap-2 sm:w-auto sm:flex sm:flex-wrap">
            <Button
              ref={closeButtonRef}
              type="button"
              variant="outline"
              size="sm"
              aria-label="견적 작성 닫기"
              title="작성 화면 나가기 (Esc)"
              className="h-9 text-[13px] text-[#615D59] hover:text-[#111110] hover:no-underline"
              onClick={() => onOpenChange(false)}
              disabled={Boolean(submittingAction)}
            >
              <X className="h-4 w-4" />
              나가기
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-9 text-[13px]"
              disabled={saveDisabled}
              onClick={() => {
                void handleSubmit("save")
              }}
            >
              {submittingAction === "save" ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}
              임시 저장
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-9 text-[13px]"
              aria-pressed={showPreview}
              title="현재 편집본의 고객용 미리보기"
              disabled={Boolean(submittingAction) || lineItemCount === 0}
              onClick={() => setShowPreview((current) => !current)}
            >
              <Eye className="mr-1.5 h-3.5 w-3.5" />
              {showPreview ? "편집으로 돌아가기" : "미리보기"}
            </Button>
            <Button
              type="button"
              size="sm"
              title="저장 후 공유 링크 생성"
              disabled={submitDisabled}
              onClick={() => {
                void handleSubmit("save_and_send")
              }}
              className="col-span-3 h-9 bg-[#084734] text-[13px] text-white hover:bg-[#065c41] sm:col-span-1"
            >
              {submittingAction === "save_and_send" ? (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              ) : (
                <Send className="mr-1.5 h-3.5 w-3.5" />
              )}
              보내기
            </Button>
          </div>
        </header>

        {shareSheet && (
          <div role="region" aria-label="보내기" className="flex flex-wrap items-center gap-x-5 gap-y-2.5 border-b border-[#E8E8E4] bg-white px-4 py-3 sm:px-6">
            <div className="min-w-0">
              <p className="text-[13px] font-bold">
                <span aria-hidden className="mr-2 inline-block h-[7px] w-[7px] rounded-full bg-[#084734] align-[1px]" />
                {shareSheet.links.length > 1
                  ? `견적서 ${shareSheet.links.length}장 저장됨 — 링크 ${shareSheet.links.length}개를 한 메시지로 보냅니다`
                  : "견적서 저장됨 — 링크 생성"}
              </p>
              <p className="mt-0.5 text-[12px] text-[#615D59]">{shareSheet.customerName}에게 보낼 방법을 고르세요</p>
              {shareSheet.links.length > 1 && (
                <ul className="mt-1.5 grid gap-0.5 text-[11.5px] text-[#615D59]">
                  {shareSheet.links.map((link) => (
                    <li key={link.url} className="flex min-w-0 items-center gap-2">
                      <span className="shrink-0 font-semibold text-[#31302E]">{link.supplierLabel}</span>
                      <span className="shrink-0 tabular-nums">{link.quoteNumber}</span>
                      <span className="min-w-0 max-w-[280px] truncate text-[#A39E98]">{link.url}</span>
                      <button
                        type="button"
                        onClick={() => openQuotePreviewUrl(link.url)}
                        className="shrink-0 underline decoration-[#CFCBC5] underline-offset-2 hover:text-[#084734]"
                      >
                        고객 화면
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <span className="flex-1" />
            <div role="group" aria-label="보내는 방법" className="flex flex-wrap items-center gap-0.5">
              <ShareOptionButton
                icon={linkCopied ? <Check className="h-[18px] w-[18px] text-[#084734]" /> : <Copy className="h-[18px] w-[18px]" />}
                label={linkCopied ? "복사됨" : "링크 복사"}
                title={shareSheet.links.length > 1 ? "링크 2개가 담긴 메시지 복사" : "링크 복사"}
                onClick={() => copyShareLink(shareSheet)}
              />
              <ShareOptionButton
                icon={<MessageCircle className="h-[18px] w-[18px]" />}
                label="카카오톡"
                title="카카오톡으로 전송"
                onClick={() => openKakaoShare(shareSheet)}
              />
              <ShareOptionButton
                icon={<Smartphone className="h-[18px] w-[18px]" />}
                label="문자"
                title="문자로 전송"
                onClick={() => openSmsShare(shareSheet)}
              />
              <ShareOptionButton
                icon={<Mail className="h-[18px] w-[18px]" />}
                label="메일"
                title="메일 앱으로 전송"
                onClick={() => openMailShare(shareSheet)}
              />
              {typeof navigator !== "undefined" && "share" in navigator && (
                <ShareOptionButton
                  icon={<Share2 className="h-[18px] w-[18px]" />}
                  label="기타 공유"
                  title="기기 공유 메뉴 열기"
                  onClick={() => {
                    navigator.share({
                      title: `견적서 ${shareSheet.links.map((link) => link.quoteNumber).join(", ")}`,
                      text: buildQuoteShareText(shareSheet),
                    }).catch(() => {})
                  }}
                />
              )}
              <ShareOptionButton
                icon={<Printer className="h-[18px] w-[18px]" />}
                label="미리보기"
                title="고객 화면 미리보기"
                onClick={() => {
                  openQuotePreviewUrl(shareSheet.links[0].url)
                }}
              />
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-9 text-[13px]"
                onClick={() => setShareSheet(null)}
              >
                수정본 작성
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  setShareSheet(null)
                  onOpenChange(false)
                }}
                className="h-9 bg-[#084734] text-[13px] text-white hover:bg-[#065c41]"
              >
                완료
              </Button>
            </div>
          </div>
        )}

        {showPreview ? (
          <main aria-label="고객용 견적 미리보기" className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4 sm:p-6">
            <p className="mx-auto max-w-[210mm] text-[12px] text-[#615D59]">현재 편집본 · 고객용 형식</p>
            {composedSheets.map(({ sheet, quote }) => (
              <QuoteDocumentPreview key={sheet.line} quote={quote} />
            ))}
          </main>
        ) : (
        <>
        {initialDraft ? (
          <p className="shrink-0 border-b border-[#E8E8E4] bg-white px-4 py-2 text-[12px] text-[#615D59] sm:px-6">
            {initialDraft.document.quote_number} · 임시 저장한 견적
          </p>
        ) : (
        <div role="group" aria-label="견적 유형" className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[#E8E8E4] bg-white px-4 py-2 sm:px-6">
          {([
            { id: "business_recharge", mode: "software", label: "SW 단독" },
            { id: "board_86", mode: "hardware", label: "HW" },
          ] as const).map((choice) => (
            <button
              key={choice.id}
              type="button"
              aria-pressed={!isSplit && composerMode === choice.mode}
              disabled={Boolean(submittingAction)}
              onClick={() => applyTemplate(choice.id)}
              className={`rounded-md border px-3 py-1.5 text-[12px] font-semibold ${!isSplit && composerMode === choice.mode ? "border-[#084734] bg-[#ECFDF5] text-[#084734]" : "border-[#E8E8E4] text-[#615D59]"}`}
            >
              {choice.label}
            </button>
          ))}
          <span className="text-[11px] text-[#615D59]">
            {composerMode === "suite" ? "전자칠판·카메라·소프트웨어 포함 · 견적서 1장" : "유형 선택 시 품목 구성이 바뀝니다. 수신 정보는 유지됩니다."}
          </span>
        </div>
        )}
        {browserDraft && !initialDraft && (
          <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[#E8E8E4] bg-white px-4 py-2 text-[12px] sm:px-6">
            <span className="text-[#615D59]">이 탭에 임시 저장된 견적이 있습니다.</span>
            <Button type="button" variant="outline" size="sm" onClick={() => resumeBrowserDraft(browserDraft)}>임시 견적 이어쓰기</Button>
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto">
          <main className="flex flex-wrap items-start justify-center gap-7 p-4 sm:p-6">
            <nav
              aria-label="시작 방법과 품목"
              className="flex w-full min-w-0 flex-[1_1_100%] flex-col gap-4 lg:sticky lg:top-0 lg:w-auto lg:flex-[0_1_270px]"
            >
              <button type="button" aria-expanded={toolsExpanded} aria-controls="quote-composer-tools" onClick={() => setToolsExpanded((value) => !value)} className="flex items-center justify-between rounded-md border border-[#E8E8E4] bg-white px-3 py-2.5 text-[12px] font-semibold text-[#31302E] lg:hidden">
                <span>최근 견적·템플릿·품목</span><span>{toolsExpanded ? "접기" : "펼치기"}</span>
              </button>
              <div id="quote-composer-tools" className={toolsExpanded ? "contents" : "hidden lg:contents"}>
                {catalogFirst && catalogSection}
                {displaySettings && <QuoteDisplaySettings {...displaySettings} />}
                {!initialDraft && showRecentQuotes && recentQuotes.length > 0 && (
                  <section aria-label="최근 견적서" className={catalogFirst ? "border-t border-[#E3E0DB] pt-3.5" : undefined}>
                    <p className={RAIL_HEADING_CLASS}>
                      최근 견적서 <span className="font-normal">· 고객만 바꿔 재사용</span>
                    </p>
                    {recentQuotes.slice(0, showAllRecent ? recentQuotes.length : QUOTE_WORKSPACE_PREVIEW_LIMIT).map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        aria-pressed={activePick === `recent:${item.id}`}
                        disabled={reuseLoadingId === item.id}
                        onClick={() => {
                          void handleReuseQuote(item)
                        }}
                        className={`${RAIL_BUTTON_CLASS} ${activePick === `recent:${item.id}` ? RAIL_ACTIVE_CLASS : ""}`}
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[12.5px] font-semibold">
                            {reuseLoadingId === item.id ? "불러오는 중…" : item.customerName}
                          </span>
                          <span className="block truncate text-[11px] font-normal text-[#615D59]">{item.title}</span>
                        </span>
                        <span className="text-[11.5px] font-normal tabular-nums text-[#78736D]">
                          {formatQuickAddPrice(item.totalAmount)}
                        </span>
                      </button>
                    ))}
                    {recentQuotes.length > QUOTE_WORKSPACE_PREVIEW_LIMIT && (
                      <button type="button" onClick={() => setShowAllRecent((value) => !value)} className="mx-2 mt-1 py-1 text-[11.5px] text-[#084734]">
                        {showAllRecent ? "접기" : `최근 견적 ${recentQuotes.length}개 모두 보기`}
                      </button>
                    )}
                  </section>
                )}

                <div>
                  {!initialDraft && showTemplates && (
                    <section aria-label="견적 템플릿" className="border-t border-[#E8E8E4] pt-3.5">
                      <p className={RAIL_HEADING_CLASS}>템플릿 <span className="font-normal">{templateCount}</span></p>
                      {displayedTeamTemplates.map((template) => {
                        const pickId = `team:${template.id}`
                        return (
                          <div key={template.id} className="flex min-w-0 items-center">
                            <button
                              type="button"
                              aria-pressed={activePick === pickId}
                              onClick={() => applyTeamTemplate(template)}
                              className={`${RAIL_BUTTON_CLASS} min-w-0 flex-1 ${activePick === pickId ? RAIL_ACTIVE_CLASS : ""}`}
                            >
                              <span className="min-w-0 flex-1 truncate text-[12.5px]">
                                {template.label} <span className="text-[10.5px] text-[#78736D]">· 팀</span>
                              </span>
                            </button>
                            {template.canDelete && onDeleteTemplate ? (
                              <button type="button" aria-label={`${template.label} 삭제`} title="템플릿 삭제" disabled={deletingTemplateId !== null} onClick={() => void handleDeleteTemplate(template)} className="shrink-0 rounded-md p-2 text-[#615D59] hover:bg-white hover:text-[#B43E3E] disabled:opacity-50">
                                {deletingTemplateId === template.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                              </button>
                            ) : displaySettings ? (
                              <button type="button" aria-label={`${template.label} 숨기기`} title="내 목록에서 숨기기" onClick={() => displaySettings.onChange({ hiddenTemplateIds: [...hiddenTemplateIds, template.id] })} className="shrink-0 rounded-md p-2 text-[#615D59] hover:bg-white hover:text-[#111110]">
                                <EyeOff className="h-3.5 w-3.5" />
                              </button>
                            ) : null}
                          </div>
                        )
                      })}
                      {displayedBaseTemplates.map((template) => {
                        const pickId = `template:${template.id}`
                        return (
                          <div key={template.id} className="flex min-w-0 items-center">
                            <button type="button" title={template.description} aria-pressed={activePick === pickId} onClick={() => applyTemplate(template.id)} className={`${RAIL_BUTTON_CLASS} min-w-0 flex-1 ${activePick === pickId ? RAIL_ACTIVE_CLASS : ""}`}>
                              <span className="min-w-0 flex-1 truncate text-[12.5px]">{template.label}</span>
                              <span className="text-[11.5px] font-normal tabular-nums text-[#615D59]">{formatQuickAddPrice(templateTotals[template.id] ?? 0)}</span>
                            </button>
                            {displaySettings && (
                              <button type="button" aria-label={`${template.label} 숨기기`} title="내 목록에서 숨기기" onClick={() => displaySettings.onChange({ hiddenTemplateIds: [...hiddenTemplateIds, `base:${template.id}`] })} className="shrink-0 rounded-md p-2 text-[#615D59] hover:bg-white hover:text-[#111110]">
                                <EyeOff className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        )
                      })}
                      {templateCount === 0 && <p className="mx-2 text-[12px] text-[#615D59]">표시할 템플릿이 없습니다. 보기 설정에서 숨긴 항목을 다시 표시할 수 있습니다.</p>}
                      {templateCount > QUOTE_WORKSPACE_PREVIEW_LIMIT && (
                        <button type="button" onClick={() => setShowAllTemplates((value) => !value)} className="mx-2 mt-1 py-1 text-[11.5px] text-[#084734]">
                          {showAllTemplates ? "접기" : `템플릿 ${templateCount}개 모두 보기`}
                        </button>
                      )}
                      {composerMode === "hardware" && (
                        <details className="mx-2 mt-2 text-[11.5px] text-[#615D59]">
                          <summary className="cursor-pointer py-1">빠른 조합 · HW + SW 별도 구매</summary>
                          {QUICK_COMBOS.map((combo) => (
                            <button key={combo.id} type="button" aria-pressed={activePick === combo.id} onClick={() => applyCombo(combo)} className={`${RAIL_BUTTON_CLASS} ${activePick === combo.id ? RAIL_ACTIVE_CLASS : ""}`}>
                              <span className="min-w-0 flex-1 text-[12px]">{combo.label}</span>
                              <span className="text-[11px] tabular-nums">{formatQuickAddPrice(comboTotals[combo.id] ?? 0)}</span>
                            </button>
                          ))}
                        </details>
                      )}
                      {templateDeleteError && <p role="alert" className="mx-2 mt-2 text-[12px] text-[#B43E3E]">{templateDeleteError}</p>}
                    </section>
                  )}
                  {onSaveTemplate && (
                    <div className="mx-2 mt-1.5 grid gap-1 text-[12px]">
                      {templateDraftName === null ? (
                        <button
                          type="button"
                          disabled={isSplit || quotableSheets.length === 0}
                          title={isSplit ? "템플릿은 공급자 1곳 기준입니다 — 견적서가 1장일 때 저장하세요" : undefined}
                          onClick={() => {
                            setTemplateSaveState(null)
                            setTemplateDraftName(quotableSheets[0] ? buildDefaultDealTitle([quotableSheets[0].sheet]) : "")
                          }}
                          className="w-fit text-left text-[#31302E] underline decoration-[#CFCBC5] underline-offset-[3px] hover:decoration-[#084734] disabled:cursor-not-allowed disabled:text-[#A39E98]"
                        >
                          이 구성을 템플릿으로 저장
                        </button>
                      ) : (
                        <div className="flex items-center gap-1">
                          <input
                            autoFocus
                            aria-label="템플릿 이름"
                            value={templateDraftName}
                            maxLength={60}
                            onChange={(event) => setTemplateDraftName(event.target.value)}
                            onKeyDown={(event) => {
                              if (event.key === "Enter") {
                                event.preventDefault()
                                void handleSaveTemplate()
                              }
                              if (event.key === "Escape") {
                                event.preventDefault()
                                event.stopPropagation()
                                setTemplateDraftName(null)
                              }
                            }}
                            className={`${EDITABLE_CLASS} min-w-0 flex-1 border-[#CFCBC5]`}
                          />
                          <button
                            type="button"
                            disabled={!templateDraftName.trim() || templateSaveState?.status === "saving"}
                            onClick={() => {
                              void handleSaveTemplate()
                            }}
                            className="h-7 shrink-0 rounded-[6px] border border-[#E3E0DB] px-2 text-[12px] hover:border-[#084734] disabled:opacity-50"
                          >
                            {templateSaveState?.status === "saving" ? "저장 중…" : "저장"}
                          </button>
                          <button
                            type="button"
                            aria-label="템플릿 저장 취소"
                            onClick={() => setTemplateDraftName(null)}
                            className="h-7 shrink-0 px-1 text-[#78736D] hover:text-[#111110]"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                      {templateSaveState?.status === "saved" && (
                        <span className="text-[#084734]">✓ 팀 템플릿으로 저장됨 · {templateSaveState.name}</span>
                      )}
                      {templateSaveState?.status === "error" && (
                        <span role="alert" className="text-[#B85C33]">{templateSaveState.message}</span>
                      )}
                    </div>
                  )}
                </div>

                {!catalogFirst && catalogSection}
              </div>
            </nav>

            <div className="flex min-w-0 flex-[0_1_760px] flex-col gap-5">
              {error && (
                <p role="alert" className="rounded-[8px] border border-[#E9C2AF] bg-white px-3.5 py-2.5 text-[12.5px] text-[#B85C33]">
                  {error}
                </p>
              )}

              {cloneSource && (
                <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2 rounded-[8px] border border-[#084734] bg-white px-3.5 py-2.5 text-[12.5px]">
                  <span className="flex-[1_1_260px]">
                    {cloneSource.title} ({cloneSource.customerName}) 구성을 가져왔습니다 — 수신 칸에 새 고객명만 입력하세요.
                  </span>
                  {staleLines.length > 0 && (
                    <button
                      type="button"
                      onClick={resetStalePrices}
                      className="text-[12px] font-semibold text-[#7A520F] underline underline-offset-[3px]"
                    >
                      옛 단가 {staleLines.length}건 → 지금 정가로
                    </button>
                  )}
                </div>
              )}

              {isSplit && (
                <p className="text-[12px] text-[#615D59]">
                  공급자가 달라 견적서가 <b className="text-[#111110]">2장</b>으로 나뉩니다(HW=퀴드러닝, SW=클래스인).
                  수신·조건·메모는 두 장에 같이 들어가고, 저장하면 견적 2건이 생기며 링크 2개를 한 메시지로 보냅니다.
                </p>
              )}

              {sheets.length === 0 && (
                <p className="rounded-[8px] border border-dashed border-[#CFCBC5] px-4 py-10 text-center text-[12.5px] text-[#78736D]">
                  왼쪽에서 조합·템플릿을 고르거나 품목을 눌러 견적서를 시작하세요.
                </p>
              )}

              {composedSheets.map((entry, index) => renderSheet(entry, index))}

              {isSplit && (
                <div className="flex justify-end gap-7 px-1 text-[14px] font-bold">
                  <span className="font-semibold text-[#615D59]">두 장 합계</span>
                  <span className="tabular-nums">{formatStandardQuoteCurrency(grandTotalAll)}원</span>
                </div>
              )}
            </div>
          </main>
        </div>
        </>
        )}

        <datalist id="quick-quote-customer-options">
          {sortedCustomers.map((item) => (
            <option key={item.customer.id} value={customerLabel(item.customer)} />
          ))}
        </datalist>

        {/* ── 임시저장 토스트 ─────────────────────────────────── */}
        {saveToast && (
          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
            <div
              className="pointer-events-auto rounded-2xl bg-[#111110] px-6 py-4 text-center shadow-[0_12px_40px_rgba(0,0,0,0.25)]"
              style={{ animation: "fadeInUp 0.25s ease-out" }}
            >
              <Check className="mx-auto h-6 w-6 text-[#6EE7B7]" />
              <p className="mt-2 text-sm font-medium text-white">{saveToast}</p>
            </div>
          </div>
        )}

        {errorToast && (
          <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center px-4">
            <div
              role="alert"
              className="pointer-events-auto flex w-full max-w-md items-start gap-3 rounded-2xl border border-[#F2B8A2] bg-white px-4 py-4 shadow-[0_18px_60px_rgba(80,30,12,0.22)]"
            >
              <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#F2B8A2] text-[#B85C33]">
                <AlertCircle className="h-5 w-5" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-[#111110]">{errorToast.title}</p>
                <p className="mt-1 text-sm leading-5 text-[#7A4A36]">
                  이유: {errorToast.message}
                </p>
              </div>
              <button
                type="button"
                title="오류 메시지 닫기"
                onClick={() => setErrorToast(null)}
                className="rounded-md p-1 text-[#7A4A36]/60 transition-colors hover:text-[#7A4A36]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}
        {/* ── 200만원 미만 예외 발행 확인 모달 ────────────────── */}
        {underMinModalOpen && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="under-min-modal-title"
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
          >
            <div className="w-full max-w-md space-y-4 rounded-2xl border border-black/[0.08] bg-white p-5 shadow-2xl">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[#E3D3B4] text-[#7A520F]">
                  <AlertTriangle className="h-5 w-5" />
                </div>
                <div>
                  <h4 id="under-min-modal-title" className="text-sm font-bold text-[#111110]">
                    200만원 미만 예외 발행 확인
                  </h4>
                  <p className="mt-0.5 text-[11px] text-[#A39E98]">
                    ClassIn Business 충전형 최소 기준 안내
                  </p>
                </div>
              </div>

              <div className="space-y-2 rounded-xl border border-[#E3D3B4] p-3.5 text-xs text-[#615D59]">
                <p>
                  설정하신 금액{" "}
                  <strong className="font-bold tabular-nums text-[#084734]">
                    {formatStandardQuoteCurrency(pendingRechargeAmount ?? currentRechargeAmount)}원
                  </strong>
                  은 ClassIn Business 충전형의 기본 최소 기준(2,000,000원) 미만입니다.
                </p>
                <p className="text-[11px] leading-relaxed text-[#A39E98]">
                  • 소액 테스트 도입, 파일럿 학원, 추가 보충 충전 등 특별 승인 건인 경우 예외 발행이 가능합니다.
                  <br />
                  • 승인 시 고객 견적서에 해당 금액으로 정상 조판되어 발급됩니다.
                </p>
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 text-xs text-[#615D59]"
                  onClick={cancelUnderMinRecharge}
                >
                  취소 (200만원으로 복원)
                </Button>
                <Button
                  type="button"
                  size="sm"
                  className="h-8 bg-[#084734] px-3.5 text-xs font-bold text-white transition-colors hover:bg-[#065c41]"
                  onClick={confirmUnderMinRecharge}
                >
                  예외 발행 승인 및 계속
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body
  )
}
