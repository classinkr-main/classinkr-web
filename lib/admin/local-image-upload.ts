export const MAX_LOCAL_IMAGE_BYTES = 5 * 1024 * 1024

export const ALLOWED_LOCAL_IMAGE_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
] as const

export const LOCAL_IMAGE_ACCEPT = ALLOWED_LOCAL_IMAGE_TYPES.join(",")

const ATTACHMENT_IMAGE_REFERENCE_PATTERN =
  /(?:<img\b[^>]*\bsrc=["']\s*attachment:|!\[[^\]]*]\(\s*attachment:)/i

export interface LocalImageFileLike {
  name: string
  type: string
  size: number
}

export type LocalImageFilesResult<T extends LocalImageFileLike> =
  | { ok: true; files: T[] }
  | { ok: false; message: string }

export function normalizeLocalImageFiles<T extends LocalImageFileLike>(
  files: Iterable<T>,
  maxBytes = MAX_LOCAL_IMAGE_BYTES
): LocalImageFilesResult<T> {
  const imageFiles = Array.from(files)
  const badFile = imageFiles.find(
    (file) => !ALLOWED_LOCAL_IMAGE_TYPES.includes(file.type as (typeof ALLOWED_LOCAL_IMAGE_TYPES)[number])
  )
  if (badFile) {
    return {
      ok: false,
      message: `${badFile.name}은 JPEG, PNG, WebP, GIF 이미지만 올릴 수 있습니다.`,
    }
  }

  const oversized = imageFiles.find((file) => file.size > maxBytes)
  if (oversized) {
    return {
      ok: false,
      message: `${oversized.name}은 ${maxBytes / (1024 * 1024)}MB 이하로 올려주세요.`,
    }
  }

  return { ok: true, files: imageFiles }
}

export function hasAttachmentImageReference(value: string) {
  return ATTACHMENT_IMAGE_REFERENCE_PATTERN.test(value)
}

export function localImageFileFromDataUrl(value: string, name: string, maxBytes = MAX_LOCAL_IMAGE_BYTES): File | null {
  const header = /^data:(image\/[a-z0-9.+-]+);base64,/i.exec(value)
  if (!header) return null

  const encoded = value.slice(header[0].length)
  if (encoded.length > Math.ceil(maxBytes / 3) * 4) return null

  try {
    const bytes = Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0))
    return bytes.length > 0 ? new File([bytes], name, { type: header[1].toLowerCase() }) : null
  } catch {
    return null
  }
}
