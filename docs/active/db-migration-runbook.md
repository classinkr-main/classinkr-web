# DB 마이그레이션 적용 런북

상태: 현재 기준 운영 문서
범위: `supabase/migrations/**`, 프로덕션 Supabase 스키마 최신화 절차와 검증

이 저장소는 마이그레이션을 **수동 적용**한다. 그동안 확인은 그때그때 만든 임시 스크립트
(`tmp/db-probe-*.mjs`)로 했고 기록이 남지 않아 "적용했는지"를 나중에 확신할 수 없었다.
실제로 `email_campaigns`는 repo에 `CREATE TABLE` 없이 프로덕션에만 존재하는 고아 테이블로
오래 남아 있었다([20260703_email_campaigns_backfill.sql](../../supabase/migrations/20260703_email_campaigns_backfill.sql)).

그래서 검증을 코드로 고정한다. 절차는 아래 3단계다.

## 1. 무엇이 남았는지 확인

```bash
npm run check:db
```

- 계약 SSOT: [lib/db/schema-contract.ts](../../lib/db/schema-contract.ts)
- 읽기 전용이다. RPC 프로브도 존재하지 않는 id로 호출해 0행 UPDATE만 낸다.
- 종료 코드: 스키마 미적용이 있으면 `1`. 데이터 이관만 남았으면 `0`(`--strict`면 `1`).

챗봇·문서 알파 계약은 `npm run check:alpha-db`가 따로 담당한다. 두 계약은 중복 등재하지 않는다.

## 2. 적용

Supabase SQL Editor(또는 CLI)에서 미적용 파일을 **파일명 날짜 순서대로** 실행한다.
모든 마이그레이션은 idempotent(`IF NOT EXISTS` / `CREATE OR REPLACE`)이므로 재실행은 무해하다.

적용 후 데이터 이관이 필요한 마이그레이션은 `check:db`가 경고로 알려준다. 현재 해당:

| 마이그레이션 | 이관 명령 |
| --- | --- |
| `20260818_lead_magnets.sql` | `node --env-file=.env.local scripts/import-lead-magnets.mjs` |

`20260818_rls_blog_posts_patch_notes.sql`은 **살아 있는 테이블의 RLS를 켠다**. 적용 전 확인:
저장소 안의 `blog_posts`·`patch_notes` 접근은 전부 service role(`createSupabaseAdminClient`)이라
영향이 없다. 다만 저장소 밖에서 anon 키로 이 두 테이블을 읽는 외부 소비자(내부 대시보드·시트
연동 등)가 있다면 그쪽이 먼저 끊긴다 — 적용 전에 그런 소비자가 없는지 확인한다.

## 3. 재확인

```bash
npm run check:db --  --strict
```

`[check:db] DB가 repo 마이그레이션까지 최신입니다.`가 나오면 끝이다.

## 배포 순서 규칙

### Vertex 공개 문서 검색

[20261110091724_vertex_docs_rag.sql](../../supabase/migrations/20261110091724_vertex_docs_rag.sql)은
기존 `docs_ai_chunks.embedding`과 별개로 Vertex 1536차원 벡터 표·HNSW 인덱스·검색 RPC를 만든다.
기존 `npm run check:alpha-db`는 기존 챗봇 계약만 확인하므로 통과해도 Vertex 마이그레이션,
백필, 크레딧 또는 Vertex 검색 준비가 확인된 것은 아니다.

운영 전환 순서는 다음과 같다.

1. 마이그레이션·권한을 검토하고 테스트 DB에서 실제 pgvector/HNSW, 공개 범위·내부 차단,
   데이터 변경 시 기존 벡터 제외와 중복 실행 방지를 검증한다. 아직 운영 적용 여부는 이 문서에서 단정하지 않는다.
2. 운영 DB 대상과 백업·되돌리기 방법을 확인하고 마이그레이션을 수동 적용한다. 기존 벡터는 삭제·덮어쓰지 않는다.
3. `node --env-file=.env.local scripts/check-vertex-rag.mjs`로 전용 읽기 점검을 실행한다.
   서버 전용 Supabase 키가 필요하며 설정값·문서 본문을 출력하지 않는다. 마이그레이션 누락,
   접근권한·인덱스 오류, 대상 0건, 미백필·오래된 벡터가 있으면 실패한다. 이 점검은 실제
   Vertex 인증·과금·검색 품질·배포 상태를 증명하지 않는다.
4. 공개·unlisted이면서 게시되고 검색 허용된 문서 중 내부 전용 청크·범주가 아닌 것만 백필한다.
   임베딩 리전은 런타임과 같은 `VERTEX_EMBEDDING_LOCATION`을 사용한다. 기본 모드는 외부 호출·DB
   접근이 없는 `node scripts/backfill-vertex-docs.mjs --limit 1`이다. 실제 백필은 원본 내용을
   Google에 보내고 유료 호출 및 DB 쓰기를 수행하므로 대상 프로젝트의 청구 계정과 예상 비용을 확인한 뒤
   `node --env-file=.env.local scripts/backfill-vertex-docs.mjs --execute --send-public-document-content --limit 50`을
   명시적으로 실행한다. 호출당 최대 50건이며 재실행은 미완료·내용이 바뀐 항목만 채운다.
   실패하면 기존 값은 남고 10분 lease 만료 후 재시도할 수 있다. 내부 문서는 백필하지 않는다.
5. 전용 점검을 다시 실행해 전체 대상과 최신 벡터 수가 같음을 확인하고, 대표 공개 질문으로 검색
   품질·응답 시간·권한을 확인한다. Google 청구 보고서에서 실제 사용량·비용과 크레딧 적용을
   모니터링하되, 청구 데이터와 잔액 반영이 늦을 수 있으므로 반영 완료를 전환 선행 조건으로 두지 않는다. 새로운 문서가
   추가되거나 바뀌면 다시 백필·확인해야 한다. 제한된 HNSW 검색은 필터 조건에 따라 결과가
   부족할 수 있으므로 품질 확인이 필요하다.
6. 필요한 Vercel 인증 및 프로젝트 설정을 확인한 뒤에만 `CHATBOT_DOCS_EMBEDDING_PROVIDER=vertex`를
   운영에 설정하고 배포한다. 선택 전 기본값은 기존 Gemini 임베딩이며, Vertex 선택 시 새 벡터
   공간만 사용하고 오류 시 키워드 검색으로 내려간다. 내부 문서는 Vertex 벡터가 아닌 키워드 검색이다.

되돌릴 때는 `CHATBOT_DOCS_EMBEDDING_PROVIDER=disabled`를 설정하고 배포해 벡터 임베딩 호출 없이
키워드 검색을 사용한다. 기존 벡터 공간이 그대로 남아 있어도 기본 Gemini 공급자로 되돌리면 별도 Gemini Developer API 호출과 과금이
재개되므로 사용자의 과금 제한을 확인하기 전에는 선택하지 않는다. 새 표 삭제는 롤백에 필요하지
않으며 별도 검토 없이 삭제하지 않는다. 배포 후에는 실제 검색 경로와 청구를 다시 확인한다.

### Vertex 관리자 심층 텍스트 생성

[대화별 lease](../../supabase/migrations/20261110093314_internal_cs_deep_generation_lease.sql)와
[메시지 원자 저장](../../supabase/migrations/20261110095144_internal_cs_deep_atomic_messages.sql)은
기존 내부 CS 대화 테이블에 의존한다. 두 파일은 순서대로 적용해야 하며 Vertex 문서 임베딩과는 별개다.
적용 여부는 운영 대상과 백업을 확인한 뒤 각각 점검한다. 이 두 파일의 테이블 생성은 재실행 안전하지
않으므로 적용 여부를 확인하지 않고 다시 실행하지 않는다. 기존 `check:alpha-db`는 이 계약을 확인하지 않는다.

기능 스위치 `INTERNAL_CS_VERTEX_DEEP_ENABLED`는 기본적으로 비어 있다. 관리자 심층 텍스트를
활성화하려면 두 migration 적용 및 service role 전용 권한, Vertex 인증, 모델 접근과 합성 데이터로
관리자 전체 흐름을 확인한 뒤 `INTERNAL_CS_GENERATION_PROVIDER=vertex`,
`INTERNAL_CS_VERTEX_DEEP_MODEL=gemini-4-argon`, `INTERNAL_CS_VERTEX_DEEP_ENABLED=1`을 설정한다.
심층 요청은 텍스트 전용이며 첨부가 있는 대화는 생성 전 거절한다. 첨부의 기존 fast 분석과 Webhook은
별도 경로다. Vertex 설정만으로 기존 Gemini 임베딩 호출이나 과금이 사라지지는 않는다.
심층 요청은 유료 검색 전에 lease를 먼저 확인하며 문서는 키워드로 검색하고 과거 상담 벡터 검색은
건너뛴다. 이 제한은 심층 요청에만 적용한다. 일반 fast 검색은 기존 공급자와 설정을 그대로 따른다.

모델 호출은 40초·출력 및 추론 합계 4096 토큰으로 제한한다. 생성 API의 작업 예산은 80초,
함수 상한은 90초, 대화별 lease는 120초다. 요청 ID를 같은 탭의 세션에 보존하며 24시간 재전송을
차단하지만 다른 탭이나 세션 삭제 뒤의 동일 요청을 자동으로 식별하지는 못한다. lease나 원자 저장
RPC가 없거나 오류이면 생성 전에 실패하며, DB 응답이 유실된 경우 실제 저장 여부를 확인한 뒤 재시도한다.
기본 초안으로 강등된 경우 관리자 화면에서 AI 생성 실패를 알린다.
심층 요청에서 기본 초안으로 강등된 경우 기한 밖 비동기 쓰기를 피하기 위해 문서 보강 큐 자동 등록은
건너뛰며, 저장된 메시지의 origin·fallback 메타데이터와 관리자 안내로 확인한다.

문제가 생기면 먼저 `INTERNAL_CS_VERTEX_DEEP_ENABLED`를 끄고 새 설정이 실행 환경에 반영되는지
확인한다. 진행 중 요청과 lease가 끝날 때까지 기다린다. 테이블 삭제는 기능 롤백에 필요하지 않고,
삭제하면 요청 재전송 기록도 사라지므로 별도 검토 없이 삭제하지 않는다. DB 트랜잭션의 마지막 기한
검사와 commit 사이에는 극히 짧은 지연이 가능하므로 HTTP 취소만으로 이미 전송된 쓰기의 완료 시각을
절대적으로 보장하지 않는다.

### 견적 팀 템플릿

[20261021_quote_team_templates.sql](../../supabase/migrations/20261021_quote_team_templates.sql)은
팀 견적 템플릿의 품목·기본 조건·소유자·공유 범위를 저장한다. 운영 적용 여부는
`npm run check:db`의 `quote_team_templates` 프로브로 확인한다. 미적용이면 기본 견적 작성은
유지하고 팀 템플릿 조회는 적용 안내를 표시하며, 저장·수정·보관은 503으로 응답한다.
테이블은 RLS를 활성화하고 정책을 두지 않아 서버의 관리자 인증을 거친 service role API에서만 접근한다.

### 매출 장부 → REV 시트 쓰기 감사 기록

[20261023_branch_rev_sheet_writes.sql](../../supabase/migrations/20261023_branch_rev_sheet_writes.sql)은
`branch_sales_ledger_sheet_writes`를 만든다. 장부 반영이 '2. REV' 주차 칸에 쓰려 할 때마다 초안 하나에 한 행씩 남는다
([ADR-011](../adr/ADR-011-rev-sheet-writeback-from-ledger.md)).

- 기존 표·RPC(`branch_sales_ledger_drafts`·`entries`·`apply_branch_sales_ledger_draft`)는 바꾸지 않는다.
- 시트 쓰기 반영 전용 RPC `apply_branch_sales_ledger_draft_if_unchanged`를 더한다. 초안을 잠그고 updated_at 이 시트 쓰기를 계획할 때와
  같을 때만 기존 apply RPC 를 부른다(service_role 전용). 스위치를 켠 채 이 함수가 없으면 시트에 쓴 뒤 장부 기록이 실패한다.
- RLS는 켜고 정책은 두지 않는다(service role 전용).
- 트리거가 DELETE·TRUNCATE를 막는다. UPDATE는 상태 칸(status·code·written_at·entry_id·error·updated_at)만 허용한다.
- 미적용이어도 시트 쓰기 스위치(`BRANCH_REV_SHEET_WRITE_ENABLED`, Production 전용)가 꺼져 있으면 영향이 없다.
  켜져 있으면 감사 행을 못 남겨 시트 쓰기가 전부 500으로 막힌다. 장부·시트는 그대로다.
- **스위치를 켜기 전에** 적용한다. 확인은 `npm run check:db -- --strict`의 `branch_sales_ledger_sheet_writes` 프로브와
  `apply_branch_sales_ledger_draft_if_unchanged()` 프로브다.
  warning 등급이라 `--strict` 없이는 미적용이어도 exit 0이다.
- 켜는 전체 순서는 [REV 시트 쓰기 런북](rev-sheet-writeback-runbook.md) §1을 따른다.
- 서울 프로젝트 적용 확인(2026-10-30): `check:db` 의 두 프로브 모두 ✓. 스위치는 여전히 꺼져 있다.

### 총판 정산

[20261023_distributor_settlements.sql](../../supabase/migrations/20261023_distributor_settlements.sql)은
견적별 총판 정산(총판용 견적서 금액·발행 스냅샷·미수 상태), 총판 입금 기록, 원가 템플릿을 저장한다.
운영 적용 여부는 `npm run check:db`의 `distributor_settlements`·`distributor_settlement_payments`·
`distributor_price_templates` 프로브로 확인한다. 미적용이면 고객 견적 작성·공유·동의는 그대로 동작하고,
견적 상세의 총판 정산 영역과 총판 미수금 탭은 적용 안내를 표시하며 쓰기는 503으로 응답한다.
세 표 모두 RLS를 활성화하고 정책을 두지 않는다.

### 공통 적용 기준

**마이그레이션을 먼저 적용하고 코드를 배포한다.** 다만 순서가 뒤집혀도 공개 표면이 죽지 않도록
아래를 지킨다 — 순서 사고는 반드시 일어난다는 전제로 코드를 쓴다.

- **읽기 경로는 강등한다.** 새 테이블을 읽는 공개 화면은 테이블 부재·행 0에서 기존 원본(번들 JSON 등)으로
  내려간다. Vercel의 read-only 파일시스템이 막는 것은 **쓰기**뿐이고 번들 JSON **읽기**는 안전하다.
  기준 구현: [lib/repositories/lead-magnets.ts](../../lib/repositories/lead-magnets.ts)의
  `readAllFromSupabase()` — 부재/빈 테이블은 `null`을 돌려주고 호출부가 JSON으로 강등하며,
  그 외 오류는 삼키지 않고 던진다. 강등은 무음이 아니라 `console.warn`으로 남긴다.
- **쓰기 경로는 강등하지 않는다.** JSON에 써도 운영에서는 유실되므로 "마이그레이션 미적용"을
  그대로 알린다(같은 파일의 `MISSING_TABLE_MESSAGE`).
- **새 컬럼 기록은 코어 경로와 분리한다.** 미적용 환경에서 주 기능이 죽지 않도록 별도
  `try/catch`로 best-effort 기록한다. 기준 구현:
  [app/api/admin/email/send/route.ts](../../app/api/admin/email/send/route.ts)의 부분 실패 기록.
  두 번째 기준: [lib/repositories/branch-sync.ts](../../lib/repositories/branch-sync.ts)의 `startSyncRun` —
  `runtime` 컬럼이 없으면(42703·PGRST204) 컬럼 없이 다시 기록하고 `console.warn`을 남긴다
  (`20261028_branch_sync_runs_runtime.sql`).

## 2026-08-18 스키마 드리프트 감사 결과

마이그레이션 149개 테이블 / 51개 함수 vs 코드의 `.from()` 145개 · `.rpc()` 19개를 전수 대조했다.

**깨끗한 것** — 고아 테이블 0건, 고아 RPC 0건, 확정 고아 컬럼 0건. `email_campaigns` 류의
"프로덕션에만 있는 테이블"은 더 없다. `ALTER TABLE`만 있고 `CREATE TABLE`이 없는 테이블도 0건이다.

**조치한 것**

| 발견 | 조치 |
| --- | --- |
| `blog_posts` RLS 꺼짐 — DRAFT·휴지통 글이 anon 키로 읽히고 쓰기까지 열림 | [20260818_rls_blog_posts_patch_notes.sql](../../supabase/migrations/20260818_rls_blog_posts_patch_notes.sql) — 유예 사유(어드민이 anon 키 사용)가 해소돼 원 계획대로 RLS + 공개 SELECT 정책 |
| `patch_notes` RLS·정책·revoke 전부 없음 | 같은 마이그레이션에서 deny-all |
| `hw_sales`·`hw_sale_items` 타입만 존재(테이블 없음) | `lib/supabase/database.types.ts`에서 제거 — 타입 검사를 통과하고 런타임 42P01로 죽는 함정 |

**남은 것(이번에 손대지 않음)**

- **초기 마이그레이션 5종의 멱등성 위반** — `20260402_partner_portal.sql`(가장 심각),
  `20260427_branch_dashboard.sql`, `20260403_install_schedules.sql`,
  `20260404_partner_portal_v2_domain.sql`, `20260414_quote_approval_gate.sql` 등에서
  `CREATE TABLE`·`CREATE TYPE`·`CREATE POLICY`·`ADD CONSTRAINT`가 무가드다.
  이미 적용된 프로덕션에는 영향이 없고 **새 환경 재현만 불가능**하다. 손대려면 SQL을 실제
  DB에 돌려 검증할 수 있는 환경이 필요하다 — 검증 없이 일괄 편집하지 않는다.
- **`product_catalog_items`** — 코드·SQL 함수 어디에서도 쓰이지 않는 데드 테이블
  (`20260404_partner_portal_v2_domain.sql`). 드롭은 되돌릴 수 없으므로 소유자 확인 후 결정한다.

## 운영 DB는 서울 프로젝트다 (2026-09-14 이관)

적용 대상은 **서울(ap-northeast-2) 프로젝트**다. 이관 전 싱가포르 프로젝트는 쓰기 차단 상태로 보존만 한다 —
거기에 적용해도 운영에 반영되지 않는다. 근거·검증: [Supabase 한국 리전 이관 결과](./supabase-korea-migration-status.md).

- 2026-09-14 이전에 운영에 적용돼 있던 것은 DB 복제로 서울에 그대로 넘어갔다. 다시 적용할 필요가 없다.
- 그 뒤에 만들어졌거나 "미적용"으로 남아 있던 파일은 서울 프로젝트에 직접 적용한다. 무엇이 남았는지는
  문서가 아니라 `npm run check:db`(서울 키가 든 env로 실행)가 정본이다.
- 로컬 `.env.local`이 이관 전 값이면 `check:db`가 `fetch failed`로 죽는다 — 스키마 문제가 아니다.

### 2026-09-21 통합 시점에 서울 프로젝트 적용이 필요한 파일

> **2026-09-21 적용 완료.** 아래 8개와 `20260902_compass_leads_v_phone_key_column.sql`(Compass 생성식이 뷰의 옛 식과
> 글자 그대로 같고 916행 값 차이 0인 것을 확인한 뒤)을 서울 프로젝트에 파일명 순서로 적용했다. 백필(`20260921_lead_source_intake_split`)은
> 운영 배포 직후 실행했다(대상 0행). 적용 경로는 Supabase Management API `database/query`(파일 내용 그대로 + 앞에
> `set lock_timeout = '5s'`)이고, 파일마다 읽기 전용 조회로 결과를 확인했다 — 요약:
> RPC 오버로드 1개·service_role 전용 / 광고 테이블 2개 RLS deny-all / `campaign_links` CHECK 6종·기존 18행 검증 /
> `norm_phone_key` 자기검증 통과·인덱스 3·새 뷰 6·**브리지 뷰 13개 service_role 쓰기 권한 0**(적용 전 보강, 아래) /
> `leads.naver_ad`·`leads.phone_key`(= `norm_phone_key(phone)`, 392행 재계산 대조 불일치 0) / `checkout_requests.role·academy_size`.
> 적용 전에 파일별 안전성 검토와 반박 검증(에이전트 18개)을 거쳤고, 브리지는 그 지적(service_role 이 자동 갱신 뷰를 통해
> Compass `crm` 테이블에 RLS 없이 쓸 수 있음 — 운영 실측으로 확인)을 반영해 보강한 판으로 적용했다.

아래는 같은 시기에 갈라져 있던 브랜치들을 한 줄기로 합치면서 들어온 마이그레이션이다. **파일명 순서대로**,
**코드 배포 전에** 적용한다. "배포 전 필수"는 미적용 상태로 코드가 먼저 나가면 화면이나 저장이 깨지는 것이다.

| 파일 | 하는 일 | 미적용 시 | 확인 |
| --- | --- | --- | --- |
| `20260828_channel_match_rpc_single_overload.sql` | 상담 근거 RPC의 vector/text 동명 오버로드를 text 하나로 단일화 | 내부 CS 코파일럿의 "과거 상담 사례" 근거가 계속 빈 배열(2026-07-16부터 무음 실패) | `npm run check:alpha-db` |
| `20260914_ad_channel_daily.sql` | `google_ads_daily`·`naver_ads_daily` 스냅샷 테이블 | Google·네이버 크론이 쓸 곳이 없다 | `check:db` |
| `20260914_campaign_links_ad_channels.sql` | `campaign_links.ref_type`에 google/naver 캠페인 추가 | 채널 캠페인 링크 저장이 CHECK 위반 | `check:db` |
| `20260914_leads_naver_attribution.sql` | `leads.naver_ad`(jsonb) | 저장·조회 모두 없는 컬럼만 빼고 계속 동작한다(선택 컬럼 폴백 — 조회 쪽은 2026-09-21에 추가, 그 전에는 마케팅 허브 리드 집계가 42703으로 실패했다). 다만 **미적용 기간의 네이버 유입 귀속은 저장되지 않아 소급 복구할 수 없다** — 네이버 광고를 켜기 전에 적용한다 | `check:db` |
| `20260914_compass_integration_bridge.sql` | `norm_phone_key()` + Compass 링크/연락/역브리지 뷰 | 적용 순서·재실행 조건은 [Compass 연동 2차](./compass-integration-2026-09-14.md) | `check:db`(warning) |
| `20260914_leads_phone_key.sql` | `leads.phone_key` 생성 컬럼(= `norm_phone_key(phone)`) + 인덱스 | 재유입 병합이 원문·숫자만 비교 폴백으로 돌아 서식이 다른 같은 번호를 놓친다. **위 bridge 파일 뒤에** 적용(함수가 없으면 가드가 멈춘다) | `check:db`(warning) |
| `20260921_checkout_requests_lead_qualifiers.sql` | `checkout_requests.role`·`academy_size` | **배포 전 필수** — 어드민 접수 큐 조회가 두 컬럼을 select해 42703으로 실패한다. 공개 도입 신청 insert는 2026-09-22부터 두 컬럼이 없으면 빼고 다시 저장한다([lib/checkout-requests.ts](../../lib/checkout-requests.ts)). 그 전 코드는 신청이 500으로 실패했다 | `check:db` |
| `20260921_lead_source_intake_split.sql` | 과거 리드의 `source`를 `showroom_booking`·`checkout_request`로 백필(멱등) | 과거 쇼룸·도입 신청 리드가 계속 `contact_page`로 집계된다 | `schema-contract.ts` 주석의 조회 |

하드웨어 계열은 아래 "하드웨어 마이그레이션" 절의 문서가 정본이다.

**프로브가 없던 최근 파일(2026-09-21 보강).** 아래 셋은 스키마를 바꾸는데 `schema-contract.ts`에 프로브가 없었다.
지금은 이렇게 확인한다. 2026-09-21 서울 프로젝트에서 `check:db --strict` 통과(두 프로브 ok), 제약 정의의 'daily'와 overview 함수가 3인자 한 줄뿐인 것도 SQL로 확인했다.

| 파일 | 확인 | 한계 |
| --- | --- | --- |
| `20260907_site_settings_webhook_toggles_and_schedule.sql` | `check:db` 테이블 프로브(`site_settings.webhook_enabled_json`·`notification_schedule_json`). 미적용이면 사이트 설정 저장이 어느 탭에서든 실패한다 | 같은 파일의 백필 UPDATE(wecom_ops 스위치 이관·`'disabled'` 정리)는 컬럼 프로브로 구분되지 않는다 |
| `20260910_admin_crm_overview_stale_first.sql` | `check:db` 카탈로그 프로브(`admin_crm_business_overview(integer, boolean, integer)`, service_role 전용). 호출하지 않고 `pg_proc`·권한만 본다 — `SUPABASE_ACCESS_TOKEN` 필요 | 옛 2인자 오버로드가 되살아났는지는 보지 않는다(`20260613_admin_crm_overview_snapshot.sql`을 재실행하면 생긴다). `schema-contract.ts` 주석의 `pg_proc` 조회로 확인한다 |
| `20260907_lead_digest_runs_daily_type.sql` | 프로브 없음 — `report_type` CHECK에 `'daily'`를 더하는 변경뿐이라 REST로 볼 수 없다. `schema-contract.ts` 주석의 제약 조회로 정의에 `'daily'`가 있는지 본다 | 미적용이면 아침 카드 실행 선점 insert가 23514로 실패해 카드가 나가지 않는다 |

`20260921_lead_source_intake_split.sql`은 데이터 백필이라 프로브로 확인할 수 없다(위 표의 조회로 확인).

### 2026-09-25 세그먼트 허브(C안 ②) — 서울 프로젝트 미적용

| 파일 | 하는 일 | 미적용 시 | 확인 |
| --- | --- | --- | --- |
| `20260925_crm_saved_segments.sql` | `crm_saved_segments`(조건·팀/내 것·자동 태그 설정, 활성 자동 라벨 부분 유니크, RLS 활성·정책 없음 = service_role 전용 deny-all, 예전 'Admins manage' 정책은 DROP) + `crm_saved_segment_daily`(일별 건수·자동 태그 실행 기록, RLS deny-all) + `crm_customer_tags (created_by, id)` 일반 인덱스(예전 `LIKE 'auto:%'` 부분 인덱스 `crm_customer_tags_auto_created_by_idx` 는 DROP IF EXISTS) | **배포 전 권장 — 미적용이어도 허브만 강등한다.** 목록 GET 은 200 `available:false`(적용 안내), 저장·수정·보관·적용 실행은 503, 매일 자동 태그(디스패처 UTC 슬롯 21 = KST 06시)는 `skipped(not_ready)`. 통합 목록·조건 칩·CSV 는 영향 없다 | `check:db`(테이블 프로브 2개) |

자동 태그를 처음 켜기 전에는 드라이런으로 대상을 먼저 본다(쓰기 0): 허브 자동 태그 패널의 미리보기
(`POST /api/admin/crm/segments/[id]/run` `{dryRun:true}`) 또는 `GET /api/cron/dispatch/21?dryRun=true`(Bearer
`CRON_SECRET`)의 `segmentsPreview`. NEO 동기화가 오래됐으면 NEO 조건 세그먼트는 `skipped_neo_stale` 로 멈추는 것이
의도된 동작이다.

### 2026-10-22 하드웨어·오더·매출 연결 S1·S2·S3 — 서울 프로젝트 적용 완료(2026-10-28)

[연결 로직](./hardware-order-revenue-link-plan-2026-10-22.md) 1~3단계. 앞의 둘은 스키마를 늘리지 않아 `check:db` 프로브로는 확인할 수 없다. 아래 조회로 확인한다(읽기 전용). 세 번째(`sales_orders`)는 `check:db` 테이블 프로브가 있다(미적용이면 경고).

| 파일 | 하는 일 | 미적용 시 | 확인 |
| --- | --- | --- | --- |
| `20261022_hw_rev_matches_exclude_planned.sql` | 출고↔REV 대사 뷰 `v_hardware_rev_matches`가 배송 예정·예약·대기를 실출고에서 뺀다(`CREATE OR REPLACE`, 열 구성 같음) | 날짜가 있는 배송 예정이 실출고로 잡혀 대사에 "출고 있음"으로 나온다. 다른 화면 영향 없음 | `select pg_get_viewdef('public.v_hardware_rev_matches'::regclass) ilike '%예정%';` → `true` |
| `20261022_crm_lead_auto_confirm.sql` | `crm_source_priorities`의 `lead` 자동 확정을 켠다(임계값 0.92·0.15 그대로) | 매시간 리드 자동 연결(`/api/cron/link-hourly`)이 후보만 만들고 확정은 하지 않는다 — 매칭함에서 사람이 확정 | `select auto_confirm_enabled from public.crm_source_priorities where source_system = 'lead';` → `true` |
| `20261022_sales_orders.sql` | 오더 테이블 `sales_orders`(견적 승인 → 하드웨어 승인 → 오더번호·배송 예정)와 원장 `raw->>'order_no'` 인덱스를 만든다. RLS deny-all(service_role 만). 전부 `IF NOT EXISTS`라 재실행 무해 | 견적 승인은 그대로 되지만 오더가 만들어지지 않는다. 하드웨어 탭의 '하드웨어 승인 대기'는 "미적용" 안내로 내려가고, 승인·반려 API는 503 | `npm run check:db`의 `sales_orders` 프로브, 또는 `select to_regclass('public.sales_orders') is not null;` → `true` |

### 2026-10-28 하드웨어 재고관리 프로세스 — 서울 프로젝트 적용 완료(2026-10-28)

[프로세스 정의서 차이](./hardware-inventory-process-gap-2026-10-28.md) §5 의 2단계(스키마) + 확정 v4.

| 파일 | 하는 일 | 미적용 시 | 확인 |
| --- | --- | --- | --- |
| `20261028_hardware_inventory_process.sql` | `hardware_movements` 에 출고 유형·무상 여부·회수 원 출고·CRM 고객·담당/작성 계정·반납 예정일 칸, `hardware_items` 에 물류번호 관리 여부·보고 묶음·정렬 칸을 더하고 정의서 품목 18개를 시드(없는 이름만)한다. 배송 예정 확정 `confirm_hardware_planned_movement_v4`(v3 호출 + 새 칸 복사 + 상태 `설치 완료`). 전부 멱등 | 대시보드는 새 칸 없이 읽는다(폴백). 출고 유형·회수 연결·물류번호 직접 선택 저장이 실패하고, 확정은 v3 로 떨어져 확정 행에 유형·고객·담당이 빠진다 | `npm run check:db` 의 `hardware_movements`·`hardware_items` 프로브, 또는 `select to_regprocedure('public.confirm_hardware_planned_movement_v4(uuid,text,date,int,jsonb,uuid,text)') is not null;` → `true` |

2026-10-28 적용 기록: 위 두 절의 네 파일(10-22 셋 + 10-28)을 서울 프로젝트에 파일명 순서로 적용했다(Management API query). 적용 전 확인: 품목 18개 이름이 모두 이미 있어 10-28 시드는 새 품목을 만들지 않고 묶음·물류번호 관리 표시만 붙였다. 적용 후 확인: 대사 뷰 `예정` 포함 `true`, `lead` 자동 확정 `true`, `sales_orders` 있음(RLS 켜짐), 확정 v4 있음(anon 실행 권한 없음), 묶음이 붙은 품목 18 · 수량만 관리 9. `check:db` 에 남은 경고는 `compass_meta_submissions_v`(Compass 브리지 뷰, 이 작업과 무관)뿐이다.
### 2026-10-28 블로그 글 내용 변경 시각 — 서울 프로젝트 적용 완료(2026-10-30)

| 파일 | 하는 일 | 미적용 시 | 확인 |
| --- | --- | --- | --- |
| `20261028_blog_posts_content_updated_at.sql` | `blog_posts.content_updated_at`(timestamptz, 기존 행은 `coalesce(updated_at, published_at, created_at)`로 백필, 이후 기본값 `now()`) + BEFORE UPDATE 트리거 `blog_posts_content_updated_at` — 제목·슬러그·요약·본문·카테고리·대표 이미지·SEO·"이 글에서 다루는 것"이 실제로 바뀐 UPDATE 에서만 갱신한다. 기존 `blog_posts_updated_at` 트리거(내부용 `updated_at`)는 그대로 둔다 | **배포 전후 무관 — 화면·저장은 정상.** 사이트맵·RSS 조회는 컬럼 없음(42703)을 감지해 `updated_at` 으로 폴백하고(`console.warn`), 상세는 `select *` 라 값이 비면 `updated_at` 을 쓴다. 그동안은 지금처럼 대표 글·공개 토글만 해도 사이트맵 lastmod·JSON-LD dateModified·RSS lastBuildDate 가 바뀐다. 적용 후에는 내용 변경 때만 바뀐다 | `check:db`(warning, 컬럼 프로브). 트리거는 파일 머리 주석의 `pg_trigger` 조회 |

### 2026-10-28 시트 동기화 실행 기록 출처(`branch_sync_runs.runtime`) — 서울 프로젝트 적용 완료(2026-10-30)

2026-10-28 읽기 전용 감사(10/15~10/19 운영 크론과 운영 밖 수동 런이 활성 REV 임포트를 번갈아 덮은 진동)의 후속.
쓰기 가드는 코드([lib/branch/sync/write-guard.ts](../../lib/branch/sync/write-guard.ts) — 운영 아니면 건너뜀,
`BRANCH_SYNC_ALLOW_NONPROD_WRITE=1`로만 예외)이고, 어느 환경·배포가 썼는지 남기는 쪽이 이 컬럼이다.

| 파일 | 하는 일 | 미적용 시 | 확인 |
| --- | --- | --- | --- |
| `20261028_branch_sync_runs_runtime.sql` | `branch_sync_runs`에 `runtime jsonb`(`env`·`deploymentId`·`sha`·`region`·`allowedBy`)를 더한다. 컬럼만 추가(NULL 허용), 멱등 | 동기화는 그대로 돈다 — `startSyncRun`이 42703/PGRST204를 보고 컬럼 없이 다시 기록하고 `console.warn`을 남긴다. 어느 환경·배포가 쓴 런인지는 남지 않는다 | `npm run check:db`의 `branch_sync_runs` 프로브, 또는 `select count(*) from information_schema.columns where table_name = 'branch_sync_runs' and column_name = 'runtime';` → `1` |

코드보다 먼저 적용해도, 나중에 적용해도 된다(폴백이 있다). 운영 배포 전에 적용하면 첫 운영 런부터 출처가 남는다.
같은 작업의 `sales_ledger_import_runs` 쪽은 스키마 변경 없이 기존 컬럼·JSON을 쓴다 — `parser_version`에 캡처 버전
`rev-native:v2`, `metadata.runtime`에 같은 출처. 활성 포인터 전환(`activateRevImportRun`)은 활성 run의
`parser_version`이 후보보다 높으면 덮지 않는다(라벨 이전 run은 전부 기본값 `sales-ledger-import-v1` = 가장 낮음).

### 2026-10-23 총판 정산 — 서울 프로젝트 적용 완료(2026-10-30)

[배포 순서 규칙 › 총판 정산](#총판-정산) 절의 마이그레이션이다. 2026-10-22·10-28 파일과 서로 참조하지 않아
(`quote_documents`·`quote_document_versions`·`deals`만 참조) 10-28 파일 뒤에 적용해도 된다. 전부 멱등(`IF NOT EXISTS`·`DROP ... IF EXISTS`)이라 재실행 무해.

| 파일 | 하는 일 | 미적용 시 | 확인 |
| --- | --- | --- | --- |
| `20261023_distributor_settlements.sql` | 원가 템플릿 `distributor_price_templates`, 견적별 총판 정산 `distributor_settlements`(C/H 방식·발행 스냅샷·공유 토큰·미수 상태), 입금 기록 `distributor_settlement_payments`. 세 표 모두 RLS deny-all | 고객 견적 작성·공유·동의와 오더 생성은 그대로 된다. 고객 동의 시 총판 견적서 자동 발행은 조용히 건너뛰고, 견적 상세의 총판 정산 영역·총판 미수금 탭은 적용 안내, 쓰기는 503 | `npm run check:db`의 `distributor_settlements`·`distributor_settlement_payments`·`distributor_price_templates` 프로브(warning) |

2026-10-30 적용 기록: `20261028_branch_sync_runs_runtime.sql` → `20261023_distributor_settlements.sql` → `20261028_blog_posts_content_updated_at.sql` 순서로 서울 프로젝트에 적용했다(Management API query, 모두 HTTP 201). 블로그 파일은 운영 배포 직전에 적용했다 — 백필 UPDATE 가 기존 `blog_posts_updated_at` 트리거로 모든 글의 `updated_at` 을 적용 시각으로 미는데, 옛 코드는 사이트맵·RSS 에 `updated_at` 을 쓰기 때문이다(새 코드는 `content_updated_at`). 적용 후 확인: 총판 세 표 RLS 켜짐·정책 0(service_role 전용), `branch_sync_runs.runtime` 있음, `blog_posts.content_updated_at` 있음·트리거 두 개(`blog_posts_content_updated_at`·`blog_posts_updated_at`)·NULL 0/50. `20261023_branch_rev_sheet_writes.sql` 은 이미 적용돼 있었다. `check:db` 에 남은 경고는 `compass_meta_submissions_v`(Compass 쪽 표가 먼저 있어야 하는 브리지 뷰)뿐이다.

### 2026-11-02 GA4 리드 품질 신호 — 서울 프로젝트 미적용

[검색·분석 콘솔 런북](./seo-analytics-console-runbook-2026-10-28.md) §5-6. **코드 배포 전에 적용한다.**

| 파일 | 하는 일 | 미적용 시 | 확인 |
| --- | --- | --- | --- |
| `20261102_leads_ga_quality_signals.sql` | `leads` 에 `ga_client_id`·`ga_session_id`(text)·`ga_ad_consent`(boolean)·`ga_qualify_sent_at`·`ga_close_sent_at`(timestamptz)를 더한다. 전부 NULL 허용 추가 컬럼, 백필 없음, 멱등(`IF NOT EXISTS`) | 리드 저장은 그대로 된다(GA 세 컬럼을 덜고 다시 저장 — utm·gclid 는 지킨다). 다만 GA client_id 가 안 남아 그 기간 리드는 품질 신호를 영영 못 보내고, `GA4_*` 변수를 넣으면 선점 UPDATE 가 실패해 신호가 하나도 안 나간다 | `npm run check:db` 의 `leads` GA4 리드 품질 신호 프로브(blocker), 또는 `select count(*) from information_schema.columns where table_name = 'leads' and column_name like 'ga\_%';` → `5` |

### 2026-11-04 메타 리드 단계 신호 — 서울 프로젝트 적용 완료(2026-11-27)

[메타 리드 단계 신호](./meta-crm-stage-signal-2026-11-04.md) §5. 기능이 꺼져 있는 동안은 급하지 않다 — **`META_CRM_SIGNAL_ENABLED` 를 켜기 전에 적용한다.**

| 파일 | 하는 일 | 미적용 시 | 확인 |
| --- | --- | --- | --- |
| `20261104_meta_crm_signal_events.sql` | 예약·발송 원장 `meta_crm_signal_events`(PK 메타 리드 번호+단계, event_time·reserved_at·sent_at, 연락처 없음)를 만든다. RLS deny-all, 멱등(`IF NOT EXISTS`) | 꺼져 있으면 영향 없다. 켜면 크론이 원장을 읽지 못해 아무것도 보내지 않고 500 을 낸다(dryRun 은 빈 원장으로 센다) | `npm run check:db` 의 `meta_crm_signal_events` 프로브(warning), 또는 `select to_regclass('public.meta_crm_signal_events') is not null;` → `true` |

### 2026-11-06 Google Ads 캠페인 유형 · 유튜브 조회수 — 서울 프로젝트 적용 완료(2026-11-06)

[Google Ads 계정 현황](./google-ads-accounts-2026-11-03.md) §5. **코드 배포 전에 적용한다** — 크론 upsert 가 새 칸을 쓴다.

| 파일 | 하는 일 | 미적용 시 | 확인 |
| --- | --- | --- | --- |
| `20261106_google_ads_daily_channel_video.sql` | `google_ads_daily` 에 `channel_type`(text, `campaign.advertising_channel_type` 원문)·`video_views`(bigint, `metrics.video_trueview_views`)를 더한다. NULL 허용 추가 칸, 백필 없음(크론이 trailing 7일을 다시 받는다), 멱등(`IF NOT EXISTS`) | 새 코드가 배포되면 크론 upsert 가 칸을 못 찾아 **매일 실패**한다 — Google 집행이 그날부터 쌓이지 않는다. Compass 광고 탭 「구글」은 유형·조회수 칸을 읽지 못한다 | `npm run check:db` 의 `google_ads_daily` 캠페인 유형·조회수 프로브(blocker), 또는 `select count(*) from information_schema.columns where table_name = 'google_ads_daily' and column_name in ('channel_type','video_views');` → `2` |

- 서울 프로젝트 적용 확인(2026-11-06): Supabase `apply_migration` 이름 `google_ads_daily_channel_video` — 두 칸 생김, 기존 6줄 그대로(두 칸 NULL), RLS 켜짐·정책 0. 운영 중인 옛 크론 코드는 새 칸을 쓰지 않아 그대로 돈다 — 새 코드 배포 뒤 첫 크론부터 지난 7일이 채워진다.

### 2026-11-06 쇼룸 예약 Compass 확정 — 서울 프로젝트 적용(2026-11-08)

[쇼룸 신청 → Compass 컨펌 → 확정 문자](./showroom-compass-confirm-2026-11-06.md) §3. **코드 배포 전에 적용한다** — 확정 크론이 새 칸·뷰 칸을 쓴다.
`crm.lead_demos.at` 은 Compass 가 2026-10-01 에 만든 칸이라 운영에 이미 있다.

| 파일 | 하는 일 | 미적용 시 | 확인 |
| --- | --- | --- | --- |
| `20261106_showroom_booking_compass_confirm.sql` | `showroom_bookings` 에 `requested_visit_date`·`requested_visit_time`·`compass_demo_id`·`confirmation_sent_at`(NULL 허용, 백필 없음) + `compass_demo_id` 부분 유니크 인덱스. `compass_demos_v` 끝에 `at`(회차 시각)을 붙인다(`CREATE OR REPLACE VIEW`, 기존 칸 그대로, service_role SELECT 만). 멱등 | 확정 크론(`lead-contact-sync` 의 `showroomConfirm`)이 매 실행 `failed`(42703)로 건너뛰어 Compass 컨펌이 확정·확정 문자로 이어지지 않는다. 어드민 접수 큐는 새 칸 없이 읽어 그대로 열린다. 어드민 접수 큐에서 확정해도 확정 문자는 보내지 않는다(선점 칸이 없으면 보내지 않는다) | `npm run check:db` 의 `showroom_bookings` 확정 칸·`compass_demos_v` 시각 칸 프로브(warning), 또는 `select count(*) from information_schema.columns where table_name = 'showroom_bookings' and column_name in ('requested_visit_date','requested_visit_time','compass_demo_id','confirmation_sent_at');` → `4` · `select count(*) from information_schema.columns where table_name = 'compass_demos_v' and column_name = 'at';` → `1` |
| `20261125031832_admin_requests.sql` | 홈페이지 관리자 요청, 로그 및 캡처 보관 테이블. RLS와 service role 전용 접근을 적용한다. | 홈페이지 관리자 요청을 조회하거나 등록할 수 없다. | `npm run check:db`의 `admin_requests` 프로브 |
| `20261125062633_admin_requests_reporter_review.sql` | 요청자의 해결 확인과 재확인 기록, 상태 필터 인덱스. 관리자 요청 테이블 생성 뒤 적용한다. | 관리자 요청 목록 및 요청자의 처리 결과 확인에 실패한다. | `npm run check:db`의 요청자 해결 확인 프로브 |
| `20261125083325_admin_requests_retry_receipts.sql` | 접수 내용의 해시와 최근 요청 변경 영수증. 본문이나 답변을 영수증에 중복 저장하지 않는다. | 요청 접수와 상태 변경을 저장하거나 재시도할 수 없다. | `npm run check:db`의 관리자 요청 재시도 영수증 프로브 |

- 서울 프로젝트 적용 확인(2026-11-08, 코드 배포 전): Supabase `apply_migration` 이름 `showroom_booking_compass_confirm`(파일 SHA-256 `e48357c0…` 와 같은 문장). 적용 전 `compass_demos_v` 정의가 20260828 판(11칸)·권한 service_role SELECT 뿐인 것을 확인했다. 적용 후: `showroom_bookings` 확정 칸 4개 생김, `compass_demos_v.at` 생김(회차 138행 그대로 읽힘), 권한 service_role SELECT 만, 부분 유니크 인덱스 `showroom_bookings_compass_demo_uniq` 생김. 기존 예약 1건(requested)은 새 칸 NULL. 스위치 `SHOWROOM_CONFIRM_ENABLED` 는 아직 비어 있다 — 켜는 순서는 [쇼룸 확정 문서](./showroom-compass-confirm-2026-11-06.md) §3.

### 2026-11-09 회수 연결이 시트 가져오기를 막지 않게 — 서울 프로젝트 적용 완료(2026-11-09)

**어드민에서 고객 회수를 처음 저장하기 전에 적용한다.** 10-28 파일이 `return_of_movement_id` 를 `ON DELETE RESTRICT` 로 걸어,
시트 출고를 가리키는 회수가 한 건이라도 생기면 교체 가져오기·스냅샷 복원의 `delete ... where source = 'sheet_import'` 가
23503 으로 실패한다(매시간 자동 가져오기 포함, 회수를 취소해도 안 풀린다).

| 파일 | 하는 일 | 미적용 시 | 확인 |
| --- | --- | --- | --- |
| `20261109_hardware_return_link_survives_sheet_import.sql` | FK 를 `ON DELETE SET NULL` 로 바꾸고, `replace_hardware_sheet_import(jsonb,uuid,uuid)`·`restore_hardware_sheet_import_snapshot(uuid,text)` 가 delete 전에 회수 연결을 원 시트 행 `source_key` 로 잡아 두었다가 다시 넣은 같은 키 행에 되붙인다. 교체 insert 에 `storage_location`(시트 입고 보관처 원문)도 더한다. 함수 본문은 기존과 같고 블록만 추가, 시그니처·권한 그대로, 멱등 | 회수 0건인 동안은 영향 없다. 첫 회수 저장 뒤 시트 가져오기가 전부 실패하고, 재고는 그 시점 원장에 멈춘다. 시트 입고의 보관 장소는 계속 비어 보인다 | `select confdeltype from pg_constraint where conname = 'hardware_movements_return_of_fkey';` → `n` |

2026-11-09 적용 기록: Management API query 로 서울 프로젝트에 적용 — FK `confdeltype` r → n, 교체(3인자)·복원 RPC 에 재연결 블록·`storage_location` 확인, anon 실행 권한 없음.

로컬 Postgres 17 로 검증(2026-11-09): 수정 전 23503 재현, 수정 후 교체 2회·스냅샷 복원 뒤에도 회수가 같은 `source_key` 출고에 붙어 있고, 시트에서 원 줄이 사라지면 실패 없이 연결만 비운다.

### 2026-11-12 챗봇 Claude 라벨 · 사용량 — 서울 프로젝트 적용 완료(2026-11-25)

챗봇 Claude 제공자(`lib/chatbot/claude/`, [평가 기록](../chatbot-claude-eval.md)). 기본값 `CHATBOT_PROVIDER=gemini` 인 동안은 급하지 않다 —
**`CHATBOT_PROVIDER=claude`(또는 `CHATBOT_LABELING_ENABLED=1`)를 켜기 전에 적용한다.**

| 파일 | 하는 일 | 미적용 시 | 확인 |
| --- | --- | --- | --- |
| `20261112_chatbot_claude_labels.sql` | 답변별 라벨 `chatbot_session_labels`(의도·기관·단계·온도·세션 최고 온도, `chat_sessions` CASCADE)·Claude 호출 사용량 `chatbot_llm_usage`(모델·토큰·추정 USD)·합계 함수 `chatbot_llm_usage_sum(timestamptz)`(service_role 만 실행). RLS on + 활성 관리자 SELECT 정책, anon 권한 회수. 멱등(`IF NOT EXISTS`·`CREATE OR REPLACE`) | 라벨링은 조용히 건너뛰고, 일·월 예산은 인스턴스 메모리 합계로만 잰다(서버리스 인스턴스가 여럿이면 상한을 넘겨 쓸 수 있다). Gemini 기본값이면 영향 없다 | `npm run check:db` 의 `chatbot_session_labels`·`chatbot_llm_usage`·`chatbot_llm_usage_sum` 프로브(warning), 또는 `select to_regclass('public.chatbot_session_labels') is not null and to_regclass('public.chatbot_llm_usage') is not null;` → `true` |

2026-11-25 적용 확인: 서울 프로젝트에 기존 `chatbot_claude_labels` 마이그레이션만 적용했다. 두 테이블의 RLS와 anon 차단, 집계 함수의 service_role 실행 권한과 anon·authenticated 실행 거절, service_role의 두 테이블 INSERT 권한을 카탈로그에서 재확인했다. 제공자·라벨링·답 색인 모델 스위치와 기존 행은 변경하지 않았다.

### 2026-11-23 총판 정산 스냅샷 — 서울 프로젝트 적용 완료(2026-11-27, 스냅샷 업로드는 아직)

[총판 정산](../hardware-ops/distributor-settlement.md) §7 의 쿼드러닝 계정 보드. 코드보다 먼저든 나중이든 된다(폴백이 있다).
적용 뒤 스냅샷을 한 번 올린다: `node --env-file=.env.local scripts/upload-partner-settlement-snapshot.mjs <snapshot.json>`(운영 DB에 쓴다).

| 파일 | 하는 일 | 미적용 시 | 확인 |
| --- | --- | --- | --- |
| `20261123_partner_settlement_snapshots.sql` | 총판마다 최신 정산 스냅샷 한 행 `partner_settlement_snapshots`(`partner` PK·`snapshot` jsonb·`generated_at`·`updated_by`·`updated_at` 트리거). RLS deny-all(정책 0, service_role 전용), 멱등 | 총판 미수금 탭 위 보드가 "아직 올라오지 않았다" 한 줄로 바뀌고 Overview 정산 잔액 카드가 그려지지 않는다. 견적별 총판 미수금은 그대로다 | `npm run check:db` 의 `partner_settlement_snapshots` 프로브(warning, 행 0이면 업로드 안내), 또는 `select to_regclass('public.partner_settlement_snapshots') is not null;` → `true` |

### 2026-11-24 총판 견적서 확인 · 발행 후 수정 · 할인 · 문구 — 서울 프로젝트 적용 완료(2026-11-27)

총판이 공유 링크에서 [견적 확인]을 누른 기록과, 발행 뒤 금액 수정 기록([총판 정산](../hardware-ops/distributor-settlement.md) §4-1·§4-2).
코드는 미적용 DB 에서도 돈다 — 확인 버튼과 발행 후 수정만 막힌다. **이 기능을 쓰기 전에 적용한다.**

| 파일 | 하는 일 | 미적용 시 | 확인 |
| --- | --- | --- | --- |
| `20261124_distributor_settlement_confirm_revise.sql` | `distributor_settlements` 에 `distributor_confirmed_at`·`distributor_confirmed_name`(60자 CHECK)·`revised_at`·`discount`(JSONB, mode CHECK)·`document_text`(JSONB) 추가. 멱등(`ADD COLUMN IF NOT EXISTS`·`DROP CONSTRAINT IF EXISTS`) | 정산 조회는 새 칸 없이 다시 읽는다(42703 폴백). 총판 링크에 확인 버튼이 나오지 않고, 발행 후 금액 수정과 할인·제목·기타사항을 넣은 저장은 503 "적용 필요". 발행 전 편집·발행·입금·고객 동의 자동 생성은 그대로 된다 | `npm run check:db` 의 `distributor_settlements`(총판 견적서 확인·발행 후 수정) 프로브(warning), 또는 `select count(*) from information_schema.columns where table_name = 'distributor_settlements' and column_name in ('distributor_confirmed_at','distributor_confirmed_name','revised_at','discount','document_text');` → `5` |
| `20261125031832_admin_requests.sql` | 홈페이지 관리자 요청, 로그 및 캡처 보관 테이블. RLS와 service role 전용 접근을 적용한다. | 홈페이지 관리자 요청을 조회하거나 등록할 수 없다. | `npm run check:db`의 `admin_requests` 프로브 |
| `20261125062633_admin_requests_reporter_review.sql` | 요청자의 해결 확인과 재확인 기록, 상태 필터 인덱스. 관리자 요청 테이블 생성 뒤 적용한다. | 관리자 요청 목록 및 요청자의 처리 결과 확인에 실패한다. | `npm run check:db`의 요청자 해결 확인 프로브 |
| `20261125083325_admin_requests_retry_receipts.sql` | 접수 내용의 해시와 최근 요청 변경 영수증. 본문이나 답변을 영수증에 중복 저장하지 않는다. | 요청 접수와 상태 변경을 저장하거나 재시도할 수 없다. | `npm run check:db`의 관리자 요청 재시도 영수증 프로브 |

### 2026-11-26 한국팀·본사 담당자 표 — 서울 프로젝트 적용 완료(2026-11-27)

[담당자 표 연결](./internal-team-contacts-2026-11-26.md). 2026-11-27 서울 프로젝트에 적용했다(빈 표, RLS 켬, 정책 0, `anon`·`authenticated` 권한 없음 확인). 코드보다 먼저든 나중이든 된다(폴백이 있다).

| 파일 | 하는 일 | 미적용 시 | 확인 |
| --- | --- | --- | --- |
| `20261126_internal_team_contacts.sql` | `internal_team_contacts`(org KR/HQ·업무 영역·역할·1차·대리·연락 방법 종류·준비물·어드민 링크·비고·확인일·확인자·활성·정렬) + 조직·영역별 활성 행 부분 유니크 + `updated_at` 트리거. RLS 켜고 정책 없음, `anon`·`authenticated` 권한 회수(service_role 전용). 전화·이메일 값 칸 없음. 멱등(`IF NOT EXISTS`·`DROP ... IF EXISTS` 뒤 제약 다시 걸기) | 갈매봇·위컴 1:1 의 한국 지사 업무 담당 안내가 지금처럼 역할·계정 권한으로만 답하고, 카드 메모에 "한국 담당자 표가 아직 적용되지 않아 …"가 붙는다. 담당자 표 화면은 적용 안내만, 쓰기·CSV 넣기는 503 | `npm run check:db` 의 `internal_team_contacts` 프로브(warning), 또는 `select to_regclass('public.internal_team_contacts') is not null;` → `true` |

적용 뒤 확인(읽기 전용):

- `select relrowsecurity from pg_class where oid = 'public.internal_team_contacts'::regclass;` → `true`
- `select count(*) from pg_policies where schemaname = 'public' and tablename = 'internal_team_contacts';` → `0`
- `select has_table_privilege('anon', 'public.internal_team_contacts', 'select'), has_table_privilege('authenticated', 'public.internal_team_contacts', 'select');` → `false, false`
- `select indexname from pg_indexes where tablename = 'internal_team_contacts';` 에 `internal_team_contacts_active_area_uniq` 가 있다

롤백(비상용): `supabase/rollbacks/20261126_internal_team_contacts.rollback.sql` — 표와 행이 모두 사라진다. 지우기 전에 파일 머리 주석의 조회로 행을 내려받는다.

### 2026-11-26 REV 엔트리 읽기 색인 · 중복 색인 정리 — 서울 프로젝트 적용 완료(2026-11-27)

[어드민·Compass 점검(2026-11-25)](admin-compass-audit-2026-11-25.md) §3 에서 만든 색인 전용 마이그레이션 두 개다.
둘 다 코드와 순서가 무관하다(미적용이어도 동작은 같고 성능·경고만 다르다). 표·칼럼·정책은 건드리지 않는다.

| 파일 | 하는 일 | 미적용 시 | 확인 |
| --- | --- | --- | --- |
| `20261126_branch_rev_period_entries_run_id_idx.sql` | `branch_rev_period_entries (import_run_id, id)` 색인 추가. 임포트 1회분을 id 순으로 1000행씩 읽는 조회가 페이지마다 5천여 행을 다시 정렬하던 것을 없앤다. 멱등(`IF NOT EXISTS`) | 지금과 같다(페이지당 정렬). 장애는 아니다 | `select indexname from pg_indexes where tablename = 'branch_rev_period_entries'` 에 `branch_rev_period_entries_run_id_idx` |
| `20261126_drop_duplicate_indexes.sql` | 정의가 같은 중복 색인 3개 중 운영에만 있는 이름을 지운다(`lead_contact_logs_lead_id_idx`·`idx_subscribers_email`·`idx_subscribers_status`). 남길 쪽이 없으면 지우지 않고 WARNING 만 남긴다 | 지금과 같다(어드바이저 duplicate_index 경고 3건) | 성능 어드바이저의 duplicate_index 가 0건 |

- 색인 생성은 트랜잭션 안에서 돌아 그동안 `branch_rev_period_entries` 쓰기(시트 임포트·주간 마감)가 잠깐 막힌다. 임포트가 돌지 않는 때 적용한다.
- 롤백 파일은 `supabase/rollbacks/20261126_*.rollback.sql` 이다.

### 2026-11-27 공개 키 직접 INSERT 차단 · `is_active_admin()` 역할 조건 — 서울 프로젝트 적용 완료(2026-11-27)

[어드민·Compass 점검(2026-11-25)](admin-compass-audit-2026-11-25.md) §2-1 C-1 · C-2 의 접근 정책 변경이다(2026-11-26 승인). 코드와 순서가 무관하다 — 이 저장소의 쓰기는 전부 service role 을 거친다.

| 파일 | 하는 일 | 미적용 시 | 확인 |
| --- | --- | --- | --- |
| `20261127_leads_newsletter_anon_insert_revoke.sql` | `leads` · `newsletter_subscribers` 의 "누구나 INSERT" 정책 2개를 지우고 anon 의 표 권한을 전부 회수한다. authenticated 에서는 TRUNCATE · REFERENCES · TRIGGER 만 걷는다. 멱등 | 공개 키만으로 폼 검증 · 속도 제한 · 동의 처리를 건너뛰고 행을 넣을 수 있다 | `select policyname from pg_policies where tablename in ('leads','newsletter_subscribers') and cmd = 'INSERT'` 가 0행 |
| `20261127_is_active_admin_role_condition.sql` | `is_active_admin()` 이 관리자 등급(SUPER_ADMIN · ADMIN)만 true 를 돌린다. `search_path` 고정 · STABLE. 멱등(`create or replace`) | EDITOR · VIEWER 계정을 활성화하면 그 계정의 브라우저 토큰으로 관리자 표 64개가 열린다 | `select prosrc from pg_proc where proname = 'is_active_admin'` 에 `role in` |

- **적용 직전에 본다**: `select count(*) from public.admin_profiles where status = 'ACTIVE' and role not in ('SUPER_ADMIN','ADMIN')` — 0 이면 지금과 결과가 같다(2026-11-27 기준 0).
- 저장소 밖에서 공개 키로 `leads` · `newsletter_subscribers` 에 쓰는 것이 새로 생겼는지 본다(2026-09-14 ~ 11-27 사이 0건).
- 롤백 파일은 `supabase/rollbacks/20261127_*.rollback.sql` 이다.
- 이 변경으로 닫히지 않는 것: `admin_profiles` 의 "Admins can update profiles" UPDATE 정책(점검 문서 §6-4 N-1) — 별도 결정.

### 2026-11-27 `admin_profiles` 관리자 수정 정책 삭제 — 서울 프로젝트 미적용

[어드민·Compass 점검(2026-11-25)](admin-compass-audit-2026-11-25.md) §6-4 N-1(2026-11-27 승인). 코드와 순서가 무관하다 — 프로필 수정은 서버의 service role API 를 거친다.

| 파일 | 하는 일 | 미적용 시 | 확인 |
| --- | --- | --- | --- |
| `20261127_admin_profiles_drop_admin_update_policy.sql` | UPDATE 허용 정책 "Admins can update profiles" 를 지운다. 최고 관리자 전용 정책은 남긴다. 멱등 | 일반 관리자가 브라우저 토큰으로 자기 역할을 SUPER_ADMIN 으로 바꿀 수 있다 | `select policyname from pg_policies where tablename = 'admin_profiles' and cmd = 'UPDATE'` 가 "Super admin updates profiles" 한 행 |

- 2026-11-27 에 적용을 시도했으나 DB 도구의 사용자 확인이 오지 않아 적용되지 않았다. 확인을 받아 다시 적용한다.
- 롤백 파일은 `supabase/rollbacks/20261127_admin_profiles_drop_admin_update_policy.rollback.sql` 이다.

## 적용 보류 중인 마이그레이션

`check:db`에 걸리지 않는(프로브가 없는) 파일이라도, 아래 파일은 **파일명 순서대로 일괄 적용하지 않는다.**

### `20260910_leads_contact_unique_dedupe.sql` — 보류 (2026-09-15 조사)

전화(숫자만)·이메일(`lower(trim)`) 기준 유니크 부분 인덱스 2개를 만든다. 이름에 dedupe가 붙어 있지만 중복을 정리하는 문장은 없고, 정리는 운영자 수작업으로 넘긴다. `CONCURRENTLY`도 쓰지 않는다.

- **그대로 적용하면 실패한다.** 운영 `leads` 372행 중 전화 중복 19그룹 39행, 이메일 중복 16그룹 34행이 있다(읽기 전용 조회로 재현). 원문 값이 같은 진짜 재제출이다. 44/45행이 Meta 리드 광고, 20/24건이 서로 다른 광고 폼이다. 사람이 손댄 흔적(상태·메모·연락 기록)은 없다.
- **중복을 지우고 적용하면 더 나쁘다.**
  - 현재 설계는 같은 연락처가 다시 제출해도 새 행을 만드는 것이다(재유입 배지·아침 공지가 이를 전제로 센다).
  - 인덱스가 생기면 재제출이 23505가 된다. [lib/server/lead-capture.ts](../../lib/server/lead-capture.ts)는 이를 일반 저장 실패로 처리해 critical 알림을 보내고 502를 돌려준다.
  - Meta 웹훅([app/api/meta/webhook/route.ts](../../app/api/meta/webhook/route.ts))은 실패를 세기만 하고 Meta에 200을 돌려준다. Meta가 재전송하지 않으니 그 리드는 DB에 남지 않는다. 최근 30일 기준 월 16건 안팎으로 추정한다.
  - `saveLead`를 mock으로 바꾼 테스트는 이 회귀를 잡지 못한다.
- **막으려던 문제는 운영에서 보이지 않는다.** 어드민에서 같은 리드를 동시에 두 번 등록하는 경우를 막으려던 것인데, 운영에 수기 등록 행 0건, 10초 안에 겹친 중복 0건이다. 운영 전화의 91%가 `+82` 형식이라, 숫자만 비교하는 키는 `010` 형식 수기 등록과의 교차 중복도 막지 못한다.
- **적용 전에 정할 것(그로스/CRM 소유)**: 리드를 제출마다 한 행(현행)으로 둘지, 연락처당 한 행으로 둘지.
  - 현행 유지: 전역 유니크 인덱스를 버리고, 어드민 등록 경로만 연락처 키 advisory lock RPC로 원자화한다. 전화 키는 Compass `normalizePhoneKey` 규칙(82→0)에 맞춘다.
  - 연락처당 한 행: 앱 병합 전환 → 배포 → 백업 → 남길 행 확정 → 정리 → `lock_timeout`을 걸고 인덱스 생성 순서를 지킨다.
- 파일 주석의 "Compass와 같은 정규화"는 사실과 다르다(Compass는 82→0 치환).
- **2026-09-21 갱신 — 전제가 일부 바뀌었다.** 위 "현재 설계는 제출마다 새 행"은 더 이상 전부 사실이 아니다.
  `submitLeadCapture`를 타는 경로(공개 폼·Meta 웹훅·쇼룸 예약·도입 신청 미러)는 응대 대상 소스에 한해 같은
  연락처의 재문의를 기존 리드에 합친다(재유입 병합, `last_inflow_at`만 갱신). 즉 "연락처당 한 행" 쪽의 첫 단계
  (앱 병합 전환)가 들어왔다. 그래도 이 인덱스는 **여전히 보류**다.
  - 기존 중복(전화 19그룹·이메일 16그룹)은 그대로 있다 — 정리 없이 만들면 인덱스 생성이 실패한다.
  - `saveLead`를 직접 부르는 경로(어드민 수기·일괄 등록 `app/api/admin/leads`, 챗봇 `lib/chatbot/service.ts`,
    붙여넣기 캡처 `lib/crm/capture/apply.ts`)와 병합 대상이 아닌 소스(뉴스레터·자료 다운로드)는 지금도 제출마다
    한 행이다. 전역 유니크 인덱스를 걸면 이 경로들이 23505로 실패한다.
  - 병합 조회가 실패하면 저장을 막지 않으려고 새 행으로 계속 진행한다(의도된 설계) — 인덱스가 있으면 그
    안전장치가 저장 실패로 바뀐다.
  - 병합으로 생긴 후속 과제: 재문의가 새 행을 만들지 않으므로 생성 시각으로 세는 화면(오늘 유입 카드의 어드민
    리드, 아침 공지, 주간·월간 다이제스트)은 재문의를 세지 못한다. `last_inflow_at` 축으로 옮길지 정해야 한다.

### 하드웨어 마이그레이션

- 하드웨어 탭 마이그레이션의 적용 상태와 순서는 [하드웨어 SCM 탭 reference §6](./hardware-scm-tab-reference.md#6-마이그레이션-상태)에 둔다.
- `20260915_hardware_sample_showroom_status.sql`은 check 제약 값만 넓히는 변경이라 `check:db` 프로브로 확인할 수 없다. 그 문서의 제약 조회로 확인한다.

## 새 마이그레이션을 추가할 때

1. `supabase/migrations/YYYYMMDD_설명.sql` — idempotent 구문, 관리자·금융 테이블은 즉시 RLS 활성화
   (deny-all 관례: [20260423_rls_admin_only_tables.sql](../../supabase/migrations/20260423_rls_admin_only_tables.sql)).
2. `lib/db/schema-contract.ts`의 `SCHEMA_CONTRACT_MIGRATIONS`와 `SCHEMA_PROBES`에 프로브를 함께 추가한다.
   프로브 없는 마이그레이션은 "적용했는지 아무도 모르는" 상태로 되돌아간다.
3. 데이터 이관이 필요하면 `scripts/`에 업서트 스크립트를 두고 프로브의 `seedCommand`에 적는다.
4. 타입·repository 쿼리는 스키마와 **같은 커밋**에서 바꾼다([플랫폼 플레이북](playbook/06-platform-data.md) §마이그레이션).
