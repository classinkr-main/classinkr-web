// 갈매봇 고객 해석기 — 질문 한 조각에서 "어느 고객인가"를 정한다(기획 3장, P1). 모델을 쓰지 않는 결정형 순수 함수다.
//
// resolveCustomer(question, context) → { status: one | many | none, candidates[] }
//  - 담당자(contact.ts)·상담 내역(consultations.ts)·고객 이력(customer-history.ts) 세 갈래가 조율기(orchestrator.ts)를 거쳐
//    이 결과 하나를 함께 쓴다. 동명·모호면 첫 고객을 말없이 고르지 않고 후보 고르기 블록(customerChoiceBlock)을 낸다.
//  - 자료(이름 색인)는 context.index 로 받는다. 이 파일은 I/O·로그·모델 호출을 하지 않는다
//    (서버 연결·60초 캐시·로그는 customer-resolver-deps.ts, 시험은 가명 고객 표).
//
// 이름 정규화(색인과 질문에 같은 규칙, parseCustomerName):
//  NFKC·소문자 → 법인 표기(주식회사·(주)·㈜·유한회사) 제거 → 괄호 안이 다른 문자(한글↔영문)면 겹이름(별칭), 아니면 지점
//  → 끝 낱말이 ○○점·○○캠퍼스·○○분원·본원·본점이면 지점 → 공백·괄호·가운뎃점·하이픈 제거
//  → 업종 꼬리(어학원·학원·교습소·아카데미·에듀·스쿨·센터·학교)는 지우지 않고 떼어 둔다(본 이름 = core).
//  자동 음차 변환은 하지 않는다. 일반어 별칭(isUnsafeGenericCrmAlias — class·수학·영어·교육 …)은 단독 단서로 쓰지 않는다.
//
// 일치 단계와 점수(같은 고객에서는 가장 높은 단계 하나):
//  ① 키(고객 키·NEO UID·견적번호·딜 id) 100  ② 연락처 끝 4자리 이상 90(스위치, 기본 꺼짐)
//  ③ 본 이름 + 지점 같음 85(지점 없는 고객을 지점 없이 부른 경우 포함)  ④ 본 이름만(고객에 지점이 있는데 질문은 지점 없음) 70
//  ⑤ 포함(질문 낱말 3자 이상이 이름 앞부분·안에 있음, 다른 지점을 부른 같은 본 이름 포함) 55
//  ⑥ 오타(자모 편집 거리 ≤1(4~6자)·≤2(7자 이상), 3자 이하 불허) 45  ⑦ 고객 쪽 사람 이름·딜 이름 40(늘 후보로만)
//  업종 꼬리가 서로 다르면(질문 "…어학원" ↔ 고객 "…학원") −15.
// 하나로 정하기: 1위 본 점수 ≥85 이고 2위와 20점 이상 차이, 또는 후보가 하나뿐이고 70 이상. 아니면 many(후보 최대 3, 총수 함께).
// 가중(정렬·동점용, 본 점수를 바꾸지 않는다): 마지막 활동 7일 +10·30일 +6·90일 +3, 묻는 사람이 담당 +5, 해지·드랍 −5.
// 리드 ↔ NEO 확정 링크(crm_source_links confirmed)로 이어진 두 행은 한 후보로 묶는다. 이름이 같다는 이유로는 묶지 않는다.
// 질문에 고객 단서가 없으면: "거기·그 고객" + 대화 상태 고객 → 그 고객, 아니면 열린 화면 고객(지금과 같음).
import { normalizePhoneKey } from "@/lib/compass/normalize"
import { isInactiveSheetStatus, isUnsafeGenericCrmAlias } from "@/lib/crm-source-linking"
import { stripParticle } from "@/lib/chatbot/answer-index/normalize"
import type { CustomerRef } from "@/lib/internal-cs-chat/contact"

import type { AiBlock } from "../types"

// ── 입력 ────────────────────────────────────────────────────────────────────────────────

/** 색인에 넣을 고객 한 행(통합 고객 목록 한 줄). 연락처는 비교에만 쓰고 결과에 싣지 않는다. */
export interface CustomerIndexRow {
  /** 통합 고객 키(lead:… / neo:… / customer:…). */
  key: string
  name: string
  href: string
  /** 출처 이름(리드·NEO 계정·고객). */
  sourceLabel?: string | null
  /** 담당 영업(우리 쪽 매니저). */
  ownerName?: string | null
  regionLabel?: string | null
  /** 마지막 활동(상담·기록·견적·결제 중 가장 최근) ISO 시각. */
  lastActivityAt?: string | null
  /** 상태 이름 — 해지·드랍 판정(isInactiveSheetStatus). */
  statusLabel?: string | null
  /** 이미 끝난 고객(통합 고객 lifecycle closed 등). */
  closed?: boolean
  /** 키로 찾을 다른 번호(NEO UID·견적번호·딜 id). */
  extraKeys?: readonly string[]
  /** 전화(원문 또는 전화 키) — 연락처 단계(스위치)에서만 비교한다. */
  phones?: readonly string[]
  /** 고객 쪽 사람 이름(원장·담당 교사 등) — ⑦ 후보로만. */
  people?: readonly string[]
  /** 딜 이름 — ⑦ 후보로만. */
  deals?: readonly string[]
}

export interface CustomerIndexInput {
  rows: readonly CustomerIndexRow[]
  /** crm_match_aliases 의 별칭(같은 고객 키에 붙인다). */
  aliases?: ReadonlyArray<{ key: string; alias: string }>
  /** 확정 링크(리드 ↔ NEO 계정) — 한 후보로 묶는다. */
  links?: ReadonlyArray<{ leadKey: string; neoKey: string }>
}

// ── 이름 정규화 ───────────────────────────────────────────────────────────────────────────

export const INDUSTRY_TAILS = ["어학원", "아카데미", "교습소", "학원", "에듀", "스쿨", "센터", "학교", "academy", "school", "edu"] as const

export interface CustomerNameForm {
  /** 본 이름(업종 꼬리·지점 뗀 것). */
  core: string
  /** 떼어 둔 업종 꼬리(없으면 ""). */
  industry: string
  /** 지점(없으면 null). 본점은 "본원"으로 맞춘다. 비교용 꼴이다. */
  branch: string | null
  /** 지점을 이름에 적힌 꼴로(표시용 — "[지역1]점", "본점", "([지역 1])"). */
  branchLabel?: string | null
  /** core + industry. */
  full: string
}

const CORP_MARKS = /주식회사|유한회사|\(\s*주\s*\)|（\s*주\s*）|㈜/g
const SQUASH = /[\s()\[\]{}（）·・．.,_\-–—/'"“”‘’:;!?？]+/g
const BRANCH_TOKEN = /^(.{2,10}?)(점|캠퍼스|분원)$/
const MAIN_BRANCH = /^(?:본원|본점|본사)$/
const HANGUL = /[가-힣]/
const LATIN = /[a-z]/

const squash = (value: string) => value.replace(SQUASH, "")
/** NFKC·소문자·법인 표기 제거. 대괄호 묶음("[기관 A]")은 안의 공백을 지워 한 낱말로 둔다. */
const baseText = (value: string) =>
  value
    .normalize("NFKC")
    .toLowerCase()
    .replace(CORP_MARKS, " ")
    .replace(/\[([^\]]*)\]/g, (_whole, inner: string) => `[${inner.replace(/\s+/g, "")}]`)
    .replace(/\]\s*\[/g, "] [")

function normalizeBranch(value: string): string | null {
  const text = squash(value)
  if (!text) return null
  if (MAIN_BRANCH.test(text)) return "본원"
  const match = text.match(BRANCH_TOKEN)
  return match ? match[1] : text
}

function splitIndustry(base: string): { core: string; industry: string } {
  for (const tail of INDUSTRY_TAILS) {
    if (base.length > tail.length && base.endsWith(tail)) return { core: base.slice(0, -tail.length), industry: tail }
  }
  return { core: base, industry: "" }
}

/**
 * 이름 하나 → 이름 꼴(첫째가 본 이름, 나머지는 괄호 속 겹이름). 질문 낱말 묶음에도 같은 함수를 쓴다.
 * 예: "[기관 A] [지역 1]점" → { core: "[기관a]"(괄호 제거 후 "기관a"), branch: "지역1" }.
 */
export function parseCustomerName(raw: string): CustomerNameForm[] {
  let text = baseText(raw ?? "")
  const outside = text.replace(/[(（][^)）]*[)）]/g, " ")
  const alternates: string[] = []
  let branch: string | null = null
  let branchLabel: string | null = null
  text = text.replace(/[(（]([^)）]*)[)）]/g, (_whole, inner: string) => {
    const value = inner.trim()
    if (!value) return " "
    const otherScript = (LATIN.test(value) && HANGUL.test(outside) && !HANGUL.test(value)) || (HANGUL.test(value) && !HANGUL.test(outside) && LATIN.test(outside))
    if (otherScript) alternates.push(value)
    else if (!branch) {
      branch = normalizeBranch(value)
      branchLabel = branch ? `(${value})` : null
    }
    return " "
  })
  const tokens = text.trim().split(/\s+/).filter(Boolean)
  if (!branch && tokens.length >= 2) {
    const last = squash(tokens[tokens.length - 1])
    if (MAIN_BRANCH.test(last)) {
      branch = "본원"
      branchLabel = tokens.pop() ?? null
    } else {
      const match = last.match(BRANCH_TOKEN)
      if (match && !INDUSTRY_TAILS.some((tail) => last === tail)) {
        branch = match[1]
        branchLabel = tokens.pop() ?? null
      }
    }
  }
  let base = squash(tokens.join(" "))
  if (!branch) {
    // 붙여 쓴 "[기관 A]학원[지역 1]점"·"[기관 A]학원본원" — 업종 꼬리 바로 뒤의 지점만 뗀다(꼬리 없는 "○○점"은 이름일 수 있다).
    for (const tail of INDUSTRY_TAILS) {
      const at = base.lastIndexOf(tail)
      if (at <= 0) continue
      const rest = base.slice(at + tail.length)
      if (!rest) continue
      if (MAIN_BRANCH.test(rest)) branch = "본원"
      else if (BRANCH_TOKEN.test(rest)) branch = (rest.match(BRANCH_TOKEN) as RegExpMatchArray)[1]
      if (branch) {
        branchLabel = rest
        base = base.slice(0, at + tail.length)
        break
      }
    }
  }
  const { core, industry } = splitIndustry(base)
  const forms: CustomerNameForm[] = core ? [{ core, industry, branch, branchLabel, full: core + industry }] : []
  for (const alternate of alternates) {
    const alt = splitIndustry(squash(alternate))
    if (alt.core) forms.push({ core: alt.core, industry: alt.industry, branch, branchLabel, full: alt.core + alt.industry })
  }
  return forms
}

// ── 자모 편집 거리 ─────────────────────────────────────────────────────────────────────────

/** 한글 음절을 초성·중성·종성 번호로 푼다(다른 글자는 그대로 한 칸). */
export function toJamo(text: string): string[] {
  const out: string[] = []
  for (const char of text) {
    const code = char.charCodeAt(0) - 0xac00
    if (code >= 0 && code < 11172) {
      out.push(`c${Math.floor(code / 588)}`, `v${Math.floor((code % 588) / 28)}`)
      if (code % 28) out.push(`t${code % 28}`)
    } else out.push(char)
  }
  return out
}

function editDistance(a: readonly string[], b: readonly string[], limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index)
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i]
    let rowMin = i
    for (let j = 1; j <= b.length; j += 1) {
      const value = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
      current.push(value)
      if (value < rowMin) rowMin = value
    }
    if (rowMin > limit) return limit + 1
    previous = current
  }
  return previous[b.length]
}

/** 오타 허용 폭 — 이름 글자 수 기준. 3자 이하는 허용하지 않는다. */
export function typoAllowance(length: number): number {
  if (length <= 3) return 0
  return length <= 6 ? 1 : 2
}

// ── 색인 ────────────────────────────────────────────────────────────────────────────────

interface IndexedForm extends CustomerNameForm {
  jamo: string[]
  alias: boolean
  /** 본 이름이 일반어(수학·영어 …)라 본 이름만으로는 맞추지 않는다. */
  genericCore: boolean
}

interface IndexEntry {
  row: CustomerIndexRow
  group: string
  forms: IndexedForm[]
  inactive: boolean
  phoneKeys: string[]
  extraKeys: Set<string>
  people: string[]
  deals: string[]
}

export interface CustomerIndex {
  entries: IndexEntry[]
  byKey: Map<string, IndexEntry>
  groups: Map<string, IndexEntry[]>
  /** 본 이름 → 알려진 지점들(질문의 맨 지점 낱말 "[지역 1]"을 알아보는 데 쓴다). */
  branchesByCore: Map<string, Set<string>>
  /** 이름(본 이름+업종+지점) → 그 이름을 쓰는 묶음 수. 2 이상이면 이름만으로는 같은 고객인지 모른다. */
  groupsByName: Map<string, Set<string>>
}

const nameKeyOf = (form: CustomerNameForm | undefined) => (form ? `${form.full}|${form.branch ?? ""}` : "")

const keyOf = (value: string) => value.trim().toLowerCase()

function indexForm(form: CustomerNameForm, alias: boolean): IndexedForm {
  return { ...form, jamo: toJamo(form.full), alias, genericCore: isUnsafeGenericCrmAlias(form.core) || isUnsafeGenericCrmAlias(form.full) }
}

/** 색인 만들기 — 같은 입력이면 같은 색인. 이름 없는 행·일반어 별칭은 넣지 않는다. */
export function buildCustomerIndex(input: CustomerIndexInput): CustomerIndex {
  const entries: IndexEntry[] = []
  const byKey = new Map<string, IndexEntry>()
  for (const row of input.rows) {
    if (!row?.key || !row.name?.trim() || byKey.has(row.key)) continue
    const forms = parseCustomerName(row.name).map((form) => indexForm(form, false))
    const entry: IndexEntry = {
      row,
      group: row.key,
      forms,
      inactive: Boolean(row.closed) || isInactiveSheetStatus(row.statusLabel ?? ""),
      phoneKeys: (row.phones ?? []).map((phone) => normalizePhoneKey(phone)).filter((key): key is string => Boolean(key && key.length >= 7)),
      extraKeys: new Set((row.extraKeys ?? []).map((key) => keyOf(key)).filter((key) => key.length >= 4)),
      people: (row.people ?? []).map((name) => squash(baseText(name))).filter((name) => name.length >= 2),
      deals: (row.deals ?? []).map((name) => squash(baseText(name))).filter((name) => name.length >= 3),
    }
    entries.push(entry)
    byKey.set(row.key, entry)
  }
  for (const { key, alias } of input.aliases ?? []) {
    const entry = byKey.get(key)
    if (!entry || !alias?.trim() || isUnsafeGenericCrmAlias(alias)) continue
    for (const form of parseCustomerName(alias)) {
      if (form.full.length < 2 || entry.forms.some((known) => known.full === form.full && known.branch === form.branch)) continue
      entry.forms.push(indexForm({ ...form, branch: form.branch ?? entry.forms[0]?.branch ?? null }, true))
    }
  }
  // 확정 링크로 이어진 리드·NEO 는 한 묶음(묶음 이름은 리드 키 — 고객 360·상담 연결이 리드 키를 더 잘 읽는다).
  for (const { leadKey, neoKey } of input.links ?? []) {
    const lead = byKey.get(leadKey)
    const neo = byKey.get(neoKey)
    if (lead && neo) neo.group = lead.group
  }
  const groups = new Map<string, IndexEntry[]>()
  const branchesByCore = new Map<string, Set<string>>()
  const groupsByName = new Map<string, Set<string>>()
  for (const entry of entries) {
    groups.set(entry.group, [...(groups.get(entry.group) ?? []), entry])
    const nameKey = nameKeyOf(entry.forms.find((form) => !form.alias))
    if (nameKey) groupsByName.set(nameKey, (groupsByName.get(nameKey) ?? new Set<string>()).add(entry.group))
    for (const form of entry.forms) {
      if (!form.branch) continue
      const set = branchesByCore.get(form.core) ?? new Set<string>()
      set.add(form.branch)
      branchesByCore.set(form.core, set)
    }
  }
  return { entries, byKey, groups, branchesByCore, groupsByName }
}

// ── 질문 ────────────────────────────────────────────────────────────────────────────────

/** 고객 이름이 아닌 흔한 낱말(⑤ 포함·⑥ 오타 단계에서 버린다). 3자 이상만 의미가 있다. */
const NOT_NAME_WORD =
  /^(?:고객사?|기관|담당자?|누구야?|누가|상담건?|문의건?|결제건?|견적서?|세금계산서|계산서|이력|기록|내역|최근|문제|이슈|보여줘|알려줘|있었나요?|있었어요?|있었는지|있어요|있나요|확인|현황|목록|지난달|지난주|이번주|이번달|오늘|어제|올해|작년|연락처|전화번호|클레임|환불|미수금?|연동|수리|고장|칠판|카메라|녹화|하드웨어|소프트웨어|재고|출고|배송|일정|예정|정리해|정리해줘|어떻게|무엇|뭐였지|언제|맡아|맡고|맡은|바뀌었어|처리|진행|상태|단계|리드|계정|딜|오더|화면|링크|주소)$/

/** "거기·그 고객" — 앞서 고른(대화 상태) 고객. */
const CONVERSATION_DEICTIC = /거기|그곳|그쪽|(?:^|\s)그\s*(?:고객|학원|기관|곳|업체|회사|분|원)(?=$|[\s은는이가을를의에도랑와과])|아까\s*(?:그|고객)/
/** "이 고객·여기" — 열린 화면 고객. */
const PAGE_DEICTIC = /(?:^|\s)(?:이|해당)\s*(?:고객|학원|기관|곳|업체|회사|분)(?=$|[\s은는이가을를의에도랑와과])|(?:^|\s)(?:여기|이곳)/

interface QuestionToken {
  /** 원문 그대로(위치 start~end). */
  raw: string
  start: number
  end: number
  /** 정규화 꼴들(그대로·조사 뗀 것). */
  forms: string[]
}

interface QuestionSpan {
  raw: string
  start: number
  end: number
  parsed: CustomerNameForm[]
  compacts: string[]
}

/** 원문 낱말 — 대괄호 묶음("[기관 A]", "[지역 2]점")은 안에 공백이 있어도 한 낱말이다. */
const RAW_TOKEN = /\[[^\]]*\][^\s[]*|[^\s[]+/g

function tokensOf(question: string): QuestionToken[] {
  const tokens: QuestionToken[] = []
  for (const match of (question ?? "").matchAll(RAW_TOKEN)) {
    let raw = match[0]
    let start = match.index ?? 0
    // 앞뒤 문장부호는 뗀다(원문 위치는 그대로 따라간다).
    const lead = raw.match(/^[^\p{L}\p{N}(（[]+/u)?.[0].length ?? 0
    const tail = raw.match(/[^\p{L}\p{N})）\]]+$/u)?.[0].length ?? 0
    if (lead + tail >= raw.length) continue
    raw = raw.slice(lead, raw.length - tail)
    start += lead
    const text = baseText(raw).trim()
    const plain = squash(text)
    if (!plain) continue
    const stripped = squash(stripParticle(text.replace(/[?？!.,~]+$/g, "")))
    const forms = [...new Set([plain, stripped, stripTrailingParticle(plain)].filter(Boolean))]
    tokens.push({ raw, start, end: start + raw.length, forms })
  }
  return tokens
}

/** stripParticle 이 놓치는 긴 꼬리 — "[기관 A]학원에서는", "[기관 A]학원이랑". */
function stripTrailingParticle(word: string): string {
  return word.replace(/(?:에서는|에서도|에서|에게|한테|께서|이랑|랑|하고|으로|로|은|는|이|가|을|를|의|도|만|과|와|에)$/, "") || word
}

function spansOf(tokens: QuestionToken[], question: string): QuestionSpan[] {
  const spans: QuestionSpan[] = []
  for (let start = 0; start < tokens.length; start += 1) {
    for (let end = start; end < Math.min(tokens.length, start + 4); end += 1) {
      const head = tokens.slice(start, end).map((token) => token.forms[0])
      const variants = tokens[end].forms.map((last) => [...head, last].join(" "))
      const parsed = variants.flatMap((variant) => parseCustomerName(variant))
      const compacts = [...new Set(variants.map((variant) => squash(variant)))]
      spans.push({ raw: question.slice(tokens[start].start, tokens[end].end), start, end, parsed, compacts })
    }
  }
  return spans
}

/**
 * 질문에 나온 지점 — 그 본 이름의 알려진 지점만 센다("[지역 1]", "[지역 1]점", "[지역 1]캠퍼스", "([지역 1])", "본원").
 * 알려지지 않은 "○○점"은 세지 않는다("문제점"이 지점이 되지 않게). 이름과 붙여 쓴 지점은 낱말 묶음 쪽에서 읽는다.
 */
function branchMentions(tokens: QuestionToken[], known: Set<string> | undefined): Map<string, string> {
  const found = new Map<string, string>()
  if (!known?.size) return found
  for (const token of tokens) {
    const paren = token.raw.match(/[(（]([^)）]+)[)）]/)
    const options = [...token.forms, ...(paren ? [paren[1]] : [])].flatMap((form) => {
      const branch = normalizeBranch(form)
      return branch ? [form, branch] : [form]
    })
    for (const option of options) if (known.has(option)) found.set(option, token.raw)
  }
  return found
}

// ── 일치 ────────────────────────────────────────────────────────────────────────────────

export type CustomerMatchStage =
  | "picked"
  | "key"
  | "phone"
  | "name_branch"
  | "name_only"
  | "contains"
  | "typo"
  | "person_deal"
  | "conversation"
  | "page"

export const STAGE_SCORE: Readonly<Record<Exclude<CustomerMatchStage, "conversation" | "page" | "picked">, number>> = {
  key: 100,
  phone: 90,
  name_branch: 85,
  name_only: 70,
  contains: 55,
  typo: 45,
  person_deal: 40,
}

const INDUSTRY_CONFLICT_PENALTY = 15
export const ONE_MIN_SCORE = 85
export const ONE_MIN_GAP = 20
export const SOLE_MIN_SCORE = 70
export const MAX_CHOICES = 3

interface EntryHit {
  entry: IndexEntry
  score: number
  stage: CustomerMatchStage
  terms: string[]
}

/** 점수가 높은 쪽, 같으면 더 긴 질문 조각(“[기관 L] 센터”가 “[기관 L]”보다 낫다 — 상담 낱말에서 함께 뺀다). */
function better(current: EntryHit | undefined, next: EntryHit): EntryHit {
  if (!current || next.score > current.score) return next
  if (next.score === current.score && (next.terms[0]?.length ?? 0) > (current.terms[0]?.length ?? 0)) return next
  return current
}

function matchEntry(entry: IndexEntry, spans: QuestionSpan[], tokens: QuestionToken[], mentions: (core: string) => Map<string, string>): EntryHit | undefined {
  let best: EntryHit | undefined
  for (const form of entry.forms) {
    const branchesAsked = mentions(form.core)
    for (const span of spans) {
      for (const asked of span.parsed) {
        if (asked.core !== form.core) continue
        if (!asked.industry && (form.core.length < 3 || form.genericCore)) continue
        if (form.genericCore && !(form.branch && (asked.branch === form.branch || branchesAsked.has(form.branch)))) continue
        const conflict = asked.industry && form.industry && asked.industry !== form.industry ? INDUSTRY_CONFLICT_PENALTY : 0
        const askedBranches = asked.branch ? [asked.branch] : [...branchesAsked.keys()]
        let stage: CustomerMatchStage
        if (form.branch) stage = askedBranches.includes(form.branch) ? "name_branch" : askedBranches.length === 0 ? "name_only" : "contains"
        else stage = askedBranches.length === 0 ? "name_branch" : "contains"
        const branchTerm = !asked.branch && form.branch && stage === "name_branch" ? branchesAsked.get(form.branch) : undefined
        const terms = [span.raw, ...(branchTerm ? [branchTerm] : [])]
        best = better(best, { entry, score: STAGE_SCORE[stage] - conflict, stage, terms })
      }
    }
  }
  if (best && best.score >= STAGE_SCORE.contains) return best

  // ⑤ 포함 — 낱말 하나(3자 이상)가 이름 앞부분이거나 이름 안에 있다.
  for (const token of tokens) {
    for (const word of token.forms) {
      if (word.length < 3 || NOT_NAME_WORD.test(word) || isUnsafeGenericCrmAlias(word) || INDUSTRY_TAILS.some((tail) => tail === word)) continue
      for (const form of entry.forms) {
        const name = form.full + (form.branch ?? "")
        if (word !== form.full && (form.full.includes(word) || name.startsWith(word))) {
          best = better(best, { entry, score: STAGE_SCORE.contains, stage: "contains", terms: [token.raw] })
        }
      }
    }
  }
  if (best) return best

  // ⑥ 오타 — 자모로 풀어 편집 거리. 이름이 4자 이상일 때만.
  for (const span of spans) {
    if (span.end - span.start > 1) continue
    for (const asked of span.parsed) {
      if (asked.full.length < 4 || NOT_NAME_WORD.test(asked.full) || isUnsafeGenericCrmAlias(asked.full)) continue
      const askedJamo = toJamo(asked.full)
      for (const form of entry.forms) {
        const allowance = typoAllowance(form.full.length)
        if (!allowance || form.genericCore || Math.abs(form.full.length - asked.full.length) > 2) continue
        const distance = editDistance(askedJamo, form.jamo, allowance)
        if (distance > 0 && distance <= allowance) best = better(best, { entry, score: STAGE_SCORE.typo, stage: "typo", terms: [span.raw] })
      }
    }
  }
  if (best) return best

  // ⑦ 고객 쪽 사람 이름·딜 이름 — 늘 후보로만.
  for (const span of spans) {
    for (const compact of span.compacts) {
      const person = compact.length >= 2 && entry.people.includes(compact)
      const deal = compact.length >= 4 && entry.deals.some((name) => name === compact || (compact.length >= 5 && name.includes(compact)))
      if (person || deal) best = better(best, { entry, score: STAGE_SCORE.person_deal, stage: "person_deal", terms: [span.raw] })
    }
  }
  return best
}

const KEY_TOKEN = /(?:lead|neo|customer):[a-z0-9][a-z0-9:%._-]{0,120}/gi
const ID_TOKEN = /[a-z0-9][a-z0-9_-]{3,60}/gi

/** ① 키 — 통합 고객 키 그대로, NEO UID(5자 이상), 견적번호·딜 id(extraKeys). terms 는 원문 그대로. */
function keyHits(question: string, index: CustomerIndex): EntryHit[] {
  const text = question.normalize("NFKC")
  const hits: EntryHit[] = []
  for (const match of text.matchAll(KEY_TOKEN)) {
    const raw = match[0].replace(/[.,]+$/, "")
    const entry = index.byKey.get(raw) ?? index.entries.find((item) => item.row.key.toLowerCase() === raw.toLowerCase())
    if (entry) hits.push({ entry, score: STAGE_SCORE.key, stage: "key", terms: [raw] })
  }
  const ids = new Map<string, string>()
  for (const match of text.replace(KEY_TOKEN, " ").matchAll(ID_TOKEN)) if (/\d/.test(match[0])) ids.set(keyOf(match[0]), match[0])
  if (ids.size) {
    for (const entry of index.entries) {
      const uid = entry.row.key.startsWith("neo:") ? keyOf(entry.row.key.slice(4)) : null
      for (const [id, raw] of ids) {
        if (entry.extraKeys.has(id) || (uid && uid.length >= 5 && uid === id)) hits.push({ entry, score: STAGE_SCORE.key, stage: "key", terms: [raw] })
      }
    }
  }
  return hits
}

/** 연락처 끝자리 — 날짜·금액·건수로 읽히는 숫자는 버린다. */
function phoneHits(question: string, index: CustomerIndex): EntryHit[] {
  const digits = (baseText(question).match(/\d[\d\s-]{2,}\d(?!\s*(?:년|월|일|건|대|원|명|%|개|시|분))/g) ?? [])
    .map((value) => value.replace(/\D/g, ""))
    .filter((value) => value.length >= 4 && value.length <= 11)
  if (!digits.length) return []
  const hits: EntryHit[] = []
  for (const entry of index.entries) {
    for (const value of digits) {
      if (entry.phoneKeys.some((phone) => phone.endsWith(value))) hits.push({ entry, score: STAGE_SCORE.phone, stage: "phone", terms: [value] })
    }
  }
  return hits
}

// ── 해석 ────────────────────────────────────────────────────────────────────────────────

export interface CustomerCandidate {
  key: string
  name: string
  href: string
  branch: string | null
  /** 지점 표시 꼴(이름에 적힌 대로). */
  branchLabel: string | null
  region: string | null
  /** 출처 이름(묶인 행 모두 — 리드·NEO 계정). */
  sources: string[]
  ownerName: string | null
  lastActivityAt: string | null
  inactive: boolean
  /** 일치 점수(가중 전). 하나로 정하기는 이 값으로 본다. */
  baseScore: number
  /** 정렬 점수(가중 후). */
  score: number
  stage: CustomerMatchStage
  /** 같은 고객으로 묶인 다른 키(확정 링크). */
  linkedKeys: string[]
  /** NEO UID 끝 4자리(있으면). */
  uidTail: string | null
  /** 같은 이름(본 이름+업종+지점)을 쓰는 다른 고객 수 — 1 이상이면 이름으로만 이은 자료(상담 기관명 등)는 이 고객 것인지 모른다. */
  sameNameOthers: number
}

export interface CustomerResolution {
  status: "one" | "many" | "none"
  /** one 이면 1개, many 면 상위 최대 3개. */
  candidates: CustomerCandidate[]
  /** 맞은 고객 수(묶음 기준). */
  total: number
  /** 고객을 어디서 잡았나. */
  from: "question" | "conversation" | "page" | null
  /** 1위 후보에 맞은 질문 조각(원문 그대로) — 상담 낱말에서 뺀다. */
  terms: string[]
  /** many 인데 1위가 70 미만(포함·오타·사람 이름) — 이름이 정확히 맞은 고객이 없다. */
  weak: boolean
}

export interface CustomerResolveContext {
  index: CustomerIndex
  now: number
  openCustomer?: CustomerRef | null
  /** 대화 상태(앞서 고르거나 정해진 고객) 키 — "거기·그 고객". */
  conversationKey?: string | null
  /** 이번 턴에 후보 카드에서 고른 고객 키. */
  pickedKey?: string | null
  /** 묻는 사람 이름 — 그 사람이 담당인 고객 +5. */
  viewerName?: string | null
  /** 연락처 끝자리로 찾기(②). 사용자 결정 전 — 기본 꺼짐. */
  phoneMatch?: boolean
}

const DAY_MS = 24 * 60 * 60 * 1000

function recencyBonus(at: string | null, now: number): number {
  const ms = at ? Date.parse(at) : Number.NaN
  if (!Number.isFinite(ms)) return 0
  const days = (now - ms) / DAY_MS
  if (days <= 7) return 10
  if (days <= 30) return 6
  if (days <= 90) return 3
  return 0
}

const personKey = (value: string | null | undefined) => (value ?? "").normalize("NFKC").replace(/\s+/g, "").toLowerCase()

function candidateOf(members: IndexEntry[], hit: EntryHit, context: CustomerResolveContext): CustomerCandidate {
  // 대표 행: 맞은 행. 확정 링크로 묶인 다른 행은 linkedKeys 로.
  const lead = hit.entry
  const lastActivityAt =
    members
      .map((member) => member.row.lastActivityAt ?? null)
      .filter((at): at is string => Boolean(at) && Number.isFinite(Date.parse(at as string)))
      .sort()
      .at(-1) ?? null
  const ownerName = lead.row.ownerName?.trim() || members.map((member) => member.row.ownerName?.trim()).find(Boolean) || null
  const inactive = members.every((member) => member.inactive)
  const viewer = personKey(context.viewerName)
  const mine = viewer.length >= 2 && members.some((member) => personKey(member.row.ownerName) === viewer)
  const bonus = recencyBonus(lastActivityAt, context.now) + (mine ? 5 : 0) - (inactive ? 5 : 0)
  const form = lead.forms.find((item) => !item.alias) ?? lead.forms[0]
  const neo = members.find((member) => member.row.key.startsWith("neo:"))
  const uid = neo ? neo.row.key.slice(4) : null
  return {
    key: lead.row.key,
    name: lead.row.name,
    href: lead.row.href,
    branch: form?.branch ?? null,
    branchLabel: form?.branchLabel ?? form?.branch ?? null,
    region: lead.row.regionLabel?.trim() || null,
    sources: [...new Set(members.map((member) => member.row.sourceLabel?.trim()).filter((label): label is string => Boolean(label)))],
    ownerName,
    lastActivityAt,
    inactive,
    baseScore: hit.score,
    score: hit.score + bonus,
    stage: hit.stage,
    linkedKeys: members.filter((member) => member !== lead).map((member) => member.row.key),
    uidTail: uid && /^[A-Za-z0-9]{4,}$/.test(uid) ? uid.slice(-4) : null,
    sameNameOthers: Math.max(0, (context.index.groupsByName.get(nameKeyOf(form)) ?? new Set([lead.group])).size - 1),
  }
}

function single(entry: IndexEntry, stage: CustomerMatchStage, context: CustomerResolveContext, from: CustomerResolution["from"], terms: string[]): CustomerResolution {
  const members = entry ? (context.index.groups.get(entry.group) ?? [entry]) : []
  const candidate = candidateOf(members, { entry, score: 100, stage, terms }, context)
  return { status: "one", candidates: [candidate], total: 1, from, terms, weak: false }
}

function fromRef(ref: CustomerRef, stage: CustomerMatchStage, from: CustomerResolution["from"]): CustomerResolution {
  const candidate: CustomerCandidate = {
    key: ref.key,
    name: ref.name,
    href: ref.href,
    branch: null,
    branchLabel: null,
    region: null,
    sources: [],
    ownerName: null,
    lastActivityAt: null,
    inactive: false,
    baseScore: 100,
    score: 100,
    stage,
    linkedKeys: [],
    uidTail: null,
    sameNameOthers: 0,
  }
  return { status: "one", candidates: [candidate], total: 1, from, terms: [], weak: false }
}

const NONE: CustomerResolution = { status: "none", candidates: [], total: 0, from: null, terms: [], weak: false }

/** 질문 한 조각 → 고객. 같은 색인·같은 질문·같은 문맥이면 늘 같은 결과(결정형). 던지지 않는다. */
export function resolveCustomer(question: string, context: CustomerResolveContext): CustomerResolution {
  const { index } = context
  const picked = context.pickedKey ? index.byKey.get(context.pickedKey) : undefined
  if (picked) return single(picked, "picked", context, "question", [])

  const text = question ?? ""
  const tokens = tokensOf(text)
  const spans = spansOf(tokens, text)
  const mentionCache = new Map<string, Map<string, string>>()
  const mentions = (core: string) => {
    const cached = mentionCache.get(core)
    if (cached) return cached
    const found = branchMentions(tokens, index.branchesByCore.get(core))
    mentionCache.set(core, found)
    return found
  }

  const hits = new Map<string, EntryHit>()
  const add = (hit: EntryHit) => {
    const current = hits.get(hit.entry.group)
    if (!current || hit.score > current.score) hits.set(hit.entry.group, hit)
  }
  for (const hit of keyHits(text, index)) add(hit)
  if (context.phoneMatch) for (const hit of phoneHits(text, index)) add(hit)
  for (const entry of index.entries) {
    const hit = matchEntry(entry, spans, tokens, mentions)
    if (hit) add(hit)
  }

  const ranked = [...hits.values()]
    .map((hit) => candidateOf(index.groups.get(hit.entry.group) ?? [hit.entry], hit, context))
    .sort((a, b) => b.baseScore - a.baseScore || b.score - a.score || a.name.localeCompare(b.name, "ko") || a.key.localeCompare(b.key))
  // 이름이 맞은 고객이 있으면 오타·사람 이름으로만 걸린 고객은 후보에서 뺀다(동명 카드가 비슷한 이름으로 부풀지 않게).
  const candidates = ranked[0] && ranked[0].baseScore >= SOLE_MIN_SCORE ? ranked.filter((item) => item.baseScore >= STAGE_SCORE.contains) : ranked
  const top = candidates[0]
  const topHit = top ? [...hits.values()].find((hit) => hit.entry.row.key === top.key) : undefined
  const terms = topHit?.terms ?? []

  if (top) {
    const second = candidates[1]
    const decisive = top.baseScore >= ONE_MIN_SCORE && (!second || top.baseScore - second.baseScore >= ONE_MIN_GAP)
    const sole = candidates.length === 1 && top.baseScore >= SOLE_MIN_SCORE
    if (decisive || sole) return { status: "one", candidates: [top], total: 1, from: "question", terms, weak: false }
  }
  const weak = Boolean(top) && top.baseScore < SOLE_MIN_SCORE

  // 이름이 정확히 맞은 고객이 없을 때 — "거기·그 고객"은 대화 상태 고객, "이 고객·여기"나 단서 없음은 열린 화면 고객.
  if (!top || weak) {
    const conversation = context.conversationKey ? index.byKey.get(context.conversationKey) : undefined
    if (conversation && CONVERSATION_DEICTIC.test(text)) return single(conversation, "conversation", context, "conversation", [])
    if (context.openCustomer && (!top || PAGE_DEICTIC.test(text))) return fromRef(context.openCustomer, "page", "page")
    if (!context.openCustomer && conversation && PAGE_DEICTIC.test(text)) return single(conversation, "conversation", context, "conversation", [])
  }
  if (!top) return NONE
  return { status: "many", candidates: candidates.slice(0, MAX_CHOICES), total: candidates.length, from: "question", terms, weak }
}

/** 해석 결과의 1위 고객 → 갈래가 받는 고객 참조. */
export function customerRefOf(candidate: CustomerCandidate): CustomerRef {
  return { key: candidate.key, name: candidate.name, href: candidate.href }
}

// ── 후보 고르기 블록 ─────────────────────────────────────────────────────────────────────

const kstDate = (iso: string | null) => {
  const ms = iso ? Date.parse(iso) : Number.NaN
  return Number.isFinite(ms) ? new Date(ms + 9 * 60 * 60 * 1000).toISOString().slice(0, 10) : null
}

/** 후보 한 줄의 구분 정보 — 지점·지역, 담당 영업, 출처, 마지막 활동일, UID 끝 4자리, 해지. */
export function candidateMeta(candidate: CustomerCandidate): string {
  const place = [candidate.branchLabel ?? candidate.branch, candidate.region].filter(Boolean).join(" · ")
  const last = kstDate(candidate.lastActivityAt)
  return [
    place || null,
    candidate.ownerName ? `담당 ${candidate.ownerName}` : "담당 없음",
    candidate.sources.length ? candidate.sources.join("+") : null,
    last ? `마지막 활동 ${last}` : "활동 기록 없음",
    candidate.uidTail ? `UID …${candidate.uidTail}` : null,
    candidate.inactive ? "해지·드랍" : null,
  ]
    .filter(Boolean)
    .join(" · ")
}

/**
 * 동명·모호 → 후보 고르기 블록(기존 choice 블록에 고객 칸을 실었다). 각 줄의 customerKey 를 고르면 화면이 ask 를 그 고객으로 다시 묻는다.
 * 위컴(버튼 없음)은 같은 블록이 목록 글로 나간다 — 지점·담당을 덧붙여 다시 물으면 된다.
 */
export function customerChoiceBlock(resolution: CustomerResolution, ask: string): AiBlock {
  const shown = resolution.candidates.slice(0, MAX_CHOICES)
  const seen = new Map<string, number>()
  const options = shown.map((candidate) => {
    const base = candidate.name.trim() || candidate.key
    const count = (seen.get(base) ?? 0) + 1
    seen.set(base, count)
    // 같은 이름이 둘 이상이면 이름표가 겹치지 않게 번호를 붙인다(화면은 이름표를 열쇠로 쓴다).
    const label = shown.filter((other) => (other.name.trim() || other.key) === base).length > 1 ? `${base} (${count})` : base
    return { label, meta: candidateMeta(candidate), customerKey: candidate.key }
  })
  const subject = resolution.terms[0]?.trim() || (ask.length > 30 ? `${ask.slice(0, 29)}…` : ask)
  const more = resolution.total > MAX_CHOICES
  const title = resolution.weak ? "이 고객을 찾으셨나요?" : "어느 고객인가요?"
  const note = more
    ? `${subject} 후보 ${resolution.total}곳 — 지역이나 담당을 덧붙여 주세요. 상위 ${MAX_CHOICES}곳만 보였습니다.`
    : resolution.weak
      ? "이름이 정확히 맞는 고객이 없어 비슷한 이름을 보였습니다. 맞는 고객을 고르거나 정확한 이름으로 다시 물어봐 주세요."
      : "같은 이름의 고객이 여럿입니다. 고르면 그 고객으로 다시 찾습니다 — 지점·담당을 덧붙여 물어도 됩니다."
  return {
    kind: "choice",
    card: {
      title,
      target: { label: subject.length > 30 ? `${subject.slice(0, 29)}…` : subject, meta: `후보 ${resolution.total}곳` },
      options,
      note,
      purpose: "customer",
      ask,
      total: resolution.total,
    },
  }
}
