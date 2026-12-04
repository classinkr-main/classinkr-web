import { expect, it, vi } from "vitest"
import { readRangeWithFormat } from "@/lib/branch/google-sheets"

const get = vi.hoisted(() => vi.fn())
vi.mock("@/lib/google", () => ({ sheets: { spreadsheets: { get } } }))

it("이름이 바뀐 탭을 같은 ID로 조회하고 응답 ID도 검증한다", async () => {
  const metadata = { data: { sheets: [{ properties: { sheetId: 17, title: "12월 '매출'" } }] } }
  get.mockResolvedValueOnce(metadata).mockResolvedValueOnce(metadata)
  await expect(readRangeWithFormat("book", "'2. REV'!A1:CZ1000", 17)).resolves.toEqual([])
  expect(get.mock.calls[1][0].ranges).toEqual(["'12월 ''매출'''!A1:CZ1000"])
  get.mockResolvedValueOnce(metadata).mockResolvedValueOnce({ data: { sheets: [{ properties: { sheetId: 18 } }] } })
  await expect(readRangeWithFormat("book", "'2. REV'!A1:CZ1000", 17)).rejects.toThrow()
})
