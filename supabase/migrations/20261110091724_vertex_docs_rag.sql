-- Isolated Vertex embedding space. Existing docs_ai_chunks.embedding is untouched.
-- Apply manually only after review; Vertex retrieval remains opt-in.
create table if not exists public.docs_vertex_embeddings (
  chunk_id uuid primary key references public.docs_ai_chunks(id) on delete cascade,
  source_fingerprint text not null,
  embedding extensions.vector(1536) not null,
  model text not null default 'gemini-embedding-001' check (model = 'gemini-embedding-001'),
  updated_at timestamptz not null default now()
);
alter table public.docs_vertex_embeddings enable row level security;
revoke all on public.docs_vertex_embeddings from public, anon, authenticated;
grant select, insert, update, delete on public.docs_vertex_embeddings to service_role;

create index if not exists docs_vertex_embeddings_hnsw_idx
  on public.docs_vertex_embeddings using hnsw (embedding extensions.vector_cosine_ops);

-- A lease serializes the bounded paid backfill. Crashed jobs become retryable.
create table if not exists public.docs_vertex_backfill_lease (
  singleton boolean primary key default true check (singleton),
  holder uuid not null,
  expires_at timestamptz not null
);
alter table public.docs_vertex_backfill_lease enable row level security;
revoke all on public.docs_vertex_backfill_lease from public, anon, authenticated;
grant select, insert, update, delete on public.docs_vertex_backfill_lease to service_role;

create or replace function public.claim_docs_vertex_backfill(lease_holder uuid)
returns boolean language plpgsql security invoker set search_path = public as $$
declare accepted boolean;
begin
  insert into public.docs_vertex_backfill_lease(singleton, holder, expires_at)
  values (true, lease_holder, now() + interval '10 minutes')
  on conflict (singleton) do update set holder = excluded.holder, expires_at = excluded.expires_at
    where docs_vertex_backfill_lease.expires_at < now()
  returning true into accepted;
  return coalesce(accepted, false);
end $$;

create or replace function public.release_docs_vertex_backfill(lease_holder uuid)
returns void language sql security invoker set search_path = public as $$
  delete from public.docs_vertex_backfill_lease where holder = lease_holder;
$$;

-- Public/published/non-noindex corpus only: no internal document leaves the DB.
create or replace function public.pending_docs_vertex_embeddings(after_id uuid, page_size integer)
returns table (id uuid, heading text, content text, source_fingerprint text)
language sql stable security invoker set search_path = public as $$
  select c.id, c.heading, c.content, md5(coalesce(c.heading, '') || chr(10) || c.content)
  from public.docs_ai_chunks c
  join public.docs_articles a on a.id = c.article_id
  left join public.docs_vertex_embeddings e on e.chunk_id = c.id
  where a.status = 'published' and a.visibility in ('public', 'unlisted') and a.noindex = false
    and coalesce(c.metadata->>'visibility', '') <> 'internal'
    and coalesce(a.category_id, '') not in ('internal-canon', 'cs-knowledge')
    and (after_id is null or c.id > after_id)
    and (e.chunk_id is null or e.source_fingerprint <> md5(coalesce(c.heading, '') || chr(10) || c.content)
      or extensions.vector_norm(e.embedding) = 0)
  order by c.id limit least(greatest(page_size, 1), 50);
$$;

-- The source must still match after the provider call, and the lease must still be held.
create or replace function public.store_docs_vertex_embedding(
  lease_holder uuid, source_chunk_id uuid, source_fingerprint text, vector_text text
) returns boolean language plpgsql security invoker set search_path = public, extensions as $$
declare stored boolean;
begin
  if extensions.vector_norm(vector_text::extensions.vector(1536)) = 0 then
    raise exception 'Vertex embedding must be nonzero';
  end if;
  insert into public.docs_vertex_embeddings(chunk_id, source_fingerprint, embedding)
  select c.id, store_docs_vertex_embedding.source_fingerprint, vector_text::extensions.vector(1536)
  from public.docs_ai_chunks c join public.docs_articles a on a.id = c.article_id
  where c.id = source_chunk_id
    and a.status = 'published' and a.visibility in ('public', 'unlisted') and a.noindex = false
    and coalesce(c.metadata->>'visibility', '') <> 'internal'
    and coalesce(a.category_id, '') not in ('internal-canon', 'cs-knowledge')
    and md5(coalesce(c.heading, '') || chr(10) || c.content) = store_docs_vertex_embedding.source_fingerprint
    and exists (select 1 from public.docs_vertex_backfill_lease l where l.holder = lease_holder and l.expires_at > now())
  on conflict (chunk_id) do update set source_fingerprint = excluded.source_fingerprint,
    embedding = excluded.embedding, updated_at = now()
  returning true into stored;
  return coalesce(stored, false);
end $$;

create or replace function public.match_docs_vertex_chunks(query_embedding text, match_count integer default 8)
returns table (id uuid, article_id uuid, heading text, content text, metadata jsonb,
  category_id text, slug text, title text, canonical_path text, similarity double precision)
language sql stable security invoker set search_path = public, extensions as $$
  select c.id, c.article_id, c.heading, c.content, c.metadata,
    a.category_id, a.slug, a.title, a.canonical_path,
    1 - (e.embedding <=> query_embedding::extensions.vector(1536)) as similarity
  from public.docs_vertex_embeddings e
  join public.docs_ai_chunks c on c.id = e.chunk_id
  join public.docs_articles a on a.id = c.article_id
  where a.status = 'published' and a.visibility in ('public', 'unlisted') and a.noindex = false
    and coalesce(c.metadata->>'visibility', '') <> 'internal'
    and coalesce(a.category_id, '') not in ('internal-canon', 'cs-knowledge')
    and extensions.vector_norm(e.embedding) > 0
    and e.source_fingerprint = md5(coalesce(c.heading, '') || chr(10) || c.content)
  order by e.embedding <=> query_embedding::extensions.vector(1536)
  limit least(greatest(match_count, 1), 50);
$$;

-- Read-only deployment check; does not return document text or embeddings.
create or replace function public.check_docs_vertex_readiness()
returns jsonb language sql stable security invoker set search_path = public, extensions, pg_catalog as $$
  with corpus as (
    select c.id, md5(coalesce(c.heading, '') || chr(10) || c.content) as fingerprint
    from public.docs_ai_chunks c join public.docs_articles a on a.id = c.article_id
    where a.status = 'published' and a.visibility in ('public', 'unlisted') and a.noindex = false
      and coalesce(c.metadata->>'visibility', '') <> 'internal'
      and coalesce(a.category_id, '') not in ('internal-canon', 'cs-knowledge')
  ), coverage as (
    select count(*)::integer as eligible,
      count(e.chunk_id) filter (where e.source_fingerprint = corpus.fingerprint and extensions.vector_norm(e.embedding) > 0)::integer as fresh
    from corpus left join public.docs_vertex_embeddings e on e.chunk_id = corpus.id
  ), funcs as (
    select unnest(array[
      to_regprocedure('public.claim_docs_vertex_backfill(uuid)'),
      to_regprocedure('public.release_docs_vertex_backfill(uuid)'),
      to_regprocedure('public.pending_docs_vertex_embeddings(uuid,integer)'),
      to_regprocedure('public.store_docs_vertex_embedding(uuid,uuid,text,text)'),
      to_regprocedure('public.match_docs_vertex_chunks(text,integer)'),
      to_regprocedure('public.check_docs_vertex_readiness()')
    ]) as fn
  )
  select jsonb_build_object(
    'eligible', coverage.eligible,
    'fresh', coverage.fresh,
    'pending', coverage.eligible - coverage.fresh,
    'index_ready', exists (
      select 1 from pg_index i join pg_class idx on idx.oid = i.indexrelid
      join pg_am am on am.oid = idx.relam
      where idx.relname = 'docs_vertex_embeddings_hnsw_idx'
        and i.indrelid = 'public.docs_vertex_embeddings'::regclass and i.indisvalid and i.indisready
        and am.amname = 'hnsw' and pg_get_indexdef(idx.oid) like '%vector_cosine_ops%'
    ),
    'vector_1536', exists (
      select 1 from pg_attribute where attrelid = 'public.docs_vertex_embeddings'::regclass
        and attname = 'embedding' and not attisdropped and atttypmod = 1536
        and atttypid = 'extensions.vector'::regtype
    ),
    'tables_restricted', (
      select bool_and(c.relrowsecurity
        and not has_table_privilege('anon', c.oid, 'SELECT, INSERT, UPDATE, DELETE')
        and not has_table_privilege('authenticated', c.oid, 'SELECT, INSERT, UPDATE, DELETE')
        and has_table_privilege('service_role', c.oid, 'SELECT')
        and has_table_privilege('service_role', c.oid, 'INSERT')
        and has_table_privilege('service_role', c.oid, 'UPDATE')
        and has_table_privilege('service_role', c.oid, 'DELETE'))
      from pg_class c where c.oid in ('public.docs_vertex_embeddings'::regclass, 'public.docs_vertex_backfill_lease'::regclass)
    ),
    'functions_restricted', (
      select bool_and(coalesce(has_function_privilege('service_role', fn, 'EXECUTE'), false)
        and not coalesce(has_function_privilege('anon', fn, 'EXECUTE'), true)
        and not coalesce(has_function_privilege('authenticated', fn, 'EXECUTE'), true)) from funcs
    )
  ) from coverage;
$$;

revoke all on function public.claim_docs_vertex_backfill(uuid) from public, anon, authenticated;
revoke all on function public.release_docs_vertex_backfill(uuid) from public, anon, authenticated;
revoke all on function public.pending_docs_vertex_embeddings(uuid, integer) from public, anon, authenticated;
revoke all on function public.store_docs_vertex_embedding(uuid, uuid, text, text) from public, anon, authenticated;
revoke all on function public.match_docs_vertex_chunks(text, integer) from public, anon, authenticated;
revoke all on function public.check_docs_vertex_readiness() from public, anon, authenticated;
grant execute on function public.claim_docs_vertex_backfill(uuid) to service_role;
grant execute on function public.release_docs_vertex_backfill(uuid) to service_role;
grant execute on function public.pending_docs_vertex_embeddings(uuid, integer) to service_role;
grant execute on function public.store_docs_vertex_embedding(uuid, uuid, text, text) to service_role;
grant execute on function public.match_docs_vertex_chunks(text, integer) to service_role;
grant execute on function public.check_docs_vertex_readiness() to service_role;
notify pgrst, 'reload schema';
