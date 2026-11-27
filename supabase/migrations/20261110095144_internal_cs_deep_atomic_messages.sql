-- One immutable marker per request and stage. Markers outlive a removed message
-- so deletion cannot accidentally make a replay create a second message.
create table public.internal_cs_deep_message_stages (
  request_id uuid not null references public.internal_cs_deep_generation_requests(request_id) on delete cascade,
  stage text not null check (stage in ('user', 'assistant')),
  message_id uuid not null,
  primary key (request_id, stage)
);
alter table public.internal_cs_deep_message_stages enable row level security;
revoke all on public.internal_cs_deep_message_stages from public, anon, authenticated;
grant select, insert, update, delete on public.internal_cs_deep_message_stages to service_role;

create or replace function public.store_internal_cs_deep_message(
  target_conversation_id uuid,
  target_request_id uuid,
  lease_holder uuid,
  request_deadline timestamptz,
  stage text,
  message_data jsonb
) returns setof public.internal_cs_messages
language plpgsql security invoker set search_path = public, pg_catalog as $$
declare
  lease_expires timestamptz;
  prior_message_id uuid;
  stored public.internal_cs_messages%rowtype;
  actor text;
  content_text text;
begin
  if target_conversation_id is null or target_request_id is null or lease_holder is null
    or request_deadline is null or stage not in ('user', 'assistant') or stage is null
    or jsonb_typeof(message_data) is distinct from 'object' then
    raise exception 'invalid deep message request';
  end if;

  -- Serialize each stage against release, expiry and a successor lease.
  select l.expires_at into lease_expires
  from public.internal_cs_deep_generation_leases l
  where l.conversation_id = target_conversation_id and l.holder = lease_holder and l.request_id = target_request_id
  for update;
  if not found or lease_expires <= clock_timestamp() or request_deadline <= clock_timestamp()
    or request_deadline > lease_expires then
    raise exception 'deep generation lease or deadline unavailable';
  end if;

  perform 1 from public.internal_cs_deep_generation_requests r
  where r.request_id = target_request_id and r.conversation_id = target_conversation_id
    and r.expires_at > clock_timestamp() for update;
  if not found then raise exception 'deep generation request unavailable'; end if;

  if message_data->>'role' is distinct from stage
    or message_data->>'conversation_id' is distinct from target_conversation_id::text
    or jsonb_typeof(message_data->'source_refs') is distinct from 'array'
    or jsonb_typeof(message_data->'metadata') is distinct from 'object' then
    raise exception 'invalid deep message data';
  end if;
  actor := nullif(btrim(message_data->>'created_by'), '');
  content_text := nullif(btrim(message_data->>'content'), '');
  if actor is null or content_text is null then raise exception 'invalid deep message data'; end if;

  select s.message_id into prior_message_id from public.internal_cs_deep_message_stages s
  where s.request_id = target_request_id and s.stage = store_internal_cs_deep_message.stage;
  if found then
    select m.* into stored from public.internal_cs_messages m
    where m.id = prior_message_id and m.conversation_id = target_conversation_id and m.role = stage;
    if not found then raise exception 'previous deep message unavailable'; end if;
  else
    if stage = 'assistant' and not exists (
      select 1 from public.internal_cs_deep_message_stages s
      where s.request_id = target_request_id and s.stage = 'user'
    ) then raise exception 'user stage required'; end if;

    insert into public.internal_cs_messages (
      conversation_id, role, content, visibility, model_provider, model_name, model_mode,
      source_refs, metadata, review_state, created_by
    ) values (
      target_conversation_id, stage, content_text, 'internal',
      case when stage = 'assistant' then nullif(btrim(message_data->>'model_provider'), '') else null end,
      case when stage = 'assistant' then nullif(btrim(message_data->>'model_name'), '') else null end,
      case when stage = 'assistant' then nullif(btrim(message_data->>'model_mode'), '') else null end,
      message_data->'source_refs', message_data->'metadata',
      case when stage = 'assistant' then 'pending' else 'not_required' end, actor
    ) returning * into stored;

    update public.internal_cs_conversations c set
      last_message_at = stored.created_at,
      updated_by = actor,
      status = case when stage = 'assistant' then 'waiting_review' else c.status end
    where c.id = target_conversation_id;
    if not found then raise exception 'conversation unavailable'; end if;

    insert into public.internal_cs_deep_message_stages(request_id, stage, message_id)
    values (target_request_id, stage, stored.id);
  end if;

  -- Raise instead of returning so late writes are rolled back together.
  if request_deadline <= clock_timestamp() or lease_expires <= clock_timestamp() then
    raise exception 'deep generation deadline exceeded';
  end if;
  return next stored;
end $$;

revoke all on function public.store_internal_cs_deep_message(uuid, uuid, uuid, timestamptz, text, jsonb) from public, anon, authenticated;
grant execute on function public.store_internal_cs_deep_message(uuid, uuid, uuid, timestamptz, text, jsonb) to service_role;
notify pgrst, 'reload schema';
