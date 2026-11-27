import {describe,it,expect} from "vitest"
import {outboundV2Issues,type OutboundV2Input} from "@/components/admin/hardware/inventory/outbound-v2-model"
import {validateReturnForm,initialReturnForm,normalizeReturnCandidate} from "@/components/admin/hardware/inventory/return-form-model"
const outbound=(date:string):OutboundV2Input=>({movementType:"outbound",productName:"synthetic",quantity:1,occurredAt:date,fromLocation:"창고",toLocation:"synthetic",outboundType:"sales",customerId:"synthetic",customerMode:"crm",expectedReturnAt:null,lotNo:"",lot:{lotTracked:false,lots:null}})
const candidate=normalizeReturnCandidate({id:"synthetic",productName:"synthetic",quantity:1,returned:0,returnable:1})!
describe("hardware UI calendar date parity with server",()=>{
 it.each(["2026-02-30","2026-13-01","2026-00-01","2026-04-31","2025-02-29"])("rejects impossible %s before submission",date=>{
  expect(outboundV2Issues(outbound(date)).length).toBeGreaterThan(0)
  expect(validateReturnForm(candidate,{...initialReturnForm(date),candidateId:candidate.id,quantity:"1"})).not.toBeNull()
 })
 it.each(["2024-02-29","2026-02-28"])("allows actual %s",date=>{
  expect(outboundV2Issues(outbound(date))).toEqual([])
  expect(validateReturnForm(candidate,{...initialReturnForm(date),candidateId:candidate.id,quantity:"1"})).toBeNull()
 })
 it("checks sample return date and preserves previous whitespace contracts",()=>{
  expect(outboundV2Issues({...outbound("2026-01-01"),outboundType:"sample",expectedReturnAt:"2026-02-30"})).toEqual(expect.arrayContaining([expect.objectContaining({field:"expectedReturnAt"})]))
  expect(outboundV2Issues(outbound(" 2026-02-28 "))).toEqual([])
  expect(validateReturnForm(candidate,{...initialReturnForm(" 2026-02-28 "),candidateId:candidate.id,quantity:"1"})).not.toBeNull()
 })

})
