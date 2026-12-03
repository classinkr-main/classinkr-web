create table if not exists public.weekly_crm_alert_delivery (
  period date not null,
  mode text not null check (mode in ('weekly','sample')),
  status text not null check (status in ('sending','sent','rejected')),
  updated_at timestamptz not null default now(),
  primary key (period, mode)
);
alter table public.weekly_crm_alert_delivery enable row level security;
revoke all on public.weekly_crm_alert_delivery from public, anon, authenticated;
grant select, insert, update on public.weekly_crm_alert_delivery to service_role;
