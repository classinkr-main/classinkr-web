begin;
alter table public.weekly_crm_alert_delivery
  add column manager_names text[] not null default '{}',
  drop constraint weekly_crm_alert_delivery_mode_check,
  add constraint weekly_crm_alert_delivery_mode_check check (
    mode ~ '^(weekly|sample(:[0-9a-f-]{36})?)(:mention:[0-9a-f]{64})?$'
  );

-- Only verified WeCom bindings belong here. No directory entry means no mention.
create table public.weekly_crm_alert_wecom_members (
  manager_name text primary key,
  wecom_user_id text unique check (wecom_user_id ~ '^[A-Za-z0-9_.@-]{1,64}$' and lower(wecom_user_id) <> '@all'),
  mobile text unique check (mobile ~ '^\+?[0-9]{7,15}$'),
  check (num_nonnulls(wecom_user_id, mobile) = 1)
);
alter table public.weekly_crm_alert_wecom_members enable row level security;
revoke all on public.weekly_crm_alert_wecom_members from public, anon, authenticated;
grant select on public.weekly_crm_alert_wecom_members to service_role;
commit;
