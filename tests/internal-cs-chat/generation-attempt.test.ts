import { describe, expect, it, vi } from "vitest"
import { clearGenerationAttempt, getGenerationAttempt } from "@/components/admin/cs-chat/generation-attempt"

function storage() {
  const values = new Map<string, string>()
  return { values, getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value) } }
}

describe("admin generation request identity", () => {
  it("survives a page reload without storing the question, and clears only after confirmed completion", async () => {
    const session = storage()
    const createId = vi.fn().mockReturnValueOnce("first").mockReturnValueOnce("second")
    const first = await getGenerationAttempt(session, "conversation", "개인 질문", "deep", createId)
    expect(Array.from(session.values.values()).join("")).not.toContain("개인 질문")
    const reloaded = await getGenerationAttempt(session, "conversation", "개인 질문", "deep", createId)
    expect(reloaded.requestId).toBe(first.requestId)
    expect(createId).toHaveBeenCalledTimes(1)
    clearGenerationAttempt(session, reloaded)
    expect((await getGenerationAttempt(session, "conversation", "개인 질문", "deep", createId)).requestId).toBe("second")
  })

  it("refuses to generate a new id when session storage is corrupted", async () => {
    const broken = { getItem: () => "invalid JSON", setItem: vi.fn() }
    const createId = vi.fn()
    await expect(getGenerationAttempt(broken, "conversation", "question", "deep", createId)).rejects.toThrow()
    expect(createId).not.toHaveBeenCalled()
  })
})
