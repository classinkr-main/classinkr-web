# 매출 장부 · 매출시트 · NEO CRM 동기화 현황 (2026-12-04)

상태: **현황 파악(조사 · 보고)** — 코드 · 운영 DB · 시트 · NEO에 아무것도 쓰지 않았다. 운영 DB는 Supabase SELECT, 시트는 `spreadsheets.get` · `values.get`, Compass는 읽기 전용 query만 썼다.
확인 시각: 2026-12-04 12:28 KST(DB `now()` 기준). 13:00 크론 직전이다.
요청(원문): "매출장부-매출시트(스프레드, neo crm) 싱크, 동기화 작업 현상황 파악"
같이 읽을 것: 기획은 [매출시트 동기화 주기 · 연계 · 알림 기획](rev-sheet-sync-alerts-plan-2026-12-04.md)(S-D1~S-D10, 결정 대기)에 있다. 이 문서는 사실만 다루고 해결안은 거기에 맡긴다. 미수정 목록은 [미리 디버깅 R-01~R-31](ledger-prelock-debug-2026-11-25.md), 시트 쓰기 절차는 [REV 시트 쓰기 런북](rev-sheet-writeback-runbook.md), NEO 쓰기는 [네오CRM 되밀기 지침](neocrm-writeback-guide-2026-09-07.md)에 있다.
개인정보: 고객 이름과 금액은 옮기지 않았다. 건수 · 시각 · 상태만 적는다.

## 0. 한 줄 결론

**지금 동기화는 건강하지 않다.** 세 흐름 가운데 HW 하나만 정상이다.

- 시트 → 앱: REV는 12/1 13:00에 멈췄다(의도된 고정). DSH는 오늘 탭 이름이 바뀌어 깨졌다.
- 장부: 실제 입력이 0건이다. 시트 쪽 입력은 계속되고 있다.
- NEO → 앱: **6월부터 자동 동기화가 한 번도 돌지 않았다.** 사람이 손으로 돌린 11/23 값에 멈춰 있다.

## 1. 흐름 지도

### 1.1 그림

```
 [Google 시트 "FY26-27 Sales Ledger - Korea v2"]           [NEO CRM(Xiaoshouyi)]
   2. 매출(옛 2. REV) · 1. 대시보드(옛 1. DSH)                    │ ▲
   3. KPI(숨김) · 5. 수정이력(시트 스크립트)                        │ │ 되밀기 큐(0건, 호출자 없음)
        │  ① 크론 09·13·17시 / 수동 버튼                           │ │
        │     고정 뒤 REV 안 읽음                                   ② 크론 매일 10시 → 전부 skipped(env 없음)
        ▼                                                          │   손 실행: 개인 PC 스크립트(11/23 마지막)
 [Home DB 미러] branch_rev_deals · branch_dsh_mirror ·              ▼
   branch_kpi_mirror · branch_hw_* · 기록 branch_sync_runs   [Home DB] external_crm_records ·
        │                         ▲                            crm_neo_customer_snapshots ·
        │ ③ 읽기(시트+장부)          │ ④ 장부 "반영" → 시트 쓰기        기록 external_crm_sync_runs
        ▼                         │   (고정 중 꺼짐, 0건)               │
 [매출 장부 /admin/branch/ledger]  ─┘                                │ ⑤ 브리지 뷰
   branch_sales_ledger_drafts(3) → entries(0)                        ▼
 [CRM 매출시트 /admin/crm/deals/rev-sheet] = 미러 + 장부 항목     [Compass] neo_accounts
 [KR Team /admin/branch]                                         revenue_deals(시트 미러, Compass가 따로 읽음
                                                                   — 11/13에 멈춤)
 ※ NEO 금액은 장부 · DSH · KR Team · 매출시트 화면 어디에도 더해지지 않는다(별도 표시만).
```

### 1.2 표

| # | 어디서 → 어디로 | 무엇 | 경로 · 주기 | 남는 곳 | 코드 |
|---|---|---|---|---|---|
| ① | 시트 → Home DB | REV 행(고객 · 담당 · 월/주 금액 · 글자색 확도), DSH · KPI 집계, HW 입출고 | 크론 `0 0,4,8 * * *`(KST 09 · 13 · 17시) + 수동 `POST /api/admin/branch/sync` | `branch_rev_deals`, `branch_rev_lines`, `branch_dsh_mirror`, `branch_kpi_mirror`, `branch_hw_*`, 기록 `branch_sync_runs` | `vercel.json:31-32`, `lib/branch/sync/run-all.ts:68-90`, 범위 `lib/branch/parsers/rev.ts:16` · `dsh.ts:5` · `kpi.ts:5`, 시트 id env `lib/branch/google-sheets.ts:120-122` |
| ①′ | 고정 스위치 | `BRANCH_REV_SHEET_LOCKED_AT`가 active이면 REV 읽기를 건너뛴다(기록 `dsh+hw`). 관리자 "12/1 스냅샷 다시 읽기"만 예외 | 날짜 기반(KST 0시) | — | `lib/branch/rev-sheet-lock.ts:1-15`, `app/api/admin/branch/sync/route.ts:21-25` |
| ② | NEO → Home DB | 고객 · 연락처 · 영업기회(stage, 금액 `money`) · 잔액/만료 · 수금 · 본사 실적 · 미수. **확도 필드는 없다** | 크론 `0 1 * * *`(KST 10시) `/api/cron/sync-external-crm` + 관리자 수동 + 개인 PC 스크립트 `scripts/sync-neo-via-mcp.mjs` | `external_crm_records`, `crm_neo_customer_snapshots`, `crm_source_links`, 기록 `external_crm_sync_runs` | `vercel.json:43-44`, `lib/external-crm/sync-chain.ts:84-137`, 객체 목록 `lib/external-crm/xiaoshouyi-sync.ts:143-310`, env 없을 때 skipped 기록 `:1105-1115` |
| ③ | Home DB → 화면 | 장부 · CRM 매출시트 = 미러 + 장부 항목. KR Team 파이프라인은 미러만 쓴다(R-01) | 화면 열 때 | 캐시. 동기화가 성공하면 만료 | `lib/admin-crm-revenue-sheet.ts:404-423`, `lib/branch/computations/dsh-ledger-status.ts` |
| ④ | 장부 → 시트 | 반영된 정정을 `2. REV` 칸에 씀 | 장부 "반영" 버튼. `BRANCH_REV_SHEET_WRITE_ENABLED=1`이고 Production이며 고정이 아닐 때만 | `branch_sales_ledger_sheet_writes` | `lib/branch/sheet-writeback/config.ts:42-44`, `apply-service.ts` |
| ⑤ | Home DB → Compass | NEO 고객 요약(뷰 `home_neo_accounts_v`), NEO 담당 id | Compass 쪽 주기(이 저장소 밖) | Compass `neo_accounts` | `supabase/migrations/20260914_compass_integration_bridge.sql:183-218` |
| ⑥ | 시트 → Compass | 매출원장 결제 딜 · 목표 | Compass 쪽 동기화(이 저장소 밖) | Compass `revenue_deals` · `revenue_periods` · `revenue_kpi` | Compass |
| ⑦ | 앱 → NEO | 콜 · 데모 · 메모 쓰기 승인 큐. 리드 생성은 Compass만 한다 | 승인 → 실행 API. 켜는 env 없이 필드 허용 목록과 승인으로 막는다 | `crm_write_requests`, `crm_write_request_events` | `lib/external-crm/xiaoshouyi-write.ts:13,135-242,400-440` |
| ⑧ | 인사이트 | 시트 기반 AI 인사이트 | 크론 `30 9 * * *`(KST 18:30). 24시간 안에 `all`/`rev` 성공이 있어야 돈다 | `branch_dashboard_insights` | `app/api/cron/sync-branch-insights/route.ts:30-45` |
| ⑨ | 대조 | 시트 vs 미러 vs 장부 | 사람이 `npm run rev:reconcile` 실행 | stdout(라이브 모드는 파일) | `scripts/reconcile-rev-ledger.ts`, `package.json:34` |

합산 규칙: NEO 본사 매출, REV 확정액, Compass 숫자는 서로 더하지 않는다(`docs/active/kr-data-source-contract.md:22-23`). `lib/branch`에는 `external_crm_*`를 읽는 코드가 없다. 이 규칙은 계산 코드가 아니라 프롬프트와 주석으로만 지켜진다(`lib/branch/insights/prompt.ts:34,107`).

## 2. 운영 확인 결과 (읽기 전용)

### 2.1 env (Production)

| env | 판정 | 근거 |
|---|---|---|
| `BRANCH_REV_SHEET_LOCKED_AT` | **켜짐(간접 확인)**. 12/1 13:00 ~ 17:00 KST 사이 배포로 들어갔다 | `branch_sync_runs` 크론 기록이 12/1 13:00(04:00 UTC)까지 `all`, 17:00부터 `dsh+hw`. 스위치가 날짜 기반이라 오전부터 env가 있었다면 09:00부터 `dsh+hw`였어야 한다 |
| `BRANCH_REV_SHEET_WRITE_ENABLED` | **알 수 없음, 지금은 영향 없음** | 고정이 active이면 이 값과 상관없이 쓰기가 꺼진다(`config.ts:42`). `branch_sales_ledger_sheet_writes`는 생긴 뒤로 0행이라 켜진 적이 있어도 실제로 쓴 적은 없다 |
| NEO base URL(`XIAOSHOUYI_BASE_URL` 등) | **없음(확정)** | NEO 크론 105회(6/22 ~ 12/4) 모두 `skipped` · `Missing Xiaoshouyi base URL` |

Vercel env 값을 직접 본 것은 아니다. 이 세션에는 Vercel 접근이 없다.

### 2.2 시트 → 앱 (`branch_sync_runs`, 최근 21일)

| source | trigger | status | 건수 | 마지막 |
|---|---|---|---|---|
| all | cron | success | 55 | 12/1 13:00 KST |
| dsh+hw | cron | success | 8 | 12/4 09:00 KST |
| dsh+hw | manual | **failed** | 1 | 12/4 11:54 KST — `'1. DSH'!A1:W300 … Unable to parse range` |
| rev | manual | success | 6 | 11/24 15:34 KST |

- 실패는 없었다 → 오늘 11:54가 21일 동안 처음 난 실패다. 원인은 시트 탭 이름 변경이다. 시트 메타데이터로 직접 확인했다: 지금 탭은 `1. 대시보드`(gid 628270056) · `2. 매출`(957802439)이고, `3. KPI`(871290965)는 숨김으로 남아 있다. `1. DSH` · `2. REV`라는 이름의 탭은 없다.
- 실패 메시지 머리가 `rev:`로 붙는다. DSH 실패인데 REV 실패처럼 읽힌다(표시 문제).
- **13:00 크론부터 `dsh+hw`가 매번 실패할 것으로 본다.** DSH 읽기 실패가 실행 전체를 `failed`로 만들었다. 13:00 실행 결과는 이 문서를 쓴 시점에 아직 없었다.
- `branch_rev_deals` 526행은 모두 `synced_at = 12/1 13:00:20 KST`다. "12/1 스냅샷 다시 읽기"(런북 §8 5단계)는 눌리지 않았다.
- `branch_dsh_mirror` 마지막은 12/4 09:00이다. `branch_hw_outbound` 마지막은 12/4 12:20이다. 이 시각은 `branch_sync_runs`에 없으므로 하드웨어 화면의 가져오기 같은 다른 경로로 들어온 것으로 본다(확인 필요).
- 알림: 최근 30일 `notifications`에 동기화 실패 알림은 0건이다. 있는 것은 `channel_talk.synced` 12건뿐이다. 알림 규칙상 오늘 실패는 빨라야 12/5 09:00 크론 실패 때 처음 판정된다(`lib/branch/sync/failure-streak.ts:113-115`, `failure-alert.ts:31-33`).

### 2.3 시트 자체 (읽기)

- 파일 `modifiedTime` = 12/4 11:32 KST. 앱이 REV를 마지막으로 읽은 12/1 13:00보다 뒤다.
- `5. 수정이력`(시트 스크립트가 남김)에 기록 41건이 있다. 범위는 12/3 16:59 ~ 12/4 11:32 KST다. 이 탭이 그 전 기록을 지웠는지는 모른다. 행 수가 242로 여유가 있으니 이 탭은 최근 기록만 두는 구조로 보인다.
- → **고정 뒤에도 시트에서 매출이 수정되고 있고, 앱은 그 수정을 보지 못한다.**

### 2.4 장부

| 표 | 건수 | 마지막 |
|---|---|---|
| `branch_sales_ledger_drafts` | 3 (draft 2 · checked 1) | 10/15 |
| `branch_sales_ledger_entries` | **0** | — |
| `branch_sales_ledger_sheet_writes` | **0** | — |

12/1 고정 뒤 장부 입력은 0건이다. "새 매출의 원본 = 장부"(D5)가 운영에서 시작되지 않았다.

### 2.5 NEO (`external_crm_sync_runs`, `source_system='xiaoshouyi'`)

- 크론: 6/22 ~ 12/4에 105회, **전부 `skipped`**(base URL 없음). skip이면 실패 알림도 나가지 않는다(`sync-chain.ts:35`).
- 손으로 돌린 날짜는 6/10 · 6/11 · 8/5 · 8/28 · 9/30 · 11/9 · 11/23이다. 마지막은 11/23 17:47 ~ 18:01 KST다. 경로는 개인 PC의 `scripts/sync-neo-via-mcp.mjs`(`eeocrm-personal` MCP 필요)로 보인다.
- 11/23 실행에서 `CollectionPlan__c`(미수)가 한 번 실패했다: `API 2040004 column not exist[amount__c]`. 몇 분 뒤 재실행은 성공했다(20행). 필드 정의가 바뀐 적이 있다는 신호다.
- `external_crm_records` 객체별 마지막 `synced_at`: `saved_place`(8/5)를 빼면 모두 11/23이다. stale 표시는 ResourceInformation 218 · FinancialInformation 81 · ShroffAccount 2 · account 1건이다.
- `crm_neo_customer_snapshots` 1,060행, `max(source_synced_at)` = 11/23. 433행의 `freshness_label`이 **"NEO 방금"** 으로 저장돼 있다. 계산 시점(11/23)의 문구가 굳은 것이라 11일 지난 지금도 "방금"으로 보일 수 있다(화면이 이 칸을 그대로 쓰는지는 미확인).
- 되밀기 큐 `crm_write_requests`: 0건.
- Compass `neo_accounts` 1,140행, `synced_at` 최대 12/3 18:45. Compass가 브리지 뷰를 복사한 시각일 뿐이고, 원천 NEO 값은 11/23이다.

### 2.6 Compass 매출 미러

- `revenue_deals` 360행, 마지막 동기화 **11/13**, 12월 행 0건. 11/25 점검(E-25) 때 이미 멈춰 있었고 3주째 그대로다.

### 2.7 인사이트

- `branch_dashboard_insights` 마지막 `generated_at`는 **9/29**다. 12/1까지 `all` 성공이 매일 있었으므로, R-09(고정 뒤 게이트)보다 먼저 다른 이유로 새 행이 생기지 않았다. 입력 digest가 같으면 재사용하는 구조일 수도 있다(`lib/repositories/branch-insights.ts:27`). Vercel 로그로 확인해야 한다.

## 3. 문제 · 위험

| id | 심각도 | 문제 | 근거 |
|---|---|---|---|
| P-1 | **긴급** | DSH · KPI 동기화가 탭 이름 변경으로 깨졌다. 13:00부터 크론마다 실패할 것으로 보이고, DSH 실적 · 목표가 12/4 09:00 값에 멈춘다 | §2.2. 앱은 탭을 이름으로 찾는다(`parsers/dsh.ts:5`) |
| P-2 | **긴급** | 입력 원본이 갈라졌다. 시트에서는 수정이 계속되고(41건/하루), 장부는 0건, 앱 REV는 12/1 13:00에 멈춤. 12월 매출은 앱의 모든 화면에서 시트보다 적게 보인다 | §2.3 · §2.4. 결정 S-D1 대기 |
| P-3 | **높음** | NEO 자동 동기화가 6월부터 한 번도 돌지 않았다. 사람이 PC에서 돌릴 때만 갱신되고 마지막은 11/23이다. 실패가 아니라 skip이라 알림도 없다 | §2.5. 9/25 사용 실측("NEO env 누락") 때부터 그대로다 |
| P-4 | 높음 | 실패 알림이 늦다. 오늘 실패는 빨라야 12/5 09:00에 판정되고, 수동 실패 · NEO skip은 아예 알리지 않는다 | `failure-streak.ts:113`, `sync-chain.ts:35` |
| P-5 | 중간 | Compass 매출 미러가 11/13에 멈췄다(3주) | §2.6 |
| P-6 | 중간 | v2 시트에 숨김 `Row ID` 열이 없어(기획 문서 §1.2), 고정을 풀고 쓰기를 켜도 장부 → 시트 쓰기는 행을 찾지 못한다 | 기획 문서 §1.2 |
| P-7 | 낮음 | 저장된 "NEO 방금" 문구가 굳어 신선도를 잘못 보일 수 있다 | §2.5 |
| P-8 | 낮음 | DSH 실패 메시지 머리가 `rev:`로 붙어 원인을 헷갈리게 한다 | §2.2 |
| P-9 | 낮음 | 인사이트가 9/29 이후 새로 생기지 않는다 | §2.7 |

### 3.1 R 항목이 지금 운영에서 일어나는가

| R | 내용 | 지금 운영 |
|---|---|---|
| R-01 | KR Team 파이프라인 계열이 장부 항목을 안 읽음 | **잠복.** 장부 항목이 0건이라 숫자 차이는 아직 없다. 장부 입력이 시작되는 순간 드러난다 |
| R-09 | 고정 뒤 인사이트 크론 멈춤 | **조건은 성립**(12/1 17:00 뒤 `all`/`rev` 성공 0). 다만 인사이트는 9/29부터 이미 새 행이 없다(§2.7) |
| R-10 | 고정 중 CRM 매출시트가 매일 "하루 넘게 동기화 안 됨" 경고 | **일어나는 중으로 본다.** 미러가 12/1 13:00에 멈춰 24시간 기준을 넘었다. 화면은 보지 못했다 |
| R-11 | 장부 레일이 상시 "정합 이슈" | **일어나는 중으로 본다**(미러 고정 + 시트 실수정). 화면은 보지 못했다 |
| R-13 | `scripts/run-branch-sync.ts`가 고정을 무시하고 REV를 다시 읽음 | **일어나지 않았다.** 12/1 17:00 뒤 `all` · `rev` 기록이 0건이다 |
| R-27 | 확정 고객 수가 11/30 분류에 고정 | **일어나는 중.** 미러가 12/1에 멈췄다 |
| R-31 | 스냅샷 다시 읽기 때 빨간 환불을 두 번 저장 | **아직 해당 없음.** 다시 읽기를 누른 적이 없다(`source='rev'` 마지막 11/24). 누르기 전에 고쳐야 한다 |
| R-14~R-19 · R-28 | 장부 입력 · DSH 장부 실적 | 장부 항목이 0건이라 지금은 숫자에 영향이 없다. R-28과 반대로 "장부 확정"이 0이 되는 문제는 기획 문서 §2.1 ③에 있다 |

## 4. 확인하지 못한 것

| 항목 | 왜 | 누가 · 어떻게 |
|---|---|---|
| Vercel Production env 실제 값(`BRANCH_REV_SHEET_LOCKED_AT`, `BRANCH_REV_SHEET_WRITE_ENABLED`, `XIAOSHOUYI_*`, `GOOGLE_BRANCH_DASHBOARD_SHEET_ID`) | 이 세션에 Vercel 접근이 없다 | 사람이 Vercel 대시보드에서 확인 |
| 앱이 읽는 시트 id가 이 v2 파일과 같은지 | env 값을 못 본다. 실패 메시지가 이름 변경과 맞으므로 같다고 본다 | 위와 같음 |
| 12/4 13:00 크론 결과 | 확인 시각이 크론 전이었다 | `branch_sync_runs` 다시 조회 |
| 시트 1행 합계 · 미러 합계 · 장부 대조 | `npm run rev:reconcile`은 운영 자격 증명이 필요하다. 이 세션은 승인이 없다 | **사람이 돌려야 함**(런북 §9) |
| R-10 · R-11 화면 문구 | 운영 화면에 로그인하지 않았다 | 사람이 장부 · CRM 매출시트 화면 확인 |
| 인사이트 · HW 12:20 반영 경로 | 함수 로그를 볼 수 없다 | Vercel 로그 |
| Compass `revenue_deals`가 멈춘 원인 | Compass 저장소 밖 | Compass 담당 |

## 5. 진행 중 · 계획된 작업

- 코드: 고정 준비 3단계(e09338f · 882b987 · 066ce8d, 11/25)가 main에 들어가 있다. 12/1 배포가 그 결과다. 그 뒤 동기화 코드 변경은 없다. 11/26 ~ 12/4 커밋은 장부 화면 스타일과 기획 문서뿐이다.
- 문서(모두 결정 대기): 일상 업무 점검(12/3), 첫 화면 = 내 고객사(12/3), **동기화 주기 · 연계 · 알림 기획(12/4, 다른 세션 — S-D1 원본 결정, gid 대응, 주기 Q2, 알림 A-01~A-10)**.
- 같은 브랜치의 다른 세션 커밋: 9549504 · f22683c · 942e1b5(위 기획). 이 문서는 그 위에 사실 확인만 더한다.

## 6. 다음에 할 일 제안 (사실에서 바로 나오는 것만, 순서대로)

1. **오늘**: DSH 탭 이름 대응을 결정한다. 시트 쪽 이름을 되돌리거나, 앱이 gid로 찾게 한다(기획 문서 §2.2 P0). 13:00 결과를 확인한다.
2. **이번 주**: 원본 결정 S-D1(시트 vs 장부). 결정 전까지 12월 매출은 앱에서 틀리게 보인다는 것을 매니저에게 알린다.
3. NEO: Production에 `XIAOSHOUYI_*` env를 넣을지, 개인 PC 수동 동기화를 공식 절차로 둘지 정한다. 어느 쪽이든 `CollectionPlan__c` 필드 정의를 다시 확인한다.
4. 사람이 `npm run rev:reconcile`(읽기 전용)을 돌려 12/1 이후 시트 수정 규모를 숫자로 남긴다.
5. "12/1 스냅샷 다시 읽기"는 R-31을 고치기 전에는 누르지 않는다.
6. 알림: skip · 수동 실패 · 구조 변경을 첫 회에 알리는 규칙(기획 문서 A-01 · A-03)을 P0로 올린다.

## 7. 다시 확인하는 SQL (읽기 전용)

```sql
-- 시트 동기화
select source, trigger, status, started_at, left(error,160) from branch_sync_runs order by started_at desc limit 10;
-- 장부
select (select count(*) from branch_sales_ledger_entries) entries, (select count(*) from branch_sales_ledger_sheet_writes) writes;
-- NEO
select trigger, status, max(started_at), left(max(error),80) from external_crm_sync_runs
 where source_system='xiaoshouyi' and object_api_key in ('__sync_lock__','all') group by 1,2;
```
