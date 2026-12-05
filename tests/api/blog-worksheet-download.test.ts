import { NextRequest } from "next/server"
import { beforeEach, describe, expect, it, vi } from "vitest"

const insert = vi.fn()
const from = vi.fn(() => ({ insert }))
const getPublicUrl = vi.fn((path: string) => ({
  data: { publicUrl: `https://sb.example/storage/v1/object/public/blog-images/${path}` },
}))

vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: vi.fn(() => ({ from, storage: { from: () => ({ getPublicUrl }) } })),
}))
vi.mock("@/lib/identity/stitch", () => ({ resolveLeadIdForAnonymousId: vi.fn(async () => null) }))

import { GET } from "@/app/api/blog/worksheets/[file]/route"

const FILE = "0123456789abcdef0123456789abcdef.pdf"

function call(file: string, headers: Record<string, string> = {}) {
  const req = new NextRequest(
    `https://classin.co.kr/api/blog/worksheets/${file}?post=beijing-forum-x&form=home-01-1`,
    { headers: { "x-forwarded-for": `ws-${Math.random()}`, ...headers } }
  )
  return GET(req, { params: Promise.resolve({ file }) })
}

describe("blog worksheet download route", () => {
  beforeEach(() => {
    insert.mockReset()
    insert.mockResolvedValue({ error: null })
  })

  it("logs the download with utm from the post url and redirects to the bucket file", async () => {
    const res = await call(FILE, {
      referer: "https://classin.co.kr/blog/beijing-forum-x?utm_source=naver_blog&utm_content=01",
      cookie: `cln_consent=${encodeURIComponent(JSON.stringify({ analytics: false, marketing: false, v: "x", ts: 1 }))}; cln_aid=aid-1`,
    })

    expect(res.status).toBe(302)
    expect(res.headers.get("location")).toBe(
      `https://sb.example/storage/v1/object/public/blog-images/worksheets/${FILE}`
    )
    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({
        event_name: "download_materials",
        anonymous_id: null,
        params: {
          source: "blog_worksheet",
          asset_id: FILE,
          post_slug: "beijing-forum-x",
          form: "home-01-1",
          page_path: "/blog/beijing-forum-x",
          utm_source: "naver_blog",
          utm_content: "01",
        },
      })
    )
  })

  it("refuses anything that is not a worksheet file name", async () => {
    const res = await call("..%2Fsecret.pdf")
    expect(res.status).toBe(404)
    expect(insert).not.toHaveBeenCalled()
  })
})
