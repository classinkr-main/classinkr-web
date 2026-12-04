-- 기존 글은 현재 발행 상태와 일정을 유지하고 전체 공개 범위로 시작한다.
begin;
set local lock_timeout = '4s';

-- Keep the table identity, keys, triggers, data and dependencies. Pre-release applications
-- keep the old name and can never enumerate a restricted article, even with BYPASSRLS.
do $$
begin
  if to_regclass('public.blog_post_records') is null then
    alter table public.blog_posts rename to blog_post_records;
  end if;
end
$$;

alter table public.blog_post_records
  add column if not exists visibility text not null default 'public'
    check (visibility in ('public', 'unlisted', 'managers')),
  add column if not exists share_token uuid;

alter table public.blog_post_records
  drop constraint if exists blog_posts_share_token_scope,
  add constraint blog_posts_share_token_scope check ((visibility = 'unlisted') = (share_token is not null));

create unique index if not exists blog_posts_share_token_unique
  on public.blog_post_records (share_token) where share_token is not null;

create or replace function public.blog_posts_set_share_token()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.visibility <> 'unlisted' then
    new.share_token := null;
  elsif tg_op = 'INSERT' then
    new.share_token := gen_random_uuid();
  elsif old.visibility <> 'unlisted'
      or (old.deleted_at is null and new.deleted_at is not null)
      or (upper(old.status::text) = 'PUBLISHED' and upper(new.status::text) <> 'PUBLISHED') then
    new.share_token := gen_random_uuid();
  else
    new.share_token := old.share_token;
  end if;
  return new;
end;
$$;

revoke all on function public.blog_posts_set_share_token() from public;
drop trigger if exists blog_posts_set_share_token on public.blog_post_records;
create trigger blog_posts_set_share_token before insert or update on public.blog_post_records
  for each row execute function public.blog_posts_set_share_token();

alter table public.blog_post_records enable row level security;
drop policy if exists "Public can view published posts" on public.blog_post_records;
drop policy if exists "Public reads published posts" on public.blog_post_records;
create policy "Public can view published posts" on public.blog_post_records
  for select to anon, authenticated using (
    upper(status::text) = 'PUBLISHED' and deleted_at is null
    and (published_at is null or published_at <= now()) and visibility = 'public'
  );

-- 다른 permissive 정책이 추가돼도 공개 테이블로 일부 공개 글을 열거할 수 없게 한다.
drop policy if exists "Limit direct blog reads to public posts" on public.blog_post_records;
create policy "Limit direct blog reads to public posts" on public.blog_post_records
  as restrictive for select to anon, authenticated using (
    upper(status::text) = 'PUBLISHED' and deleted_at is null
    and (published_at is null or published_at <= now()) and visibility = 'public'
  );

-- Invoker applies the caller’s base-table privileges and RLS in addition to the
-- view predicate. The check option also covers writes by old service-role clients.
create or replace view public.blog_posts
with (security_invoker = true, security_barrier = true) as
  select * from public.blog_post_records where visibility = 'public'
with local check option;

-- Keep existing row-level write policies for direct public-scope clients, and
-- fence them on the renamed table as well. Service-role requests bypass RLS.
drop policy if exists "Limit direct blog writes to public scope" on public.blog_post_records;
create policy "Limit direct blog writes to public scope" on public.blog_post_records
  as restrictive for all to anon, authenticated
  using (visibility = 'public') with check (visibility = 'public');
revoke truncate, references, trigger on public.blog_post_records from public, anon, authenticated;
grant select on public.blog_post_records to anon, authenticated;
grant select, insert, update, delete on public.blog_post_records to service_role;
revoke all on public.blog_posts from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.blog_posts to anon, authenticated, service_role;
notify pgrst, 'reload schema';

commit;
