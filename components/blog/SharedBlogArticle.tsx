import BlogMarkdownRenderer from "@/components/blog/BlogMarkdownRenderer"
import { SafeBlogImage } from "@/components/blog/SafeBlogImage"
import type { BlogPost } from "@/lib/blog-types"

export function SharedBlogArticle({ post, audience }: { post: BlogPost; audience: string }) {
  const hero = post.heroImageUrl || post.imageUrl
  return (
    <article className="site mx-auto w-full max-w-3xl px-5 py-12 text-fg-ink sm:px-8 sm:py-20">
      <header className="mb-8 border-b border-line-hair pb-6">
        <p className="text-label font-semibold text-fg-accent">{audience}</p>
        <h1 className="mt-3 break-words text-h1">{post.title}</h1>
        {post.excerpt && <p className="mt-4 text-body-l text-fg-body">{post.excerpt}</p>}
        <p className="mt-4 text-caption text-fg-muted">
          {[post.category, post.author, post.date].filter(Boolean).join(" · ")}
        </p>
      </header>
      {hero && (
        <div className="relative mb-8 aspect-video overflow-hidden rounded-xl bg-surface-sheet">
          <SafeBlogImage
            src={hero}
            alt={post.heroImageAlt || post.thumbnailAlt || post.title}
            fill
            sizes="(min-width: 768px) 704px, 100vw"
            className="object-contain"
            fallbackIndex={post.id}
          />
        </div>
      )}
      {post.targetReader && <p className="mb-3 text-body text-fg-body">추천 대상 · {post.targetReader}</p>}
      {post.benefitItems.length > 0 && (
        <section className="mb-8 rounded-xl bg-surface-sheet p-4">
          <h2 className="text-label font-semibold text-fg-ink">이 글에서 다루는 것</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-body text-fg-body">
            {post.benefitItems.map((item, index) => <li key={index}>{item}</li>)}
          </ul>
        </section>
      )}
      <BlogMarkdownRenderer markdown={post.contentMarkdown} />
    </article>
  )
}
