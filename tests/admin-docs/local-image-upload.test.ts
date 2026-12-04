import { describe, expect, it } from "vitest"

import {
  hasAttachmentImageReference,
  localImageFileFromDataUrl,
  MAX_LOCAL_IMAGE_BYTES,
  normalizeLocalImageFiles,
} from "@/lib/admin/local-image-upload"

function fileLike(name: string, type: string, size: number) {
  return { name, type, size }
}

describe("admin docs local image uploads", () => {
  it("accepts supported local image files in the original order", () => {
    const result = normalizeLocalImageFiles([
      fileLike("first.png", "image/png", 1200),
      fileLike("second.webp", "image/webp", 2400),
    ])

    expect(result).toEqual({
      ok: true,
      files: [
        fileLike("first.png", "image/png", 1200),
        fileLike("second.webp", "image/webp", 2400),
      ],
    })
  })

  it("rejects non-supported files before upload", () => {
    const result = normalizeLocalImageFiles([fileLike("guide.pdf", "application/pdf", 1200)])

    expect(result).toEqual({
      ok: false,
      message: "guide.pdf은 JPEG, PNG, WebP, GIF 이미지만 올릴 수 있습니다.",
    })
  })

  it("rejects images larger than the admin upload limit", () => {
    const result = normalizeLocalImageFiles([
      fileLike("large.png", "image/png", MAX_LOCAL_IMAGE_BYTES + 1),
    ])

    expect(result).toEqual({
      ok: false,
      message: "large.png은 5MB 이하로 올려주세요.",
    })
  })

  it("detects temporary attachment image references from clipboard HTML and markdown", () => {
    expect(hasAttachmentImageReference('<img src="attachment:abc:image.png">')).toBe(true)
    expect(hasAttachmentImageReference("![image](attachment:abc:image.png)")).toBe(true)
    expect(hasAttachmentImageReference("attachment:abc is mentioned as plain text")).toBe(false)
    expect(hasAttachmentImageReference("![image](/docs/files/image.png)")).toBe(false)
  })

  it("turns a clipboard-embedded image into an uploadable file", async () => {
    const file = localImageFileFromDataUrl("data:IMAGE/PNG;base64,iVBORw0KGgo=", "clipboard-image")
    expect(file).toMatchObject({ name: "clipboard-image", type: "image/png", size: 8 })
    expect(await file?.bytes()).toEqual(Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10))
  })

  it("rejects invalid or oversized embedded data before building a file", () => {
    expect(localImageFileFromDataUrl("https://example.com/image.png", "image")).toBeNull()
    expect(localImageFileFromDataUrl("data:image/png;base64,%%%", "invalid")).toBeNull()
    const oversized = "A".repeat(Math.ceil(MAX_LOCAL_IMAGE_BYTES / 3) * 4 + 4)
    expect(localImageFileFromDataUrl(`data:image/png;base64,${oversized}`, "oversized")).toBeNull()
  })
})
