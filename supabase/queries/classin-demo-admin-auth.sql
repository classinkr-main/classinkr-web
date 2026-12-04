-- Apply separately to the isolated classin-home-test Supabase project.
begin;
set local lock_timeout = '4s';

do $$
begin
  if to_regclass('public.classin_demo_bootstrap') is null then
    raise exception 'Expected the isolated ClassIn test project';
  end if;
  if not exists (select from public.classin_demo_bootstrap where id = 'classin-home-test') then
    raise exception 'Expected the isolated ClassIn test project';
  end if;
end
$$;

alter table public.admin_profiles
  add column if not exists demo_auth_snapshot_at timestamptz,
  add column if not exists demo_access_until timestamptz;

-- This ANDs with the ordinary self-read policy for test Auth users. Server
-- authorization uses the user-scoped profile, so refresh tokens cannot extend
-- a mirrored admin's access without another live production authorization.
drop policy if exists classin_demo_admin_lease on public.admin_profiles;
create policy classin_demo_admin_lease on public.admin_profiles
  as restrictive for select to authenticated using (demo_access_until > now());

create table if not exists public.classin_demo_consumed_admin_grants (
  jti text primary key check (jti ~ '^[A-Za-z0-9_-]{43}$'),
  expires_at timestamptz not null
);
alter table public.classin_demo_consumed_admin_grants enable row level security;
create index if not exists classin_demo_consumed_admin_grants_expiry_idx
  on public.classin_demo_consumed_admin_grants (expires_at);
revoke all on public.classin_demo_consumed_admin_grants from public, anon, authenticated, service_role;

create or replace function public.classin_demo_claim_admin_grant(
  p_jti text,
  p_expires_at timestamptz
)
returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  if p_jti is null or p_jti !~ '^[A-Za-z0-9_-]{43}$'
    or p_expires_at is null or p_expires_at <= now() or p_expires_at > now() + interval '70 seconds'
  then
    return false;
  end if;

  -- Successful logins clean up spent grants. No scheduled job is needed.
  delete from public.classin_demo_consumed_admin_grants where expires_at < now() - interval '1 day';
  insert into public.classin_demo_consumed_admin_grants(jti, expires_at)
    values (p_jti, p_expires_at) on conflict do nothing;
  return found;
end
$$;

revoke all on function public.classin_demo_claim_admin_grant(text, timestamptz) from public, anon, authenticated;
grant execute on function public.classin_demo_claim_admin_grant(text, timestamptz) to service_role;

create or replace function public.classin_demo_sync_admin_profile(
  p_user_id uuid,
  p_display_name text,
  p_role text,
  p_capabilities text[],
  p_nav_preset text,
  p_nav_overrides jsonb,
  p_snapshot_at timestamptz
)
returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  if p_role is null or p_role not in ('SUPER_ADMIN', 'ADMIN')
    or nullif(btrim(p_display_name), '') is null
    or p_snapshot_at is null or p_snapshot_at <= now() or p_snapshot_at > now() + interval '70 seconds'
    or not exists (
      select from auth.users
      where id = p_user_id
        and email_confirmed_at is not null
        and email ~ '^classin-demo-[a-f0-9]{32}@classin\.invalid$'
        and raw_app_meta_data ->> 'classin_demo_source_user_id' = p_user_id::text
    )
  then
    return false;
  end if;

  insert into public.admin_profiles (
    user_id, display_name, role, status, capabilities, nav_preset, nav_overrides,
    demo_auth_snapshot_at, demo_access_until
  )
  values (
    p_user_id, p_display_name, p_role, 'ACTIVE', coalesce(p_capabilities, '{}'::text[]),
    p_nav_preset, coalesce(p_nav_overrides, '{}'::jsonb), p_snapshot_at,
    least(p_snapshot_at + interval '7 hours 59 minutes', now() + interval '8 hours')
  )
  on conflict (user_id) do update
    set display_name = excluded.display_name,
        role = excluded.role,
        status = excluded.status,
        capabilities = excluded.capabilities,
        nav_preset = excluded.nav_preset,
        nav_overrides = excluded.nav_overrides,
        demo_auth_snapshot_at = excluded.demo_auth_snapshot_at,
        demo_access_until = excluded.demo_access_until,
        updated_at = now()
    -- A profile established outside this flow is never adopted by SSO. Older
    -- handoffs also cannot overwrite newer role or capability snapshots.
    where public.admin_profiles.demo_auth_snapshot_at < excluded.demo_auth_snapshot_at;
  return found;
end
$$;

revoke all on function public.classin_demo_sync_admin_profile(uuid, text, text, text[], text, jsonb, timestamptz)
  from public, anon, authenticated;
grant execute on function public.classin_demo_sync_admin_profile(uuid, text, text, text[], text, jsonb, timestamptz)
  to service_role;

notify pgrst, 'reload schema';
commit;
