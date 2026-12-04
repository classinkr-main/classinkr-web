-- Run against an isolated database with the blog schema, anon/authenticated roles and visibility migration.
begin;

grant usage on schema public to anon, authenticated;
grant select on public.blog_posts to anon, authenticated;
insert into public.blog_posts (slug, title, status, visibility, published_at, deleted_at)
values
  ('vis-public', 'Public', 'PUBLISHED', 'public', null, null),
  ('vis-shared', 'Shared', 'PUBLISHED', 'unlisted', null, null),
  ('vis-staff', 'Staff', 'PUBLISHED', 'managers', null, null),
  ('vis-draft', 'Draft', 'DRAFT', 'public', null, null),
  ('vis-scheduled', 'Scheduled', 'PUBLISHED', 'public', now() + interval '1 day', null),
  ('vis-trash', 'Trash', 'PUBLISHED', 'public', null, now());

do $$
declare
  original uuid;
  actual uuid;
begin
  select share_token into strict original from public.blog_posts where slug = 'vis-shared';
  update public.blog_posts set share_token = gen_random_uuid(), title = 'Edited' where slug = 'vis-shared'
    returning share_token into actual;
  if actual is distinct from original or actual is null then raise exception 'editing changed token'; end if;

  update public.blog_posts set visibility = 'managers' where slug = 'vis-shared' returning share_token into actual;
  if actual is not null then raise exception 'retained revoked token'; end if;
  update public.blog_posts set visibility = 'unlisted', share_token = original where slug = 'vis-shared'
    returning share_token into actual;
  if actual = original or actual is null then raise exception 'reused revoked token'; end if;

  original := actual;
  update public.blog_posts set status = 'DRAFT' where slug = 'vis-shared' returning share_token into actual;
  if actual = original or actual is null then raise exception 'unpublish did not revoke token'; end if;
  update public.blog_posts set status = 'PUBLISHED' where slug = 'vis-shared';
  original := actual;
  update public.blog_posts set deleted_at = now() where slug = 'vis-shared' returning share_token into actual;
  if actual = original or actual is null then raise exception 'trash did not revoke token'; end if;
  update public.blog_posts set deleted_at = null where slug = 'vis-shared';

  insert into public.blog_posts (slug, title, visibility, share_token) values
    ('vis-forged', 'Forged', 'unlisted', original) returning share_token into actual;
  if actual = original or actual is null then raise exception 'client chose token'; end if;
end $$;

-- An additional permissive policy cannot broaden the public boundary.
create policy test_permissive_blog_read on public.blog_posts for select using (true);
set local role anon;
do $$
begin
  if (select array_agg(slug order by slug) from public.blog_posts where slug like 'vis-%')
      is distinct from array['vis-public'] then raise exception 'anon blog visibility'; end if;
end $$;
reset role;
set local role authenticated;
do $$
begin
  if (select array_agg(slug order by slug) from public.blog_posts where slug like 'vis-%')
      is distinct from array['vis-public'] then raise exception 'authenticated blog visibility'; end if;
end $$;

rollback;
