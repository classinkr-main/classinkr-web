import {describe,it,expect} from "vitest"
import {sanitizeLeadAttribution} from "@/lib/lead-attribution-payload"
describe("server mirror attribution URL privacy boundary",()=>{
 it.each(["landingPage","currentPage","referrer"])("drops secrets and prefill from %s while keeping ad context",key=>{
  const raw="https://user:password@example.test/contact?prefill=private&token=secret&email=synthetic%40example.test&utm_source=google&gad_campaignid=123#private"
  expect(sanitizeLeadAttribution({[key]:raw})[key as "landingPage"]).toBe("https://example.test/contact?gad_campaignid=123&utm_source=google")
 })
 it("sanitizes nested snake-case URL and preserves relative path contract",()=>{
  expect(sanitizeLeadAttribution({attribution:{landing_page:"/문의?email=x&utm_campaign=safe#secret"}}).landingPage).toBe("/문의?utm_campaign=safe")
 })
 it("discards email-bearing allowed parameters and non-http schemes",()=>{
  expect(sanitizeLeadAttribution({referrer:"https://example.test/?utm_term=a%40example.test&n_ad=abc"}).referrer).toBe("https://example.test/?n_ad=abc")
  expect(sanitizeLeadAttribution({currentPage:"javascript:secret"}).currentPage).toBeUndefined()
 })
 it("does not lose trailing campaign ID to an earlier long private parameter",()=>{
  expect(sanitizeLeadAttribution({landingPage:`https://example.test/?prefill=${"x".repeat(1000)}&gad_campaignid=42`}).landingPage).toBe("https://example.test/?gad_campaignid=42")
 })
})
