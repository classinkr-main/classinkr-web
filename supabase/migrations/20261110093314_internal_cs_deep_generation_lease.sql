-- Per-conversation lease and per-request replay guard for the optional paid deep
-- admin generation path. No prompt, response, customer data, or tokens stored.
create table public.internal_cs_deep_generation_leases (
  conversation_id uuid primary key references public.internal_cs_conversations(id) on delete cascade,
  holder uuid not null,
  request_id uuid not null,
  expires_at timestamptz not null
);
create table public.internal_cs_deep_generation_requests (
  request_id uuid primary key,
  conversation_id uuid not null references public.internal_cs_conversations(id) on delete cascade,
  expires_at timestamptz not null
);
create index internal_cs_deep_generation_requests_expiry_idx on public.internal_cs_deep_generation_requests(expires_at);
alter table public.internal_cs_deep_generation_leases enable row level security;
alter table public.internal_cs_deep_generation_requests enable row level security;
revoke all on public.internal_cs_deep_generation_leases from public, anon, authenticated;
revoke all on public.internal_cs_deep_generation_requests from public, anon, authenticated;
grant select, insert, update, delete on public.internal_cs_deep_generation_leases to service_role;
grant select, insert, update, delete on public.internal_cs_deep_generation_requests to service_role;

create or replace function public.claim_internal_cs_deep_generation(
  target_conversation_id uuid, target_request_id uuid, lease_holder uuid
) returns text language plpgsql security invoker set search_path = public, pg_catalog as $$
declare acquired boolean; registered boolean;
begin
  if target_conversation_id is null or target_request_id is null or lease_holder is null then
    raise exception 'missing lease identifier';
  end if;

  -- Bounded incremental cleanup avoids unbounded history without a separate cron.
  delete from public.internal_cs_deep_generation_requests where request_id in (
    select r.request_id from public.internal_cs_deep_generation_requests r
    where r.expires_at <= clock_timestamp()
    order by r.expires_at limit 100 for update skip locked
  );

  if exists (select 1 from public.internal_cs_deep_generation_requests r
             where r.request_id = target_request_id and r.expires_at > clock_timestamp()) then
    return 'duplicate';
  end if;

  insert into public.internal_cs_deep_generation_leases(conversation_id, holder, request_id, expires_at)
  values (target_conversation_id, lease_holder, target_request_id, clock_timestamp() + interval '120 seconds')
  on conflict (conversation_id) do update set holder = excluded.holder, request_id = excluded.request_id, expires_at = excluded.expires_at
    where internal_cs_deep_generation_leases.expires_at <= clock_timestamp()
  returning true into acquired;
  if not coalesce(acquired, false) then return 'busy'; end if;

  delete from public.internal_cs_deep_generation_requests r
    where r.request_id = target_request_id and r.expires_at <= clock_timestamp();
  insert into public.internal_cs_deep_generation_requests(request_id, conversation_id, expires_at)
  values (target_request_id, target_conversation_id, clock_timestamp() + interval '24 hours')
  on conflict (request_id) do nothing returning true into registered;
  if not coalesce(registered, false) then
    delete from public.internal_cs_deep_generation_leases l
      where l.conversation_id = target_conversation_id and l.holder = lease_holder;
    return 'duplicate';
  end if;
  return 'claimed';
end $$;

create or replace function public.release_internal_cs_deep_generation(
  target_conversation_id uuid, lease_holder uuid
) returns boolean language plpgsql security invoker set search_path = public, pg_catalog as $$
declare released boolean;
begin
  delete from public.internal_cs_deep_generation_leases l
    where l.conversation_id = target_conversation_id and l.holder = lease_holder
    returning true into released;
  return coalesce(released, false);
end $$;

revoke all on function public.claim_internal_cs_deep_generation(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.release_internal_cs_deep_generation(uuid, uuid) from public, anon, authenticated;
grant execute on function public.claim_internal_cs_deep_generation(uuid, uuid, uuid) to service_role;
grant execute on function public.release_internal_cs_deep_generation(uuid, uuid) to service_role;
notify pgrst, 'reload schema';
