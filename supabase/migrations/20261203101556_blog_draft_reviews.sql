begin;
set local lock_timeout = '4s';

create table if not exists public.blog_draft_reviews (
  id uuid primary key,
  post_id uuid not null references public.blog_post_records(id) on delete cascade,
  author_name text not null,
  author_user_id uuid,
  comment text not null check (length(comment) <= 2000),
  suggestion text not null check (length(suggestion) <= 1500),
  quote text not null check (length(quote) <= 1500),
  from_pos integer,
  to_pos integer,
  source_hash text,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by text,
  check (length(trim(comment)) > 0 or length(trim(suggestion)) > 0),
  check (
    (from_pos is null and to_pos is null and source_hash is null and quote = '' and suggestion = '')
    or (from_pos is not null and to_pos is not null and from_pos >= 1 and to_pos > from_pos
      and source_hash is not null and source_hash ~ '^[0-9a-f]{64}$' and length(quote) > 0)
  )
);
create index if not exists blog_draft_reviews_post_created_idx on public.blog_draft_reviews(post_id, created_at desc);
alter table public.blog_draft_reviews enable row level security;
revoke all on public.blog_draft_reviews from public, anon, authenticated, service_role;
grant select, insert on public.blog_draft_reviews to service_role;
grant update (resolved_at, resolved_by) on public.blog_draft_reviews to service_role;

-- Serialize the review write against publication, deletion and changes to the anchored source.
create or replace function public.guard_blog_draft_review() returns trigger language plpgsql
  security invoker set search_path = '' as $$
declare
  markdown text;
begin
  select coalesce(content_markdown, '') into markdown from public.blog_post_records
    where id = new.post_id and status in ('DRAFT', 'IN_REVIEW') and deleted_at is null for share;
  if not found then
    raise exception 'Draft unavailable' using errcode = 'BR001';
  end if;
  if tg_op = 'INSERT' and new.source_hash is not null and
     new.source_hash <> encode(sha256(convert_to(markdown, 'UTF8')), 'hex') then
    raise exception 'Draft content changed' using errcode = 'BR002';
  end if;
  if tg_op = 'UPDATE' and old.resolved_at is not null then
    return old;
  end if;
  return new;
end
$$;
revoke all on function public.guard_blog_draft_review() from public, anon, authenticated;
drop trigger if exists blog_draft_reviews_guard on public.blog_draft_reviews;
create trigger blog_draft_reviews_guard before insert or update on public.blog_draft_reviews
  for each row execute function public.guard_blog_draft_review();

notify pgrst, 'reload schema';
commit;
