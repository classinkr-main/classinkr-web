-- Run on isolated PostgreSQL after both blog migrations, with the Supabase API roles.
-- psql -v ON_ERROR_STOP=1 -f tests/sql/blog-post-visibility.sql
begin;

set local role service_role;
insert into public.blog_post_records (slug, title, status, visibility, published_at, deleted_at)
values
  ('vis-public', 'Public', 'PUBLISHED', 'public', null, null),
  ('vis-shared', 'Shared', 'PUBLISHED', 'unlisted', null, null),
  ('vis-staff', 'Staff', 'PUBLISHED', 'managers', null, null),
  ('vis-draft', 'Draft', 'DRAFT', 'public', null, null),
  ('vis-scheduled', 'Scheduled', 'PUBLISHED', 'public', now() + interval '1 day', null),
  ('vis-trash', 'Trash', 'PUBLISHED', 'public', null, now()),
  ('vis-staff-draft', 'Staff draft', 'DRAFT', 'managers', null, null);

do $$
declare
  original uuid;
  actual uuid;
begin
  select share_token into strict original from public.blog_post_records where slug = 'vis-shared';
  update public.blog_post_records set share_token = gen_random_uuid(), title = 'Edited' where slug = 'vis-shared'
    returning share_token into actual;
  if actual is distinct from original or actual is null then raise exception 'editing changed token'; end if;

  update public.blog_post_records set visibility = 'managers' where slug = 'vis-shared' returning share_token into actual;
  if actual is not null then raise exception 'retained revoked token'; end if;
  update public.blog_post_records set visibility = 'unlisted', share_token = original where slug = 'vis-shared'
    returning share_token into actual;
  if actual = original or actual is null then raise exception 'reused revoked token'; end if;

  original := actual;
  update public.blog_post_records set status = 'DRAFT' where slug = 'vis-shared' returning share_token into actual;
  if actual = original or actual is null then raise exception 'unpublish did not revoke token'; end if;
  update public.blog_post_records set status = 'PUBLISHED' where slug = 'vis-shared';
  original := actual;
  update public.blog_post_records set deleted_at = now() where slug = 'vis-shared' returning share_token into actual;
  if actual = original or actual is null then raise exception 'trash did not revoke token'; end if;
  update public.blog_post_records set deleted_at = null where slug = 'vis-shared';

  insert into public.blog_post_records (slug, title, visibility, share_token) values
    ('vis-forged', 'Forged', 'unlisted', original) returning share_token into actual;
  if actual = original or actual is null then raise exception 'client chose token'; end if;
end $$;

-- Old service-role clients retain access to public-scope drafts via the legacy name.
-- BYPASSRLS cannot broaden the view. Its check option also applies to legacy writes.
do $$
begin
  if (select count(*) from public.blog_posts where slug like 'vis-%' and visibility <> 'public') <> 0
      then raise exception 'legacy service exposed restricted rows'; end if;
  if not exists (select 1 from public.blog_posts where slug = 'vis-draft')
      then raise exception 'legacy draft read'; end if;
  update public.blog_posts set title = 'Legacy overwrite' where slug = 'vis-staff';
  if found then raise exception 'legacy client updated hidden row'; end if;
  begin
    update public.blog_posts set visibility = 'managers' where slug = 'vis-public';
    raise exception 'legacy scope change allowed';
  exception when with_check_option_violation then null;
  end;
  insert into public.blog_posts (slug, title) values ('vis-legacy-write', 'Legacy');
  insert into public.blog_posts (slug, title) values ('vis-legacy-write', 'Upsert')
    on conflict(slug) do update set title = excluded.title;
  if (select title from public.blog_posts where slug = 'vis-legacy-write') <> 'Upsert'
      then raise exception 'legacy upsert'; end if;
  delete from public.blog_posts where slug = 'vis-legacy-write';
end $$;

-- The FK and guard target the underlying record even when the legacy view hides it.
do $$
declare
  post uuid;
  review uuid := gen_random_uuid();
begin
  update public.blog_post_records set content_markdown = 'Draft text' where slug = 'vis-staff-draft' returning id into strict post;
  insert into public.blog_draft_reviews (id, post_id, author_name, comment, suggestion, quote, from_pos, to_pos, source_hash)
  values (review, post, 'Reviewer', 'Edit', 'New', 'Draft', 1, 6, encode(sha256(convert_to('Draft text', 'UTF8')), 'hex'));
  update public.blog_post_records set content_markdown = 'Changed' where id = post;
  begin
    insert into public.blog_draft_reviews (id, post_id, author_name, comment, suggestion, quote, from_pos, to_pos, source_hash)
      values (gen_random_uuid(), post, 'Reviewer', 'Stale', 'New', 'Draft', 1, 6, encode(sha256(convert_to('Draft text', 'UTF8')), 'hex'));
    raise exception 'stale anchor accepted';
  exception when sqlstate 'BR002' then null;
  end;
  update public.blog_post_records set status = 'PUBLISHED' where id = post;
  begin
    update public.blog_draft_reviews set resolved_at = now(), resolved_by = 'Reviewer' where id = review;
    raise exception 'published review edit';
  exception when sqlstate 'BR001' then null;
  end;
  delete from public.blog_post_records where id = post;
  if exists (select 1 from public.blog_draft_reviews where id = review) then raise exception 'review cascade'; end if;
end $$;
reset role;

-- An additional permissive policy cannot broaden either surface.
create policy test_permissive_blog_read on public.blog_post_records for select using (true);
create policy test_permissive_blog_insert on public.blog_post_records for insert with check (true);
set local role anon;
do $$
begin
  if (select array_agg(slug order by slug) from public.blog_post_records where slug like 'vis-%')
      is distinct from array['vis-public'] then raise exception 'anon base visibility'; end if;
  if (select array_agg(slug order by slug) from public.blog_posts where slug like 'vis-%')
      is distinct from array['vis-public'] then raise exception 'anon view visibility'; end if;
end $$;
reset role;
set local role authenticated;
do $$
begin
  if (select array_agg(slug order by slug) from public.blog_post_records where slug like 'vis-%')
      is distinct from array['vis-public'] then raise exception 'authenticated base visibility'; end if;
  if (select array_agg(slug order by slug) from public.blog_posts where slug like 'vis-%')
      is distinct from array['vis-public'] then raise exception 'authenticated view visibility'; end if;
  begin
    insert into public.blog_post_records (slug, title, visibility) values ('vis-user-write', 'User', 'managers');
    raise exception 'direct restricted write';
  exception when insufficient_privilege then null;
  end;
end $$;

rollback;
