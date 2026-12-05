// 주차 칸 날짜 구간 — 시트 v2 월~일 규칙(w1 = 1일, w2.. = 그 뒤 월요일, 마지막 칸이 남은 날 전부).
import { describe, expect, it } from "vitest"

import { buildForecastBoardModel } from "@/components/admin/branch/ledger/forecast-board-model"
import { FORECAST_WEEK_RANGE_LABELS, weekRangeLabels } from "@/components/admin/branch/ledger/shared"

describe("weekRangeLabels — 달마다 다른 월~일 구간", () => {
  it("2026-12(1일 화요일): 1–6 · 7–13 · 14–20 · 21–27 · 28–31", () => {
    expect(weekRangeLabels("2026-12")).toEqual(["1–6일", "7–13일", "14–20일", "21–27일", "28–31일"])
  })
  it("2027-01(1일 금요일): 1–3 · 4–10 · 11–17 · 18–24 · 25–31", () => {
    expect(weekRangeLabels("2027-01")).toEqual(["1–3일", "4–10일", "11–17일", "18–24일", "25–31일"])
  })
  it("2027-02(4칸 달): W4 가 남은 날 전부, W5 는 없음", () => {
    expect(weekRangeLabels("2027-02")).toEqual(["1–7일", "8–14일", "15–21일", "22–28일", "없음"])
  })
  it("1일이 월요일인 달(2027-03): w2 는 8일", () => {
    expect(weekRangeLabels("2027-03")).toEqual(["1–7일", "8–14일", "15–21일", "22–28일", "29–31일"])
  })
  it("달을 모르면 예전 고정 라벨", () => {
    expect(weekRangeLabels(null)).toEqual([...FORECAST_WEEK_RANGE_LABELS])
    expect(weekRangeLabels("2026-13")).toEqual([...FORECAST_WEEK_RANGE_LABELS])
  })
  it("보드 칸 제목이 그 달 구간을 쓴다", () => {
    const model = buildForecastBoardModel([], "2026-12", "2026-12-05")
    expect(model.columns.slice(0, 5).map((column) => column.subLabel)).toEqual(["1–6일", "7–13일", "14–20일", "21–27일", "28–31일"])
  })
})
