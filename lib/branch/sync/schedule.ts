// 매출·하드웨어 시트 자동 동기화 크론(/api/cron/sync-branch) 일정 — 순수 모듈(클라이언트 겸용 — server-only 금지).
//
// 왜(F-47): 장부 상태 줄이 "매일 17:38(KST) 자동 동기화"라고 했지만 vercel.json 은 하루 세 번(09·13·17시 KST) 돌았다.
// 화면 문구는 이 상수에서 만들고, vercel.json 과 같은지는 tests/branch/sync/schedule.test.ts 가 vercel.json 을 직접 읽어
// 대조한다(JSON 이라 코드가 import 할 수 없다). 일정을 바꾸면 vercel.json 과 이 파일을 함께 고친다.
//
// 2026-12-04(양방향 싱크 기획 P2-3 · 알림 기획 §2.2 Q2): 매니저가 시트를 하루 40번쯤, 저녁 · 주말에도 고친다. 하루 세 번이던
// 크론을 매일 09:00~22:45(KST) 15분마다(하루 56번)로 줄였다. 같은 경로의 식만 바꿨다(경로당 1항목 · 하루 288회 이하 ·
// 전체 40항목 이하 — AGENTS.md). 크론은 바뀐 시트만 읽는다(change-detection.ts) — 그대로면 Drive 메타 호출 1~2번으로 끝난다.
// 밤 23시~09시 수정은 09:00 첫 크론(밤사이 6시간이 넘어 늘 다시 읽는다) · 장부 화면을 열 때(rev-if-changed) · 시트 push 가 받는다.

export const BRANCH_SYNC_CRON_PATH = "/api/cron/sync-branch"
/** vercel.json 의 schedule 원문(UTC) — KST 09:00~22:45, 15분마다. */
export const BRANCH_SYNC_CRON_SCHEDULE_UTC = "*/15 0-13 * * *"
/** 위 일정의 KST 시(오름차순). */
export const BRANCH_SYNC_KST_HOURS: readonly number[] = [9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22]
/** 위 일정의 분(매시 같은 분). */
export const BRANCH_SYNC_KST_MINUTES: readonly number[] = [0, 15, 30, 45]
/** 하루 실행 횟수 — 경로당 288회 상한(scripts/check-vercel-crons.mjs)보다 한참 아래. */
export const BRANCH_SYNC_RUNS_PER_DAY = BRANCH_SYNC_KST_HOURS.length * BRANCH_SYNC_KST_MINUTES.length

/**
 * 동기화 실행 기록(branch_sync_runs)을 읽는 창(행 수) — 크론이 15분마다라(변경 없음 런도 한 행) 하루 56행이 쌓인다.
 * 예전 60행 창은 하루 남짓이라 "N일째 실패"가 2일에서 멈췄다. 600행 ≈ 10일(+ 수동 · 시트 push 여유) — 실패 알림(2·5·8일째,
 * failure-alert.ts) · 동기화 건강 띠(sync-health-server.ts) · 장부 요약(summary-payload.ts)이 같은 창을 쓴다. 넘치면 truncated.
 */
export const BRANCH_SYNC_RUN_HISTORY_WINDOW = 600

const KST_OFFSET_HOURS = 9

export interface DailyCronKstTimes {
  /** 매시 도는 분(오름차순). */
  minutes: number[]
  /** KST 시(오름차순). */
  hours: number[]
}

/** 크론 한 칸("5" · "0,30" · "*\/15" · "0-13" · "0-13/2" · "*") → 값 목록. 못 읽으면 null. */
function expandField(field: string, min: number, max: number): number[] | null {
  const values = new Set<number>()
  for (const part of field.split(",")) {
    const match = /^(\*|\d{1,2}(?:-\d{1,2})?)(?:\/(\d{1,2}))?$/.exec(part)
    if (!match) return null
    const step = match[2] === undefined ? 1 : Number(match[2])
    if (step < 1) return null
    let start = min
    let end = max
    if (match[1] !== "*") {
      const [rawStart, rawEnd] = match[1].split("-")
      start = Number(rawStart)
      end = rawEnd === undefined ? (match[2] === undefined ? start : max) : Number(rawEnd)
    }
    if (start < min || end > max || start > end) return null
    for (let value = start; value <= end; value += step) values.add(value)
  }
  return [...values].sort((a, b) => a - b)
}

/**
 * 매일 도는 UTC 크론("분 시 * * *" — 분 · 시는 목록 · 범위 · 간격 가능) → KST 분 · 시 목록. 날짜 · 달 · 요일 조건이 있거나
 * 못 읽는 식이면 null — 이 모듈이 다루는 일정이 아니다.
 */
export function kstTimesOfDailyCron(schedule: string): DailyCronKstTimes | null {
  const fields = schedule.trim().split(/\s+/)
  if (fields.length !== 5) return null
  const [minuteField, hourField, dayOfMonth, month, dayOfWeek] = fields
  if (dayOfMonth !== "*" || month !== "*" || dayOfWeek !== "*") return null
  const minutes = expandField(minuteField, 0, 59)
  const utcHours = expandField(hourField, 0, 23)
  if (!minutes || !utcHours) return null
  const hours = [...new Set(utcHours.map((hour) => (hour + KST_OFFSET_HOURS) % 24))].sort((a, b) => a - b)
  return { minutes, hours }
}

const pad = (value: number) => String(value).padStart(2, "0")

/** 분 목록이 0 부터 같은 간격으로 한 시간을 채우나 — [0,15,30,45] → 15. 아니면 null. */
function evenInterval(minutes: readonly number[]): number | null {
  if (minutes.length < 2 || minutes[0] !== 0) return null
  const step = minutes[1] - minutes[0]
  if (60 % step !== 0 || minutes.length !== 60 / step) return null
  return minutes.every((minute, index) => minute === index * step) ? step : null
}

function isContiguous(hours: readonly number[]): boolean {
  return hours.every((hour, index) => index === 0 || hour === hours[index - 1] + 1)
}

/**
 * 화면 문구.
 * - 간격 크론(지금): "매일 09:00~22:45(KST) 15분마다"
 * - 정시 목록: "매일 09·13·17시(KST)", 분이 0 이 아니면 "매일 09:30·13:30(KST)"
 */
export function formatBranchSyncSchedule(
  times: DailyCronKstTimes = { minutes: [...BRANCH_SYNC_KST_MINUTES], hours: [...BRANCH_SYNC_KST_HOURS] },
): string {
  const { minutes, hours } = times
  const interval = evenInterval(minutes)
  if (interval !== null && hours.length > 1 && isContiguous(hours)) {
    const last = hours[hours.length - 1]
    return `매일 ${pad(hours[0])}:00~${pad(last)}:${pad(minutes[minutes.length - 1])}(KST) ${interval}분마다`
  }
  if (minutes.length === 1 && minutes[0] === 0) return `매일 ${hours.map(pad).join("·")}시(KST)`
  const slots = hours.flatMap((hour) => minutes.map((minute) => `${pad(hour)}:${pad(minute)}`))
  return `매일 ${slots.join("·")}(KST)`
}
