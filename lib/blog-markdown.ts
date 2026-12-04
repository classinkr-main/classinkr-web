import {
  sanitizePublicImageUrl,
  sanitizePublicImageUrlForHtmlAttribute,
  sanitizePublicUrlForHtmlAttribute,
} from "./safe-public-url"

export interface BlogHeading {
  id: string
  text: string
  level: 2 | 3
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

export function slugify(value: string) {
  const normalized = value
    .trim()
    .toLowerCase()
    .replace(/[^\p{Letter}\p{Number}\s-]/gu, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")

  return normalized || "untitled-post"
}

function createUniqueSlugger() {
  const counts = new Map<string, number>()

  return (value: string) => {
    const base = slugify(value)
    const nextCount = (counts.get(base) ?? 0) + 1
    counts.set(base, nextCount)
    return nextCount === 1 ? base : `${base}-${nextCount}`
  }
}

export function stripMarkdown(markdown: string) {
  return markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*]\([^)]+\)/g, " ")
    .replace(/\[([^\]]+)]\(([^)]+)\)/g, "$1")
    .replace(/[*_~`>#-]/g, " ")
    .replace(/\{\{green:(.+?)\}\}/g, "$1")
    .replace(/==(.+?)==/g, "$1")
    .replace(/\s+/g, " ")
    .trim()
}

export function estimateReadTime(markdown: string) {
  const text = stripMarkdown(markdown)
  const words = text ? text.split(/\s+/).length : 0
  const minutes = Math.max(1, Math.ceil(words / 180))
  return `${minutes}분`
}

type InlineToken = {
  token: string
  html: string
}

function stashInlineToken(tokens: InlineToken[], html: string) {
  const token = `\u0000CLASSIN_INLINE_TOKEN_${tokens.length}\u0000`
  tokens.push({ token, html })
  return token
}

// CommonMark 역슬래시 이스케이프. 리치 에디터(tiptap-markdown)는 본문의 ~ [ ] * _ 와 줄 첫머리의
// "1." "#" "-" ">" 앞에 역슬래시를 붙여 저장한다 — 풀지 않으면 공개 페이지에 "10\~20명"이 그대로 보였다.
const MARKDOWN_ESCAPE_PATTERN = /\\([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~])/g

function unescapeMarkdown(text: string) {
  return text.replace(MARKDOWN_ESCAPE_PATTERN, "$1")
}

function renderInline(text: string) {
  const tokens: InlineToken[] = []
  const source = text
    .replace(/`([^`]+)`/g, (_match, code: string) =>
      stashInlineToken(
        tokens,
        `<code class="rounded bg-[#111110] px-1.5 py-0.5 text-[0.92em] text-white">${escapeHtml(code)}</code>`
      )
    )
    // 이스케이프된 글자는 링크·강조로 읽히지 않게 먼저 토큰으로 빼 둔다(코드 안은 이미 빠져 있어 그대로).
    .replace(MARKDOWN_ESCAPE_PATTERN, (_match, char: string) => stashInlineToken(tokens, escapeHtml(char)))
    .replace(
      /\[([^\]]+)\]\(([^)]+)\)/g,
      (_match, label: string, url: string) => {
        const trimmed = url.trim()
        // 사이트 내부 링크(/blog/..., #섹션)는 같은 탭에서 이동, 외부만 새 탭
        const isInternal =
          (trimmed.startsWith("/") && !trimmed.startsWith("//")) || trimmed.startsWith("#")
        const externalAttrs = isInternal ? "" : ' target="_blank" rel="noopener noreferrer"'
        return stashInlineToken(
          tokens,
          `<a href="${sanitizePublicUrlForHtmlAttribute(url)}"${externalAttrs} class="font-medium text-[#084734] underline underline-offset-4">${escapeHtml(label)}</a>`
        )
      }
    )
    // 리치 에디터는 라벨과 주소가 같은 링크를 <https://…> 자동 링크로 저장한다.
    .replace(/<(https?:\/\/[^\s<>]+)>/g, (_match, url: string) =>
      stashInlineToken(
        tokens,
        `<a href="${sanitizePublicUrlForHtmlAttribute(url)}" target="_blank" rel="noopener noreferrer" class="font-medium text-[#084734] underline underline-offset-4">${escapeHtml(url)}</a>`
      )
    )

  let html = escapeHtml(source)

  html = html.replace(/\{\{green:(.+?)\}\}/g, '<span class="font-semibold text-[#084734]">$1</span>')
  html = html.replace(/==(.+?)==/g, '<mark class="rounded bg-[#D1FAE5]/80 px-1 text-[#084734]">$1</mark>')
  html = html.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
  html = html.replace(/\*([^*]+)\*/g, "<em>$1</em>")

  // 뒤에서부터 되돌린다 — 링크 라벨 안의 이스케이프 토큰처럼, 나중 토큰이 앞 토큰을 품을 수 있다.
  for (const token of [...tokens].reverse()) {
    html = html.split(token.token).join(token.html)
  }

  return html
}

function parseImageTitle(rawTitle: string | undefined) {
  const title = rawTitle ?? ""
  const widthMatch = title.match(/(?:^|\s|\|)width=(\d{2,4})(?:px)?(?:\s|\||$)/i)
  const parsedWidth = widthMatch ? Number.parseInt(widthMatch[1], 10) : null
  const width =
    parsedWidth && Number.isFinite(parsedWidth)
      ? Math.min(1200, Math.max(120, Math.round(parsedWidth)))
      : null
  const cleanTitle = title
    .replace(/\s*\|?\s*width=\d{2,4}(?:px)?\s*/gi, " ")
    .replace(/\s+/g, " ")
    .trim()

  return { title: cleanTitle, width }
}

// 리치 에디터(tiptap-markdown)는 본문의 < > 를 &lt; &gt; 로 저장한다. 렌더러가 다시 이스케이프하므로
// 먼저 되돌려야 공개 페이지에 "&lt;" 가 글자로 보이지 않는다.
function decodeEditorEntities(markdown: string) {
  return markdown.replace(/&lt;/g, "<").replace(/&gt;/g, ">")
}

function normalizeMarkdownBlockBoundaries(markdown: string) {
  return decodeEditorEntities(markdown)
    .replace(/\r\n/g, "\n")
    .replace(/(\]\([^)]+\))(?=!\[)/g, "$1\n")
    .replace(/(\]\([^)]+\))(?=#{2,3}\s)/g, "$1\n")
    // 줄 맨 앞 이미지 바로 뒤에 붙은 문단 — 리치 에디터가 이미지 다음 문단을 같은 줄에 이어 쓴 옛 저장본
    .replace(/^(\s*!\[[^\]]*\]\([^)]+\))(?=[^\s!\\])/gm, "$1\n")
}

// 줄 끝 역슬래시 = 줄바꿈(CommonMark hard break). 리치 에디터의 Shift+Enter 가 이렇게 저장된다.
const HARD_BREAK_TOKEN = "\u0000CLASSIN_HARD_BREAK\u0000"
const stripHardBreak = (line: string) => line.replace(/\\$/, "")

// 본문 제목 단계. 페이지 제목이 이미 H1 이라 본문의 "# " 는 H2 로 내린다(AI 초안이 H1 으로 시작한다).
// 목차와 앵커 id 는 H2·H3 만 쓴다 — 렌더러와 목차가 같은 함수를 써야 중복 제목의 "-2" 번호가 어긋나지 않는다.
function matchSectionHeading(line: string): { level: 2 | 3; text: string } | null {
  const match = line.trim().match(/^(#{1,3})\s+(.*)$/)
  if (!match) return null
  return { level: match[1].length === 3 ? 3 : 2, text: unescapeMarkdown(match[2].trim()) }
}

export function extractMarkdownHeadings(markdown: string): BlogHeading[] {
  const uniqueSlug = createUniqueSlugger()

  return decodeEditorEntities(markdown)
    .split(/\r?\n/)
    .map((line) => {
      const match = matchSectionHeading(line)
      if (!match) return null

      const { level, text } = match
      return {
        id: uniqueSlug(text),
        text,
        level,
      } satisfies BlogHeading
    })
    .filter((heading): heading is BlogHeading => Boolean(heading))
}

function renderImage(line: string) {
  const source = line
    .trim()
    .replace(/\\+$/g, "")
    .trim()
  const imagePattern = /!\[(.*?)\]\(([^)\s]+)(?:\s+["']([^"']*)["'])?\)/g
  const figures: string[] = []
  let cursor = 0

  for (const match of source.matchAll(imagePattern)) {
    const matchStart = match.index ?? 0
    const gap = source.slice(cursor, matchStart)
    if (gap.trim()) return null

    const [, rawAlt, url, rawTitle] = match
    const alt = unescapeMarkdown(rawAlt)
    if (!sanitizePublicImageUrl(url, "")) return null

    const { title, width } = parseImageTitle(rawTitle)
    const figureStyle = width
      ? ` style="max-width:${width}px;width:100%;margin-left:auto;margin-right:auto"`
      : ""
    figures.push(`
      <figure class="my-8"${figureStyle}>
        <img src="${sanitizePublicImageUrlForHtmlAttribute(url)}" alt="${escapeHtml(alt)}" loading="lazy" decoding="async" class="h-auto w-full rounded-2xl border border-[#e8e8e4] object-cover" />
        ${alt || title ? `<figcaption class="mt-2.5 px-1 text-[13px] leading-5 text-[#1a1a1a]/45">${escapeHtml(alt || title)}</figcaption>` : ""}
      </figure>
    `)
    cursor = matchStart + match[0].length
  }

  if (figures.length === 0 || source.slice(cursor).trim()) return null
  return figures.join("\n")
}

type TableAlignment = "left" | "center" | "right"

function splitMarkdownTableRow(line: string) {
  const trimmed = line.trim()
  if (!trimmed.includes("|")) return null

  // 칸 안의 "\|"(네이버 임포트·에디터가 쓰는 이스케이프된 세로선)는 구분선이 아니다.
  const cells = trimmed
    .replace(/^\|/, "")
    .replace(/(?<!\\)\|$/, "")
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim())

  return cells.length >= 2 ? cells : null
}

function parseMarkdownTableDivider(line: string, expectedCells: number) {
  const cells = splitMarkdownTableRow(line)
  if (!cells || cells.length !== expectedCells) return null

  const alignments: TableAlignment[] = []
  for (const cell of cells) {
    const compact = cell.replace(/\s+/g, "")
    if (!/^:?-{3,}:?$/.test(compact)) return null
    if (compact.startsWith(":") && compact.endsWith(":")) {
      alignments.push("center")
    } else if (compact.endsWith(":")) {
      alignments.push("right")
    } else {
      alignments.push("left")
    }
  }

  return alignments
}

function isMarkdownTableStart(lines: string[], index: number) {
  const header = splitMarkdownTableRow(lines[index] ?? "")
  if (!header) return false
  return Boolean(parseMarkdownTableDivider(lines[index + 1] ?? "", header.length))
}

function tableAlignmentClass(alignment: TableAlignment) {
  if (alignment === "center") return "text-center"
  if (alignment === "right") return "text-right"
  return "text-left"
}

function renderMarkdownTable(lines: string[], index: number) {
  const header = splitMarkdownTableRow(lines[index] ?? "")
  if (!header) return null

  const alignments = parseMarkdownTableDivider(lines[index + 1] ?? "", header.length)
  if (!alignments) return null

  const rows: string[][] = []
  let cursor = index + 2
  while (cursor < lines.length) {
    const row = splitMarkdownTableRow(lines[cursor])
    if (!row || row.length !== header.length) break
    rows.push(row)
    cursor += 1
  }

  const headerHtml = header
    .map(
      (cell, cellIndex) =>
        `<th scope="col" class="min-w-[6.5rem] border-b border-[#e8e8e4] bg-[#F6F5F4] px-4 py-3 text-[13px] font-semibold text-[#111110] ${tableAlignmentClass(alignments[cellIndex])}">${renderInline(cell)}</th>`
    )
    .join("")
  const bodyHtml = rows
    .map(
      (row) =>
        `<tr>${row
          .map(
            (cell, cellIndex) =>
              `<td class="border-t border-[#e8e8e4] px-4 py-3 text-[14px] leading-6 text-[#2f2f2b] ${tableAlignmentClass(alignments[cellIndex])}">${renderInline(cell)}</td>`
          )
          .join("")}</tr>`
    )
    .join("")

  return {
    html: `<div class="my-8 overflow-x-auto rounded-2xl border border-[#e8e8e4] bg-white"><table class="w-full border-collapse"><thead><tr>${headerHtml}</tr></thead><tbody>${bodyHtml}</tbody></table></div>`,
    nextIndex: cursor,
  }
}

const NOTES_HEADING = /^(각주|참고한 자료|출처)$/
// 옅은 음영(sunken) + 위쪽 얇은 선, 안쪽 글자는 본문보다 한 단계 작고 muted. 본문 요소가 색·크기를 직접 달고 있어
// 묶음에서 !로 덮는다(globals.css 모바일 본문 규칙보다 우선).
const NOTES_CLASS = [
  "blog-notes mt-14 rounded-b-xl border-t border-line-strong bg-surface-sunken px-5 pb-5 pt-1 sm:px-6",
  "[&_h4]:!mt-5 [&_h4]:!text-ui [&_h4]:!text-fg-muted",
  "[&_p]:!mt-2 [&_:is(p,ul,ol,li)]:!text-caption [&_:is(p,ul,ol,li)]:!leading-7 [&_:is(p,ul,ol,li)]:!text-fg-muted",
].join(" ")

export function renderMarkdownToHtml(markdown: string) {
  const lines = normalizeMarkdownBlockBoundaries(markdown).split("\n")
  const html: string[] = []
  let index = 0
  const uniqueSlug = createUniqueSlugger()
  // 글 끝 각주·참고 자료(#### 각주 / 참고한 자료 / 출처)부터 끝까지를 옅은 음영 블록 하나로 묶는다.
  let notesOpen = false

  while (index < lines.length) {
    const line = lines[index]
    const trimmed = line.trim()

    if (!trimmed) {
      index += 1
      continue
    }

    if (/^```/.test(trimmed)) {
      const codeLines: string[] = []
      index += 1
      while (index < lines.length && !/^```/.test(lines[index].trim())) {
        codeLines.push(lines[index])
        index += 1
      }
      index += 1
      html.push(
        `<pre class="my-8 overflow-x-auto rounded-3xl bg-[#111110] px-5 py-4 text-sm leading-7 text-white"><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`
      )
      continue
    }

    const imageHtml = renderImage(line)
    if (imageHtml) {
      html.push(imageHtml)
      index += 1
      continue
    }

    const table = renderMarkdownTable(lines, index)
    if (table) {
      html.push(table.html)
      index = table.nextIndex
      continue
    }

    const headingMatch = matchSectionHeading(trimmed)
    if (headingMatch) {
      const { level, text } = headingMatch
      const id = uniqueSlug(text)
      html.push(
        `<h${level} id="${id}" class="${level === 2 ? "mt-14 text-3xl font-bold tracking-[-0.03em] text-[#111110]" : "mt-10 text-2xl font-semibold tracking-[-0.02em] text-[#111110]"}">${renderInline(text)}</h${level}>`
      )
      index += 1
      continue
    }

    // H4 이하는 목차에 넣지 않는 작은 소제목(id 없음). 예전엔 "#### 소제목"이 글자 그대로 문단에 나왔다.
    const minorHeading = trimmed.match(/^#{4,6}\s+(.*)$/)
    if (minorHeading) {
      if (!notesOpen && NOTES_HEADING.test(minorHeading[1].trim())) {
        notesOpen = true
        html.push(`<aside class="${NOTES_CLASS}">`)
      }
      html.push(
        `<h4 class="mt-8 text-xl font-semibold tracking-[-0.01em] text-[#111110]">${renderInline(minorHeading[1].trim())}</h4>`
      )
      index += 1
      continue
    }

    if (trimmed === "---") {
      html.push('<hr class="my-10 border-[#e8e8e4]" />')
      index += 1
      continue
    }

    if (/^>\s?/.test(trimmed)) {
      const quoteLines: string[] = []
      while (index < lines.length && /^>\s?/.test(lines[index].trim())) {
        quoteLines.push(stripHardBreak(lines[index].trim().replace(/^>\s?/, "")))
        index += 1
      }
      html.push(
        `<blockquote class="my-8 border-l-2 border-[#084734] py-1 pl-5 text-lg leading-8 text-[#31302E]">${quoteLines
          .map((item) => renderInline(item))
          .join("<br />")}</blockquote>`
      )
      continue
    }

    if (/^(-|\*)\s+/.test(trimmed)) {
      const items: string[] = []
      while (index < lines.length && /^(-|\*)\s+/.test(lines[index].trim())) {
        items.push(stripHardBreak(lines[index].trim().replace(/^(-|\*)\s+/, "")))
        index += 1
      }
      html.push(
        `<ul class="my-6 space-y-3 pl-6 text-[17px] leading-8 text-[#2f2f2b]">${items
          .map((item) => `<li class="list-disc pl-1">${renderInline(item)}</li>`)
          .join("")}</ul>`
      )
      continue
    }

    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = []
      while (index < lines.length && /^\d+\.\s+/.test(lines[index].trim())) {
        items.push(stripHardBreak(lines[index].trim().replace(/^\d+\.\s+/, "")))
        index += 1
      }
      html.push(
        `<ol class="my-6 space-y-3 pl-6 text-[17px] leading-8 text-[#2f2f2b]">${items
          .map((item) => `<li class="list-decimal pl-1">${renderInline(item)}</li>`)
          .join("")}</ol>`
      )
      continue
    }

    const paragraphLines: string[] = []
    while (index < lines.length) {
      const current = lines[index].trim()
      if (
        !current ||
        /^```/.test(current) ||
        /^!\[/.test(current) ||
        /^#{1,6}\s+/.test(current) ||
        current === "---" ||
        isMarkdownTableStart(lines, index) ||
        /^>\s?/.test(current) ||
        /^(-|\*)\s+/.test(current) ||
        /^\d+\.\s+/.test(current)
      ) {
        break
      }
      paragraphLines.push(lines[index].trim())
      index += 1
    }

    if (paragraphLines.length === 0) {
      html.push(
        `<p class="mt-5 text-[17px] leading-8 text-[#2f2f2b]">${/^!\[/.test(trimmed) ? escapeHtml(trimmed) : renderInline(trimmed)}</p>`
      )
      index += 1
      continue
    }

    const paragraph = paragraphLines
      .map((item, i) =>
        i < paragraphLines.length - 1 && item.endsWith("\\") ? stripHardBreak(item) + HARD_BREAK_TOKEN : stripHardBreak(item)
      )
      .join(" ")
    html.push(
      `<p class="mt-5 text-[17px] leading-8 text-[#2f2f2b]">${renderInline(paragraph).split(HARD_BREAK_TOKEN).join("<br />")}</p>`
    )
  }

  if (notesOpen) html.push("</aside>")
  return html.join("\n")
}
