-- 장부 "알림" 탭의 매니저 확인(체크) 기록 — 2026-12-05.
-- 알림 자체는 시트(CRM 점검 탭 · '2. 매출' ✓ 칸)에서 매번 다시 읽고, 이 표는 "누가 언제 봤다"만 남긴다.
-- status = 확인 결과: fixed(확인 · 시트 수정함) · hq_requested(확인 · 본사에 수정 요청) · not_issue(문제 없는데 알림이 뜸).
-- fingerprint = 확인할 때의 숫자(예: CRM/매출시트 금액). 숫자가 바뀌면 확인이 풀린 것으로 본다(화면 판정).
-- 수동 적용(docs/active/db-migration-runbook.md). 적용 전에는 API 가 available:false 를 돌려주고 화면은 이 브라우저에만 저장한다.
begin;
create table if not exists public.branch_ledger_alert_checks (
  alert_key    text primary key check (char_length(alert_key) between 1 and 300),
  status       text not null default 'fixed' check (status in ('fixed', 'hq_requested', 'not_issue')),
  fingerprint  text not null check (char_length(fingerprint) <= 200),
  manager      text,
  checked_by   text not null,
  checked_by_user_id text,
  checked_at   timestamptz not null default now()
);
create index if not exists branch_ledger_alert_checks_checked_at on public.branch_ledger_alert_checks (checked_at desc);
alter table public.branch_ledger_alert_checks enable row level security;
revoke all on public.branch_ledger_alert_checks from public, anon, authenticated;
grant select, insert, update, delete on public.branch_ledger_alert_checks to service_role;
commit;
