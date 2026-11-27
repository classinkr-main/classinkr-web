import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import ImportFreshnessStrip from "@/components/admin/hardware/inventory/ImportFreshnessStrip"
import type { HardwareDashboard } from "@/components/admin/hardware/inventory/shared"

type Run = NonNullable<HardwareDashboard["importRun"]>
const base: Run = { id: "synthetic", status: "success", started_at: "2026-11-01T01:00:00Z", finished_at: "2026-11-01T01:02:00Z", rows_imported: 12, rows_skipped: 2, error: null }
const render = (patch: Partial<Run> = {}) => renderToStaticMarkup(<ImportFreshnessStrip importRun={{ ...base, ...patch }} />)

describe("시트 확인과 실제 반영 표시 분리", () => {
  it("변경 없음 확인이 최근이어도 실제 반영 날짜와 행 수를 유지한다", () => {
    const html = render({ last_checked_at: "2026-11-12T15:05:00Z" })
    expect(html).toContain("마지막 확인 11/13 00:05 (KST)")
    expect(html).toContain("마지막 반영 11/01 10:02 (KST)")
    expect(html).toContain("12행 반영")
    expect(html).not.toContain("시트 반영 0일 전")
  })
  it("별도 확인이 없으면 완료 시각만 반영으로 보여 준다", () => {
    const html = render()
    expect(html).toContain("시트 반영 11/01 10:02")
    expect(html).not.toContain("시트 변경 없음")
  })
  it("시작 시각을 반영 완료로 표시하지 않는다", () => {
    const html = render({ finished_at: null, rows_imported: null, rows_skipped: null })
    expect(html).toContain("확인·반영 시각 미확인")
    expect(html).toContain("반영 행 수 미확인")
    expect(html).not.toContain("0행 반영")
    expect(html).not.toContain("정상 범위")
  })
  it("잘못된 완료·확인 시각을 정상 증거로 표시하지 않는다", () => {
    const html = render({ finished_at: "bad", last_checked_at: "bad" })
    expect(html).toContain("확인·반영 시각 미확인")
    expect(html).not.toContain("시트 변경 없음")
  })
  it("실패 기록은 확인·반영 성공 문구를 만들지 않는다", () => {
    const html = render({ status: "failed", last_checked_at: "2026-11-12T15:05:00Z", error: "합성 실패" })
    expect(html).toContain("마지막 시트 이관 실패")
    expect(html).toContain("합성 실패")
    expect(html).not.toContain("12행 반영")
    expect(html).not.toContain("시트 변경 없음")
  })
  it("기록 부재를 유지한다", () => {
    const html = renderToStaticMarkup(<ImportFreshnessStrip importRun={null} />)
    expect(html).toContain("시트 이관 기록 없음")
    expect(html).not.toContain("마지막 반영")
  })
})
