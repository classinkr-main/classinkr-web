import {describe,it,expect} from "vitest"
import {readRequiredPositiveInt,readOptionalNonNegativeInt,HardwareApiValidationError} from "@/app/api/admin/hardware/_validation"
describe.each([readRequiredPositiveInt,readOptionalNonNegativeInt])("hardware integer boundary",read=>{
 it.each(["9007199254740993",9007199254740992,"1e100"])("rejects rounded/unrepresentable integer %s",value=>{
  expect(()=>read({quantity:value},"quantity","수량")).toThrow(HardwareApiValidationError)
 })
 it.each([1,"42",Number.MAX_SAFE_INTEGER])("preserves safe integer %s",value=>{
  expect(read({quantity:value},"quantity","수량")).toBe(Number(value))
 })
})
it("retains optional zero and absent semantics",()=>{
 expect(readOptionalNonNegativeInt({quantity:0},"quantity","수량")).toBe(0)
 expect(readOptionalNonNegativeInt({},"quantity","수량")).toBeUndefined()
 expect(()=>readRequiredPositiveInt({quantity:0},"quantity","수량")).toThrow(HardwareApiValidationError)
})
