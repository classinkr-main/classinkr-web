const STORAGE_KEY = "internal-cs-generation-attempts-v1"
const MAX_ATTEMPTS = 50

export interface GenerationAttempt { key: string; requestId: string; createdAt: number }
type AttemptStorage = Pick<Storage, "getItem" | "setItem">

function readAttempts(storage: AttemptStorage): GenerationAttempt[] {
  const raw = storage.getItem(STORAGE_KEY)
  if (!raw) return []
  const items: unknown = JSON.parse(raw)
  if (!Array.isArray(items) || !items.every((item) => item && typeof item.key === "string" && typeof item.requestId === "string" && typeof item.createdAt === "number")) {
    throw new Error("생성 요청 상태를 확인할 수 없습니다. 기존 대화 결과를 먼저 확인해 주세요.")
  }
  return items
}

/** Only a digest of the question is retained, never the question itself. */
export async function getGenerationAttempt(
  storage: AttemptStorage,
  conversationId: string,
  question: string,
  mode: string,
  createId: () => string,
  now = Date.now(),
): Promise<GenerationAttempt> {
  const input = new TextEncoder().encode(JSON.stringify([conversationId, question, mode]))
  const hash = await crypto.subtle.digest("SHA-256", input)
  const key = Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("")
  const items = readAttempts(storage)
  const existing = items.find((item) => item.key === key)
  if (existing) return existing
  if (items.length >= MAX_ATTEMPTS) throw new Error("확인되지 않은 생성 요청이 많습니다. 대화 결과를 먼저 확인해 주세요.")
  const attempt = { key, requestId: createId(), createdAt: now }
  storage.setItem(STORAGE_KEY, JSON.stringify([...items, attempt]))
  return attempt
}

export function clearGenerationAttempt(storage: AttemptStorage, attempt: GenerationAttempt) {
  storage.setItem(STORAGE_KEY, JSON.stringify(readAttempts(storage).filter((item) => item.key !== attempt.key)))
}
