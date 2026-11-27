import {describe,it,expect} from "vitest"
import {getSourceGroup} from "@/lib/crm/lead-attribution"
import {buildLeadConversions} from "@/lib/admin/traffic-lead-conversions"
describe("unknown lead sources never inherit Object prototype entries",()=>{
 it.each(["constructor","__proto__","toString","hasOwnProperty","valueOf"," constructor "])("maps %s to manual_etc",source=>{
  expect(getSourceGroup(source)).toBe("manual_etc")
 })
 it("preserves recognized source groups and trimmed input",()=>{
  expect(getSourceGroup(" contact_page ")).toBe("homepage")
  expect(getSourceGroup("showroom_booking")).toBe("intake")
  expect(getSourceGroup(null)).toBe("manual_etc")
 })
 it("retains unknown-source inquiries in conversion total without misclassifying",()=>{
  const now=new Date("2026-11-16T00:00:00Z")
  expect(buildLeadConversions([{source:"constructor",created_at:now.toISOString()}],7,now)).toEqual({rangeDays:7,homepage:0,newsletter:0,total:1})
 })
})
