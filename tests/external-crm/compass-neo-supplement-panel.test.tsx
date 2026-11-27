import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { CompassNeoSupplementPanel } from "@/components/admin/crm/CompassNeoSupplementPanel"
describe("Compass secondary source display",()=>{
 it("labels modification time separately and explicitly excludes financial freshness",()=>{
 const html=renderToStaticMarkup(<CompassNeoSupplementPanel value={{accountId:"1",source:"compass",status:"available",academy:"Synthetic",compassUpdatedAt:"2026-11-13T00:00:00Z",neoSourceSyncedAt:null}} />)
 expect(html).toContain("Compass 레코드 수정 시각");expect(html).toContain("NEO 원천 갱신 시각은 미확인");expect(html).toContain("잔액·만료·최근 수업·주문은 가져오지 않으며")
 })
 it.each(["unlinked","ambiguous","unavailable"] as const)("does not render unverified identity for %s",status=>{
 const html=renderToStaticMarkup(<CompassNeoSupplementPanel value={{accountId:"1",source:"compass",status,academy:"MUST_NOT_SHOW",neoSourceSyncedAt:null}} />)
 expect(html).not.toContain("MUST_NOT_SHOW");expect(html).toContain("Compass 보조 정보")
 })
})
