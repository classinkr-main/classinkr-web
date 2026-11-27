create table if not exists public.public_page_request_snapshot (
  id smallint primary key check (id = 1),
  generated_at timestamptz not null,
  daily jsonb not null check (
    jsonb_typeof(daily) = 'array' and jsonb_array_length(daily) = 30
  )
);

alter table public.public_page_request_snapshot enable row level security;

revoke all on table public.public_page_request_snapshot from public, anon, authenticated, service_role;
grant select, insert, update on table public.public_page_request_snapshot to service_role;
