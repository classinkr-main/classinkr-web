// 장부 알림 탭 보는 범위 — 매니저 = 자기 · 팀장 = 팀원까지 · 지사장 · 관리자 = 전체(2026-12-05).
import { describe, expect, it } from "vitest"
import { alertVisibilityFor, canSeeAlertManager, isSingleManagerVisibility } from "@/lib/branch/alert-visibility"

describe("alertVisibilityFor", () => {
  it("관리자는 전체 — SUPER_ADMIN, 그리고 담당과 연결되지 않은 ADMIN(운영 관리자 계정)", () => {
    expect(alertVisibilityFor({ role: "super_admin", manager: "Somang" })).toEqual({ kind: "all" })
    expect(alertVisibilityFor({ role: "ADMIN", manager: "__unmapped_current_user__" })).toEqual({ kind: "all" })
  })

  it("매니저 계정은 운영에서 ADMIN 역할이다 — 역할이 아니라 사람으로 좁힌다", () => {
    expect(alertVisibilityFor({ role: "ADMIN", manager: "Somang" })).toEqual({ kind: "managers", self: "Somang", managers: ["Somang"] })
    expect(alertVisibilityFor({ role: "ADMIN", manager: "Han" })).toMatchObject({ managers: ["Han", "Wangchan", "Minjae"] })
  })

  it("지사장(김정무)은 역할과 상관없이 전체", () => {
    expect(alertVisibilityFor({ role: "BRANCH", manager: "김정무" })).toEqual({ kind: "all" })
    // 운영 계정 표시 이름
    expect(alertVisibilityFor({ role: "ADMIN", manager: "Jungmoo Kim" })).toEqual({ kind: "all" })
  })

  it("팀장: 박한 → 이왕찬 · 김민재, 정규성 → 문준혁 · 진소망 · 황찬우 (한글 · 영문 이름 모두)", () => {
    expect(alertVisibilityFor({ role: "BRANCH", manager: "박한" })).toEqual({ kind: "managers", self: "Han", managers: ["Han", "Wangchan", "Minjae"] })
    expect(alertVisibilityFor({ role: "BRANCH", manager: "Gyusung" })).toEqual({
      kind: "managers",
      self: "Gyusung",
      managers: ["Gyusung", "Junhyuk", "Somang", "Chanwoo"],
    })
  })

  it("매니저는 자기만 — 한 칸 넓게", () => {
    const visibility = alertVisibilityFor({ role: "BRANCH", manager: "진소망" })
    expect(visibility).toEqual({ kind: "managers", self: "Somang", managers: ["Somang"] })
    expect(isSingleManagerVisibility(visibility)).toBe(true)
  })

  it("담당 연결이 없는 계정은 아무것도 못 본다", () => {
    const visibility = alertVisibilityFor({ role: "BRANCH", manager: "__unmapped_current_user__" })
    expect(visibility).toEqual({ kind: "managers", self: null, managers: [] })
    expect(canSeeAlertManager(visibility, "Somang")).toBe(false)
  })
})

describe("canSeeAlertManager", () => {
  it("팀장은 팀원 알림을 보고 다른 팀은 못 본다 · 시트 표기(Hwang)도 같은 사람", () => {
    const lead = alertVisibilityFor({ role: "BRANCH", manager: "정규성" })
    expect(canSeeAlertManager(lead, "Hwang")).toBe(true)
    expect(canSeeAlertManager(lead, "진소망")).toBe(true)
    expect(canSeeAlertManager(lead, "Han")).toBe(false)
  })

  it("담당이 빈 알림은 전체를 보는 사람만", () => {
    expect(canSeeAlertManager({ kind: "all" }, null)).toBe(true)
    expect(canSeeAlertManager(alertVisibilityFor({ role: "BRANCH", manager: "Han" }), null)).toBe(false)
  })
})
