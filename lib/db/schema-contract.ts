/**
 * DB 스키마 계약 — "프로덕션 DB가 repo 마이그레이션까지 최신인가"를 판정하는 SSOT.
 *
 * 이 저장소는 마이그레이션을 수동 적용하고(Supabase SQL Editor/CLI), 확인은 그때마다
 * 임시 스크립트(tmp/db-probe-*.mjs)로 해 왔다. 그 방식은 기록이 남지 않아 "적용했는지"를
 * 나중에 아무도 확신하지 못한다 — 실제로 `email_campaigns`가 repo에 CREATE TABLE 없이
 * 프로덕션에만 존재하는 고아 테이블로 오래 남았다(20260703_email_campaigns_backfill.sql).
 *
 * 그래서 프로브를 코드로 고정한다. 새 마이그레이션을 추가하면 여기에 프로브도 함께 추가한다.
 * 챗봇/문서 알파 계약은 lib/chatbot/alpha-db-contract.ts가 따로 담당한다(중복 등재하지 않는다).
 *
 * 순수 모듈 — Supabase 클라이언트를 import하지 않는다(단위 테스트 대상).
 * 실행: npm run check:db
 */

export type SchemaProbeSeverity = "blocker" | "warning"

export interface SchemaTableProbe {
  kind: "table"
  table: string
  label: string
  /** 존재를 확인할 컬럼 — 누락 시 42703으로 구분된다(테이블 부재 42P01과 다름). */
  columns: string[]
  migration: string
  /** 이 행 수 미만이면 warning — 스키마는 맞는데 데이터 이관이 안 끝난 상태를 잡는다. */
  minimumRows?: number
  /** 데이터 이관 명령(minimumRows 미달 시 안내). */
  seedCommand?: string
  severity?: SchemaProbeSeverity
  /** 미적용 시 무엇이 깨지는지 — 운영자가 우선순위를 판단할 수 있게. */
  impact?: string
}

export interface SchemaRpcProbe {
  kind: "rpc"
  functionName: string
  label: string
  /**
   * 일반 RPC는 존재하지 않는 id로 호출해 0행 UPDATE만 나게 한다.
   * 잠금/쓰기 함수는 args 대신 catalogIdentityTypes를 써서 호출 없이 검증한다.
   */
  args?: Record<string, unknown>
  /** pg_proc.oidvectortypes 결과. 설정 시 Management API 카탈로그만 읽는다. */
  catalogIdentityTypes?: string
  /** service_role만 EXECUTE할 수 있어야 하는 내부 쓰기 RPC. */
  serviceRoleOnly?: boolean
  migration: string
  severity?: SchemaProbeSeverity
  impact?: string
}

/**
 * anon 키로 실제 노출 여부를 확인하는 RLS 프로브.
 * `pg_class.relrowsecurity` 같은 메타데이터가 아니라 "정말 읽히는가"를 본다 —
 * RLS가 켜져 있어도 정책이 과하게 열려 있으면 메타데이터는 통과하기 때문이다.
 *
 * 판정에 service role 카운트를 함께 쓴다. 대상 행이 애초에 0건이면 anon이 0건을 보는 것은
 * 아무것도 증명하지 못하므로(위양성) "검증 불가"로 분류한다.
 */
export interface SchemaAnonProbe {
  kind: "anon"
  table: string
  label: string
  /** 이 조건에 해당하는 행은 anon에게 절대 보이면 안 된다. 생략하면 전 행이 대상. */
  forbidden?: { operator: "eq" | "neq"; column: string; value: string }
  migration: string
  severity?: SchemaProbeSeverity
  impact?: string
}

export type SchemaProbe = SchemaTableProbe | SchemaRpcProbe | SchemaAnonProbe

export interface SchemaProbeResult {
  name: string
  label: string
  migration: string
  severity: SchemaProbeSeverity
  /** 테이블 프로브만 채워진다. RPC는 성공 시 null. */
  count: number | null
  error: string | null
  minimumRows?: number
  seedCommand?: string
  impact?: string
  /** anon 프로브 전용 — anon 키로 실제로 보인 금지 대상 행 수. */
  anonVisibleRows?: number
  /** anon 프로브 전용 — service role 기준 금지 대상 행 수(0이면 검증 불가). */
  forbiddenRowsExist?: number
  /**
   * 금지 대상 행이 0건인 deny-all 테이블의 보조 증거.
   * Management API로 RLS 활성화 + anon/public SELECT 정책 부재를 직접 확인했을 때만 true다.
   */
  metadataProtected?: boolean
  /** 운영자가 어떤 메타데이터로 판정했는지 확인할 수 있는 짧은 설명. */
  metadataEvidence?: string
  /** anon 프로브 전용 — anon 키가 없어 건너뛴 경우. */
  skipped?: boolean
}

export interface SchemaProbeIssue {
  name: string
  label: string
  message: string
  migration: string
  remedy: string
  impact?: string
}

export interface SchemaProbeSummary {
  status: "ok" | "warning" | "blocked"
  ok: SchemaProbeResult[]
  warning: SchemaProbeIssue[]
  blocked: SchemaProbeIssue[]
}

/** 프로브가 존재를 검증하는 마이그레이션 — 적용 순서대로. */
export const SCHEMA_CONTRACT_MIGRATIONS = [
  "supabase/migrations/20260818_email_campaign_metrics.sql",
  "supabase/migrations/20260818_lead_magnets.sql",
  "supabase/migrations/20260818_rls_blog_posts_patch_notes.sql",
  // 마케팅 퍼포먼스 대시보드 스파인(2026-08-20) — 5개 신규 테이블. 파일명 사전순(= 적용 순서).
  "supabase/migrations/20260820_channel_budgets.sql",
  "supabase/migrations/20260820_event_metrics.sql",
  "supabase/migrations/20260820_marketing_campaign_updates.sql",
  "supabase/migrations/20260820_marketing_insights.sql",
  "supabase/migrations/20260820_meta_insights_daily.sql",
  // 스냅샷·선택 행 조건·감사 로그를 한 트랜잭션에서 보장하는 리드 배정 RPC.
  "supabase/migrations/20260827_guarded_lead_assignment.sql",
  // 기존 20260818 마이그레이션이 적용됐는데 RPC만 빠진 live DB를 전방향으로 복구한다.
  "supabase/migrations/20260827_repair_increment_campaign_click_count.sql",
  // 결제 없는 도입 신청 접수(2026-07-27). 본체 + 설치 주소 + 설치 유형 순으로 적용된다.
  "supabase/migrations/20260727_checkout_requests.sql",
  "supabase/migrations/20260727_checkout_requests_address.sql",
  "supabase/migrations/20260727_checkout_requests_install_type.sql",
  // Compass(마케팅팀 앱) crm 스키마 연결 + NEO 소진 예보 + 지역 배정 + 쇼룸 예약(2026-08-28~29).
  // 파일명 사전순(= 적용 순서).
  "supabase/migrations/20260828_admin_neo_owner_link.sql",
  "supabase/migrations/20260828_compass_bridge_views.sql",
  "supabase/migrations/20260828_crm_neo_billing_mode.sql",
  "supabase/migrations/20260828_crm_neo_consumption_forecast.sql",
  "supabase/migrations/20260828_crm_region_assignments.sql",
  "supabase/migrations/20260829_showroom_bookings.sql",
  // 리드 중복 탐지 + 어드민 핫패스 인덱스(2026-09-02). 인덱스 전용 마이그레이션이라
  // 프로브의 한계는 SCHEMA_PROBES 쪽 주석 참고.
  "supabase/migrations/20260902_leads_dedupe_and_admin_hot_path_indexes.sql",
  // 아침 리드 카드 한 장 통합(2026-09-07). 같은 날의 20260907_lead_digest_runs_daily_type.sql 은
  // lead_digest_runs.report_type CHECK 에 'daily' 를 더하는 변경뿐이라 REST 로 확인할 방법이 없어
  // 계약에 넣지 않는다(미적용이면 아침 카드 실행 선점 insert 가 23514 로 실패해 카드가 안 나간다).
  // 적용 확인은 아래 제약 조회로 한다 — 정의에 'daily' 가 보이면 적용된 것이다.
  //   select pg_get_constraintdef(oid) from pg_constraint
  //   where conname = 'lead_digest_runs_report_type_check';
  // 웹훅별 켜기/끄기 + 알림 발송 스케줄(2026-09-07) — site_settings 두 JSONB 컬럼.
  "supabase/migrations/20260907_site_settings_webhook_toggles_and_schedule.sql",
  // CRM 개요 스냅샷 stale-first(2026-09-10) — 2인자 함수를 DROP 하고 3인자로 재생성한다.
  // 스냅샷을 쓰고 advisory lock 을 잡는 SECURITY DEFINER 함수라 카탈로그로만 확인한다.
  "supabase/migrations/20260910_admin_crm_overview_stale_first.sql",
  // 광고 채널 확장 — Google Ads·네이버 검색광고(2026-09-14). 파일명 사전순(= 적용 순서).
  // ad_channel_daily 가 먼저여야 한다: 나머지 둘은 그 테이블을 참조하지 않지만, 크론이
  // 먼저 돌아 스냅샷이 쌓여 있어야 화면이 빈 채널을 "미측정"이 아니라 "집행 없음"으로 읽는다.
  // (같은 날짜의 아래 Compass·하드웨어·phone_key 와는 서로 독립이라 묶음째 앞에 둔다.)
  "supabase/migrations/20260914_ad_channel_daily.sql",
  "supabase/migrations/20260914_campaign_links_ad_channels.sql",
  "supabase/migrations/20260914_leads_naver_attribution.sql",
  // Compass 연동 브리지 2차(2026-09-14) — 전화 키 함수 + 링크/연락 뷰 + 역브리지 뷰.
  "supabase/migrations/20260914_compass_integration_bridge.sql",
  // 하드웨어 배송 예정 확정 v3(2026-09-14, 운영 적용 완료). 쓰기 RPC라 카탈로그로만 확인한다.
  // 같은 줄기의 20260915_hardware_sample_showroom_status.sql 은 check 제약 값만 넓히는 변경이라
  // REST·카탈로그 RPC 프로브로 확인할 방법이 없어 계약에 넣지 않는다 — 적용 확인은
  // docs/active/hardware-scm-tab-reference.md §6 의 제약 조회로 한다.
  "supabase/migrations/20260914_hardware_confirm_planned_v3.sql",
  // 재유입 병합 전화 정규화 키(2026-09-14) — Compass phone_key 규칙을 public.leads 생성 컬럼으로 이식.
  // 생성식이 norm_phone_key() 를 부르므로 위 compass_integration_bridge 뒤에 적용한다(파일명 순서와 같다).
  "supabase/migrations/20260914_leads_phone_key.sql",
  // 도입 신청 리드 자격 필드(2026-09-21). 같은 날의
  // 20260921_lead_source_intake_split.sql 은 leads.source 값을 옮기는 데이터 백필이라
  // 스키마 프로브로 확인할 대상이 없어 계약에 넣지 않는다 — 적용 확인은 아래 쿼리로 한다.
  //   select source, count(*) from public.leads
  //   where source_detail = 'showroom_booking' or source_detail like 'checkout_request:%'
  //   group by source;
  "supabase/migrations/20260921_checkout_requests_lead_qualifiers.sql",
  // Meta 리드애즈 단일 수신(2026-09-15) — 전환 스위치·미러 원장·수신 증인·폴백·건강 지표(기본 admin = 동작 불변).
  "supabase/migrations/20260915_meta_leadgen_single_receiver.sql",
  // CRM 저장 세그먼트(세그먼트 허브, C안 ②, 2026-09-25) — 설정 표 + 일별 건수·자동 태그 실행 기록.
  // 두 표 모두 RLS deny-all(정책 없음 — service_role 만). 앱은 service role API 로만 읽고 쓴다.
  // 미적용이어도 허브만 '미적용' 안내로 강등하고(쓰기 503) 매일 자동 태그 크론이 skipped 로 넘어간다.
  "supabase/migrations/20260925_crm_saved_segments.sql",
  "supabase/migrations/20261021_quote_team_templates.sql",
  // 하드웨어·오더·매출 연결(2026-10-22). 같은 날의 20261022_hw_rev_matches_exclude_planned.sql(뷰 정의 교체)과
  // 20261022_crm_lead_auto_confirm.sql(정책 값 1줄 UPDATE)은 REST 프로브로 확인할 대상이 없어 계약에 넣지 않는다 —
  // 적용 확인은 docs/active/db-migration-runbook.md 의 2026-10-22 절 확인 쿼리로 한다.
  "supabase/migrations/20261022_sales_orders.sql",
  // 총판 정산(2026-10-23) — 원가 템플릿·견적별 총판 정산·입금 기록. 세 표 모두 RLS deny-all.
  "supabase/migrations/20261023_distributor_settlements.sql",
  // 하드웨어 재고관리 프로세스(2026-10-28) — 원장·품목 칸 추가, 정의서 품목 시드, 배송 예정 확정 v4.
  // 미적용이면 대시보드는 새 칸 없이 읽고(42703 폴백), 새 규칙(유형·물류번호 직접 선택 등)의 저장만 실패한다.
  "supabase/migrations/20261028_hardware_inventory_process.sql",
  // 블로그 글 내용 변경 시각(2026-10-28) — 사이트맵 lastmod·JSON-LD dateModified·RSS 의 기준.
  // 컬럼만 REST 로 확인된다. 트리거(blog_posts_content_updated_at)는 마이그레이션 머리 주석의 pg_trigger 조회로 본다.
  "supabase/migrations/20261028_blog_posts_content_updated_at.sql",
  // 시트 동기화 실행 기록의 출처 컬럼(2026-10-28) — branch_sync_runs.runtime(환경·배포·커밋·리전).
  // 미적용이어도 startSyncRun 이 컬럼 없이 다시 기록하므로 동기화는 돌고, 출처만 비어 남는다.
  "supabase/migrations/20261028_branch_sync_runs_runtime.sql",
  // 장부 반영 → REV 시트 쓰기 감사 기록(2026-10-23). 시트 쓰기 스위치(BRANCH_REV_SHEET_WRITE_ENABLED)가 꺼져 있으면
  // 미적용이어도 영향이 없다 — 켜기 전에 적용한다(warning).
  "supabase/migrations/20261023_branch_rev_sheet_writes.sql",
  // GA4 리드 품질 신호(2026-11-02) — 제출 시 GA client_id·세션·광고 동의 + qualify/close 발송 선점 시각.
  "supabase/migrations/20261102_leads_ga_quality_signals.sql",
  "supabase/migrations/20261102074146_quote_soft_delete.sql",
  // 메타 리드 단계 신호 원장(2026-11-04). META_CRM_SIGNAL_ENABLED 가 꺼져 있으면 영향 없다 — 켜기 전에 적용한다(warning).
  "supabase/migrations/20261104_meta_crm_signal_events.sql",
  // Google Ads 캠페인 유형 · 유튜브 조회수 칸(2026-11-06) — 크론 upsert 가 이 칸을 쓰므로 코드 배포 전에 적용한다(blocker).
  "supabase/migrations/20261106_google_ads_daily_channel_video.sql",
  // 쇼룸 예약 Compass 확정(2026-11-06) — 확정 칸 4개 + compass_demos_v.at. 미적용이면 확정 크론이 건너뛰고(브리지 down)
  // 어드민 접수 큐는 확정 칸 없이 읽는다(warning). 코드 배포 전에 적용한다.
  "supabase/migrations/20261106_showroom_booking_compass_confirm.sql",
  // 챗봇 Claude 라벨 · 사용량(2026-11-12) — 없어도 코드는 돈다(라벨 건너뜀, 예산은 인스턴스 메모리 합계만).
  // CHATBOT_PROVIDER=claude 를 켜기 전에 적용한다(warning).
  "supabase/migrations/20261112_chatbot_claude_labels.sql",
  // 총판 정산 스냅샷(2026-11-23) — 쿼드러닝 계정 잔액 보드·Overview 카드. RLS deny-all, 쓰기는 업로드 스크립트뿐.
  "supabase/migrations/20261123_partner_settlement_snapshots.sql",
  // 총판 견적서 확인·발행 후 수정(2026-11-24). 미적용이면 새 칸 없이 읽고(42703 폴백) 확인 버튼·발행 후 수정만 막힌다.
  "supabase/migrations/20261124_distributor_settlement_confirm_revise.sql",
  "supabase/migrations/20261125031832_admin_requests.sql",
  "supabase/migrations/20261125062633_admin_requests_reporter_review.sql",
  "supabase/migrations/20261125083325_admin_requests_retry_receipts.sql",
  // 한국팀·본사 담당자 표(2026-11-26) — 갈매봇·위컴 1:1 담당자 안내. RLS deny-all. 미적용이면 안내는 빈 표로 돌고
  // 카드에 "담당자 표를 읽지 못했습니다"가 붙는다(warning).
  "supabase/migrations/20261126_internal_team_contacts.sql",
  "supabase/migrations/20261203101555_blog_post_visibility.sql",
  "supabase/migrations/20261203101556_blog_draft_reviews.sql",
  // 장부 알림 탭 매니저 확인(2026-12-05). 미적용이면 확인 표시가 각자 브라우저에만 남는다(warning).
  "supabase/migrations/20261205_branch_ledger_alert_checks.sql",
] as const

export const SCHEMA_PROBES: SchemaProbe[] = [
  {
    kind: "table",
    table: "admin_requests",
    label: "관리자 요청 재시도 영수증",
    columns: ["submission_fingerprint", "mutation_receipts"],
    migration: "supabase/migrations/20261125083325_admin_requests_retry_receipts.sql",
    impact: "접수와 상태 변경을 저장하거나 안전하게 재시도할 수 없다.",
  },
  {
    kind: "table",
    table: "admin_requests",
    label: "요청자 해결 확인과 재확인",
    columns: ["requester_review", "requester_reviewed_at"],
    migration: "supabase/migrations/20261125062633_admin_requests_reporter_review.sql",
    impact: "요청 목록과 처리 결과 확인이 동작하지 않는다.",
  },
  {
    kind: "table",
    table: "admin_requests",
    label: "관리자 요청과 캡처 보관",
    columns: ["id", "reporter_id", "logs", "acknowledged_at", "capture_expires_at", "revision"],
    migration: "supabase/migrations/20261125031832_admin_requests.sql",
    impact: "관리자 요청 접수, 답변 및 확인한 캡처의 자동 정리가 동작하지 않는다.",
  },
  {
    kind: "table",
    table: "quote_documents",
    label: "견적 삭제함",
    columns: ["id", "deleted_at"],
    migration: "supabase/migrations/20261102074146_quote_soft_delete.sql",
    severity: "blocker",
    impact: "견적 목록과 삭제·복구 기능에 삭제 표시 컬럼이 필요합니다.",
  },
  {
    kind: "table",
    table: "email_campaigns",
    label: "이메일 캠페인 성과(클릭·부분 실패)",
    // click_count/failed_count/send_errors 가 2026-08-18 신규 컬럼이다.
    columns: ["id", "subject", "open_count", "click_count", "failed_count", "send_errors"],
    migration: "supabase/migrations/20260818_email_campaign_metrics.sql",
    impact: "발송 이력의 클릭·실패 수가 기록되지 않는다(발송 자체는 동작 — best-effort 기록).",
  },
  {
    kind: "rpc",
    functionName: "assign_leads_guarded",
    label: "리드 배정 스냅샷·동시성 가드 RPC",
    // 함수 자체가 테이블 잠금을 잡으므로 실행 프로브를 금지하고 pg_proc/권한만 확인한다.
    catalogIdentityTypes: "uuid[], text, jsonb, text, text, text, text",
    serviceRoleOnly: true,
    migration: "supabase/migrations/20260827_guarded_lead_assignment.sql",
    impact: "검토 완료 리드를 담당자에게 원자적으로 배정할 수 없고, 배정 화면이 안전하게 실패한다.",
  },
  {
    kind: "rpc",
    functionName: "increment_campaign_click_count",
    label: "클릭 추적 원자 증가 RPC",
    // 존재하지 않는 UUID — WHERE 가 0행이라 부작용이 없다.
    args: { campaign_id: "00000000-0000-4000-8000-000000000000" },
    migration: "supabase/migrations/20260827_repair_increment_campaign_click_count.sql",
    impact: "/api/track/click 이 카운트를 못 올린다(리다이렉트는 계속 동작).",
  },
  // RLS 공백 마감 — 감사에서 149개 테이블 중 이 둘만 RLS가 꺼져 있었다.
  {
    kind: "anon",
    table: "blog_posts",
    label: "비공개 글(DRAFT·검토·보관) anon 노출 차단",
    forbidden: { operator: "neq", column: "status", value: "PUBLISHED" },
    migration: "supabase/migrations/20260818_rls_blog_posts_patch_notes.sql",
    impact: "발행 전 초안·휴지통 글이 anon 키로 읽히고 쓰기까지 열려 있다.",
  },
  {
    kind: "table",
    table: "blog_post_records",
    label: "블로그 공개 범위와 링크 토큰",
    columns: ["id", "visibility", "share_token"],
    migration: "supabase/migrations/20261203101555_blog_post_visibility.sql",
    impact: "일부 공개 글 저장·열람에 필요한 열이 없습니다.",
  },
  {
    kind: "anon",
    table: "blog_post_records",
    label: "링크·매니저 전용 글의 익명 테이블 열람 차단",
    forbidden: { operator: "neq", column: "visibility", value: "public" },
    migration: "supabase/migrations/20261203101555_blog_post_visibility.sql",
    impact: "일부 공개 글이 공개 API에 노출될 수 있습니다.",
  },
  {
    kind: "table",
    table: "blog_draft_reviews",
    label: "블로그 초안 첨삭",
    columns: ["id", "post_id", "author_name", "author_user_id", "comment", "suggestion", "quote",
      "from_pos", "to_pos", "source_hash", "created_at", "resolved_at", "resolved_by"],
    migration: "supabase/migrations/20261203101556_blog_draft_reviews.sql",
    impact: "초안의 첨삭을 조회·저장할 수 없습니다.",
  },
  {
    kind: "anon",
    table: "blog_draft_reviews",
    label: "초안 첨삭 익명 열람 차단",
    migration: "supabase/migrations/20261203101556_blog_draft_reviews.sql",
    impact: "내부 검토 의견이 공개 API에 노출될 수 있습니다.",
  },
  {
    kind: "anon",
    table: "patch_notes",
    label: "패치노트 anon 접근 차단(deny-all)",
    migration: "supabase/migrations/20260818_rls_blog_posts_patch_notes.sql",
    impact: "내부 패치노트가 anon 키로 읽히고 쓰기까지 열려 있다.",
  },
  {
    kind: "table",
    table: "lead_magnets",
    label: "자료 퍼널 저장소",
    columns: ["slug", "data", "published"],
    migration: "supabase/migrations/20260818_lead_magnets.sql",
    minimumRows: 1,
    seedCommand: "node --env-file=.env.local scripts/import-lead-magnets.mjs",
    impact:
      "어드민에서 자료 생성·수정이 차단된다. 공개 표면(/resources·자료 다운로드)은 번들 JSON으로 강등돼 계속 뜨지만, 그 상태에서 저장한 편집은 반영되지 않는다.",
  },
  // 마케팅 퍼포먼스 대시보드 스파인(2026-08-20) — 5개 신규 테이블, 파일명 사전순(= 적용 순서).
  {
    kind: "table",
    table: "channel_budgets",
    label: "채널별 배정 예산(KRW)",
    columns: ["channel", "amount"],
    migration: "supabase/migrations/20260820_channel_budgets.sql",
    impact:
      "채널 예산 배정 조회·저장(GET/PATCH /api/admin/channel-budgets)이 실패해 대시보드 예산 소진율을 계산할 수 없다.",
  },
  {
    kind: "table",
    table: "event_metrics",
    label: "행사 캠페인 수기 성과",
    columns: ["event_id", "metrics"],
    migration: "supabase/migrations/20260820_event_metrics.sql",
    impact: "행사 상세의 수기 입력(목표·퍼널·광고비·매출)이 저장되지 않고, 목록·프로젝트 롤업 조회가 실패한다.",
  },
  {
    kind: "table",
    table: "marketing_campaign_updates",
    label: "우산 캠페인 진행상황 업데이트 로그",
    columns: ["id", "campaign_id", "kind", "body", "created_by"],
    migration: "supabase/migrations/20260820_marketing_campaign_updates.sql",
    impact: "캠페인 진행상황 로그 조회·기록이 실패한다(스코어보드 최근 업데이트·통합 피드 표시 불가).",
  },
  {
    kind: "table",
    table: "marketing_insights",
    label: "마케팅 AI 주간 브리핑 저장",
    columns: ["id", "scope", "digest", "headline", "payload", "model"],
    migration: "supabase/migrations/20260820_marketing_insights.sql",
    impact: "아직 소비 코드가 없다(AI 주간 브리핑 기능의 선행 스키마) — 이후 구현 시 이 프로브가 먼저 걸린다.",
  },
  {
    kind: "table",
    table: "meta_insights_daily",
    label: "Meta 캠페인 일자별 성과 스냅샷",
    // synced_at(동기화 시각) 은 감사용 컬럼이라 제외 — 나머지는 spend/leads 등 실제 지표 컬럼.
    columns: ["date", "campaign_id", "campaign_name", "spend", "impressions", "reach", "clicks", "ctr", "cpc", "cpm", "leads", "currency"],
    migration: "supabase/migrations/20260820_meta_insights_daily.sql",
    impact:
      "크론(/api/cron/sync-meta-insights)과 백필 스크립트(scripts/backfill-meta-insights.mjs)의 upsert 가 실패해 일자별 스냅샷이 쌓이지 않는다(조회 함수는 아직 라우트에 연결되지 않았다).",
  },
  // ── 광고 채널 확장(2026-09-14) ────────────────────────────────────────
  // Meta 와 같은 계열의 일자 스냅샷 두 벌. 미적용이면 크론이 upsert 에서 죽고, 화면은
  // 해당 채널을 "미측정"으로 떨어뜨린다(0 으로 포장하지 않으므로 조용한 오답은 없다).
  {
    kind: "table",
    table: "google_ads_daily",
    label: "Google Ads 캠페인 일자별 성과 스냅샷",
    // synced_at 은 감사용이라 제외 — meta_insights_daily 프로브와 같은 규약.
    columns: ["date", "campaign_id", "campaign_name", "spend", "impressions", "clicks", "conversions", "currency"],
    migration: "supabase/migrations/20260914_ad_channel_daily.sql",
    impact:
      "크론(/api/cron/sync-google-ads)의 upsert 가 실패해 Google 집행이 쌓이지 않는다 — /admin/campaigns 채널 스트립의 Google 칸이 계속 '미측정'으로 남는다.",
  },
  {
    kind: "table",
    table: "google_ads_daily",
    label: "Google Ads 캠페인 유형 · 유튜브 조회수 칸(channel_type, video_views)",
    columns: ["date", "campaign_id", "channel_type", "video_views"],
    migration: "supabase/migrations/20261106_google_ads_daily_channel_video.sql",
    impact:
      "크론(/api/cron/sync-google-ads)의 upsert 가 이 칸을 못 찾아 매번 실패한다 — Google 집행이 그날부터 쌓이지 않고, Compass 광고 탭 「구글」의 유형·조회수도 비어 있다.",
  },
  {
    kind: "table",
    table: "naver_ads_daily",
    label: "네이버 검색광고 캠페인 일자별 성과 스냅샷",
    columns: ["date", "campaign_id", "campaign_name", "spend", "impressions", "clicks", "conversions", "currency"],
    migration: "supabase/migrations/20260914_ad_channel_daily.sql",
    impact:
      "크론(/api/cron/sync-naver-ads)의 upsert 가 실패해 네이버 집행이 쌓이지 않는다 — /admin/campaigns 채널 스트립의 네이버 칸이 계속 '미측정'으로 남는다.",
  },
  {
    kind: "table",
    table: "campaign_links",
    label: "우산 캠페인 ↔ 광고 채널 링크(ref_type CHECK 확장) — CHECK 자체는 이 프로브로 확인 불가",
    // CHECK 제약의 허용 집합은 REST 로 확인할 방법이 없다(pg_constraint 접근 불가).
    // 컬럼이 살아있는지만 보고, 실제 확장 여부는 google_campaign 링크를 한 건 저장해 보면 안다.
    // 그래서 severity 는 warning — 이 프로브의 "ok" 가 CHECK 확장을 보장하지 않는다.
    columns: ["id", "campaign_id", "ref_type", "ref_id"],
    migration: "supabase/migrations/20260914_campaign_links_ad_channels.sql",
    severity: "warning",
    impact:
      "미적용이면 Google·네이버 캠페인 링크 저장이 23514(check violation)로 거부된다. 링크 피커에서 두 채널만 실패하고 나머지는 정상이라 눈에 잘 안 띈다.",
  },
  {
    kind: "table",
    table: "leads",
    label: "네이버 검색광고 유입 파라미터 컬럼(naver_ad)",
    columns: ["id", "naver_ad"],
    migration: "supabase/migrations/20260914_leads_naver_attribution.sql",
    // 리드 저장은 이 컬럼을 선택 컬럼으로 다뤄(OPTIONAL_LEAD_INSERT_COLUMNS) 미적용에도 죽지 않는다.
    // 다만 네이버 유입 표식이 통째로 유실되므로 소급 복구가 불가능하다 — warning 이 아니라 blocker.
    impact:
      "네이버 광고를 타고 들어온 리드의 n_* 파라미터가 저장되지 않는다. 리드 저장 자체는 성공하지만(선택 컬럼) 그 기간 유입은 사후에 네이버로 귀속시킬 방법이 없다.",
  },
  // ── 어드민 담당자 ↔ NEO 연결(2026-08-28) ──────────────────────────────
  // 이 마이그레이션은 UPDATE 10건뿐인 데이터 백필이다 — neo_owner_id 컬럼 자체는
  // 20260626_admin_profiles_crm_assignments.sql에서 이미 생겼다. 그래서 REST 컬럼 프로브는
  // "이 마이그레이션이 실제로 적용돼 10명의 값이 채워졌는지"는 구분하지 못하고 컬럼이
  // 살아있는지만 본다(REST에는 특정 user_id 10건의 값을 확인할 WHERE 프로브 kind가 없다).
  // severity를 warning으로 둔 이유도 이것 — 이 프로브의 "ok"가 백필 완료를 보장하지 않는다.
  {
    kind: "table",
    table: "admin_profiles",
    label: "어드민 프로필 ↔ NEO 담당자 id 연결(데이터 백필, 컬럼 자체는 사전 존재)",
    columns: ["user_id", "neo_owner_id"],
    migration: "supabase/migrations/20260828_admin_neo_owner_link.sql",
    severity: "warning",
    impact:
      "10명 담당자의 neo_owner_id 백필이 안 됐다면(이 프로브로는 확인 불가) 재연결 알림이 담당자 개인이 아니라 관리자 전체로만 간다.",
  },
  // ── Compass 브리지 뷰 7개(2026-08-28) ──────────────────────────────────
  // 원천은 마케팅팀 앱이 소유한 crm 스키마 — service_role만 SELECT 가능(anon/authenticated는
  // REVOKE). 뷰가 깨지면 lib/compass/bridge.ts의 isCompassBridgeDown()이 감지해 소비 화면을
  // "Compass 연결 끊김" 배지로 강등한다(fail loud 설계, 무음 오염 금지).
  {
    kind: "table",
    table: "compass_leads_v",
    label: "Compass 리드 브리지 뷰(상태·재유입·NeoCRM 표식·담당 3역할)",
    columns: ["id", "phone_key", "email_key", "stage", "owner", "team", "created_at", "updated_at", "last_inflow_at"],
    migration: "supabase/migrations/20260828_compass_bridge_views.sql",
    impact:
      "Compass 리드 오버레이(app/api/admin/compass/leads-overlay)와 전화번호 대조가 깨지고, isCompassBridgeDown() 감지로 관련 화면이 'Compass 연결 끊김' 배지로 강등된다. 리드 상태 MKT 반영(app/api/cron/lead-contact-sync)도 실행마다 bridge_down 으로 건너뛴다.",
  },
  {
    kind: "table",
    table: "compass_activities_v",
    label: "Compass 활동 타임라인 브리지 뷰",
    columns: ["id", "lead_id", "kind", "body", "created_at"],
    migration: "supabase/migrations/20260828_compass_bridge_views.sql",
    impact:
      "고객 360(lib/repositories/crm-customer-360.ts) 병합 타임라인에서 Compass 쪽 활동 기록이 빠지고, 리드 상태 MKT 반영(app/api/cron/lead-contact-sync)이 실행마다 bridge_down 으로 건너뛴다.",
  },
  {
    kind: "table",
    table: "compass_ads_v",
    label: "Compass 광고 소재 단위 일별 성과 브리지 뷰",
    columns: ["day", "ad_id", "ad_name", "campaign_id", "spend_usd", "leads"],
    migration: "supabase/migrations/20260828_compass_bridge_views.sql",
    impact: "app/api/admin/compass/ads 조회와 creative-suggest 크리에이티브 추천이 실패한다.",
  },
  {
    kind: "table",
    table: "compass_adsets_v",
    label: "Compass 광고세트 단위 일별 성과 브리지 뷰",
    columns: ["day", "adset_id", "campaign_id", "spend_usd", "leads"],
    migration: "supabase/migrations/20260828_compass_bridge_views.sql",
    impact: "광고세트 레벨 성과 조회가 실패한다(캠페인 레벨만 가능했던 이전 상태로 되돌아간다).",
  },
  {
    kind: "table",
    table: "compass_demos_v",
    label: "Compass 데모 실측 브리지 뷰",
    columns: ["id", "lead_id", "day", "status", "owner"],
    migration: "supabase/migrations/20260828_compass_bridge_views.sql",
    impact:
      "lib/crm/compass-demo-source.ts의 데모 실측 신호가 끊겨 어드민 캘린더가 다시 키워드 추측(오차 3/7) 방식으로 되돌아간다.",
  },
  {
    kind: "table",
    table: "compass_cal_events_v",
    label: "Compass 캘린더 미러 브리지 뷰('MKT 데모일정' 원본)",
    columns: ["key", "day", "time", "title", "lead_id"],
    migration: "supabase/migrations/20260828_compass_bridge_views.sql",
    impact: "lib/compass/calendar.ts가 소비하는 'MKT 데모일정' 캘린더 소스가 어드민 캘린더에서 사라진다.",
  },
  {
    kind: "table",
    table: "compass_revenue_v",
    label: "Compass 매출 결제 스냅샷 브리지 뷰(rev-sheet 대조용)",
    columns: ["id", "month", "customer", "status", "amount"],
    migration: "supabase/migrations/20260828_compass_bridge_views.sql",
    impact: "lib/admin-crm-revenue-sheet.ts의 매출 대조 배지가 깨진다.",
  },
  // ── NEO 고객 스냅샷 과금 유형 + 소진 예보(2026-08-28) ───────────────────
  // 둘 다 lib/crm/renewal-alert-dispatch.ts 의 같은 select 문 하나에 함께 들어 있어
  // (billing_mode, ..., depletion_in_days) 두 마이그레이션 중 하나만 빠져도 그 select 전체가
  // 42703으로 실패한다 — impact가 사실상 같은 이유다.
  {
    kind: "table",
    table: "crm_neo_customer_snapshots",
    label: "NEO 고객 스냅샷 과금 유형(충전제/구독제/하드웨어) 컬럼",
    columns: ["account_id", "billing_mode"],
    migration: "supabase/migrations/20260828_crm_neo_billing_mode.sql",
    impact:
      "renewal-alert-dispatch의 select가 billing_mode를 명시 요청하므로, 컬럼이 없으면 갱신 알림 스냅샷 조회 전체가 42703으로 실패해 충전 잔액 소진 알림이 나가지 않는다.",
  },
  {
    kind: "table",
    table: "crm_neo_customer_snapshots",
    label: "NEO 고객 소진 예상일 파생 컬럼(daily_burn/depletion_in_days 등)",
    columns: ["account_id", "daily_burn", "depletion_in_days", "burn_event_count", "burn_confidence"],
    migration: "supabase/migrations/20260828_crm_neo_consumption_forecast.sql",
    impact:
      "같은 select에 depletion_in_days가 함께 있어 컬럼이 없으면 위 billing_mode와 동일하게 갱신 알림 스냅샷 조회 자체가 실패한다(재충전 임박 신호도 계산 불가).",
  },
  // ── CRM 지역 배정(2026-08-28) ──────────────────────────────────────────
  {
    kind: "table",
    table: "crm_region_assignments",
    label: "CRM 지역 배정(시도별 담당자 1명) 표",
    columns: ["id", "region_label", "owner_key", "effective_from", "effective_to"],
    migration: "supabase/migrations/20260828_crm_region_assignments.sql",
    impact:
      "lib/crm/lead-assignment-policy.ts가 '권위 있는 owner 연결 없음'을 이유로 자동 배정 후보를 구조적으로 0으로 막아둔 상태가 풀리지 않아, 신규 리드 자동 배정이 계속 전량 미배정으로 쌓인다.",
  },
  // ── 목동 쇼룸 상담 예약 접수(2026-08-29) ────────────────────────────────
  {
    kind: "table",
    table: "showroom_bookings",
    label: "목동 쇼룸 상담 예약 접수 저장소",
    columns: ["id", "visit_date", "visit_time", "org", "name", "phone", "status", "lead_id"],
    migration: "supabase/migrations/20260829_showroom_bookings.sql",
    impact: "공개 쇼룸 예약 접수(app/api/showroom)가 저장할 곳이 없어 실패하고, 리드 큐 미러링(lead_id)도 되지 않는다.",
  },
  // ── 쇼룸 예약 Compass 확정(2026-11-06) ─────────────────────────────────
  {
    kind: "table",
    table: "showroom_bookings",
    label: "쇼룸 예약 확정 칸(신청 일시 보존·Compass 회차·확정 문자 선점)",
    columns: ["id", "requested_visit_date", "requested_visit_time", "compass_demo_id", "confirmation_sent_at"],
    migration: "supabase/migrations/20261106_showroom_booking_compass_confirm.sql",
    severity: "warning",
    impact:
      "Compass 「쇼룸 데모」로 컨펌한 예약이 확정으로 오르지 않고 확정 문자도 나가지 않는다(크론이 매번 건너뜀). 어드민 접수 큐는 확정 칸 없이 읽어 담당·문자 표시만 빠진다.",
  },
  {
    kind: "table",
    table: "compass_demos_v",
    label: "Compass 데모 회차 시각(at) 브리지 칸",
    columns: ["id", "lead_id", "day", "status", "owner", "memo", "at"],
    migration: "supabase/migrations/20261106_showroom_booking_compass_confirm.sql",
    severity: "warning",
    impact: "쇼룸 확정 크론이 회차 시각을 읽지 못해 확정·확정 문자를 건너뛴다.",
  },
  // ── 리드 중복 탐지 + 어드민 핫패스 인덱스(2026-09-02) ───────────────────
  // 인덱스 자체의 존재는 PostgREST/REST 경로로 확인할 수 없다(pg_indexes에 REST로 접근할
  // 방법이 없고, 이 저장소의 기존 마이그레이션 중 순수 인덱스 추가 건은 애초에 SCHEMA_PROBES
  // 대상이 아니었다 — 20260827_admin_perf_indexes.sql도 프로브가 없다). 아래 3개는 그
  // 대체재로, 인덱스가 걸린 컬럼 자체가 살아있는지만 본다 — "ok"가 인덱스 생성까지
  // 보장하지는 않으므로 severity를 warning으로 둔다. 실제 지연 확인은
  // scripts/measure-admin-api.mjs로 별도 측정한다.
  {
    kind: "table",
    table: "leads",
    label: "리드 중복 탐지 대상 컬럼(phone/email) — 인덱스 존재는 이 프로브로 확인 불가",
    columns: ["id", "phone", "email"],
    migration: "supabase/migrations/20260902_leads_dedupe_and_admin_hot_path_indexes.sql",
    severity: "warning",
    impact:
      "idx_leads_phone/idx_leads_email이 없어도 기능은 정상이나, 리드 제출마다 중복 탐지 쿼리가 leads 전체 스캔으로 느려진다.",
  },
  {
    kind: "table",
    table: "admin_calendar_events",
    label: "캘린더 멀티데이 일정 범위 조회 컬럼(end_date) — 인덱스 존재는 이 프로브로 확인 불가",
    columns: ["id", "date", "end_date"],
    migration: "supabase/migrations/20260902_leads_dedupe_and_admin_hot_path_indexes.sql",
    severity: "warning",
    impact:
      "idx_admin_calendar_events_end_date가 없어도 기능은 정상이나, 멀티데이 일정이 걸치는 기간 조회(app/api/admin/calendar)가 end_date 전체 스캔으로 느려진다.",
  },
  {
    kind: "table",
    table: "crm_tasks",
    label: "매니저 리포트 완료 건수 집계 컬럼(status/completed_at) — 인덱스 존재는 이 프로브로 확인 불가",
    columns: ["id", "status", "completed_at"],
    migration: "supabase/migrations/20260902_leads_dedupe_and_admin_hot_path_indexes.sql",
    severity: "warning",
    impact:
      "idx_crm_tasks_status_completed_at이 없어도 기능은 정상이나, /api/admin/crm/manager-report의 기간 내 완료 집계가 done 누적 전체 스캔이 되고 그 비용은 시간이 지날수록 커진다.",
  },
  // ── 웹훅별 켜기/끄기 + 알림 발송 스케줄(2026-09-07) ─────────────────────
  // updateSettings()(lib/repositories/settings.ts)가 두 컬럼을 upsert 에 무조건 싣는다.
  // 읽기(select *)는 컬럼이 없어도 죽지 않고 기본값으로 강등되므로, 드러나는 증상은 저장 실패뿐이다.
  // 같은 파일의 백필 UPDATE(wecom_ops 스위치 이관·'disabled' 문자열 정리·스케줄 기본값)는
  // 컬럼 프로브로 구분되지 않는다 — 한 파일이라 컬럼이 있으면 백필도 돌았다고 본다.
  {
    kind: "table",
    table: "site_settings",
    label: "웹훅별 켜기/끄기 맵 + 알림 발송 스케줄 컬럼",
    columns: ["id", "webhook_enabled_json", "notification_schedule_json"],
    migration: "supabase/migrations/20260907_site_settings_webhook_toggles_and_schedule.sql",
    impact:
      "사이트 설정 저장(PATCH /api/admin/settings)이 어느 탭에서든 컬럼 없음 오류로 실패한다. 읽기는 기본값으로 강등돼 조용히 틀린다 — 웹훅 스위치는 옛 wecom_ops 하나만 반영되고 아침 카드 발송 시각은 기본값(평일 11시)에 고정된다.",
  },
  // ── CRM 개요 스냅샷 stale-first(2026-09-10) ────────────────────────────
  // 스냅샷을 쓰고 dirty 로그를 지우며 advisory lock 을 잡는 SECURITY DEFINER 함수라 실행 프로브를
  // 금지하고 pg_proc·권한만 본다. 미적용이어도 앱이 2인자로 한 번 재시도해 화면은 살지만
  // blocker 로 둔다 — 이 프로브는 service_role 전용 권한도 함께 보고, anon/authenticated 에 열리면
  // CRM 사업 개요 payload 가 공개 키로 읽히고 무거운 재계산을 누구나 유발할 수 있다.
  // 한계: 3인자 시그니처만 본다. 20260613_admin_crm_overview_snapshot.sql 을 재실행하면 옛 2인자
  // 함수가 오버로드로 되살아나(두 이름만 넘기는 호출이 PGRST203) 이 프로브로는 잡히지 않는다.
  //   select oid::regprocedure from pg_proc where proname = 'admin_crm_business_overview';
  // 가 3인자 한 줄만 돌려주는지로 확인한다.
  {
    kind: "rpc",
    functionName: "admin_crm_business_overview",
    label: "CRM 개요 스냅샷 stale-first 조회(3인자, 안전핀 p_hard_max_age_seconds) RPC",
    catalogIdentityTypes: "integer, boolean, integer",
    serviceRoleOnly: true,
    migration: "supabase/migrations/20260910_admin_crm_overview_stale_first.sql",
    impact:
      "앱이 2인자 함수로 재시도해 CRM 개요는 뜨지만, 어드민 쓰기가 있었거나 300초가 지난 뒤의 조회마다 무거운 집계 재계산(실측 콜 평균 약 1초)을 동기로 기다리는 옛 동작으로 돌아가고 호출마다 실패 왕복이 한 번 더 붙는다.",
  },
  // ── Compass 연동 브리지 2차(2026-09-14) ─────────────────────────────────
  // 전부 warning — 아직 소비 코드가 어드민에 없고, Compass(lib/homeBridge.ts)는 뷰가 없으면
  // available:false 로 조용히 비켜 간다. compass_lead_* 두 뷰는 Compass 배포(crm.lead_refs·
  // crm.lead_contact_facts_v 생성) 뒤 이 마이그레이션을 재실행해야 생긴다(to_regclass 가드).
  // norm_phone_key() 는 역브리지 뷰가 호출하므로 뷰 프로브가 함수 존재까지 함께 증명한다.
  {
    kind: "table",
    table: "compass_lead_refs_v",
    label: "Compass 시스템 간 링크 브리지 뷰(crm.lead_refs)",
    columns: ["lead_id", "system", "external_id", "matched_by", "created_at"],
    migration: "supabase/migrations/20260914_compass_integration_bridge.sql",
    severity: "warning",
    impact:
      "홈페이지 리드·leadgen·채널톡 대화가 어느 Compass 리드에 붙었는지 id 로 알 수 없어 전화 키 폴백 매칭만 남는다. Compass 배포 뒤 재실행이 필요하다.",
  },
  {
    kind: "table",
    table: "compass_lead_contact_v",
    label: "Compass 리드별 연락 사실 브리지 뷰(crm.lead_contact_facts_v)",
    columns: ["lead_id", "latest_inflow_at", "first_attempt_at", "first_connected_at", "missed_since_inflow", "sms_since_inflow"],
    migration: "supabase/migrations/20260914_compass_integration_bridge.sql",
    severity: "warning",
    impact:
      "어드민이 Compass 와 같은 '연락함' 정의를 읽을 수 없어 활동 body 를 따로 해석해야 한다. Compass 배포 뒤 재실행이 필요하다.",
  },
  {
    kind: "table",
    table: "home_owner_directory_v",
    label: "담당자 디렉터리 역브리지 뷰(admin_profiles → Compass)",
    columns: ["display_name", "crm_owner_key", "crm_owner_aliases", "neo_owner_id", "crm_sort_order"],
    migration: "supabase/migrations/20260914_compass_integration_bridge.sql",
    severity: "warning",
    impact: "Compass 가 담당자 ↔ NEO owner 매핑을 어드민 원본에서 읽지 못하고 자체 상수를 계속 쓴다.",
  },
  {
    kind: "table",
    table: "home_neo_accounts_v",
    label: "NEO 고객 요약 역브리지 뷰(crm_neo_customer_snapshots → Compass)",
    columns: ["source_system", "account_id", "owner_name", "phone_key", "expire_at", "risk_level"],
    migration: "supabase/migrations/20260914_compass_integration_bridge.sql",
    severity: "warning",
    impact: "Compass 네오CRM 푸시 전 '이미 NEO 고객' 검사와 리드 상세 NEO 패널이 비활성으로 남는다.",
  },
  {
    kind: "table",
    table: "home_site_leads_v",
    label: "홈페이지 문의 집계 역브리지 뷰(leads → Compass, PII 제외)",
    columns: ["phone_key", "n", "last_at", "last_inflow_at", "last_source", "last_status"],
    migration: "supabase/migrations/20260914_compass_integration_bridge.sql",
    severity: "warning",
    impact: "Compass 리드 상세에 '홈페이지 문의 N건'이 표시되지 않는다.",
  },
  {
    kind: "table",
    table: "home_channel_contacts_v",
    label: "채널톡 상담 집계 역브리지 뷰(channel_conversations → Compass, 본문 제외)",
    columns: ["phone_key", "conversations", "messages", "last_message_at", "matched_home_lead"],
    migration: "supabase/migrations/20260914_compass_integration_bridge.sql",
    severity: "warning",
    impact: "Compass 리드 상세에 '채널톡 N건'이 표시되지 않는다.",
  },
  // ── 하드웨어 배송 예정 확정 v3(2026-09-14) ─────────────────────────────
  // 예정 행을 FOR UPDATE 로 잠그고 출고를 기록하는 쓰기 함수라 실행 프로브를 금지하고 pg_proc·권한만 본다.
  {
    kind: "rpc",
    functionName: "confirm_hardware_planned_movement_v3",
    label: "하드웨어 배송 예정 확정 v3(앱 계산 로트 배정·로트 미지정 허용) RPC",
    catalogIdentityTypes: "uuid, text, date, integer, jsonb",
    serviceRoleOnly: true,
    migration: "supabase/migrations/20260914_hardware_confirm_planned_v3.sql",
    impact:
      "앱이 v2로 폴백하는데, v2는 lot_no 칸에서만 로트를 찾아 lot_no가 빈 예정 출고(운영 원본 전부)를 확정하지 못한다.",
  },
  // ── 결제 없는 도입 신청 접수(2026-07-27) ────────────────────────────────
  // 쇼룸 예약(위)은 테이블 프로브가 있었는데 같은 성격의 checkout_requests 는 계약에
  // 아예 없었다 — 어드민 접수 큐가 두 접수를 같은 화면에서 다루게 되면서 둘의 적용
  // 여부가 한 화면의 가용성을 결정하므로 같은 수준으로 맞춘다.
  {
    kind: "table",
    table: "checkout_requests",
    label: "결제 없는 도입 신청 접수 저장소",
    columns: ["id", "kind", "items", "total_amount", "org", "name", "phone", "status", "lead_id"],
    migration: "supabase/migrations/20260727_checkout_requests.sql",
    impact:
      "결제창의 주문 신청이 저장되지 않아 500 으로 끊긴다(lib/checkout-requests.ts 는 저장 실패만 500 으로 올린다).",
  },
  {
    kind: "table",
    table: "checkout_requests",
    label: "도입 신청 설치·배송 주소 컬럼",
    columns: ["address"],
    migration: "supabase/migrations/20260727_checkout_requests_address.sql",
    impact: "하드웨어 신청이 주소를 필수로 보내는데 컬럼이 없어 insert 가 42703 으로 실패한다.",
  },
  {
    kind: "table",
    table: "checkout_requests",
    label: "도입 신청 설치 유형 컬럼(스탠드/벽걸이)",
    columns: ["install_type"],
    migration: "supabase/migrations/20260727_checkout_requests_install_type.sql",
    impact: "설치 방식이 기록되지 않아 담당자가 현장 준비물을 알 수 없다.",
  },
  {
    kind: "anon",
    table: "checkout_requests",
    label: "도입 신청 접수 anon 차단(RLS deny-all)",
    migration: "supabase/migrations/20260727_checkout_requests.sql",
    impact: "신청자 연락처·설치 주소·주문 금액이 anon 키로 읽힌다.",
  },
  {
    kind: "table",
    table: "checkout_requests",
    label: "도입 신청 리드 자격 필드(직책·학원 규모)",
    columns: ["role", "academy_size"],
    migration: "supabase/migrations/20260921_checkout_requests_lead_qualifiers.sql",
    impact:
      "어드민 접수 큐(lib/repositories/checkout-requests-admin.ts)가 두 컬럼을 select 해 목록·상세 조회가 42703 으로 실패한다. 공개 신청은 두 컬럼을 빼고 다시 저장되지만(lib/checkout-requests.ts 폴백) 직책·학원 규모는 리드 쪽(leads.role·leads.size)에만 남는다.",
  },
  {
    kind: "anon",
    table: "showroom_bookings",
    label: "쇼룸 예약 접수 anon 차단(RLS deny-all)",
    migration: "supabase/migrations/20260829_showroom_bookings.sql",
    impact: "방문자 이름·연락처·방문 일정이 anon 키로 읽힌다.",
  },
  // ── 재유입 병합 전화 정규화 키(2026-09-14) ──────────────────────────────
  // phone_key가 없어도 findLeadsByContacts()가 원문/숫자만 비교 폴백으로 계속 동작하므로
  // (기능은 안 죽는다) severity는 warning — 다만 그 폴백은 서식이 다른 같은 번호를 놓친다.
  {
    kind: "table",
    table: "leads",
    label: "재유입 병합 전화 정규화 키(phone_key, 생성 컬럼) + 마지막 유입 시각",
    columns: ["id", "phone_key", "last_inflow_at"],
    migration: "supabase/migrations/20260914_leads_phone_key.sql",
    severity: "warning",
    impact:
      "없으면 재유입 병합이 원문/숫자만 비교 폴백으로 동작해 서식이 다른 같은 번호를 못 잡는다.",
  },
  // ── Meta 리드애즈 단일 수신(2026-09-15) ─────────────────────────────────
  // 전부 warning — 적용 전에는 어드민이 모드를 못 읽어 'admin'(지금 경로)으로 돌고, Compass 는 뷰가 없으면
  // witness 단계를 건너뛴다(동작 불변). compass_meta_* 두 뷰는 Compass 배포(crm.meta_leadgen_submissions·
  // crm.meta_leadgen_failures 생성) 뒤 재실행해야 생긴다(to_regclass 가드).
  // 함수 9개는 쓰기·잠금 함수(eligible 은 복합 타입 인자)라 실행하지 않고 카탈로그(pg_proc + EXECUTE 권한)로만 본다.
  // 카탈로그 프로브는 SUPABASE_ACCESS_TOKEN 이 있어야 판정된다(없으면 warning 으로 남는다).
  // 인자 없는 meta_lead_mirror_health() 는 카탈로그 프로브(빈 시그니처)로 표현할 수 없어 home_meta_receiver_health_v
  // 프로브가 대신한다 — 그 뷰가 함수를 부르므로 함수 존재와 service_role EXECUTE 까지 함께 증명한다(읽기 전용).
  {
    kind: "table",
    table: "meta_leadgen_cutover",
    label: "Meta 리드 수신 전환 스위치(단일 행 — mode·mirror_since·부수효과·폴백 기한)",
    columns: ["id", "mode", "shadow_since", "mirror_since", "compass_started_at", "compass_ended_at", "side_effects", "fallback_after_minutes", "updated_by"],
    migration: "supabase/migrations/20260915_meta_leadgen_single_receiver.sql",
    severity: "warning",
    impact:
      "어드민 웹훅이 모드를 읽지 못해 항상 admin(지금 경로)으로 돈다 — shadow·compass 전환 불가. 미러·폴백 크론(meta-lead-mirror)은 건너뛰지 않고 스위치 읽기 실패로 매 실행 failed(500)로 끝난다.",
  },
  {
    kind: "table",
    table: "meta_leadgen_cutover_history",
    label: "Meta 리드 수신 전환 이력(추가만)",
    columns: ["id", "at", "kind", "from_mode", "to_mode", "actor", "note", "snapshot"],
    migration: "supabase/migrations/20260915_meta_leadgen_single_receiver.sql",
    severity: "warning",
    impact: "meta_leadgen_set_mode·set_options 가 이력을 남기지 못해 실패한다(전환 불가).",
  },
  {
    kind: "table",
    table: "meta_lead_mirror_state",
    label: "Meta 리드 미러 크론 심장박동·경보 스로틀",
    columns: ["id", "last_run_at", "last_run_status", "last_summary", "alert_state"],
    migration: "supabase/migrations/20260915_meta_leadgen_single_receiver.sql",
    severity: "warning",
    impact: "미러 크론 심장박동이 기록되지 않아 Compass hourly-sync 가 compass 모드에서 크론 정지로 판정한다.",
  },
  {
    kind: "table",
    table: "meta_lead_mirror_ledger",
    label: "Meta leadgen → public.leads 미러 원장(leadgen 당 최대 1행)",
    columns: ["leadgen_id", "origin", "state", "public_lead_id", "compass_lead_id", "received_at", "attempts", "side_effects_done_at"],
    migration: "supabase/migrations/20260915_meta_leadgen_single_receiver.sql",
    severity: "warning",
    impact: "Compass 제출 미러·어드민 폴백이 중복 없이 행을 만들 수 없다(compass 모드 전환 전제).",
  },
  {
    kind: "table",
    table: "meta_leadgen_receipts",
    label: "어드민 앱 웹훅 수신 증인(leadgen id 만, PII 없음)",
    columns: ["leadgen_id", "page_id", "form_id", "ad_id", "first_received_at", "deliveries", "mode_at_receipt"],
    migration: "supabase/migrations/20260915_meta_leadgen_single_receiver.sql",
    severity: "warning",
    impact: "shadow·compass 모드의 증인 기록이 실패한다 — compass 모드면 웹훅이 인라인 저장으로 떨어지고 폴백·증인 공백 가져오기가 눈을 잃는다.",
  },
  {
    kind: "table",
    table: "compass_meta_submissions_v",
    label: "Compass leadgen 제출 브리지 뷰(crm.meta_leadgen_submissions, form_answers 허용 키·45일)",
    columns: ["leadgen_id", "lead_id", "outcome", "via", "ad_id", "ad_name", "adset_id", "adset_name", "campaign_id", "campaign_name", "form_id", "page_id", "platform", "submitted_at", "received_at", "form_answers"],
    migration: "supabase/migrations/20260915_meta_leadgen_single_receiver.sql",
    severity: "warning",
    impact:
      "미러가 Compass 제출을 읽지 못해 compass 모드에서 광고 리드 행이 생기지 않는다(폴백은 lead_refs 흔적 기준으로만 동작). Compass 배포 뒤 재실행이 필요하다.",
  },
  {
    kind: "table",
    table: "compass_meta_leadgen_failures_v",
    label: "Compass leadgen 실패 보관 브리지 뷰(식별자·시각·시도 수만)",
    columns: ["leadgen_id", "lead_specific", "first_seen_at", "last_seen_at", "attempts"],
    migration: "supabase/migrations/20260915_meta_leadgen_single_receiver.sql",
    severity: "warning",
    impact: "건강 지표 h1b(Compass 실패 보관에 있는 증인)가 빠진다. Compass 배포 뒤 재실행이 필요하다.",
  },
  {
    kind: "table",
    table: "home_meta_leadgen_receipts_v",
    label: "수신 증인 역브리지 뷰(어드민 → Compass)",
    columns: ["leadgen_id", "page_id", "form_id", "first_received_at", "mode_at_receipt"],
    migration: "supabase/migrations/20260915_meta_leadgen_single_receiver.sql",
    severity: "warning",
    impact: "Compass 가 자기가 못 받은 leadgen(증인 공백)을 실패 보관으로 가져오지 못한다.",
  },
  {
    kind: "table",
    table: "home_meta_receiver_health_v",
    label: "Meta 리드 수신 건강 한 줄 역브리지 뷰(meta_lead_mirror_health() 포함)",
    columns: ["mode", "heartbeat_at", "stale_minutes", "at_risk", "admin_only_saved", "mirror_backlog_30m"],
    migration: "supabase/migrations/20260915_meta_leadgen_single_receiver.sql",
    severity: "warning",
    impact:
      "Compass hourly-sync 가 at_risk·심장박동을 읽지 못한다 — 한 번이라도 shadow·compass 를 본 뒤라면 witnessOk:false 로 빨간불. 어드민 미러 크론의 건강 경보도 멈춘다.",
  },
  {
    kind: "rpc",
    functionName: "meta_leadgen_set_mode",
    label: "모드 전환 함수(admin↔shadow→compass→admin)",
    catalogIdentityTypes: "text, text, text, timestamp with time zone",
    serviceRoleOnly: true,
    migration: "supabase/migrations/20260915_meta_leadgen_single_receiver.sql",
    severity: "warning",
    impact: "SQL 로 모드를 바꿀 수 없다(전환·롤백 불가 — 롤백은 env META_LEADGEN_FORCE_ADMIN 만 남는다).",
  },
  {
    kind: "rpc",
    functionName: "meta_leadgen_set_options",
    label: "부수효과 토글·폴백 기한 변경 함수",
    catalogIdentityTypes: "jsonb, text, text",
    serviceRoleOnly: true,
    migration: "supabase/migrations/20260915_meta_leadgen_single_receiver.sql",
    severity: "warning",
    impact: "부수효과 토글·fallback_after_minutes 를 바꿀 수 없다(기본값으로만 돈다).",
  },
  {
    kind: "rpc",
    functionName: "meta_lead_mirror_eligible",
    label: "미러 대상 창 판정 함수",
    catalogIdentityTypes: "meta_leadgen_cutover, timestamp with time zone",
    serviceRoleOnly: true,
    migration: "supabase/migrations/20260915_meta_leadgen_single_receiver.sql",
    severity: "warning",
    impact: "미러 적용·건강 H2 가 실패한다.",
  },
  {
    kind: "rpc",
    functionName: "meta_leadgen_record_receipts",
    label: "수신 증인 기록 RPC",
    catalogIdentityTypes: "jsonb, text",
    serviceRoleOnly: true,
    migration: "supabase/migrations/20260915_meta_leadgen_single_receiver.sql",
    severity: "warning",
    impact: "shadow·compass 모드 웹훅의 증인 기록이 실패한다(compass 모드면 인라인 저장으로 떨어진다).",
  },
  {
    kind: "rpc",
    functionName: "meta_lead_mirror_adopt",
    label: "어드민 웹훅 행 원장 편입 함수",
    catalogIdentityTypes: "timestamp with time zone",
    serviceRoleOnly: true,
    migration: "supabase/migrations/20260915_meta_leadgen_single_receiver.sql",
    severity: "warning",
    impact: "미러·폴백이 경계 전 어드민 행을 흡수하지 못해 같은 leadgen 이 2행이 될 수 있다.",
  },
  {
    kind: "rpc",
    functionName: "meta_lead_mirror_apply",
    label: "Compass 제출 미러 적용 RPC(한 호출 = 한 트랜잭션)",
    catalogIdentityTypes: "jsonb",
    serviceRoleOnly: true,
    migration: "supabase/migrations/20260915_meta_leadgen_single_receiver.sql",
    severity: "warning",
    impact: "compass 모드에서 광고 리드가 public.leads 에 들어오지 않는다.",
  },
  {
    kind: "rpc",
    functionName: "meta_lead_fallback_claim",
    label: "어드민 폴백 선점 RPC",
    catalogIdentityTypes: "integer",
    serviceRoleOnly: true,
    migration: "supabase/migrations/20260915_meta_leadgen_single_receiver.sql",
    severity: "warning",
    impact: "Compass 에 흔적이 없는 증인을 어드민 토큰으로 저장하지 못한다(at_risk 가 쌓인다).",
  },
  {
    kind: "rpc",
    functionName: "meta_lead_fallback_finish",
    label: "어드민 폴백 결과 기록 RPC",
    catalogIdentityTypes: "text, text, uuid, text",
    serviceRoleOnly: true,
    migration: "supabase/migrations/20260915_meta_leadgen_single_receiver.sql",
    severity: "warning",
    impact: "폴백 결과를 원장에 닫지 못해 같은 증인을 다시 선점한다.",
  },
  {
    kind: "rpc",
    functionName: "meta_lead_mirror_mark_side_effects",
    label: "미러 행 부수효과 완료 표시 RPC",
    catalogIdentityTypes: "text[]",
    serviceRoleOnly: true,
    migration: "supabase/migrations/20260915_meta_leadgen_single_receiver.sql",
    severity: "warning",
    impact: "미러 행 부수효과가 끝나도 표시되지 않아 H6 경보가 계속 난다.",
  },
  // ── CRM 저장 세그먼트(세그먼트 허브, 2026-09-25) ────────────────────────
  // 두 표 모두 RLS deny-all(정책 없음 — service_role 만 읽고 쓴다). '내 것은 소유자만'·'자동 태그는 관리자만'은 API 가
  // 강제하고, 로그인 세션(authenticated)으로 PostgREST 를 직접 불러도 읽히거나 바뀌지 않는다.
  // anon 프로브는 두지 않는다 — 빈 표에서는 '검증 불가' warning 이 나와 --strict 를 흔든다(crm_region_assignments 관례).
  {
    kind: "table",
    table: "crm_saved_segments",
    label: "CRM 저장 세그먼트(조건·공유 범위·자동 태그 설정)",
    columns: [
      "id",
      "name",
      "spec",
      "spec_version",
      "spec_hash",
      "visibility",
      "owner_user_id",
      "auto_tag_enabled",
      "auto_tag_label",
      "auto_untag",
      "last_count",
      "last_evaluated_at",
      "archived_at",
    ],
    migration: "supabase/migrations/20260925_crm_saved_segments.sql",
    impact:
      "세그먼트 허브가 '미적용' 안내로 내려가 저장·공유를 못 하고, 매일 자동 태그(디스패처 KST 06시 슬롯)가 건너뛴다. 통합 목록·조건 칩·CSV는 영향 없다.",
  },
  {
    kind: "table",
    table: "crm_saved_segment_daily",
    label: "저장 세그먼트 일별 건수·자동 태그 실행 기록",
    columns: ["segment_id", "snapshot_date", "total", "spec_hash", "flags", "auto_tag_status", "tagged", "untagged", "run_trigger"],
    migration: "supabase/migrations/20260925_crm_saved_segments.sql",
    impact: "8주 추이가 비고, 자동 태그 실행 결과(붙임·뗌·건너뛴 사유)가 남지 않는다.",
  },
  {
    kind: "table",
    table: "quote_team_templates",
    label: "견적 팀 템플릿(품목·기본 조건·공유 범위)",
    columns: [
      "id", "name", "product_line", "source_template_id", "items", "defaults", "scope", "show_in_menu",
      "owner_user_id", "owner_name", "archived_at", "archived_by", "created_by", "updated_by", "created_at", "updated_at",
    ],
    migration: "supabase/migrations/20261021_quote_team_templates.sql",
    severity: "warning",
    impact: "기본 견적은 유지되지만 팀 템플릿 저장·수정·보관은 503으로 차단된다.",
  },
  {
    kind: "table",
    table: "sales_orders",
    label: "오더(견적 승인 → 하드웨어 승인 → 오더번호·배송 예정)",
    columns: [
      "id", "order_no", "status", "needs_hardware_approval", "quote_document_id", "quote_version_id", "quote_number",
      "deal_id", "customer_id", "customer_name", "lines", "total_amount", "currency", "accepted_via",
      "requested_by", "requested_at", "decided_by", "decided_at", "decision_reason", "planned_movement_ids",
    ],
    migration: "supabase/migrations/20261022_sales_orders.sql",
    severity: "warning",
    impact:
      "견적 승인은 그대로 되지만 오더가 만들어지지 않아 하드웨어 승인 대기·오더번호·배송 예정 자동 생성이 멈춘다(하드웨어 탭은 '미적용' 안내).",
  },
  {
    kind: "table",
    table: "distributor_settlements",
    label: "총판 정산(총판용 견적서·미수금)",
    columns: [
      "id", "quote_document_id", "deal_id", "fulfillment_mode", "source_version_id", "issued_version_id", "distributor_name",
      "distributor_email", "issue_trigger", "auto_email", "lines", "total_amount", "customer_total_amount",
      "status", "paid_amount", "due_date", "issued_at", "issue_reason", "share_token", "email_status",
      "review_required_reason", "cancelled_at", "installed_at", "updated_at",
    ],
    migration: "supabase/migrations/20261023_distributor_settlements.sql",
    severity: "warning",
    impact: "고객 견적은 유지되지만 원가 설정·총판 견적서 발행·미수금 추적이 503으로 차단된다.",
  },
  {
    kind: "table",
    table: "distributor_settlements",
    label: "총판 견적서 확인·발행 후 수정·할인·문구",
    columns: ["distributor_confirmed_at", "distributor_confirmed_name", "revised_at", "discount", "document_text"],
    migration: "supabase/migrations/20261124_distributor_settlement_confirm_revise.sql",
    severity: "warning",
    impact: "총판 정산은 그대로 동작하지만 총판의 링크 확인 버튼, 발행 후 금액 수정, 총판 견적서 할인·제목·기타사항 저장이 '적용 필요'로 막힌다.",
  },
  {
    kind: "table",
    table: "distributor_settlement_payments",
    label: "총판 입금 기록",
    columns: ["id", "settlement_id", "amount", "paid_on", "memo", "created_by", "created_at"],
    migration: "supabase/migrations/20261023_distributor_settlements.sql",
    severity: "warning",
    impact: "총판 입금 기록이 503으로 차단돼 미수금이 줄지 않는다.",
  },
  {
    kind: "table",
    table: "distributor_price_templates",
    label: "원가 템플릿",
    columns: ["id", "name", "rules", "notes", "archived_at", "updated_at"],
    migration: "supabase/migrations/20261023_distributor_settlements.sql",
    severity: "warning",
    impact: "원가은 직접 입력만 되고 템플릿 저장·적용이 503으로 차단된다.",
  },
  {
    kind: "table",
    table: "hardware_movements",
    label: "하드웨어 원장 — 재고관리 프로세스 칸(유형·무상·회수 연결·CRM 고객·담당 계정·반납 예정일)",
    columns: [
      "outbound_type", "is_free", "return_of_movement_id", "customer_id", "owner_user_id", "created_by_user_id",
      "expected_return_at",
    ],
    migration: "supabase/migrations/20261028_hardware_inventory_process.sql",
    severity: "warning",
    impact:
      "하드웨어 대시보드는 그대로 보이지만 출고 유형·회수 연결·본인 건 판정·물류번호 직접 선택 저장이 실패하고 판매대시보드가 유형을 추정으로만 센다.",
  },
  {
    kind: "table",
    table: "hardware_items",
    label: "하드웨어 품목 — 물류번호 관리 여부·판매대시보드 묶음",
    columns: ["lot_tracked", "report_group", "sort_order"],
    migration: "supabase/migrations/20261028_hardware_inventory_process.sql",
    severity: "warning",
    impact: "모든 품목을 물류번호 관리 품목으로 보고(액세서리·터치펜도 물류번호 요구) 판매대시보드 고정 행이 비어 보인다.",
  },
  {
    kind: "table",
    table: "blog_posts",
    label: "블로그 글 내용 변경 시각(content_updated_at)",
    columns: ["id", "content_updated_at"],
    migration: "supabase/migrations/20261028_blog_posts_content_updated_at.sql",
    // 사이트맵·RSS 조회는 컬럼 없음(42703)을 감지해 updated_at 으로 폴백한다 — 공개 화면은 죽지 않는다.
    severity: "warning",
    impact:
      "사이트맵 lastmod·블로그 JSON-LD dateModified·RSS lastBuildDate 가 계속 updated_at 을 따라, 대표 글·공개 토글만 해도 '수정됨'으로 나간다(화면·저장은 정상).",
  },
  {
    kind: "table",
    table: "branch_sync_runs",
    label: "시트 동기화 실행 기록 — 출처 칸(runtime: 환경·배포·커밋·리전)",
    columns: ["runtime"],
    migration: "supabase/migrations/20261028_branch_sync_runs_runtime.sql",
    severity: "warning",
    impact:
      "동기화는 그대로 돈다(컬럼 없이 다시 기록). 다만 어느 환경·배포가 쓴 런인지 남지 않아, 운영 밖 쓰기 사고(2026-10-15 활성 임포트 진동)를 사후에 가려낼 수 없다.",
  },
  // ── 장부 반영 → REV 시트 쓰기 감사 기록(2026-10-23) ─────────────────────
  // RLS deny-all(정책 없음 — service_role 만). DELETE·TRUNCATE 금지, UPDATE 는 상태 칸만(트리거).
  {
    kind: "table",
    table: "branch_sales_ledger_sheet_writes",
    label: "매출 장부 → REV 시트 쓰기 감사 기록",
    columns: [
      "id", "draft_id", "batch_id", "status", "code", "row_id", "sheet_row", "ledger_month", "cells",
      "actor", "error", "entry_id", "created_at", "written_at", "updated_at",
    ],
    migration: "supabase/migrations/20261023_branch_rev_sheet_writes.sql",
    severity: "warning",
    impact:
      "시트 쓰기 스위치(BRANCH_REV_SHEET_WRITE_ENABLED)가 꺼져 있으면 영향 없다. 켜져 있으면 감사 행을 못 남겨 시트 쓰기가 전부 500으로 막힌다(장부·시트는 그대로).",
  },
  {
    kind: "table",
    table: "branch_ledger_alert_checks",
    label: "매출 장부 알림 탭 — 매니저 확인(체크) 기록",
    columns: ["alert_key", "status", "fingerprint", "manager", "checked_by", "checked_by_user_id", "checked_at"],
    migration: "supabase/migrations/20261205_branch_ledger_alert_checks.sql",
    severity: "warning",
    impact:
      "없으면 알림 탭의 확인 표시가 각자 브라우저에만 저장된다(다른 사람에게 안 보임). 알림 자체와 시트 · 장부 숫자는 그대로다.",
  },
  {
    kind: "rpc",
    functionName: "apply_branch_sales_ledger_draft_if_unchanged",
    label: "시트 쓰기 반영 전용 장부 적용(초안이 그대로일 때만)",
    // 장부에 쓰는 함수라 실행 프로브를 하지 않는다 — pg_proc/권한만 확인한다.
    catalogIdentityTypes: "uuid, text, timestamp with time zone",
    serviceRoleOnly: true,
    migration: "supabase/migrations/20261023_branch_rev_sheet_writes.sql",
    severity: "warning",
    impact:
      "시트 쓰기 스위치가 켜져 있으면 시트에 쓴 뒤 장부 기록이 전부 실패한다(db_apply_failed) — 켜기 전에 반드시 적용한다. 꺼져 있으면 영향 없다.",
  },
  // ── GA4 리드 품질 신호(2026-11-02) ─────────────────────────────────────
  // 리드 저장은 ga_client_id·ga_session_id·ga_ad_consent 를 선택 컬럼으로 다뤄 미적용에도 죽지 않는다.
  // 다만 그 기간 제출의 client_id 는 다시 얻을 수 없어 품질 신호를 영영 못 보낸다 — naver_ad 와 같은 이유로 blocker.
  {
    kind: "table",
    table: "leads",
    label: "GA4 리드 품질 신호 컬럼(ga_client_id·ga_session_id·ga_ad_consent·ga_qualify_sent_at·ga_close_sent_at)",
    columns: ["id", "ga_client_id", "ga_session_id", "ga_ad_consent", "ga_qualify_sent_at", "ga_close_sent_at"],
    migration: "supabase/migrations/20261102_leads_ga_quality_signals.sql",
    impact:
      "제출 시 GA client_id 가 저장되지 않고(리드 저장 자체는 성공), qualify_lead·close_convert_lead 선점 UPDATE 가 실패해 품질 신호가 하나도 나가지 않는다. 그 기간 리드는 사후에 신호를 보낼 방법이 없다.",
  },
  // ── 메타 리드 단계 신호(2026-11-04) ────────────────────────────────────
  // 기본 꺼짐(META_CRM_SIGNAL_ENABLED). 표가 없으면 크론이 보내지 않고 failed 로 알린다 — 켜기 전에 적용한다.
  {
    kind: "table",
    table: "meta_crm_signal_events",
    label: "메타 리드 단계 신호 예약·발송 기록(같은 메타 리드·같은 단계 한 번)",
    columns: ["leadgen_id", "stage", "event_time", "reserved_at", "sent_at"],
    migration: "supabase/migrations/20261104_meta_crm_signal_events.sql",
    severity: "warning",
    impact:
      "META_CRM_SIGNAL_ENABLED 를 켜도 크론이 원장을 읽지 못해 아무것도 보내지 않는다(cron/meta-crm-signal 500). 꺼져 있으면 영향 없다.",
  },
  {
    kind: "table",
    table: "chatbot_session_labels",
    label: "챗봇 대화 라벨(의도·기관·단계·온도 — Claude Haiku)",
    columns: ["session_id", "answer_event_id", "intent", "segment", "stage", "temperature", "session_temperature", "handoff"],
    migration: "supabase/migrations/20261112_chatbot_claude_labels.sql",
    severity: "warning",
    impact:
      "CHATBOT_LABELING_ENABLED(또는 CHATBOT_PROVIDER=claude)를 켜도 라벨링이 조용히 건너뛴다 — 대화 라벨이 쌓이지 않는다. 꺼져 있으면 영향 없다.",
  },
  {
    kind: "table",
    table: "chatbot_llm_usage",
    label: "챗봇 Claude 호출 사용량·추정 비용(일·월 예산 가드)",
    columns: ["kind", "model", "input_tokens", "output_tokens", "usd", "session_id", "created_at"],
    migration: "supabase/migrations/20261112_chatbot_claude_labels.sql",
    severity: "warning",
    impact:
      "CHATBOT_PROVIDER=claude 일 때 일·월 예산을 인스턴스 메모리 합계로만 잰다 — 서버리스 인스턴스가 여럿이면 상한을 넘겨 쓸 수 있다. gemini 면 영향 없다.",
  },
  {
    kind: "rpc",
    functionName: "chatbot_llm_usage_sum",
    label: "챗봇 Claude 사용량 합계 RPC(예산 가드)",
    // 읽기 전용 합계지만 id 인자가 없어 실행 프로브 규약(0-UUID)에 맞지 않는다 — 카탈로그·권한만 본다.
    catalogIdentityTypes: "timestamp with time zone",
    serviceRoleOnly: true,
    migration: "supabase/migrations/20261112_chatbot_claude_labels.sql",
    severity: "warning",
    impact: "chatbot_llm_usage 와 같다 — 예산 가드가 인스턴스 메모리 합계로만 돈다.",
  },
  {
    kind: "table",
    table: "partner_settlement_snapshots",
    label: "총판 정산 스냅샷(쿼드러닝 계정 잔액)",
    columns: ["partner", "snapshot", "generated_at", "updated_by", "updated_at"],
    migration: "supabase/migrations/20261123_partner_settlement_snapshots.sql",
    minimumRows: 1,
    seedCommand: "node --env-file=.env.local scripts/upload-partner-settlement-snapshot.mjs <snapshot.json>",
    severity: "warning",
    impact:
      "총판 미수금 탭의 쿼드러닝 보드가 '아직 올라오지 않았다' 한 줄로 바뀌고 Overview 정산 잔액 카드가 사라진다. 견적별 총판 미수금은 그대로다.",
  },
  {
    kind: "table",
    table: "internal_team_contacts",
    label: "한국팀·본사 담당자 표(갈매봇 담당자 안내)",
    columns: [
      "id",
      "org",
      "area",
      "role",
      "name",
      "deputy",
      "channel",
      "prep",
      "admin_link",
      "note",
      "confirmed_at",
      "confirmed_by",
      "active",
      "sort_order",
      "created_at",
      "updated_at",
    ],
    migration: "supabase/migrations/20261126_internal_team_contacts.sql",
    severity: "warning",
    impact:
      "갈매봇·위컴 1:1 의 한국 지사 업무 담당자 안내가 지금처럼 역할·계정 권한으로만 답하고 카드에 '담당자 표를 읽지 못했습니다'가 붙는다. 설정 › 담당자 표는 적용 안내만 보이고 저장은 503.",
  },
]

export function probeName(probe: SchemaProbe): string {
  if (probe.kind === "rpc") return `${probe.functionName}()`
  if (probe.kind === "anon") return `${probe.table} (anon)`
  return probe.table
}

/** PostgREST가 컬럼 부재로 돌려주는 신호 — 테이블 부재(42P01/PGRST205)와 구분한다. */
export function isMissingColumnMessage(message: string): boolean {
  return /42703|column .* does not exist|could not find the '.*' column/i.test(message)
}

export function isMissingTableMessage(message: string): boolean {
  return /42P01|PGRST205|could not find the table|relation .* does not exist/i.test(message)
}

function remedyFor(result: SchemaProbeResult, cause: "missing" | "empty"): string {
  if (cause === "empty") {
    return result.seedCommand
      ? `데이터 이관 실행: ${result.seedCommand}`
      : `${result.name} 초기 데이터를 넣으세요.`
  }
  return `${result.migration} 를 프로덕션 DB에 적용하세요.`
}

/**
 * 프로브 결과를 ok / warning / blocked 로 분류한다.
 * - 스키마 부재(테이블·컬럼·RPC) = blocked. 마이그레이션을 적용해야 한다.
 * - 스키마는 맞는데 행이 minimumRows 미만 = warning. 이관 스크립트만 남았다.
 */
export function summarizeSchemaProbes(results: SchemaProbeResult[]): SchemaProbeSummary {
  const ok: SchemaProbeResult[] = []
  const warning: SchemaProbeIssue[] = []
  const blocked: SchemaProbeIssue[] = []

  for (const result of results) {
    if (result.skipped) {
      warning.push({
        name: result.name,
        label: result.label,
        message: "anon 키가 없어 건너뜀",
        migration: result.migration,
        remedy: "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY 를 설정하면 실제 노출 여부까지 검증합니다.",
      })
      continue
    }

    if (result.anonVisibleRows !== undefined) {
      if (result.anonVisibleRows > 0) {
        blocked.push({
          name: result.name,
          label: result.label,
          message: `anon 키로 금지 대상 ${result.anonVisibleRows}건이 읽힙니다`,
          migration: result.migration,
          remedy: remedyFor(result, "missing"),
          impact: result.impact,
        })
        continue
      }
      // 금지 대상 행이 0건이면 anon이 0건을 보는 것만으로는 아무것도 증명하지 않는다.
      // 다만 deny-all 프로브는 Management API로 RLS + 공개 SELECT 정책 부재를 직접 확인할 수 있다.
      if (!result.forbiddenRowsExist) {
        if (result.metadataProtected === true) {
          ok.push(result)
          continue
        }
        if (result.metadataProtected === false) {
          blocked.push({
            name: result.name,
            label: result.label,
            message: `RLS 메타데이터 보호 실패${result.metadataEvidence ? ` — ${result.metadataEvidence}` : ""}`,
            migration: result.migration,
            remedy: remedyFor(result, "missing"),
            impact: result.impact,
          })
          continue
        }
        warning.push({
          name: result.name,
          label: result.label,
          message: "검증 불가 — 금지 대상 행이 0건이라 차단 여부를 확인할 수 없습니다",
          migration: result.migration,
          remedy: "대상 데이터가 생긴 뒤 다시 실행하거나 RLS 상태를 직접 확인하세요.",
        })
        continue
      }
      ok.push(result)
      continue
    }

    if (result.error) {
      const issue: SchemaProbeIssue = {
        name: result.name,
        label: result.label,
        message: result.error,
        migration: result.migration,
        remedy: remedyFor(result, "missing"),
        impact: result.impact,
      }
      if (result.severity === "warning") warning.push(issue)
      else blocked.push(issue)
      continue
    }

    if (
      result.minimumRows !== undefined &&
      result.count !== null &&
      result.count < result.minimumRows
    ) {
      warning.push({
        name: result.name,
        label: result.label,
        message: `행 ${result.count}건 — 최소 ${result.minimumRows}건 필요`,
        migration: result.migration,
        remedy: remedyFor(result, "empty"),
        impact: result.impact,
      })
      continue
    }

    ok.push(result)
  }

  return {
    status: blocked.length > 0 ? "blocked" : warning.length > 0 ? "warning" : "ok",
    ok,
    warning,
    blocked,
  }
}
