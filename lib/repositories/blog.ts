/**
 * Blog Repository — Supabase 전용
 *
 * data/blog-posts.json은 시드·백업용이다.
 */

import "server-only";

import { cache } from "react";

import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabasePublicReadClient } from "@/lib/supabase/public-read";
import type { BlogPost as SupaBlogPost, BlogPostInsert, BlogPostUpdate } from "@/lib/supabase/database.types";
import { sanitizePublicUrl } from "@/lib/safe-public-url";
import { formatBlogDisplayDate, resolveDisplayDateSource } from "@/lib/blog-display";

// 기존 타입 re-export
export type { BlogPost, BlogPostInput, BlogPostStatus } from "@/lib/blog-types";
export { CATEGORIES, BLOG_STATUS_OPTIONS, DEFAULT_BLOG_CTA } from "@/lib/blog-types";

import { DEFAULT_BLOG_CTA, normalizeBlogCategory, type BlogPost, type BlogPostInput } from "@/lib/blog-types";
import { normalizeBlogSlug } from "@/lib/blog-slug-route";
import {
  buildAdminBlogOverviewSummary,
  type AdminBlogOverviewSourceRow,
  type AdminBlogOverviewSummary,
} from "@/lib/admin/overview/blog-summary";

const BLOG_SLUG_CONFLICT_MESSAGE = "이미 사용 중인 블로그 URL 슬러그입니다.";
const PUBLISHED_STATUS_VALUES = ["PUBLISHED", "published"] as unknown as SupaBlogPost["status"][];
const PUBLIC_BLOG_QUERY_TIMEOUT_MS = 6_000;
const PUBLIC_BLOG_QUERY_ATTEMPTS = 2;
type BlogSupabaseClient = ReturnType<typeof createSupabaseAdminClient>;

export function isBlogSlugConflictError(error: unknown) {
  return error instanceof Error && error.message === BLOG_SLUG_CONFLICT_MESSAGE;
}

/* ─── Supabase Row ↔ 기존 BlogPost 변환 ─── */

function supabaseToLegacy(row: SupaBlogPost): BlogPost & { _uuid: string } {
  return {
    id: hashUuidToNumber(row.id),
    _uuid: row.id,
    slug: row.slug,
    title: row.title,
    excerpt: row.excerpt ?? "",
    category: normalizeBlogCategory(row.category) ?? "전체",
    tags: row.tags ?? [],
    tag: (row.tags ?? [])[0] ?? "",
    date: formatDate(resolveDisplayDateSource(row)),
    publishedAt: row.published_at ?? undefined,
    updatedAt: row.updated_at ?? undefined,
    // 마이그레이션 미적용 DB·이 컬럼을 select 하지 않은 목록 조회에서는 row 에 키가 없다 — undefined 로 둔다.
    contentUpdatedAt: row.content_updated_at ?? undefined,
    author: row.author_name ?? "",
    authorRole: row.author_role ?? "",
    authorBio: row.author_bio ?? "",
    authorAvatarUrl: row.author_avatar_url ?? "",
    readTime: row.read_time ?? "",
    imageUrl: row.image_url ?? "",
    thumbnailAlt: row.title ?? "",
    heroImageUrl: row.hero_image_url ?? "",
    heroImageAlt: row.title ?? "",
    featured: row.featured,
    benefitItems: row.benefit_items ?? [],
    targetReader: row.target_reader ?? "",
    contentMarkdown: row.content_markdown ?? "",
    seoTitle: row.seo_title ?? "",
    seoDescription: row.seo_description ?? "",
    relatedPostIds: (row.related_post_ids ?? []).map(hashUuidToNumber),
    leadMagnetSlug: row.lead_magnet_slug ?? undefined,
    pageLayout: (row.page_layout ?? "standard") as "standard" | "minimal",
    status: dbStatusToLegacy(row.status),
    deletedAt: row.deleted_at ?? undefined,
    visibility: row.visibility ?? "public",
    ...(row.visibility === "unlisted" && row.share_token ? { shareToken: row.share_token } : {}),
    cta: {
      eyebrow: "도입 문의",
      title: row.cta_text ?? "우리 학원에 맞는 플랜이 궁금하다면?",
      description: "수업 만족도를 높이는 가장 빠른 방법, 지금 컨설팅을 받아보세요.",
      buttonLabel: row.cta_text ?? "무료 상담 신청하기",
      buttonHref: row.cta_url ?? DEFAULT_BLOG_CTA.buttonHref,
    },
  };
}

function legacyToSupabaseInsert(data: Partial<BlogPostInput>): BlogPostInsert {
  return {
    title: data.title ?? "제목 없음",
    slug: resolveBlogSlug(data.slug, data.title),
    excerpt: data.excerpt ?? null,
    content_markdown: data.contentMarkdown ?? null,
    content_html: null,
    category: data.category ?? null,
    tags: data.tags ?? [],
    author_name: data.author ?? null,
    author_role: data.authorRole ?? null,
    author_bio: data.authorBio ?? null,
    author_avatar_url: data.authorAvatarUrl ?? null,
    author_user_id: null,
    read_time: data.readTime ?? null,
    image_url: data.imageUrl ?? null,
    hero_image_url: data.heroImageUrl ?? null,
    featured: data.featured ?? false,
    status: legacyStatusToDb(data.status),
    ...(data.visibility === undefined ? {} : { visibility: data.visibility }),
    seo_title: data.seoTitle ?? null,
    seo_description: data.seoDescription ?? null,
    benefit_items: data.benefitItems ?? [],
    target_reader: data.targetReader ?? null,
    cta_text: data.cta?.buttonLabel ?? null,
    cta_url: normalizeCtaHref(data.cta?.buttonHref),
    cta_style: "primary",
    related_post_ids: [],
    lead_magnet_slug: data.leadMagnetSlug?.trim() || null,
    page_layout: data.pageLayout ?? "standard",
    published_at:
      normalizePublishedAt(data.publishedAt) ??
      (data.status === "published" ? new Date().toISOString() : null),
    published_by: null,
    deleted_at: null,
  };
}

/* ─── READ ─── */

// 목록 조회 시 필요한 컬럼만 (content_markdown 등 무거운 필드 제외)
const LIST_COLUMNS = [
  "id", "slug", "title", "excerpt", "category", "tags",
  "author_name", "author_role", "author_bio", "author_avatar_url",
  "read_time", "image_url", "hero_image_url", "featured", "status",
  "seo_title", "seo_description", "benefit_items", "target_reader",
  "cta_text", "cta_url", "page_layout", "lead_magnet_slug", "published_at", "updated_at", "created_at",
  "deleted_at",
].join(",")

// 구 스키마에서 열이 없을 때만 재조회한다. 롤아웃 도중 스키마가 바뀌어도
// 두 번째 조회의 실제 행으로 권한을 판단한다.
async function readAdminBlogRows(
  view: "list" | "trash" | "overview",
  includeRestricted: boolean,
): Promise<SupaBlogPost[]> {
  const supabase = createSupabaseAdminClient();
  const columns = view === "overview" ? OVERVIEW_COLUMNS : LIST_COLUMNS;
  function query(selection: string, scopeFilter: boolean) {
    let rows = supabase.from(includeRestricted ? "blog_post_records" : "blog_posts").select(selection);
    if (scopeFilter) rows = rows.eq("visibility", "public");
    if (view === "trash") return rows.not("deleted_at", "is", null).order("deleted_at", { ascending: false });
    rows = rows.is("deleted_at", null);
    return view === "overview" ? rows : rows.order("created_at", { ascending: false });
  }
  const selection = includeRestricted && view !== "overview" ? "visibility,share_token" : "visibility";
  let { data, error } = await query(`${columns},${selection}`, !includeRestricted);
  if (error?.code === "42703" && /\b(visibility|share_token)\b/.test(error.message)) {
    ({ data, error } = await query("*", false));
  }
  if (error) throw new Error(`[blog] 조회 실패: ${error.message}`);
  const rows = (data ?? []) as unknown as SupaBlogPost[];
  return rows.filter(row => includeRestricted || (row.visibility ?? "public") === "public");
}

export async function getAllPosts(includeRestricted = false): Promise<BlogPost[]> {
  return (await readAdminBlogRows("list", includeRestricted)).map(row => supabaseToLegacy({ ...row, content_markdown: null }));
}

const OVERVIEW_COLUMNS = [
  "id",
  "title",
  "category",
  "author_name",
  "status",
  "cta_text",
  "cta_url",
  "published_at",
  "updated_at",
].join(",")

/** Admin Overview가 실제로 렌더하는 집계와 최근 4건만 반환한다. */
export async function getAdminBlogOverviewSummary(): Promise<AdminBlogOverviewSummary> {
  const rows = await readAdminBlogRows("overview", false);
  return buildAdminBlogOverviewSummary(
    rows.map(
      (row): AdminBlogOverviewSourceRow => ({
        id: row.id,
        title: row.title,
        category: normalizeBlogCategory(row.category),
        authorName: row.author_name,
        status: row.status,
        ctaText: row.cta_text,
        ctaUrl: row.cta_url,
        publishedAt: row.published_at,
        updatedAt: row.updated_at,
      })
    )
  );
}

// 카운트 소비자용(os-summary 등) — 전체 행 로드(getAllPosts) 없이 발행 글 수만 센다.
// 술어는 "getAllPosts() 후 status === 'published' 필터"와 동치다:
// deleted_at null + status ∈ PUBLISHED_STATUS_VALUES(레거시 매핑이 "published"로 접는 값 전부).
// getPublishedPosts의 publishedAtVisibleFilter(예약 발행 가시성)는 여기 적용하지 않는다 —
// 기존 os-summary 카운트도 status만 봤으므로 수치 동일성을 유지한다.
export async function countPublishedPosts(): Promise<number> {

  const supabase = createSupabaseAdminClient();
  const { count, error } = await supabase
    .from("blog_posts")
    .select("id", { count: "exact", head: true })
    .in("status", PUBLISHED_STATUS_VALUES)
    .is("deleted_at", null);

  if (error) throw new Error(`[blog] 발행 글 수 조회 실패: ${error.message}`);
  return count ?? 0;
}

export async function getPublishedPosts(): Promise<BlogPost[]> {
  return queryPublishedPosts();
}

/** /about처럼 최근 카드만 필요한 표면은 전체 공개 목록을 내려받지 않는다. */
export async function getRecentPublishedPosts(limit = 3): Promise<BlogPost[]> {
  return queryPublishedPosts(Math.max(1, Math.min(12, Math.trunc(limit))));
}

async function queryPublishedPosts(limit?: number): Promise<BlogPost[]> {
  const supabase = createSupabasePublicReadClient();
  for (let attempt = 1; attempt <= PUBLIC_BLOG_QUERY_ATTEMPTS; attempt += 1) {
    const timeout = createBlogQueryTimeout();
    try {
      let query = supabase
      .from("blog_posts")
      .select(LIST_COLUMNS)
      .in("status", PUBLISHED_STATUS_VALUES)
      .is("deleted_at", null)
      .or(publishedAtVisibleFilter())
      // Postgres는 DESC에서 NULL을 맨 앞에 둔다 — published_at 없이 발행된 글이
      // 목록 최상단에 눌러앉는 걸 막는다. 동일 시각 글은 created_at으로 순서를 고정한다.
      .order("published_at", { ascending: false, nullsFirst: false })
      .order("created_at", { ascending: false });

      if (limit !== undefined) query = query.limit(limit);
      const { data, error } = await query.abortSignal(timeout.signal);

      if (error && isAbortError(error)) {
        console.warn(
          `[blog] 공개 글 조회 timeout after ${PUBLIC_BLOG_QUERY_TIMEOUT_MS}ms (${attempt}/${PUBLIC_BLOG_QUERY_ATTEMPTS})`,
        );
        if (attempt < PUBLIC_BLOG_QUERY_ATTEMPTS) continue;
        throw new Error(`[blog] 공개 글 조회 timeout after ${PUBLIC_BLOG_QUERY_TIMEOUT_MS}ms`);
      }
      if (error) throw new Error(`[blog] 공개 글 조회 실패: ${error.message}`);
      return (data as unknown as SupaBlogPost[]).map(supabaseToLegacy);
    } finally {
      timeout.clear();
    }
  }

  throw new Error("[blog] 공개 글 조회 재시도 한도를 초과했습니다.");
}

// 조회 실패(timeout·5xx)와 "글이 없음"을 구분해서 던진다. 둘 다 null로 접으면
// 순간 장애가 notFound()로 렌더되고, revalidate 주기 동안 정상 글이 404로 캐시된다(soft-404 증폭).
// null은 진짜 미존재일 때만 반환하고, 실패는 throw해서 error 경계가 받게 한다.
// cache()로 감싸 같은 요청 안의 generateMetadata + page 중복 쿼리를 1회로 줄인다.
export const getPublishedPostBySlug = cache(async function getPublishedPostBySlug(
  slug: string,
): Promise<BlogPost | null> {
  return readPublishedPost({ visibility: "public", key: slug });
});

export function getUnlistedBlogPostByToken(token: string): Promise<BlogPost | null> {
  if (!isUuidLike(token)) return Promise.resolve(null);
  return readPublishedPost({ visibility: "unlisted", key: token });
}

/** 호출자가 ACTIVE 매니저 권한을 먼저 검증한다. */
export function getManagerBlogPostBySlug(slug: string): Promise<BlogPost | null> {
  return readPublishedPost({ visibility: "managers", key: slug });
}

async function readPublishedPost({
  visibility, key,
}: { visibility: NonNullable<BlogPost["visibility"]>; key: string }): Promise<BlogPost | null> {
  const client = visibility === "public" ? createSupabasePublicReadClient() : createSupabaseAdminClient();
  const timeout = createBlogQueryTimeout();
  try {
    let query = client.from(visibility === "public" ? "blog_posts" : "blog_post_records").select("*");
    if (visibility !== "public") query = query.eq("visibility", visibility);
    const { data, error } = await query
      .eq(visibility === "unlisted" ? "share_token" : "slug", key)
      .in("status", PUBLISHED_STATUS_VALUES)
      .is("deleted_at", null)
      .or(publishedAtVisibleFilter())
      .abortSignal(timeout.signal)
      .maybeSingle();

    if (error && isAbortError(error)) {
      throw new Error(
        `[blog] 공개 글 상세 조회 timeout after ${PUBLIC_BLOG_QUERY_TIMEOUT_MS}ms`,
      );
    }
    if (error) throw new Error(`[blog] 공개 글 상세 조회 실패 (${error.code || "unknown"})`);
    if (!data) return null;
    const row = data as SupaBlogPost;
    if ((row.visibility ?? "public") !== visibility) return null;
    // createdAt 은 JSON-LD datePublished 폴백(published_at 없는 레거시 글)용 — 화면 날짜와 같은 규칙.
    return { ...supabaseToLegacy(row), createdAt: row.created_at ?? undefined };
  } finally {
    timeout.clear();
  }
}

export async function getPostById(id: number | string, includeRestricted = false): Promise<BlogPost | null> {

  // Supabase에서는 UUID로 검색해야 하므로 uuid 목록만 받아 hash 매칭
  // (legacy number id = hashUuidToNumber(uuid) 호환 유지)
  const supabase = createSupabaseAdminClient();
  const uuid =
    typeof id === "string" && isUuidLike(id)
      ? id
      : await findUuidByLegacyId(Number(id), supabase);
  if (!uuid) return null;

  const { data, error } = await supabase
    .from(includeRestricted ? "blog_post_records" : "blog_posts")
    .select("*")
    .eq("id", uuid)
    .single();

  if (error || !data || (!includeRestricted && (data.visibility ?? "public") !== "public")) return null;
  return supabaseToLegacy(data as SupaBlogPost);
}

/* ─── CREATE ─── */

export async function createPost(data: Partial<BlogPostInput>): Promise<BlogPost> {

  const supabase = createSupabaseAdminClient();
  const insert = legacyToSupabaseInsert(data);
  insert.related_post_ids = await resolveRelatedUuids(data.relatedPostIds, supabase);
  await assertBlogSlugAvailable(supabase, insert.slug);

  const { data: row, error } = await supabase
    .from("blog_post_records")
    .insert(insert)
    .select()
    .single();

  if (error && isUniqueViolation(error)) throw new Error(BLOG_SLUG_CONFLICT_MESSAGE);

  if (error) throw new Error(`[blog] 생성 실패: ${error.message}`);
  return supabaseToLegacy(row as SupaBlogPost);
}

/* ─── UPDATE ─── */

export async function updatePost(
  id: number,
  data: Partial<BlogPostInput>,
  uuid?: string,
  includeRestricted = false,
  expectedUpdatedAt?: string,
): Promise<BlogPost | null> {

  // Supabase에서는 UUID 사용
  const supabase = createSupabaseAdminClient();
  const targetUuid = uuid ?? (await findUuidByLegacyId(id, supabase));
  if (!targetUuid) return null;

  const update: BlogPostUpdate = {};
  if (data.visibility !== undefined) update.visibility = data.visibility;
  if (data.title !== undefined) update.title = data.title;
  if (data.slug !== undefined) update.slug = resolveBlogSlug(data.slug, data.title);
  if (data.excerpt !== undefined) update.excerpt = data.excerpt;
  if (data.contentMarkdown !== undefined) update.content_markdown = data.contentMarkdown;
  if (data.category !== undefined) update.category = data.category;
  if (data.tags !== undefined) update.tags = data.tags;
  if (data.author !== undefined) update.author_name = data.author;
  if (data.authorRole !== undefined) update.author_role = data.authorRole;
  if (data.authorBio !== undefined) update.author_bio = data.authorBio;
  if (data.authorAvatarUrl !== undefined) update.author_avatar_url = data.authorAvatarUrl;
  if (data.featured !== undefined) update.featured = data.featured;
  if (data.imageUrl !== undefined) update.image_url = data.imageUrl;
  if (data.heroImageUrl !== undefined) update.hero_image_url = data.heroImageUrl;
  if (data.readTime !== undefined) update.read_time = data.readTime;
  if (data.seoTitle !== undefined) update.seo_title = data.seoTitle;
  if (data.seoDescription !== undefined) update.seo_description = data.seoDescription;
  if (data.benefitItems !== undefined) update.benefit_items = data.benefitItems;
  if (data.targetReader !== undefined) update.target_reader = data.targetReader;
  if (data.cta !== undefined) {
    update.cta_text = data.cta.buttonLabel ?? null;
    update.cta_url = normalizeCtaHref(data.cta.buttonHref);
  }
  if (data.pageLayout !== undefined) update.page_layout = data.pageLayout;
  if (data.leadMagnetSlug !== undefined) update.lead_magnet_slug = data.leadMagnetSlug?.trim() || null;
  if (data.relatedPostIds !== undefined) {
    update.related_post_ids = await resolveRelatedUuids(data.relatedPostIds, supabase);
  }
  if (data.publishedAt !== undefined) {
    update.published_at = normalizePublishedAt(data.publishedAt);
  }
  if (data.status !== undefined) {
    update.status = legacyStatusToDb(data.status);
    if (data.status === "published" && update.published_at === undefined) {
      update.published_at = new Date().toISOString();
    }
  }

  if (update.slug) {
    await assertBlogSlugAvailable(supabase, update.slug, targetUuid);
  }

  let query = supabase
    .from("blog_post_records")
    .update(update)
    .match(includeRestricted ? { id: targetUuid } : { id: targetUuid, visibility: "public" });
  if (expectedUpdatedAt !== undefined) {
    query = query.eq("updated_at", expectedUpdatedAt).is("deleted_at", null);
  }
  const { data: row, error } = await query.select().maybeSingle();

  if (error && isUniqueViolation(error)) throw new Error(BLOG_SLUG_CONFLICT_MESSAGE);
  if (error) throw new Error(`[blog] 수정 실패: ${error.message}`);
  if (!row) return null;
  return supabaseToLegacy(row as SupaBlogPost);
}

/* ─── DELETE (소프트 삭제) ─── */

export async function trashPost(id: number, uuid?: string, includeRestricted = false): Promise<boolean> {

  const supabase = createSupabaseAdminClient();
  const targetUuid = uuid ?? (await findUuidByLegacyId(id, supabase));
  if (!targetUuid) return false;

  const { data: row, error } = await supabase
    .from("blog_post_records")
    .update({ deleted_at: new Date().toISOString() })
    .match(includeRestricted ? { id: targetUuid } : { id: targetUuid, visibility: "public" })
    .select("id").maybeSingle();

  if (error) throw new Error(`[blog] 휴지통 이동 실패: ${error.message}`);
  return Boolean(row);
}

export async function restorePost(id: number, uuid?: string, includeRestricted = false): Promise<BlogPost | null> {

  const supabase = createSupabaseAdminClient();
  const targetUuid = uuid ?? (await findUuidByLegacyId(id, supabase));
  if (!targetUuid) return null;

  const { data: row, error } = await supabase
    .from("blog_post_records")
    .update({ deleted_at: null })
    .match(includeRestricted ? { id: targetUuid } : { id: targetUuid, visibility: "public" })
    .select()
    .maybeSingle();

  if (error) throw new Error(`[blog] 복원 실패: ${error.message}`);
  if (!row) return null;
  return supabaseToLegacy(row as SupaBlogPost);
}

export async function getTrashedPosts(includeRestricted = false): Promise<BlogPost[]> {
  return (await readAdminBlogRows("trash", includeRestricted)).map(row => supabaseToLegacy({ ...row, content_markdown: null }));
}

export async function permanentDeletePost(id: number, uuid?: string, includeRestricted = false): Promise<boolean> {

  const supabase = createSupabaseAdminClient();
  const targetUuid = uuid ?? (await findUuidByLegacyId(id, supabase));
  if (!targetUuid) return false;

  const { data: row, error } = await supabase
    .from("blog_post_records")
    .delete()
    .match(includeRestricted ? { id: targetUuid } : { id: targetUuid, visibility: "public" })
    .select("id").maybeSingle();

  if (error) throw new Error(`[blog] 영구 삭제 실패: ${error.message}`);
  return Boolean(row);
}

// 사이트맵·RSS 전용 컬럼 — 공개 날짜 신호(lastmod·lastBuildDate)의 원천인 content_updated_at 을 더 읽는다.
// 공용 LIST_COLUMNS 에는 넣지 않는다: 마이그레이션 미적용 DB 에서 공개 목록·어드민 목록까지 42703 으로
// 죽지 않게, 컬럼 없음 폴백을 이 경로 하나에만 둔다(상세는 select * 라 폴백이 필요 없다).
const SITEMAP_COLUMNS = `${LIST_COLUMNS},content_updated_at`;
const CONTENT_UPDATED_AT_MIGRATION = "supabase/migrations/20261028_blog_posts_content_updated_at.sql";

// 배포 스큐 감지 — 마이그레이션 미적용 DB 에서 content_updated_at select 가 undefined_column(42703)으로
// 실패하는 경우. 선례: lib/admin-docs.ts isMissingContentLengthColumn.
export function isMissingContentUpdatedAtColumn(
  error: { code?: string; message?: string; details?: string; hint?: string } | null | undefined,
): boolean {
  if (!error) return false;
  if (error.code === "42703") return true;
  const haystack = [error.message, error.details, error.hint].filter(Boolean).join(" ").toLowerCase();
  return haystack.includes("content_updated_at");
}

async function querySitemapRows(supabase: BlogSupabaseClient, columns: string) {
  const timeout = createBlogQueryTimeout();
  try {
    return await supabase
      .from("blog_posts")
      .select(columns)
      .in("status", PUBLISHED_STATUS_VALUES)
      .is("deleted_at", null)
      .or(publishedAtVisibleFilter())
      .order("published_at", { ascending: false, nullsFirst: false })
      .order("created_at", { ascending: false })
      .abortSignal(timeout.signal);
  } finally {
    timeout.clear();
  }
}

export async function getPublishedPostsForStaticSitemap(): Promise<BlogPost[]> {

  const supabase = createSupabasePublicReadClient();
  let { data, error } = await querySitemapRows(supabase, SITEMAP_COLUMNS);

  if (error && isMissingContentUpdatedAtColumn(error)) {
    // 마이그레이션 미적용 폴백 — 컬럼을 빼고 다시 읽는다. contentUpdatedAt 이 비므로 날짜 신호는
    // updated_at 으로 내려간다(적용 전 동작과 같다). 무음 강등이 되지 않게 남긴다.
    console.warn(
      `[blog] blog_posts.content_updated_at 컬럼이 없어 updated_at 으로 폴백합니다 — ${CONTENT_UPDATED_AT_MIGRATION} 적용이 필요합니다.`,
    );
    ({ data, error } = await querySitemapRows(supabase, LIST_COLUMNS));
  }

  if (error) throw new Error(`[blog] sitemap query failed: ${error.message}`);
  // createdAt 은 이 경로(사이트맵·RSS)와 공개 상세에만 싣는다 — 공개 목록 페이로드에는 불필요하다.
  return ((data ?? []) as unknown as SupaBlogPost[]).map((row) => ({
    ...supabaseToLegacy(row),
    createdAt: row.created_at ?? undefined,
  }));
}

export async function getRelatedPosts(post: BlogPost, limit = 3): Promise<BlogPost[]> {

  const posts = await getPublishedPosts();
  const selectedByIds = posts.filter(
    (candidate) => candidate.id !== post.id && post.relatedPostIds.includes(candidate.id)
  );

  const fallback = posts.filter(
    (candidate) => candidate.id !== post.id && candidate.category === post.category
  );

  return [...selectedByIds, ...fallback]
    .filter((candidate, index, array) => array.findIndex((item) => item.id === candidate.id) === index)
    .slice(0, limit);
}

/* ─── Helpers ─── */


// 레거시 status("review") ↔ DB enum("IN_REVIEW") 변환. 나머지는 대소문자만 다름.
function dbStatusToLegacy(status: SupaBlogPost["status"] | string | null | undefined): BlogPost["status"] {
  const normalized = String(status ?? "DRAFT").toUpperCase();
  if (normalized === "IN_REVIEW") return "review";
  if (normalized === "PUBLISHED") return "published";
  if (normalized === "ARCHIVED") return "archived";
  return "draft";
}

function legacyStatusToDb(status: BlogPost["status"] | undefined): SupaBlogPost["status"] {
  if (status === "review") return "IN_REVIEW";
  return (status?.toUpperCase() ?? "DRAFT") as SupaBlogPost["status"];
}

function normalizePublishedAt(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

// 어드민이 레거시 number id로 고른 관련 글을 DB 저장용 uuid 배열로 변환.
async function resolveRelatedUuids(
  legacyIds: number[] | undefined,
  supabase: BlogSupabaseClient
): Promise<string[]> {
  if (!legacyIds || legacyIds.length === 0) return [];
  const { data, error } = await supabase
    .from("blog_post_records")
    .select("id")
    .is("deleted_at", null);
  if (error || !data) return [];

  const byLegacyId = new Map(
    (data as { id: string }[]).map((row) => [hashUuidToNumber(row.id), row.id])
  );
  return legacyIds
    .map((id) => byLegacyId.get(id))
    .filter((uuid): uuid is string => Boolean(uuid));
}

// 예약 발행: published_at 이 미래인 글은 숨긴다. (published_at 이 null 인 기존 글은 그대로 노출)
function publishedAtVisibleFilter() {
  return `published_at.is.null,published_at.lte.${new Date().toISOString()}`;
}

function createBlogQueryTimeout() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PUBLIC_BLOG_QUERY_TIMEOUT_MS);
  return {
    signal: controller.signal,
    clear: () => clearTimeout(timer),
  };
}

function isAbortError(error: { code?: string; message?: string } | null | undefined) {
  return /AbortError|aborted|timeout/i.test(error?.message ?? "") || error?.code === "ABORT_ERR";
}

function hashUuidToNumber(uuid: string): number {
  // UUID → 안정적인 number ID (기존 UI 호환용)
  let hash = 0;
  for (let i = 0; i < uuid.length; i++) {
    const char = uuid.charCodeAt(i);
    hash = (hash << 5) - hash + char;
    hash |= 0;
  }
  return Math.abs(hash);
}

const formatDate = formatBlogDisplayDate;

function resolveBlogSlug(slug: string | null | undefined, title: string | null | undefined): string {
  const source = slug?.trim() || title?.trim() || "untitled";
  return normalizeBlogSlug(source) || "untitled";
}

function normalizeCtaHref(value: string | null | undefined): string | null {
  const safe = sanitizePublicUrl(value, "");
  return safe || null;
}

function isUniqueViolation(error: { code?: string } | null | undefined): boolean {
  return error?.code === "23505";
}

async function assertBlogSlugAvailable(
  supabase: BlogSupabaseClient,
  slug: string,
  exceptId?: string
): Promise<void> {
  let query = supabase.from("blog_post_records").select("id").eq("slug", slug).limit(1);
  if (exceptId) query = query.neq("id", exceptId);

  const { data, error } = await query;
  if (error) throw error;
  if (data && data.length > 0) throw new Error(BLOG_SLUG_CONFLICT_MESSAGE);
}

function isUuidLike(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

async function findUuidByLegacyId(
  legacyId: number,
  supabase: BlogSupabaseClient = createSupabaseAdminClient()
): Promise<string | null> {
  if (!Number.isFinite(legacyId)) return null;
  // legacy number id = hashUuidToNumber(uuid) — id 컬럼만 받아 해시 매칭 (전체 글 로드 불필요)
  const { data, error } = await supabase
    .from("blog_post_records")
    .select("id")
    .is("deleted_at", null);
  if (error || !data) return null;

  return (
    (data as { id: string }[]).find((row) => hashUuidToNumber(row.id) === legacyId)?.id ??
    null
  );
}
