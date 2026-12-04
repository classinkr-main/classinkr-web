begin;
alter table public.weekly_crm_alert_delivery drop constraint weekly_crm_alert_delivery_mode_check,
  add constraint weekly_crm_alert_delivery_mode_check check (
    mode = 'monthly' or mode ~ '^(weekly|sample(:[0-9a-f-]{36})?)(:mention:[0-9a-f]{64})?$'
  );

-- Expose only operational counts; the original review can include CRM record IDs.
create function public.monthly_crm_sync_checks(p_now timestamptz, p_sources text[])
returns jsonb language sql stable security definer set search_path = '' as $$
  with bounds as (
    select date_trunc('month', p_now at time zone 'Asia/Seoul') at time zone 'Asia/Seoul' as month_start,
           date_trunc('day', p_now at time zone 'Asia/Seoul') at time zone 'Asia/Seoul' as day_start
  ), review as (
    select hash::jsonb->'snapshot' as s from crm.sync_state where key = 'neocrm:review'
  ), run as (
    select status, finished_at, cursor_value from public.external_crm_sync_runs, bounds w
    where source_system = 'xiaoshouyi' and trigger = 'cron' and object_api_key in ('all','__sync_lock__')
      and started_at between w.day_start and p_now
    order by started_at desc limit 1
  ), snapshot as (
    select max(calculated_at) as calculated from public.crm_neo_customer_snapshots where source_system = 'xiaoshouyi'
  )
  select jsonb_build_object(
    'compass', (select case when (s->>'checkedAt')::timestamptz between p_now - interval '24 hours' and p_now
      and jsonb_typeof(s->'findings')='array' and jsonb_typeof(s->'notices')='array'
      then jsonb_build_object('reviewTypes', jsonb_array_length(s->'findings'), 'warnings', jsonb_array_length(s->'notices')) end from review),
    'adminRun', (select case when status='success' and cursor_value='complete' then 0 else 1 end from run),
    'adminSnapshot', (select case when calculated between w.day_start and p_now
      and calculated >= coalesce((select finished_at from run), w.day_start) then 0 else 1 end from snapshot, bounds w),
    'unlinked', (select count(*) from public.leads l, bounds w
      where l.created_at between w.month_start and p_now - interval '10 minutes'
        and (l.source::text = any(p_sources) or (l.source::text='newsletter' and nullif(trim(l.lead_magnet),'') is not null))
        and not exists (select 1 from public.compass_lead_refs_v r where r.system='home_lead' and r.external_id=l.id::text))
  );
$$;
revoke all on function public.monthly_crm_sync_checks(timestamptz,text[]) from public, anon, authenticated;
grant execute on function public.monthly_crm_sync_checks(timestamptz,text[]) to service_role;
commit;
