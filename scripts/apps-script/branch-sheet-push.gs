/**
 * 매출시트 '2. 매출' 수정 → 홈페이지 장부에 알림(push).
 *
 * 받는 쪽: POST https://<사이트>/api/webhook/branch-sheet-edit (app/api/webhook/branch-sheet-edit/route.ts)
 * 설치 · 설정: 같은 폴더 README.md. 설치는 시트 소유자(사람)가 한다 — 저장소에서 자동으로 배포되지 않는다.
 *
 * 동작
 *  - 설치형 onEdit · onChange 트리거가 '2. 매출'(gid 957802439) 수정만 골라 앱에 알린다. 다른 탭 수정은 무시한다.
 *  - 짧은 디바운스(CacheService 60초): 60초 안에 이미 보냈으면 지금 보내지 않고, 75초 뒤 한 번 더 보내는 1회성 시간
 *    트리거를 건다(마지막 수정이 빠지지 않게). 서버도 60초 디바운스를 한다 — 서버가 "debounced"로 답해도 같은 방법으로
 *    한 번 더 보낸다(최대 3번 연속).
 *  - 비밀값(토큰)은 스크립트 속성(Script Properties)에만 둔다. 코드 · 시트 칸에 쓰지 않는다.
 *  - 편집자 이메일 · 셀 값은 보내지 않는다. 보내는 것: 스프레드시트 id · 탭 gid · 수정 범위(A1) · 시각.
 *
 * 다른 스크립트(수정이력 · 수정필요 등)와 같은 프로젝트에 넣어도 부딪히지 않게 전역 이름은 BranchSheetPush 하나와
 * branchSheetPush_* 함수만 쓴다. 단순 트리거 이름(onEdit · onChange)은 쓰지 않는다.
 */

var BranchSheetPush = (function () {
  var DEFAULT_REV_SHEET_GID = 957802439
  var CLIENT_DEBOUNCE_SECONDS = 60
  var TRAILING_DELAY_MS = 75 * 1000
  var MAX_TRAILING_ATTEMPTS = 3
  var SENT_KEY = 'branchSheetPush:sent'
  var PENDING_PROP = 'BRANCH_SHEET_PUSH_TRAILING_PENDING'
  var ATTEMPTS_PROP = 'BRANCH_SHEET_PUSH_TRAILING_ATTEMPTS'
  var FLUSH_HANDLER = 'branchSheetPush_flush'

  function props() {
    return PropertiesService.getScriptProperties()
  }

  function revGid() {
    var raw = props().getProperty('REV_SHEET_GID')
    return raw && /^\d+$/.test(raw) ? Number(raw) : DEFAULT_REV_SHEET_GID
  }

  function config() {
    var url = props().getProperty('PUSH_URL')
    var token = props().getProperty('PUSH_TOKEN')
    if (!url || !token) {
      console.warn('[branch-sheet-push] PUSH_URL 또는 PUSH_TOKEN 스크립트 속성이 없어 보내지 않습니다')
      return null
    }
    return { url: url, token: token }
  }

  /** 앱에 보낸다. 서버 상태("accepted" · "debounced" · …) 또는 null(실패). */
  function send(spreadsheetId, sheetId, range) {
    var cfg = config()
    if (!cfg) return null
    var body = { spreadsheetId: spreadsheetId, sheetId: sheetId, editedAt: new Date().toISOString() }
    if (range) body.range = String(range).slice(0, 100)
    try {
      var response = UrlFetchApp.fetch(cfg.url, {
        method: 'post',
        contentType: 'application/json',
        headers: { Authorization: 'Bearer ' + cfg.token },
        payload: JSON.stringify(body),
        muteHttpExceptions: true,
        followRedirects: false,
      })
      var code = response.getResponseCode()
      if (code !== 202) {
        console.warn('[branch-sheet-push] 응답 ' + code)
        return null
      }
      var parsed = JSON.parse(response.getContentText() || '{}')
      return typeof parsed.status === 'string' ? parsed.status : null
    } catch (error) {
      console.warn('[branch-sheet-push] 보내기 실패: ' + error)
      return null
    }
  }

  /** 75초 뒤 한 번 더 보내는 1회성 트리거 — 이미 걸려 있으면 그대로 둔다. */
  function scheduleTrailing() {
    var p = props()
    if (p.getProperty(PENDING_PROP) === '1') return
    var attempts = Number(p.getProperty(ATTEMPTS_PROP) || '0')
    if (attempts >= MAX_TRAILING_ATTEMPTS) {
      p.deleteProperty(ATTEMPTS_PROP)
      return // 15분 크론이 채운다
    }
    p.setProperty(PENDING_PROP, '1')
    p.setProperty(ATTEMPTS_PROP, String(attempts + 1))
    ScriptApp.newTrigger(FLUSH_HANDLER).timeBased().after(TRAILING_DELAY_MS).create()
  }

  function sendNow(spreadsheetId, sheetId, range) {
    CacheService.getScriptCache().put(SENT_KEY, '1', CLIENT_DEBOUNCE_SECONDS)
    var status = send(spreadsheetId, sheetId, range)
    if (status === 'debounced') {
      scheduleTrailing()
    } else if (status === 'accepted') {
      props().deleteProperty(ATTEMPTS_PROP)
    }
  }

  /** '2. 매출' 수정이면 보내거나(60초에 한 번) 뒤로 미룬다. */
  function request(sheet, range) {
    if (!sheet || sheet.getSheetId() !== revGid()) return
    var lock = LockService.getScriptLock()
    if (!lock.tryLock(5000)) {
      scheduleTrailing()
      return
    }
    try {
      if (CacheService.getScriptCache().get(SENT_KEY)) {
        scheduleTrailing()
        return
      }
      sendNow(sheet.getParent().getId(), sheet.getSheetId(), range)
    } finally {
      lock.releaseLock()
    }
  }

  function flush() {
    ScriptApp.getProjectTriggers().forEach(function (trigger) {
      if (trigger.getHandlerFunction() === FLUSH_HANDLER) ScriptApp.deleteTrigger(trigger)
    })
    props().deleteProperty(PENDING_PROP)
    var spreadsheet = SpreadsheetApp.getActiveSpreadsheet()
    if (!spreadsheet) return
    var lock = LockService.getScriptLock()
    if (!lock.tryLock(5000)) return
    try {
      sendNow(spreadsheet.getId(), revGid(), null)
    } finally {
      lock.releaseLock()
    }
  }

  return { request: request, flush: flush }
})()

/** 설치형 onEdit 트리거 처리기 — 칸 값 수정. */
function branchSheetPush_onEdit(e) {
  if (!e || !e.range) return
  BranchSheetPush.request(e.range.getSheet(), e.range.getA1Notation())
}

/** 설치형 onChange 트리거 처리기 — 행 삽입 · 삭제 등 구조 변경(값 수정은 onEdit 이 받는다). */
function branchSheetPush_onChange(e) {
  if (!e || e.changeType === 'EDIT') return
  var spreadsheet = e.source || SpreadsheetApp.getActiveSpreadsheet()
  if (!spreadsheet) return
  BranchSheetPush.request(spreadsheet.getActiveSheet(), null)
}

/** 1회성 시간 트리거 처리기 — 디바운스로 미룬 알림을 한 번 보낸다. */
function branchSheetPush_flush() {
  BranchSheetPush.flush()
}

/** 시트 소유자가 편집기에서 한 번 실행한다 — 설치형 트리거 2개를 만든다(이미 있으면 다시 만들지 않는다). */
function branchSheetPush_installTriggers() {
  var spreadsheet = SpreadsheetApp.getActiveSpreadsheet()
  var existing = ScriptApp.getProjectTriggers().map(function (trigger) {
    return trigger.getHandlerFunction()
  })
  if (existing.indexOf('branchSheetPush_onEdit') < 0) {
    ScriptApp.newTrigger('branchSheetPush_onEdit').forSpreadsheet(spreadsheet).onEdit().create()
  }
  if (existing.indexOf('branchSheetPush_onChange') < 0) {
    ScriptApp.newTrigger('branchSheetPush_onChange').forSpreadsheet(spreadsheet).onChange().create()
  }
}

/** 끄기 — 이 스크립트가 만든 트리거를 모두 지운다. */
function branchSheetPush_uninstallTriggers() {
  ScriptApp.getProjectTriggers().forEach(function (trigger) {
    if (trigger.getHandlerFunction().indexOf('branchSheetPush_') === 0) ScriptApp.deleteTrigger(trigger)
  })
}
