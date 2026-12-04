import { afterEach, describe, expect, it, vi } from "vitest"

import {
  hasAttachmentImageReference,
  localImageFileFromDataUrl,
  MAX_LOCAL_IMAGE_BYTES,
  normalizeLocalImageFiles,
} from "@/lib/admin/local-image-upload"
import { MAX_MULTIPART_IMAGE_BYTES, prepareAdminImageUpload, uploadAdminImage } from "@/lib/admin/upload-image"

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

describe("admin multipart image upload", () => {
  afterEach(() => vi.unstubAllGlobals())

  it("passes through an image that already fits the multipart request", async () => {
    const file = new File([new Uint8Array(32)], "image.png", { type: "image/png" })
    await expect(prepareAdminImageUpload(file)).resolves.toBe(file)
  })

  it("re-encodes an oversized PNG to an image within the multipart limit", async () => {
    const bitmap = { width: 6000, height: 3000, close: vi.fn() }
    const drawImage = vi.fn()
    const output = new Blob([new Uint8Array(32)], { type: "image/webp" })
    const toBlob = vi.fn((callback: BlobCallback) => callback(output))
    vi.stubGlobal("createImageBitmap", vi.fn().mockResolvedValue(bitmap))
    vi.stubGlobal("document", { createElement: () => ({ getContext: () => ({ drawImage }), toBlob }) })

    const file = new File([new Uint8Array(MAX_MULTIPART_IMAGE_BYTES + 1)], "screenshot.png", { type: "image/png" })
    await expect(prepareAdminImageUpload(file)).resolves.toMatchObject({ name: "screenshot.webp", type: "image/webp", size: 32 })
    expect(drawImage).toHaveBeenCalledWith(bitmap, 0, 0, 4096, 2048)
    expect(bitmap.close).toHaveBeenCalledOnce()
  })

  it("keeps oversized animated images out of the request instead of removing animation", async () => {
    const file = new File([new Uint8Array(MAX_MULTIPART_IMAGE_BYTES + 1)], "image.gif", { type: "image/gif" })
    await expect(prepareAdminImageUpload(file)).rejects.toThrow("4.3MB")
  })

  it("reports a size error even when the platform's 413 response is plain text", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("FUNCTION_PAYLOAD_TOO_LARGE", { status: 413 })))
    const file = new File([new Uint8Array(32)], "image.png", { type: "image/png" })
    await expect(uploadAdminImage(file, "/api/admin/upload")).rejects.toThrow("용량 제한")
  })
})
