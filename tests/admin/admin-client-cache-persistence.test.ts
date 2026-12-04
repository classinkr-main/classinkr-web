/**
 * 어드민 요청 캐시의 지속성 계약.
 *
 * 고정하는 두 가지 회귀:
 *  1) 프루너가 전역 5분 상수로 엔트리를 지워, 호출부가 요청한 stale-while-revalidate 창
 *     (CRM 홈 10분)을 절반에서 잘라먹던 문제.
 *  2) 지속 계층이 sessionStorage뿐이라 새 탭·브라우저 재시작이면 무조건 콜드였던 문제.
 */
import { getBlogTemplateStore, readBlogDraft, storeBlogDraft } from "@/lib/admin/blog-editor-storage"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

// 브라우저 Storage 흉내 — 항목은 own 프로퍼티, 메서드는 프로토타입에 둬야
// Object.keys(storage)가 실제 Storage처럼 저장된 키만 돌려준다(프루너가 이걸 쓴다).
class MemoryStorage {
  getItem(key: string): string | null {
    return Object.prototype.hasOwnProperty.call(this, key) ? (this as never as Record<string, string>)[key] : null
  }
  setItem(key: string, value: string) {
    ;(this as never as Record<string, string>)[key] = String(value)
  }
  removeItem(key: string) {
    delete (this as never as Record<string, string>)[key]
  }
  clear() {
    for (const key of Object.keys(this)) this.removeItem(key)
  }
}

const CACHE_PREFIX = "admin_request_cache:"
// 지속 키에는 배포 토큰(NEXT_PUBLIC_ADMIN_CACHE_BUILD)이 섞인다. 테스트 환경에는 값이 없어
// 폴백 "dev"가 쓰인다 — admin-client의 ADMIN_CACHE_BUILD 폴백과 같은 값이어야 한다.
const CACHE_BUILD = "dev"
const CRM_URL = "/api/admin/crm/overview"
const OTHER_URL = "/api/admin/blog/posts"
const storageKey = (url: string) => `${CACHE_PREFIX}${CACHE_BUILD}:GET:${url}`

let sessionStore: MemoryStorage
let localStore: MemoryStorage
let client: typeof import("@/lib/admin-client")

beforeEach(async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date("2026-08-28T00:00:00Z"))

  sessionStore = new MemoryStorage()
  localStore = new MemoryStorage()
  const win = {
    sessionStorage: sessionStore,
    localStorage: localStore,
    setTimeout: globalThis.setTimeout.bind(globalThis),
  }
  Object.assign(globalThis, {
    window: win,
    sessionStorage: sessionStore,
    localStorage: localStore,
  })

  vi.resetModules()
  client = await import("@/lib/admin-client")
})

afterEach(() => {
  vi.useRealTimers()
  for (const key of ["window", "sessionStorage", "localStorage"]) {
    delete (globalThis as never as Record<string, unknown>)[key]
  }
})

/** 저장소 프루너는 쓰기 뒤 idle에 예약된다 — 그 예약을 실제로 돌린다. */
function runScheduledPrune() {
  client.seedAdminRequestCache("/api/admin/ops/heartbeat", { tick: true }, { ttlMs: 1_000 })
  vi.advanceTimersByTime(600)
}

describe("엔트리별 보존창(keepUntil)", () => {
  it("10분 창을 요청한 엔트리는 6분 뒤 프루너를 통과한다", () => {
    client.seedAdminRequestCache(CRM_URL, { v: 1 }, { ttlMs: 120_000, staleWhileRevalidateMs: 600_000 })

    vi.advanceTimersByTime(6 * 60_000)
    runScheduledPrune()

    expect(client.getCachedAdminJson(CRM_URL, { allowExpired: true })).toEqual({ v: 1 })
  })

  it("기본 창(5분)만 요청한 엔트리는 6분 뒤 정리된다", () => {
    client.seedAdminRequestCache(OTHER_URL, { v: 2 }, { ttlMs: 45_000 })

    vi.advanceTimersByTime(6 * 60_000)
    runScheduledPrune()

    expect(client.getCachedAdminJson(OTHER_URL, { allowExpired: true })).toBeNull()
  })

  it("keepUntil이 없는 레거시 엔트리는 기존 5분 규칙으로 정리된다", () => {
    const savedAt = Date.now() - 6 * 60_000
    sessionStore.setItem(
      storageKey(OTHER_URL),
      JSON.stringify({ data: { legacy: true }, expiresAt: savedAt + 45_000, savedAt })
    )

    runScheduledPrune()

    expect(client.getCachedAdminJson(OTHER_URL, { allowExpired: true })).toBeNull()
  })

  it("보존창은 상한(30분)을 넘지 않는다", () => {
    client.seedAdminRequestCache(CRM_URL, { v: 3 }, { ttlMs: 1_000, staleWhileRevalidateMs: 24 * 60 * 60_000 })

    vi.advanceTimersByTime(31 * 60_000)
    runScheduledPrune()

    expect(client.getCachedAdminJson(CRM_URL, { allowExpired: true })).toBeNull()
  })
})

describe("지속 계층 선택", () => {
  it("CRM 스코프는 localStorage에, 그 외 어드민은 sessionStorage에 쓴다", () => {
    client.seedAdminRequestCache(CRM_URL, { v: 1 }, { ttlMs: 120_000 })
    client.seedAdminRequestCache(OTHER_URL, { v: 2 }, { ttlMs: 120_000 })

    expect(localStore.getItem(storageKey(CRM_URL))).not.toBeNull()
    expect(sessionStore.getItem(storageKey(CRM_URL))).toBeNull()

    expect(sessionStore.getItem(storageKey(OTHER_URL))).not.toBeNull()
    expect(localStore.getItem(storageKey(OTHER_URL))).toBeNull()
  })

  it("persistTo로 계층을 덮어쓸 수 있다", () => {
    client.seedAdminRequestCache(OTHER_URL, { v: 2 }, { ttlMs: 120_000, persistTo: "local" })

    expect(localStore.getItem(storageKey(OTHER_URL))).not.toBeNull()
    expect(sessionStore.getItem(storageKey(OTHER_URL))).toBeNull()
  })

  it("새 탭·브라우저 재시작(sessionStorage 소실)을 넘어 CRM 캐시가 살아남는다", async () => {
    client.seedAdminRequestCache(CRM_URL, { v: 1 }, { ttlMs: 120_000, staleWhileRevalidateMs: 600_000 })

    // 새 탭 = 세션 저장소도 메모리 캐시도 없는 상태에서 모듈이 다시 로드된다.
    sessionStore.clear()
    vi.resetModules()
    const freshClient = await import("@/lib/admin-client")

    expect(freshClient.getCachedAdminJson(CRM_URL, { allowExpired: true })).toEqual({ v: 1 })
  })
})

describe("무효화", () => {
  it("스코프 무효화가 localStorage 계층도 비운다", () => {
    client.seedAdminRequestCache(CRM_URL, { v: 1 }, { ttlMs: 120_000 })
    client.seedAdminRequestCache(OTHER_URL, { v: 2 }, { ttlMs: 120_000 })

    client.clearAdminRequestCache("/api/admin/crm")

    expect(client.getCachedAdminJson(CRM_URL, { allowExpired: true })).toBeNull()
    expect(localStore.getItem(storageKey(CRM_URL))).toBeNull()
    // 다른 스코프는 건드리지 않는다.
    expect(client.getCachedAdminJson(OTHER_URL, { allowExpired: true })).toEqual({ v: 2 })
  })

  it("CRM 스코프를 담은 커스텀 캐시 키는 CRM 변경 스코프 무효화로 비워진다 — 스코프 없는 키는 남는다", () => {
    const scoped = "/api/admin/crm#picker:q=가나"
    client.seedAdminRequestCache("/api/admin/crm/customers/unified?q=가나", { v: 1 }, { cacheKey: scoped, ttlMs: 30_000, persistTo: "session" })
    client.seedAdminRequestCache("/api/admin/crm/customers/unified?q=다라", { v: 2 }, { cacheKey: "picker:q=다라", ttlMs: 30_000, persistTo: "session" })

    client.clearAdminRequestCache("/api/admin/crm")

    expect(client.getCachedAdminJson("/api/admin/crm/customers/unified?q=가나", { cacheKey: scoped, allowExpired: true })).toBeNull()
    expect(client.getCachedAdminJson("/api/admin/crm/customers/unified?q=다라", { cacheKey: "picker:q=다라", allowExpired: true })).toEqual({ v: 2 })
  })

  it("제한 글 임시본과 템플릿은 탭에만 두고 로그아웃하면 지운다", () => {
    const key = "admin-blog-editor-new"
    storeBlogDraft(key, "공개 초안", false)
    storeBlogDraft(key, "링크 전용 초안", true)
    const templates = getBlogTemplateStore("templates", true)
    templates.storage.setItem(templates.key, "첨삭 중인 내용")
    expect(localStore.getItem(key)).toBeNull()
    expect(readBlogDraft(key, true)).toBe("링크 전용 초안")
    expect(readBlogDraft(key, false)).toBeNull()
    client.clearAdminSessionStorage()
    expect(readBlogDraft(key, true)).toBeNull()
    expect(templates.storage.getItem(templates.key)).toBeNull()
  })

  it("로그아웃 정리가 두 계층을 모두 비운다", () => {
    client.seedAdminRequestCache(CRM_URL, { v: 1 }, { ttlMs: 120_000 })
    client.seedAdminRequestCache(OTHER_URL, { v: 2 }, { ttlMs: 120_000 })

    client.clearAdminSessionStorage()

    expect(localStore.getItem(storageKey(CRM_URL))).toBeNull()
    expect(sessionStore.getItem(storageKey(OTHER_URL))).toBeNull()
  })
})

describe("배포 토큰(캐시 스키마 버전)", () => {
  /** 이전 배포가 남긴 엔트리 — 읽기 키의 배포 토큰만 다르다. */
  function seedPreviousDeployEntry(url: string, data: unknown, store: MemoryStorage = localStore) {
    const savedAt = Date.now()
    store.setItem(
      `${CACHE_PREFIX}previous:GET:${url}`,
      JSON.stringify({ data, expiresAt: savedAt + 120_000, savedAt, keepUntil: savedAt + 600_000 })
    )
  }

  it("쓰기 키에 배포 토큰이 들어간다 — 토큰을 빼면 이 테스트가 깨진다", () => {
    client.seedAdminRequestCache(CRM_URL, { homepageTotal: 4 }, { ttlMs: 120_000 })

    expect(localStore.getItem(storageKey(CRM_URL))).not.toBeNull()
    // 버전 없는 옛 키 자리에는 쓰지 않는다(= 옛 배포와 슬롯을 공유하지 않는다).
    expect(localStore.getItem(`${CACHE_PREFIX}GET:${CRM_URL}`)).toBeNull()
  })

  it("버전 없이 저장된 옛 배포 엔트리는 읽지 않는다 — 이번 배포가 곧 이 상황이다", () => {
    // 이 변경 이전 코드가 쓰던 키 형식 그대로. 필드명이 바뀐 응답이 여기 남아 있었다.
    const savedAt = Date.now()
    localStore.setItem(
      `${CACHE_PREFIX}GET:${CRM_URL}`,
      JSON.stringify({ data: { contactPageTotal: 4 }, expiresAt: savedAt + 120_000, savedAt })
    )

    expect(client.getCachedAdminJson(CRM_URL, { allowExpired: true })).toBeNull()
  })

  it("다른 배포 토큰으로 저장된 엔트리도 읽지 않는다", () => {
    seedPreviousDeployEntry(CRM_URL, { contactPageTotal: 4 })

    expect(client.getCachedAdminJson(CRM_URL, { allowExpired: true })).toBeNull()
  })

  it("그래도 스코프 무효화는 이전 배포 엔트리까지 지운다 — 고정 접두사로 훑기 때문", () => {
    seedPreviousDeployEntry(CRM_URL, { contactPageTotal: 4 })

    client.clearAdminRequestCache("/api/admin/crm")

    expect(localStore.getItem(`${CACHE_PREFIX}previous:GET:${CRM_URL}`)).toBeNull()
  })

  it("로그아웃 정리도 이전 배포 엔트리를 남기지 않는다", () => {
    seedPreviousDeployEntry(CRM_URL, { contactPageTotal: 4 })
    seedPreviousDeployEntry(OTHER_URL, { legacy: true }, sessionStore)

    client.clearAdminSessionStorage()

    expect(localStore.getItem(`${CACHE_PREFIX}previous:GET:${CRM_URL}`)).toBeNull()
    expect(sessionStore.getItem(`${CACHE_PREFIX}previous:GET:${OTHER_URL}`)).toBeNull()
  })

  it("프루너가 보존창을 넘긴 이전 배포 엔트리를 스스로 정리한다(저장소에 영구 적재 방지)", () => {
    seedPreviousDeployEntry(CRM_URL, { contactPageTotal: 4 })

    vi.advanceTimersByTime(11 * 60_000)
    runScheduledPrune()

    expect(localStore.getItem(`${CACHE_PREFIX}previous:GET:${CRM_URL}`)).toBeNull()
  })
})

describe("서버 프리페치 시드", () => {
  it("시드한 값은 네트워크 없이 즉시 읽힌다", () => {
    client.seedAdminRequestCache(CRM_URL, { seeded: true }, { ttlMs: 120_000 })
    expect(client.getCachedAdminJson(CRM_URL)).toEqual({ seeded: true })
  })

  it("이미 더 최신 엔트리가 있으면 덮어쓰지 않는다", () => {
    client.seedAdminRequestCache(CRM_URL, { fresh: true }, { ttlMs: 120_000 })
    client.seedAdminRequestCache(CRM_URL, { older: true }, { ttlMs: 120_000 })

    expect(client.getCachedAdminJson(CRM_URL)).toEqual({ fresh: true })
  })
})

// T4 — generatedAt(재사용된 RSC 프리페치가 실제로 만들어진 시각)을 넘기면 savedAt이 그 값이
// 된다. 이전(옵션 없이 항상 Date.now())에는 "이미 더 최신 엔트리가 있으면 덮어쓰지 않는다"
// 가드가 사실상 무의미했다 — 두 호출의 savedAt이 둘 다 "지금"이라 같은 밀리초에 불릴 때만
// 우연히 성립했다. generatedAt을 넘겨야 진짜 과거/미래를 비교할 수 있다.
describe("generatedAt 기반 시드 신선도(T4)", () => {
  it("기존 엔트리보다 오래된 generatedAt으로 심으면 덮어쓰지 않는다", () => {
    const newer = Date.now()
    const older = newer - 60_000

    // 더 최신 엔트리(예: 사용자가 새로고침해 방금 받은 네트워크 응답)가 이미 있는 상태에서,
    // staleTimes.dynamic으로 재사용된 오래된 RSC 시드가 뒤늦게 도착한 경우를 흉내낸다.
    client.seedAdminRequestCache(CRM_URL, { v: "network-fresh" }, { ttlMs: 120_000, generatedAt: newer })
    client.seedAdminRequestCache(CRM_URL, { v: "stale-rsc-seed" }, { ttlMs: 120_000, generatedAt: older })

    expect(client.getCachedAdminJson(CRM_URL)).toEqual({ v: "network-fresh" })
  })

  it("기존 엔트리보다 새로운 generatedAt으로 심으면 덮어쓴다", () => {
    const older = Date.now() - 60_000
    const newer = Date.now()

    client.seedAdminRequestCache(CRM_URL, { v: "old-seed" }, { ttlMs: 120_000, generatedAt: older })
    client.seedAdminRequestCache(CRM_URL, { v: "new-seed" }, { ttlMs: 120_000, generatedAt: newer })

    expect(client.getCachedAdminJson(CRM_URL)).toEqual({ v: "new-seed" })
  })

  it("과거 generatedAt으로 심은 엔트리는 ttl은 지났어도 keepUntil 안에서는 allowExpired로 읽힌다", () => {
    // staleTimes.dynamic(180초)로 재사용된 RSC 시드가 실제로는 60초 전 것이었던 경우.
    const generatedAt = Date.now() - 60_000
    client.seedAdminRequestCache(
      CRM_URL,
      { v: "aged-seed" },
      { ttlMs: 10_000, staleWhileRevalidateMs: 300_000, generatedAt }
    )

    // ttlMs(10초)는 이미 지났다 — "신선함"을 주장하지 않는다.
    expect(client.getCachedAdminJson(CRM_URL, { allowExpired: false })).toBeNull()
    // 그러나 keepUntil(생성 시점 + 300초 ≈ 지금부터 240초 뒤)까지는 살아 있어
    // stale-while-revalidate로 즉시 서빙할 수 있다.
    expect(client.getCachedAdminJson(CRM_URL, { allowExpired: true })).toEqual({ v: "aged-seed" })
  })
})

// 횡단 인프라 감사(2026-09-10) — clearAdminRequestCache의 prefix가 필수 인자로 바뀌었다
// (예전엔 생략하면 조용히 전역 클리어였다). ADMIN_CACHE_SCOPE_ALL을 명시해야만 그 동작을
// 재현할 수 있다는 것과, 그 동작 자체(두 계층 다 비움)는 그대로라는 것을 고정한다.
describe("ADMIN_CACHE_SCOPE_ALL — 명시적 전역 클리어", () => {
  it("문자열 그대로 '*'다 — clearCacheScopes/markAdminMutation의 GLOBAL_CACHE_SCOPE와 같은 값", () => {
    expect(client.ADMIN_CACHE_SCOPE_ALL).toBe("*")
  })

  it("ADMIN_CACHE_SCOPE_ALL을 넘기면 스코프와 무관하게 두 계층(localStorage·sessionStorage) 모두 비운다", () => {
    client.seedAdminRequestCache(CRM_URL, { v: 1 }, { ttlMs: 120_000 }) // localStorage(CRM 스코프)
    client.seedAdminRequestCache(OTHER_URL, { v: 2 }, { ttlMs: 120_000 }) // sessionStorage

    client.clearAdminRequestCache(client.ADMIN_CACHE_SCOPE_ALL)

    expect(client.getCachedAdminJson(CRM_URL, { allowExpired: true })).toBeNull()
    expect(client.getCachedAdminJson(OTHER_URL, { allowExpired: true })).toBeNull()
    expect(localStore.getItem(storageKey(CRM_URL))).toBeNull()
    expect(sessionStore.getItem(storageKey(OTHER_URL))).toBeNull()
  })

  // clearAdminSessionStorage(로그아웃 경로)가 내부적으로 ADMIN_CACHE_SCOPE_ALL을 여전히 명시
  // 전달하는지는 "무효화" describe 블록의 "로그아웃 정리가 두 계층을 모두 비운다"가 행동으로
  // 이미 고정한다(두 계층이 다 비면 전역 스코프로 호출된 것과 동치) — vi.spyOn으로 내부 호출을
  // 가로채는 시도는 ESM 라이브 바인딩 때문에 같은 모듈 안의 직접 호출을 못 잡아 오탐만 낸다.
})

// 클라이언트 캐시·번들 규약 점검(2026-09-10, admin-performance-round3 §3.5) — 하드웨어·
// 캘린더 연동상태·마케팅 상태/오늘 유입 4곳을 localStorage로 승격했다. "무작정 넓히지
// 않는다"는 판단의 절반은 코드가 아니라 승격 **안 한** 스코프가 실제로 session에 남는지로
// 검증해야 한다 — 그래서 양성(새 스코프)과 음성(의도적으로 뺀 지사·캘린더 일정조회) 케이스를
// 함께 고정한다.
describe("지속 캐시 스코프 확장 — 하드웨어/캘린더/마케팅(2026-09-10)", () => {
  const HARDWARE_URL = "/api/admin/hardware"
  const MESSAGING_STATUS_URL = "/api/admin/messaging/status"
  const CALENDAR_HEALTH_URL = "/api/admin/calendar/health"
  const CALENDAR_HEALTH_CACHE_KEY = "calendar:source-health"
  const MARKETING_INTAKE_URL = "/api/admin/marketing/intake-today"
  const MARKETING_INTAKE_CACHE_KEY = "marketing-intake-today"
  // 의도적으로 스코프에 넣지 않은 것들 — team×period 조합이라 로컬 풀을 잠식할 수 있는 지사,
  // 그리고 날짜 구간마다 키가 달라지는 캘린더 "일정" 조회(연동 상태와는 다른 엔드포인트).
  const BRANCH_SUMMARY_URL = "/api/admin/branch/summary?team=ALL&period=M"
  const CALENDAR_EVENTS_URL = "/api/admin/calendar/events?from=2026-09-01&to=2026-09-30"

  it("하드웨어 대시보드는 localStorage로 승격된다", () => {
    client.seedAdminRequestCache(HARDWARE_URL, { items: [] }, { ttlMs: 45_000 })

    expect(localStore.getItem(storageKey(HARDWARE_URL))).not.toBeNull()
    expect(sessionStore.getItem(storageKey(HARDWARE_URL))).toBeNull()
  })

  it("메시징 발송 상태는 localStorage로 승격된다", () => {
    client.seedAdminRequestCache(MESSAGING_STATUS_URL, { ok: true }, { ttlMs: 45_000 })

    expect(localStore.getItem(storageKey(MESSAGING_STATUS_URL))).not.toBeNull()
  })

  it("캘린더 연동 상태(커스텀 cacheKey)는 localStorage로 승격된다", () => {
    client.seedAdminRequestCache(
      CALENDAR_HEALTH_URL,
      { sources: [] },
      { cacheKey: CALENDAR_HEALTH_CACHE_KEY, ttlMs: 300_000 }
    )

    // 실제 저장 키는 URL이 아니라 커스텀 cacheKey를 기준으로 만들어진다 — 승격 판정도
    // 그 값을 봐야 한다(resolvePersistTier가 URL이 아니라 최종 cacheKey를 받는 이유).
    expect(localStore.getItem(storageKey(CALENDAR_HEALTH_CACHE_KEY))).not.toBeNull()
    expect(
      client.getCachedAdminJson(CALENDAR_HEALTH_URL, { cacheKey: CALENDAR_HEALTH_CACHE_KEY })
    ).toEqual({ sources: [] })
  })

  it("마케팅 '오늘의 유입'(커스텀 cacheKey)은 localStorage로 승격된다", () => {
    client.seedAdminRequestCache(
      MARKETING_INTAKE_URL,
      { count: 3 },
      { cacheKey: MARKETING_INTAKE_CACHE_KEY, ttlMs: 45_000 }
    )

    expect(localStore.getItem(storageKey(MARKETING_INTAKE_CACHE_KEY))).not.toBeNull()
  })

  it("지사(team×period 조합형)는 의도적으로 승격하지 않는다 — sessionStorage에 남는다", () => {
    client.seedAdminRequestCache(BRANCH_SUMMARY_URL, { data: {} }, { ttlMs: 60_000 })

    expect(sessionStore.getItem(storageKey(BRANCH_SUMMARY_URL))).not.toBeNull()
    expect(localStore.getItem(storageKey(BRANCH_SUMMARY_URL))).toBeNull()
  })

  it("캘린더 '일정' 조회(날짜 구간형)는 의도적으로 승격하지 않는다 — sessionStorage에 남는다", () => {
    client.seedAdminRequestCache(CALENDAR_EVENTS_URL, [], { ttlMs: 300_000 })

    expect(sessionStore.getItem(storageKey(CALENDAR_EVENTS_URL))).not.toBeNull()
    expect(localStore.getItem(storageKey(CALENDAR_EVENTS_URL))).toBeNull()
  })

  it("프루너(엔트리별 keepUntil)는 새 스코프에도 그대로 적용된다", () => {
    client.seedAdminRequestCache(
      HARDWARE_URL,
      { items: [1] },
      { ttlMs: 45_000, staleWhileRevalidateMs: 600_000 }
    )

    vi.advanceTimersByTime(6 * 60_000)
    runScheduledPrune()

    // 10분급 창을 요청했으므로 6분 뒤에도 살아 있어야 한다 — CRM 스코프 전용 로직이
    // 아니라 tier 전체에 적용되는 프루너 규칙임을 확인.
    expect(client.getCachedAdminJson(HARDWARE_URL, { allowExpired: true })).toEqual({ items: [1] })
  })

  it("배포 토큰 shape guard는 새 스코프에도 그대로 적용된다 — 이전 배포 엔트리를 읽지 않는다", () => {
    const savedAt = Date.now()
    localStore.setItem(
      `${CACHE_PREFIX}previous:GET:${HARDWARE_URL}`,
      JSON.stringify({ data: { legacyShape: true }, expiresAt: savedAt + 45_000, savedAt })
    )

    expect(client.getCachedAdminJson(HARDWARE_URL, { allowExpired: true })).toBeNull()
  })

  it("로그아웃 정리는 새 스코프의 localStorage 엔트리도 비운다", () => {
    client.seedAdminRequestCache(HARDWARE_URL, { items: [] }, { ttlMs: 45_000 })
    client.seedAdminRequestCache(
      CALENDAR_HEALTH_URL,
      { sources: [] },
      { cacheKey: CALENDAR_HEALTH_CACHE_KEY, ttlMs: 300_000 }
    )

    client.clearAdminSessionStorage()

    expect(localStore.getItem(storageKey(HARDWARE_URL))).toBeNull()
    expect(localStore.getItem(storageKey(CALENDAR_HEALTH_CACHE_KEY))).toBeNull()
  })
})
