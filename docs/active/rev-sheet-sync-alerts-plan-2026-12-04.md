# 매출시트 동기화 주기 · 시트 ↔ 앱 연계 · 알림과 알림 탭 기획 (2026-12-04)

상태: **기획(결정 대기)** — 코드는 고치지 않았다. 운영 DB · 시트는 읽기만 했다(SELECT, `spreadsheets.get`).
요청(원문): "매출시트, 지금 기존 스프레드시트와 싱크 시간 더 자주 및 두개 연계, 문제 생기면 알림 및 알림 탭 신설해서 정리될 수 있도록 하는 기획"
범위: 매출 장부(`/admin/branch/ledger`) · CRM 매출시트(`/admin/crm/deals/rev-sheet`) · 동기화(`lib/branch/sync/`) · 알림(`lib/notifications/`).
시안: Design 캔버스 "매출시트 동기화 알림 탭 시안" — https://claude.ai/artifact/7aExsiyjEwGzdCbhuuLSCn (비공개 · 가명 예시 데이터, A · B · C · D 네 장, 어드민 테마).
관련 정본: [사용 점검 D1~D10](ledger-revenue-usage-review-2026-11-25.md), [미리 디버깅 R-01~R-31](ledger-prelock-debug-2026-11-25.md), [REV 시트 쓰기 런북 §8 · §9](rev-sheet-writeback-runbook.md), [운영 장애·Cron 지침](operational-failure-handling-guidelines.md).

## 0. 먼저 읽을 것 — 오늘 확인한 사실 세 가지

1. **시트 고정 스위치는 Production에서 켜졌다(간접 확인).** `branch_sync_runs`의 크론 기록이 12/1 13:00까지 `all`, 12/1 17:00부터 `dsh+hw`다. 12/1 오후에 `BRANCH_REV_SHEET_LOCKED_AT`이 들어간 배포가 나간 것으로 본다(Vercel env 값은 직접 보지 못했다 — 확인 필요). 런북 §8 5단계 "12/1 스냅샷 다시 읽기"는 **눌리지 않았다**(`source='rev'` 마지막 기록이 11/24). 앱의 REV는 12/1 13:00 크론 값으로 멈춰 있다.
2. **하지만 실제 작업은 시트에서 계속되고 있다.** 같은 스프레드시트가 "FY26-27 Sales Ledger - Korea v2"로 다시 꾸며졌다. 탭은 `0. 가이드 · 1. 대시보드 · 2. 매출 · 3. 수정필요 · 4. CRM · 5. 수정이력 · 6. 주간변동 · 7. 채널SW`(+ 숨김 `CRM_RAW · LOG_BASE` 등). `2. 매출`에는 보호가 없고, `5. 수정이력`(스크립트 기록)에 12/3 17:00 ~ 12/4 11:32 사이 수정 41건이 있다. 반대로 장부 쪽은 `branch_sales_ledger_entries` 0건, 12/1 뒤 새 초안 0건, 시트 쓰기 0건이다. **"새 매출의 원본 = 장부"(D5)는 현장에서 지켜지지 않고, 시트가 사실상 원본이다.**
3. **탭 이름이 바뀌어 동기화가 깨졌다.** 오늘 11:54 수동 동기화가 `Unable to parse range: '1. DSH'!A1:W300`으로 실패했다(09:00 크론은 성공 → 09~11시 사이 이름 변경). 앱은 탭을 이름으로 찾는다(`lib/branch/parsers/dsh.ts` `DSH_RANGE`, `parsers/rev.ts` `REV_RANGE = "'2. REV'!A1:CZ1000"`). 다음 크론(13:00)부터 DSH · KPI가 매번 실패할 것이다. 지금 알림 규칙은 "2일째 첫 크론 실패"에 처음 울리므로(§2.3) **12/5 09:00 전에는 아무도 자동으로 알지 못한다.** 하드웨어 시트는 별개라 계속 돈다.

> 따라서 사용자가 말한 "기존 스프레드시트"는 **v2 스프레드시트의 `2. 매출`(옛 `2. REV`)과 `1. 대시보드`(옛 `1. DSH`)** 로 좁힌다. HW 시트는 지금 문제 없음. "장부 → 시트 사본"은 아직 장부에 데이터가 없어 해당이 없다. 남는 모호함은 "앞으로 원본을 시트로 둘지 장부로 둘지"이고, 이것이 결정 **S-D1**이다.

## 1. 현재 상태 지도

### 1.1 무엇이 언제 무엇을 읽고 쓰나

| 경로 | 언제 | 읽음 | 씀 | 근거 |
|---|---|---|---|---|
| 크론 `/api/cron/sync-branch` | 매일 09 · 13 · 17시(KST), `0 0,4,8 * * *` | 고정 전: `2. REV` 전체 + DSH · KPI + HW. 고정 뒤: DSH · KPI + HW만 | DB 미러(`branch_rev_deals` · `branch_dsh_*` · `branch_kpi_*` · `branch_hw_*`), 실행 기록 `branch_sync_runs`, 캐시 만료 | `vercel.json`, `lib/branch/sync/{schedule,run-all,sync-parts,complete}.ts` |
| 수동 동기화 `POST /api/admin/branch/sync` | 장부 · KR Team · CRM 매출시트 버튼 | 위와 같음. `revSnapshotReread: true`(관리자)만 고정 중 REV 읽기 | 위와 같음 | `sync-parts.ts` |
| 운영 밖 쓰기 가드 | 로컬 · Preview | — | 건너뜀(`BRANCH_SYNC_ALLOW_NONPROD_WRITE=1`일 때만 씀) | `write-guard.ts` |
| 시트 쓰기(장부 반영) | 장부 "반영" | — | `2. REV` 칸. 고정 중엔 꺼짐. v2 시트에는 숨김 `Row ID` 열이 없어(헤더 BX~CY 확인) 켜도 행을 못 찾는다 | `lib/branch/sheet-writeback/`, ADR-011 |
| 인사이트 크론 `/api/cron/sync-branch-insights` | 매일 18:30 KST | 최근 동기화 기록이 `all`/`rev`일 때만 돈다 → 고정 뒤 멈춤(R-09) | 인사이트 | 미리 디버깅 R-09 |
| 대조 `npm run rev:reconcile` | 사람이 돌림 | 시트 + DB(select) | 없음(stdout) | `scripts/reconcile-rev-ledger.ts`, 런북 §9 |
| 시트 자체 스크립트(앱 밖) | 시트 수정 시 | `2. 매출` | `3. 수정필요` · `4. CRM` · `5. 수정이력` · `6. 주간변동` · `CRM_RAW` | 시트 탭 설명(보호 범위 설명 문구) |

한 번 동기화는 짧다: 지난 30일 `all` 평균 8.5초(최대 13.6초), `dsh+hw` 평균 5.1초. 시트 호출은 원천당 `spreadsheets.get` 1~2번 + Drive `modifiedTime`.

### 1.2 v2 시트와 앱 파서의 호환

| 항목 | 상태 |
|---|---|
| 탭 이름 | **깨짐** — `2. REV`→`2. 매출`, `1. DSH`→`1. 대시보드`. `3. KPI`는 숨김으로 남아 있음 |
| `2. 매출` 머리줄(2행) | 호환 — `Account · Branch · Manager · Team · Location · Scale · Importance · Status · Type · Product · First Payment · Remark · Sum`은 `REV_HEADER_ALIASES`가 이미 v2용으로 받는다(`Sum`은 `contractTarget`로 흘러들지 않게 막혀 있음) |
| 월 · 주차 블록 | 호환 — `4, w1~w5, 5, …`. **12월부터 주차마다 `✓` 열이 끼어 있다**(BL 이후). 파서는 `✓`를 무시하므로 금액은 안전하지만 "주차 확인" 정보는 버린다 |
| 1행 | 열 합계(`¥10,140,666` 등). 대조 0절이 쓰는 값 |
| `Row ID` 숨김 열 | 없음 → 장부 → 시트 쓰기는 v2에서 불가 |
| 보호 | `2. 매출`만 보호 없음. 나머지 탭은 스크립트 · 시트 관리자 전용 |

### 1.3 실패하면 지금 누가 어디서 아나

| 신호 | 어디에 | 누가 | 한계 |
|---|---|---|---|
| 실행 실패 | 장부 상태 레일 · `SyncStatusBar`(KR Team · CRM) 배지 | 화면을 연 사람 | 화면을 열어야 보인다. 2026-08-28~09-10 REV 403이 14일 묻힌 이유 |
| 연속 실패 | WeCom 운영방 웹훅 + 벨(관리자 역할) | 운영방 · `SUPER_ADMIN`/`ADMIN` | **크론 실패만, 2일째부터, 3일마다**(`failure-streak.ts` `shouldAlertSyncFailureStreak`). 수동 실패 · 구조 변경 · 권한 끊김도 같은 대기. 오늘 건은 12/5 09:00에야 판정 |
| 오래됨 | 화면 문구(36시간, `DAILY_SYNC_STALE_AFTER_HOURS`) · CRM 24시간 | 화면을 연 사람 | 고정 중 CRM은 매일 경고(R-10), 장부 레일은 상시 "정합 이슈"(R-11) — 늘 켜진 경고라 무시된다 |
| 파싱 경고(못 읽은 칸 · 월≠주 합 · 범위 잘림) | 동기화 응답 `warnings` | 버튼 누른 사람 | 크론 경고는 아무 데도 안 남는다 |
| 대조 차이 | 스크립트 출력 | 돌린 사람 | 자동 실행 없음 |

벨 자체도 신호를 묻는다: 최근 30일 `notifications` 340건 중 읽음 1건, 전체 안 읽음 2,883건. 대부분 `lead.created`(143) · 채널톡 메시지(59) 등 정보성이다. 벨은 최근 12개만, 90초마다 센다(`AdminNotificationsBell.tsx`). 알림 전용 화면은 없다(`app/admin/notifications` 없음).

## 2. 안 비교와 추천

### 2.1 원본을 어디에 둘까 (모든 안의 전제)

| 안 | 내용 | 장점 | 위험 |
|---|---|---|---|
| **S1 시트 원본으로 되돌림(추천, 당분간)** | 고정 스위치를 끄고 앱은 `2. 매출`을 자주 읽는 **읽기 전용 미러**. 장부 입력 · 반영은 "시트에서 고치세요" 안내로 잠근다 | 현장이 이미 이렇게 일한다. 시트 스크립트(수정필요 · 수정이력 · CRM 대조)를 버리지 않는다. 이중 계상 없음(장부 항목 0건) | 장부 원본 전환(D5)이 미뤄진다. 시트 보호 · 감사는 시트 스크립트 몫 |
| S2 장부 원본 유지 | 시트를 진짜로 잠그고(편집 → 보기) 입력을 장부로 옮긴다 | 11/20 · 11/25 결정 그대로 | 지금 시트에 쌓인 12/1 뒤 수정을 장부로 옮겨야 하고, 매니저 업무 방식이 바뀐다. "싱크 더 자주"는 의미가 없다(REV를 안 읽으므로) |
| S3 혼합(시트 입력 · 장부 검수) | 시트가 원본, 앱은 읽어서 검수 · 알림 · 보고만. 장부 초안은 "시트에 고칠 일" 목록으로 바뀐다 | S1과 같고 장부 화면을 살린다 | S1과 사실상 같음 — S1의 화면 버전 |

추천: **S1(+S3 화면)**. 근거는 §0의 사용 실측. 장부 원본 전환은 장부 입력이 시트보다 편해진 뒤(장부 디벨롭 기획들의 P1 이후) 다시 날짜를 잡는다.

S1을 고르면 바로 해야 할 일: ① `BRANCH_REV_SHEET_LOCKED_AT`을 지우고 재배포(런북 §8 "되돌리기 — 날짜 뒤": 장부 반영이 0건이라 이중 계상 위험 없음, SQL로 0건 확인 뒤), ② 탭 이름 대응(§2.2 P0), ③ DSH 실적을 다시 시트에서 읽게(D4 "고정 달부터 장부 확정"이 장부 0건이라 12월 실적을 0으로 만든다 — `dsh-ledger-status.ts`).
S2를 고르면: 시트를 실제로 잠그고, 12/1 13:00 뒤 시트 수정분을 장부로 옮기는 1회 작업(`rev:reconcile`로 차이 뽑기)과 "고정 뒤 시트 수정 감지" 알림(§3, A-07)이 필수다.

### 2.2 주기 단축

| 안 | 식(UTC) | 하루 횟수 | 비고 |
|---|---|---|---|
| 지금 | `0 0,4,8 * * *` | 3 | |
| Q1 업무시간 30분 | `*/30 0-10 * * 1-5` | 22(평일) | KST 09:00~19:30 |
| **Q2 업무시간 15분 + 밤 1회(추천)** | `*/15 0-10 * * *` + 바뀐 게 없으면 건너뜀 | 44 | 주말 포함(주말 입력이 있다 — 수정이력에 토 · 일 · 23시대 기록) |
| Q3 5분 | `*/5 * * * *` | 288 | 규칙 상한. 이득 대비 실행 기록 · 로그가 너무 많다 |
| Q4 시트가 알려 줌(push) | 시트 스크립트 `onEdit` → 앱 웹훅(토큰) → 디바운스 1~2분 뒤 동기화 | 수정 때만 | 거의 실시간. 시트 스크립트를 앱 저장소 밖에서 관리해야 한다 → P2 |

비용 · 한도 점검:

- **Vercel**: Pro, 경로당 하루 288회 이하 · 전체 40항목 이하(AGENTS.md). `vercel.json`은 지금 정확히 40항목이라 **새 경로는 못 늘린다** — 같은 `sync-branch` 항목의 식만 바꾼다. 함수 시간은 한 번 5~14초.
- **Google Sheets API**: 읽기 한도는 프로젝트당 분 300회, 사용자(서비스계정)당 분 60회. 15분에 한 번 3~5회 호출은 0.5% 수준. 다만 Drive `modifiedTime`으로 **바뀐 것이 없으면 시트를 읽지 않는다**(`getSheetModifiedTime` 이미 있음, `summary-payload.ts`).
- **캐시 만료 비용**: 성공마다 `completeBranchSync`가 장부 · KR Team · CRM 매출 캐시를 즉시 만료한다. 15분마다 만료하면 화면 첫 열기가 느려질 수 있다 → "바뀐 게 없으면 만료도 건너뜀"이 필요(실행 기록은 `unchanged`로 남기되 연속 실패 판정에서는 성공 취급).
- **실행 잠금**: `findActiveSyncRun`으로 겹침을 막는다. 수동 버튼과 15분 크론이 겹치면 한쪽이 "이미 진행 중"으로 끝나 문제없다.
- **연속 실패 규칙**: "그날 첫 크론 실패"(`isFirstCronFailureOfKstDay`)는 하루 3번 전제다. 44번이 되면 그대로 써도 중복은 없지만, "2일째부터"는 너무 늦다 → §3의 새 규칙으로 바꾼다.
- **인사이트 크론(R-09)**: 고정 여부와 상관없이 `dsh+hw`도 받게 고친다.
- **고정과의 관계**: S2(고정 유지)면 REV는 어차피 안 읽으므로 주기 단축은 DSH · HW에만 의미가 있다. S1이면 `2. 매출`이 15분 안에 앱에 들어온다.

추천: **Q2**. P0에서는 식만 `0 0-10 * * *`(매시)로 먼저 바꾸고, 변경 감지 · 건너뜀이 들어가면(P1) 15분으로 내린다. Q4는 시트 스크립트 소유자와 합의 뒤 P2.

탭 이름 대응(P0, 필수): 이름 대신 **시트 id(gid)로 찾는다** — `2. 매출`=957802439, `1. 대시보드`=628270056, `3. KPI`=871290965. `spreadsheets.get`(fields=sheets.properties)로 gid → 현재 이름을 풀어 범위를 만든다. 못 찾으면 이름 후보(`2. REV`/`2. 매출`)로 한 번 더, 그래도 없으면 **구조 변경 알림(A-03)**. gid는 env(`BRANCH_REV_SHEET_GID` 등)로 두면 시트를 복사해도 바꿀 수 있다.

### 2.3 연계 — 시트와 앱을 어긋나지 않게

| 안 | 방향 | 이중 계상 위험 | 덮어쓰기 위험 | 판단 |
|---|---|---|---|---|
| **L1 시트 → 앱 단방향 읽기(추천)** | 시트만 원본, 앱은 미러 | 없음(장부 입력 잠금) | 없음 | S1과 짝 |
| L2 시트 → 앱 + 시트의 감사 탭도 읽기 | `5. 수정이력` · `3. 수정필요` · `4. CRM`도 읽음 | 없음 | 없음 | **L1에 얹는다(P1)**: 수정이력 = 장부의 "칸 이력"(편의 K-9)을 공짜로, 수정필요 = 알림 원천(A-05), CRM 대조 = 앱 CRM 매칭과 비교 |
| L3 장부 → 시트 사본 내보내기 | 장부가 원본, 시트에 읽기 전용 탭 `9. 앱 장부` | 사람이 사본 탭 숫자를 `2. 매출`에 다시 치면 이중 | 사본 탭만 덮음 | S2를 고를 때만. 지금은 장부 0건이라 의미 없음 |
| L4 양방향 | 양쪽 입력 | 높음(같은 금액이 두 경로) | 높음(마지막 쓴 쪽이 이김, v2엔 Row ID 없음) | **하지 않는다** |

L1 · L2에서 "두 개 연계"의 실체는 ① 15분 안의 미러, ② 앱 화면의 "시트에서 열기"(행 · 칸 딥링크 `#gid=957802439&range=A512`), ③ 시트 수정 이력을 앱 행 옆에 보여 주기, ④ 매일 대조(시트 1행 합계 vs 앱 파싱 합계, 앱 CRM 매칭 vs 시트 `4. CRM`) 결과를 알림으로.

### 2.4 장부 · 시트만 먼저 할 때 — 토큰 · 크론이 필요한가 (12/4 추가 질문)

| 방식 | 지연 | 새 크론 | 새 토큰 | 비고 |
|---|---|---|---|---|
| 지금 크론 식만 바꿈(매시 → 15분 → 최소 5분) | 5~60분 | **없음** — 같은 `sync-branch` 항목의 식만 바꾼다(40항목이 꽉 차 새 경로 불가) | **없음** — 지금 서비스계정 · `CRON_SECRET` 그대로 | 가장 작은 변경. 5분이 규칙 상한 |
| 시트가 알려 줌(Q4 push) | 1~2분 | 없음(크론은 놓친 것 보충용으로 남김) | **필요** — 시트 스크립트 ↔ 앱 웹훅 전용 비밀값 1개(env, 시트 스크립트 속성에 저장) + 새 웹훅 라우트 | 시트 스크립트 소유자 작업 필요. 1분 안에 여러 수정이 오면 묶어서 한 번만 읽는다(디바운스) |
| 화면에서 "지금 다시 읽기" | 누른 즉시 | 없음 | 없음 | 이미 있음. 고정 중엔 REV를 안 읽으므로 S-D1(시트 원본)이 먼저 |

"거의 동시에" 하면 문제가 되나:

- **시트 → 앱 한 방향만이면 문제없다.** 동기화가 수정 도중의 시트를 읽어도 그 순간 값을 가져올 뿐이고 다음 읽기가 바로잡는다. 크론 · 버튼 · push가 겹쳐도 실행 잠금(`findActiveSyncRun`)이 하나만 돌린다.
- **장부와 시트 양쪽에 같은 매출을 넣으면 문제가 된다.** 주기와 상관없이 같은 금액이 두 번 더해지거나(장부 항목 + 시트 행), 시트 쓰기가 켜져 있으면 나중에 쓴 쪽이 덮는다. 그래서 어느 주기를 고르든 **입력은 한 곳**(S-D1)이 전제다.
- 주기보다 먼저: 오늘 탭 이름 변경으로 읽기 자체가 실패한다(§0-3). gid 대응 없이 주기만 줄이면 실패가 더 자주 날 뿐이다.

## 3. 알림 설계

### 3.1 알림을 만드는 조건

| id | 조건 | 판정 위치 | 심각도 | 저절로 해결 |
|---|---|---|---|---|
| A-01 | 동기화 실패 — 권한 · 공유 끊김(403, `isPermissionError`) | 동기화 직후(크론 · 수동 모두) | 긴급, **첫 실패에 바로** | 다음 성공 |
| A-02 | 동기화 실패 — 일시 오류(네트워크 · 5xx · 시간 초과) | 동기화 직후 | 업무시간 연속 2회 → 주의, 2시간 → 긴급 | 다음 성공 |
| A-03 | 구조 변경 — 탭 없음(`Unable to parse range`), 머리줄 못 알아봄, 월 블록 수 변화, 범위 잘림(`range-truncation.ts`) | 동기화 직후 | 긴급, 첫 실패에 바로 | 다음 성공 |
| A-04 | 지연 — 업무시간에 마지막 성공이 N시간 넘음(15분 주기면 1시간 주의 · 3시간 긴급) | 크론 시작 시 · 상태 API | 주의 → 긴급 | 다음 성공 |
| A-05 | 파싱 경고 — 못 읽은 금액 칸 · 월≠주차 합(`RevParseStats`), 시트 `3. 수정필요` 행 수 증가 | 동기화 직후 | 주의(행별 담당 매니저에게) | 해당 칸이 사라지면 |
| A-06 | 대조 불일치 — 시트 1행 합계 ≠ 앱 파싱 합계, 앱 합계 ≠ DSH 실적, 앱 CRM 매칭 ≠ 시트 `4. CRM` | 매일 18:00 대조(크론 안에서 하루 한 번) | 주의 | 차이 0 |
| A-07 | 고정 뒤 시트 수정 — 고정 active인데 시트 `modifiedTime` > 마지막 REV 읽기, 또는 `5. 수정이력`에 고정일 뒤 기록 | 크론 | 긴급(S2일 때만 켬) | 스냅샷 다시 읽기 · 장부 이관 |
| A-08 | 시트 쓰기 거절(`sheet_locked` · 보호) | 장부 반영(`apply-service.ts`) | 주의 | 다음 성공 |
| A-09 | 장부 초안 미반영 N일 · 기한 지난 예정 | 하루 한 번 | 참고(담당자) | 반영 · 삭제 |
| A-10 | 하위 크론 멈춤 — 인사이트 · CRM 동기화가 기대 시각에 안 돎 | 하루 한 번 | 주의 | 다음 실행 |

R-09 · R-10 · R-11은 알림으로 덮지 않고 **고친다**(늘 켜진 경고가 알림 탭을 채우면 탭도 벨처럼 무시된다).

### 3.2 대상 · 채널

| 심각도 | 알림 탭 | 벨 | WeCom 운영방 | 대상 |
|---|---|---|---|---|
| 긴급 | 열림 · 맨 위 | 알림 하나당 한 번(발생마다 아님) | 첫 발생 · 2시간 뒤 · 그날 마감(18시) 요약 | 관리자(`SUPER_ADMIN` · `ADMIN`) + 시트 관리자(지정 계정, S-D5) |
| 주의 | 열림 | 안 보냄(탭 배지만) | 저녁 요약 한 줄 | 관리자 + 행 담당 매니저(A-05 · A-09) |
| 참고 | 열림(기본 필터에서 접힘) | 안 보냄 | 안 보냄 | 담당자 |

### 3.3 중복 억제 · 해결 처리

- **지문(fingerprint)** = `kind + source + 원인 키`(예: `sync_structure:dsh:tab_missing:1. DSH`, `parse_unreadable:rev:row512:col45`). 같은 지문이 열려 있으면 새 알림을 만들지 않고 `occurrence_count` · `last_seen_at`만 올린다.
- 외부 발송(WeCom)은 **상태가 바뀔 때만**: 새로 열림, 주의 → 긴급, 2시간 미해결 리마인드 1회, 해결. 15분마다 같은 실패로 운영방을 채우지 않는다.
- **저절로 해결**: 다음 판정에서 조건이 사라지면 `resolved`(해결 주체 = 시스템). 사람이 "해결로 표시"했는데 조건이 남아 있으면 다음 판정 때 다시 연다(`reopened_count`).
- **미루기**: 하루 · 다음 주 월요일. 미룬 동안 심각도가 오르면 즉시 다시 연다.
- **확인함(맡기)**: 담당자를 남긴다. 확인한 알림은 벨 · 리마인드에서 빠진다.
- 보관: 해결 30일 뒤 자동 보관. 보관도 지우지 않는다(감사).

### 3.4 저장소 — 새 표(마이그레이션 초안, 적용하지 않음)

기존 `notifications`는 "사람별 받은 메시지"(읽음/안 읽음/보관)라 상태 · 지문 · 담당 · 발생 횟수를 담기 어렵다. **운영 알림은 새 표로 상태를 들고, 벨 · WeCom은 기존 `emitNotificationEvent`로 보낸다**(상태가 바뀔 때만, `source='ops_alert'`, `source_id`=알림 id).

```sql
-- supabase/migrations/2026MMDD_ops_alerts.sql (초안 — 적용 금지, 결정 S-D4 뒤 이름 확정)
create table if not exists public.ops_alerts (
  id               uuid primary key default gen_random_uuid(),
  kind             text not null,          -- sync_failed · sync_structure · sync_stale · parse_warning · reconcile_diff · sheet_edited_after_lock · sheet_write_rejected · draft_stale · cron_missed
  domain           text not null default 'revenue_sheet', -- 알림 탭 영역 필터
  source           text not null,          -- rev · dsh · hw · ledger · crm · insights
  fingerprint      text not null,
  severity         text not null check (severity in ('info','warning','critical')),
  status           text not null default 'open' check (status in ('open','acknowledged','snoozed','resolved','archived')),
  title            text not null,
  summary          text not null,
  detail_json      jsonb not null default '{}'::jsonb, -- 오류 원문 요약 · 칸 위치 · 대조 수치(비밀값 · 웹훅 URL 금지)
  route_url        text,                   -- 원인으로 바로 가기(앱 경로)
  external_url     text,                   -- 시트 탭 · 칸 링크
  recipient_scope  jsonb not null default '[]'::jsonb, -- [{recipientType, recipientId}]
  assignee_id      uuid,                   -- admin_profiles.id
  first_seen_at    timestamptz not null default now(),
  last_seen_at     timestamptz not null default now(),
  occurrence_count integer not null default 1,
  last_run_id      uuid,                   -- branch_sync_runs.id
  snoozed_until    timestamptz,
  resolved_at      timestamptz,
  resolved_by      text,                   -- 'system' 또는 admin id
  reopened_count   integer not null default 0,
  last_notified_at timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
-- 같은 지문은 열린 것 하나만
create unique index if not exists ops_alerts_open_fingerprint
  on public.ops_alerts (fingerprint) where status in ('open','acknowledged','snoozed');
create index if not exists ops_alerts_status_severity on public.ops_alerts (status, severity, last_seen_at desc);
create index if not exists ops_alerts_domain on public.ops_alerts (domain, last_seen_at desc);

create table if not exists public.ops_alert_events (
  id         uuid primary key default gen_random_uuid(),
  alert_id   uuid not null references public.ops_alerts(id) on delete cascade,
  event      text not null,               -- seen · escalated · acknowledged · snoozed · resolved · reopened · notified · comment
  actor      text not null default 'system',
  note       text,
  run_id     uuid,
  created_at timestamptz not null default now()
);
create index if not exists ops_alert_events_alert on public.ops_alert_events (alert_id, created_at desc);

alter table public.ops_alerts enable row level security;      -- 서비스 롤만(어드민 API 경유)
alter table public.ops_alert_events enable row level security;

-- branch_sync_runs 에 '바뀐 것 없어 건너뜀'을 남기려면(P1)
-- alter table public.branch_sync_runs add column if not exists unchanged_parts text[];
```

적용 때는 `lib/db/schema-contract.ts`에 두 표를 넣고 `npm run check:db`로 확인한다([DB 마이그레이션 런북](db-migration-runbook.md)).

코드 자리(제안): 판정은 순수 함수 `lib/ops-alerts/evaluate-branch-sync.ts`(입력: `RunAllResult` + 최근 실행 기록 + 시트 메타 → 출력: 열 · 갱신 · 해결할 지문 목록), 저장은 `lib/repositories/ops-alerts.ts`, 크론 라우트는 `notifyBranchSyncFailureStreaks` 자리를 이 평가로 바꾼다(실패해도 동기화 응답을 500으로 바꾸지 않는 지금 규칙 유지). 소유: 판정 · 화면은 그로스(Branch), 표 · 발송 계약은 플랫폼(플레이북 §2).

### 3.5 알림 탭 화면

경로 `/admin/alerts`, 사이드바 이름 "알림". 간소 사이드바(`SIMPLE_NAV_PRIMARY_HREFS`)에도 넣을지는 S-D6.

- **목록**: 심각도 · 제목 · 영역 · 처음/마지막 · 횟수 · 상태 · 담당. 기본 필터 = 열림 + 확인함, 긴급 먼저.
- **필터**: 상태(열림 · 확인함 · 미룸 · 해결됨 · 보관), 영역(매출시트 · 동기화 · 대조 · 장부 초안 · 하드웨어…), 심각도, 원천, "내가 맡은 것", 기간.
- **상세**: 원인(추정) 한 단락 · 할 일 단계 · 발생 기록(실행 기록과 연결) · 바로가기(시트 탭/칸, 장부 행, 실행 기록, CRM 매칭) · 버튼(내가 맡기 · 다시 점검 · 하루 미루기 · 해결로 표시). "다시 점검"은 **시트만 읽어 판정**하고 DB에 쓰지 않는다(드라이런) — 실제 동기화는 기존 버튼.
- **벨과의 관계**: 벨은 "받은 메시지"로 남긴다. 운영 알림은 긴급만, 알림 하나당 한 번 벨에 뜨고 누르면 알림 탭 상세로 간다. 벨 패널 맨 아래 "알림 탭에서 모두 보기".
- **사이드바 배지**: 열린 긴급 + 주의 수(참고 제외). 0이면 숨김.
- **상태 레일 · SyncStatusBar**: 지금 배지는 그대로 두고, 열린 알림이 있으면 "알림 2건" 링크로 탭 상세에 잇는다.

시안(Design 캔버스, 가명 데이터):

| 시안 | 모양 | 맞는 경우 |
|---|---|---|
| A · 운영 알림 큐 | 왼쪽 목록 + 오른쪽 상세(원인 · 할 일 · 발생 기록 · 버튼) | 운영 알림만 다룰 때. 처리 흐름이 가장 짧다 |
| B · 통합 알림함 | 탭 "처리할 일 · 받은 알림 · 보관함", 왼쪽 필터, 날짜 묶음, 일괄 처리(맡기 · 미루기 · 해결 · 모두 읽음 · 7일 지난 것 보관) | 벨의 2,883건도 같이 정리하고 싶을 때 |
| C · 원천 상태판 + 알림 | 위에 원천 카드(2. 매출 · 1. 대시보드 · HW · 대조), 오늘 15분 칸 읽기 기록, 아래 알림 표 | "지금 시트가 앱에 들어오고 있나"를 한눈에 보고 싶을 때 |

| D · 매출 장부 하위 "알림" 탭(12/4 추가 요청) | 장부 보기 탭 `고객사 · 월 \| 건별 · 주 \| 매니저별 \| 알림 N` 의 넷째. 위에 동기화 실패 한 줄(전체 알림 탭으로 링크), 왼쪽 **안 맞는 것**(월 ≠ 주차 합 · CRM 수금과 다름 · 금액으로 못 읽음 — 시트 값 / 비교 값 / 시트 칸 · 장부 행 바로가기, 바닥에 시트 1행 합계 대조), 오른쪽 **수정 기록**(시트 `5. 수정이력`을 읽어 시각 · 수정자 · 고객사 · 항목 · 이전 → 이후 · 앱 반영 여부). 기본은 "내 고객사만" | 매니저가 자기 행만 보고 고칠 때. 전체 알림 탭(A~C)은 관리자용 |

시안은 모두 어드민 테마(DESIGN.md — Classin Green `#084734` 단일 액센트, 웜 뉴트럴 `#FAFAF8` · `#615D59`, 운영 상태 스케일 Danger `#B43E3E` · Warning `#A8741A`, Pretendard, 컨트롤 반경 6px · 카드 12px + Card Shadow, 어드민 라벨 단순화)로 맞췄다.

알림 문구 규칙(12/4 피드백 "더 직관적으로, 담당 매니저 이름"):

- 카드 한 장 = **담당 이름(머리글자 원) · 묶음("지금 고칠 것" = 숫자가 앱에 안 들어감 / "확인할 것" = 들어갔지만 안 맞음) · 한 문장 제목(고객사 + 달 + 무엇이 얼마나) · 이유 한 줄 · 고치는 법 한 줄 · 버튼 하나**. 오류 원문 · 코드는 상세에만.
- 금액 차이는 문장 대신 `시트 ¥ · 비교 값 ¥ · 차이 ¥` 세 숫자로.
- 담당은 행의 `Manager`(장부 담당)로 정하고, 시트 구조 · 동기화 문제는 "시트 관리자"로. 수정 기록은 수정자와 담당이 다르면 "(담당 OOO 고객)"을 붙인다.
- 맨 위 요약: 지금 고칠 것 N · 확인할 것 N · 매니저별 건수 · 이번 주 시트 수정(반영 / 대기 / 못 읽음). 머리의 "담당 매니저" 선택이 전체를 거른다(기본 = 나).

구현 상태(2026-12-05, 1차 — `ops_alerts` 없이 읽기 전용): 장부 렌즈 탭 "알림"(`?lens=alerts`, 콕핏 뒤 · 보드 · 콕핏과 같은 노출 규칙, 배지 = 열린 건수). 왼쪽 "주차 확정이 필요해요" = 화면 행에서 끝난 주차(이번 달 · 지난달, 월~일 주)의 확정 안 된 금액(`ledger/alerts-logic.ts` — 보드 모델 재사용, 새 산식 없음), 오른쪽 "CRM과 달라요" = 시트 CRM 점검 탭(gid 1900010)을 그대로 읽은 고객별 차이(`GET /api/admin/branch/alerts`, `lib/branch/read-crm-check.ts`, 10분 캐시 · 동기화 뒤 만료). 버튼은 링크뿐(시트 행 · CRM 점검 탭 · 콕핏). 동기화 실패 한 줄 · 수정 기록(`5. 수정이력`)은 아직 없다.

매출 장부 "알림" 탭은 같은 `ops_alerts`에서 `domain='revenue_sheet'`이고 행 담당이 로그인 매니저인 것만 보여 주는 **필터된 보기**다(따로 저장하지 않는다). 수정 기록은 알림이 아니라 시트 `5. 수정이력` 미러(P1, L2)이고, 같은 탭에서 함께 보여 준다. 장부 보기 탭(`ledger-lens-tabs.ts`)에 `alerts` 렌즈를 더하고 배지는 열린 주의 · 긴급 수.

추천: **B의 틀 + A의 상세 + C의 원천 카드 한 줄**, 매출 장부 안에는 **D**. 첫 탭 "처리할 일"이 A의 목록/상세, 맨 위에 C의 카드 4장, "받은 알림" 탭이 기존 `notifications`(읽음 · 보관 일괄)다. P1은 A+C 카드만, "받은 알림" 탭은 P2.

## 4. 단계 계획

### P0 — 이번 주(작은 변경, 알림 탭 없이)

1. **S-D1 결정**(원본). S1이면 고정 env 제거 · 재배포(장부 반영 0건 SQL 확인 뒤), S2면 시트 잠그기 + 12/1 13:00 뒤 수정분 이관 계획.
2. 탭을 gid로 찾기(§2.2) — `2. 매출` · `1. 대시보드` · `3. KPI`. 테스트: v2 머리줄 · `✓` 열 섞인 고정 픽스처.
3. 연속 실패 규칙 손보기: 권한 · 구조 실패(A-01 · A-03)는 **첫 실패에 바로**(수동 실패 포함, 지문별 하루 1회) WeCom + 벨. 나머지는 지금 규칙 유지.
4. 크론 식 `0 0-10 * * *`(매시 09~19시 KST). `schedule.ts` 상수 · 화면 문구 · `tests/branch/sync/schedule.test.ts` 같이.
5. R-09(인사이트 크론이 `dsh+hw`도 받게) · R-10 · R-11 — S2를 고르면 필수, S1이면 고정을 끄므로 자연히 사라지지만 코드는 고친다.

### P1 — 2~3주

1. `ops_alerts` · `ops_alert_events` 마이그레이션 적용, 판정 함수 · 저장소, 크론에서 A-01~A-06 · A-10.
2. 변경 감지(Drive `modifiedTime`) → 안 바뀌면 시트 읽기 · 캐시 만료 건너뜀, 그다음 15분 주기.
3. `/admin/alerts` v1(A의 목록/상세 + C의 카드), 사이드바 배지, 벨 연결. 매출 장부 하위 "알림" 탭(D — 안 맞는 것 · 수정 기록).
4. `5. 수정이력` · `3. 수정필요` 읽기(L2) — 장부 행 옆 "최근 수정", A-05 원천.
5. 매일 대조 자동화(`lib/branch/reconcile/`를 크론 안에서 하루 한 번, 결과는 A-06).

### P2 — 그 뒤

1. 시트 push(Q4): 시트 스크립트 `onEdit` → 앱 웹훅(전용 토큰, `checkCronAuth`와 같은 timing-safe 비교) → 디바운스 동기화.
2. "받은 알림" 탭(벨 정리 · 일괄 보관 · 받을 알림 설정).
3. 담당 매니저별 라우팅(A-05 · A-09를 매니저 본인에게), 주간 요약.
4. S2로 갈 때: 장부 → 시트 사본(L3), A-07 상시.

## 5. 결정이 필요한 항목

| id | 질문 | 추천 |
|---|---|---|
| S-D1 | 지금 매출 원본은 시트(v2 `2. 매출`)인가 장부인가? | **시트(S1)**. 실측: 장부 항목 0 · 시트 수정 41건/하루. 고정 env를 끄고 장부 입력은 "시트에서 고치세요"로 안내. 장부 원본 전환은 날짜를 다시 잡는다 |
| S-D2 | 동기화 주기는? | P0 매시(09~19시), P1 변경 감지 뒤 **15분 + 주말 포함**. 5분은 하지 않는다 |
| S-D3 | 탭 이름이 또 바뀌면? | **gid로 찾고**, 못 찾으면 긴급 알림. 시트 관리자에게 "탭 번호는 그대로, 이름은 자유"로 안내 |
| S-D4 | 운영 알림 저장은 새 표인가 기존 `notifications` 확장인가? | **새 표(`ops_alerts`)**. 상태 · 지문 · 담당이 필요하고, 기존 표는 사람별 메시지라 2,883건 안 읽음과 섞인다 |
| S-D5 | 긴급 알림을 누가 받나? | 관리자 역할 + **시트 관리자 지정 계정 1~2명**(설정에서 지정). 매니저는 자기 행 주의 알림만 |
| S-D6 | 알림 탭을 간소 사이드바에도 넣나? | **넣는다, 단 배지가 있을 때만 보이게**(0건이면 숨김). 숨김은 보안 경계가 아니므로 API 권한은 관리자 + 담당자 |
| S-D7 | WeCom 발송 범위 | 긴급만, 상태가 바뀔 때만 + 저녁 요약 한 줄. 지금 "2일째 · 3일마다" 규칙은 P1에서 이 규칙으로 바꾼다 |
| S-D8 | 시트 `✓`(주차 확인) 열을 앱 확도에 쓰나? | **P1에서 읽어 "주차 확인됨" 표시만**, 확도 판정에는 아직 넣지 않는다(시트 색 규칙과 둘이 되면 혼란) |
| S-D9 | 시트 `4. CRM` 대조와 앱 CRM 매칭 중 무엇이 정본인가? | 당분간 **시트 탭이 매니저 작업면, 앱은 두 결과 차이만 알림(A-06)**. 하나로 합치는 건 D6(Compass 원천)과 같이 |
| S-D10 | 시트 push(Q4)를 하나? | P2. 시트 스크립트 소유자(`CRM_RAW`를 갱신하는 쪽)와 토큰 · 디바운스 합의 뒤 |

## 6. 예상 피드백

| id | 예상 | 대비 |
|---|---|---|
| F-1 | "15분도 늦어요, 고치면 바로 보여야죠." | 장부 · KR Team의 "지금 다시 읽기" 버튼은 그대로(겹침은 잠금이 막음). 실시간은 P2 push |
| F-2 | "알림이 너무 많아요." | 지문 묶음 · 상태 변화 때만 발송 · 참고는 접힘. 늘 켜진 경고(R-10 · R-11)는 고쳐서 없앤다 |
| F-3 | "시트 탭 이름 좀 바꿨다고 왜 깨져요?" | gid 기반(P0). 그래도 구조가 바뀌면 바로 긴급 알림 — 오늘처럼 하루 묻히지 않게 |
| F-4 | "장부에 넣으래서 넣었는데 시트에도 쳐야 해요?" | S1이면 장부 입력을 잠그고 시트로 안내. 둘 다 받는 기간을 만들지 않는다(이중 계상) |
| F-5 | "알림 탭이랑 벨이 뭐가 달라요?" | 벨 = 받은 메시지, 알림 탭 = 처리할 일. 긴급만 벨에 한 번 뜨고 탭으로 잇는다 |
| F-6 | "해결로 눌렀는데 또 떠요." | 조건이 남아 있으면 다시 열린다는 문구를 상세에 둔다. "다시 점검"으로 먼저 확인 |
| F-7 | "매니저도 봐야 하나요?" | 자기 행 문제(못 읽은 칸 · 월≠주 합 · 초안)만. 동기화 장애는 관리자 · 시트 관리자 |
| F-8 | "DSH 12월 실적이 0이에요." | D4 구현이 장부 확정으로 세서다(장부 0건). S1이면 시트 실적으로 되돌린다(P0-1) |

## 7. 확인 못 한 것

- Production Vercel env 값 자체(`BRANCH_REV_SHEET_LOCKED_AT`) — 실행 기록으로 간접 확인만.
- 오늘 13:00 크론 결과 — 문서 작성 시점(12:10) 이전. §0-3대로 실패할 것으로 본다.
- `1. 대시보드`의 열 배치가 옛 `1. DSH`(A1:W300, `parsers/dsh.ts`)와 같은지 — 탭 이름만 바뀐 것인지 열도 바뀐 것인지 다음 작업에서 픽스처로 확인.
- 시트 스크립트(`3. 수정필요` · `4. CRM` · `5. 수정이력` · `CRM_RAW`)의 소유자 · 저장 위치 · 실행 주기 — 시트 보호 설명 문구로만 봤다.
