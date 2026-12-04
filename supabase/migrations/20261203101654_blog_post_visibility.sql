-- 기존 글은 현재 발행 상태와 일정을 유지하고 전체 공개 범위로 시작한다.
begin;

alter table public.blog_posts
  add column if not exists visibility text not null default 'public'
    check (visibility in ('public', 'unlisted', 'managers')),
  add column if not exists share_token uuid;

alter table public.blog_posts
  drop constraint if exists blog_posts_share_token_scope,
  add constraint blog_posts_share_token_scope check ((visibility = 'unlisted') = (share_token is not null));

create unique index if not exists blog_posts_share_token_unique
  on public.blog_posts (share_token) where share_token is not null;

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
drop trigger if exists blog_posts_set_share_token on public.blog_posts;
create trigger blog_posts_set_share_token before insert or update on public.blog_posts
  for each row execute function public.blog_posts_set_share_token();

alter table public.blog_posts enable row level security;
drop policy if exists "Public can view published posts" on public.blog_posts;
drop policy if exists "Public reads published posts" on public.blog_posts;
create policy "Public can view published posts" on public.blog_posts
  for select to anon, authenticated using (
    upper(status::text) = 'PUBLISHED' and deleted_at is null
    and (published_at is null or published_at <= now()) and visibility = 'public'
  );

-- 다른 permissive 정책이 추가돼도 공개 테이블로 일부 공개 글을 열거할 수 없게 한다.
drop policy if exists "Limit direct blog reads to public posts" on public.blog_posts;
create policy "Limit direct blog reads to public posts" on public.blog_posts
  as restrictive for select to anon, authenticated using (
    upper(status::text) = 'PUBLISHED' and deleted_at is null
    and (published_at is null or published_at <= now()) and visibility = 'public'
  );

commit;
