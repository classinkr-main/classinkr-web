import { describe, expect, it } from "vitest"
import { initialReturnForm, validateReturnForm, type ReturnCandidate } from "@/components/admin/hardware/inventory/return-form-model"
const candidate: ReturnCandidate = { id: "synthetic", productName: "test", lotNo: null, quantity: Number.MAX_SAFE_INTEGER + 1, returned: 0, returnable: Number.MAX_SAFE_INTEGER + 1, occurredAt: null, toLocation: null, customerId: null, outboundType: null, owner: null }
const form = { ...initialReturnForm("2026-11-16"), candidateId: "synthetic" }
describe("return quantity server safety parity", () => {
  it.each(["9007199254740992", "9007199254740993"])("rejects unsafe integer %s before submission", (quantity) => {
    expect(validateReturnForm(candidate, { ...form, quantity })).toBe("회수 수량은 1 이상 정수여야 합니다.")
  })
  it.each(["1", "3", String(Number.MAX_SAFE_INTEGER)])("preserves safe integer validation %s", (quantity) => {
    expect(validateReturnForm(candidate, { ...form, quantity })).toBeNull()
  })
})
