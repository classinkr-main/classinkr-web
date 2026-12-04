import { getAdminToken } from "@/lib/admin-client"
import { normalizeLocalImageFiles } from "@/lib/admin/local-image-upload"

// Vercel accepts at most 4.5 MB of request body, including multipart headers.
export const MAX_MULTIPART_IMAGE_BYTES = 4_300_000
export const MAX_SOURCE_IMAGE_BYTES = 20 * 1024 * 1024
const MAX_IMAGE_EDGE = 4096
const ANIMATED_IMAGE_LIMIT = "움직이는 GIF와 WebP는 4.3MB 이하로 올려주세요."
const UPLOAD_SIZE_ERROR = "이미지가 업로드 용량 제한을 넘었습니다. 더 작은 이미지로 다시 시도해주세요."

async function isAnimatedWebp(file: File) {
  const header = new Uint8Array(await file.slice(0, 21).arrayBuffer())
  return header.length === 21 && String.fromCharCode(...header.subarray(12, 16)) === "VP8X" && (header[20] & 2) !== 0
}

export async function prepareAdminImageUpload(file: File): Promise<File> {
  const validated = normalizeLocalImageFiles([file], MAX_SOURCE_IMAGE_BYTES)
  if (!validated.ok) throw new Error(validated.message)
  if (file.size <= MAX_MULTIPART_IMAGE_BYTES) return file

  if (file.type === "image/gif" || (file.type === "image/webp" && await isAnimatedWebp(file))) {
    throw new Error(ANIMATED_IMAGE_LIMIT)
  }

  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error("이미지를 열 수 없습니다. 파일 형식을 확인해주세요.")
  })
  try {
    const canvas = document.createElement("canvas")
    const context = canvas.getContext("2d")
    if (!context) throw new Error(UPLOAD_SIZE_ERROR)

    const outputType = file.type === "image/jpeg" ? "image/jpeg" : "image/webp"
    let scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(bitmap.width, bitmap.height))
    for (let attempt = 0; attempt < 4; attempt += 1) {
      canvas.width = Math.max(1, Math.round(bitmap.width * scale))
      canvas.height = Math.max(1, Math.round(bitmap.height * scale))
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, outputType, 0.92))
      if (blob && blob.size <= MAX_MULTIPART_IMAGE_BYTES) {
        const extension = blob.type === "image/jpeg" ? "jpg" : blob.type === "image/webp" ? "webp" : "png"
        const baseName = file.name.replace(/\.[^.]+$/, "") || "image"
        return new File([blob], `${baseName}.${extension}`, { type: blob.type })
      }
      scale *= 0.75
    }
    throw new Error(UPLOAD_SIZE_ERROR)
  } finally {
    bitmap.close()
  }
}

export async function uploadAdminImage(file: File, endpoint: string) {
  const prepared = await prepareAdminImageUpload(file)
  const body = new FormData()
  body.append("file", prepared)
  const token = getAdminToken()
  const response = await fetch(endpoint, {
    method: "POST",
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    body,
  })
  if (response.status === 413) throw new Error(UPLOAD_SIZE_ERROR)
  const data = (await response.json().catch(() => null)) as { url?: string; error?: string } | null
  if (!response.ok) throw new Error(data?.error || `${file.name} 업로드에 실패했습니다.`)
  if (!data?.url) throw new Error(`${file.name} 업로드 URL을 받지 못했습니다.`)
  return data.url
}
