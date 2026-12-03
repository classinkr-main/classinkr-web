"use client"

import { useEffect, useState } from "react"
import { RefreshCw, Search } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { adminFetchJson } from "@/lib/admin-client"
import { SETTINGS_UPDATE_AREAS, type SettingsUpdatesResponse } from "@/lib/admin/settings-updates"
import { listSearchTerms } from "@/lib/admin/site-link-catalog"
import { formatDate } from "@/lib/format"
import type { ChangeType } from "@/lib/patch-notes-data"
import { useUrlState } from "@/lib/use-url-state"
import { CopyValueButton } from "./CopyValueButton"

const CHANGE_LABELS: Record<ChangeType, string> = {
  feat: "신기능",
  fix: "수정",
  improve: "개선",
  breaking: "주의",
}

export function UpdatesPanel() {
  const [response, setResponse] = useState<SettingsUpdatesResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [query, setQuery] = useUrlState("update_q", "")
  const [area, setArea] = useUrlState("update_area", "")
  const [entryId, setEntryId] = useUrlState("update", "")

  async function loadUpdates() {
    setLoading(true)
    setFailed(false)
    try {
      setResponse(await adminFetchJson<SettingsUpdatesResponse>("/api/admin/settings/updates"))
    } catch {
      setFailed(true)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadUpdates()
  }, [])

  const selectedArea = area === "site" || area === "product" ? area : ""
  const terms = listSearchTerms(query)
  const entries = response?.entries.filter((entry) => {
    if (entryId) return entry.id === entryId
    if (selectedArea && entry.area !== selectedArea) return false
    const text = [
      entry.version, entry.title, entry.date, SETTINGS_UPDATE_AREAS[entry.area],
      ...entry.changes.map((change) => `${CHANGE_LABELS[change.type]} ${change.text}`),
    ].join(" ").normalize("NFKC").toLowerCase()
    return terms.every((term) => text.includes(term))
  }) ?? []

  const partialFailure = response?.productUnavailable && selectedArea !== "site"
  const listText = entryId ? "링크가 가리키는 업데이트를 찾을 수 없습니다."
    : selectedArea || terms.length > 0 ? "검색 조건에 맞는 업데이트가 없습니다."
      : "게시된 업데이트가 없습니다."

  return (
    <section aria-labelledby="settings-updates-title" className="overflow-hidden rounded-2xl border border-[#e8e8e4] bg-white">
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-[#e8e8e4] px-4 py-4 sm:px-6">
        <h2 id="settings-updates-title" className="text-[15px] font-semibold text-[#111110]">업데이트 로그</h2>
        <div className="flex flex-wrap gap-2">
          {entryId && <Button variant="outline" size="sm" onClick={() => setEntryId("")}>전체 로그</Button>}
          <Button variant="outline" size="sm" disabled={loading} onClick={() => void loadUpdates()}>
            <RefreshCw aria-hidden="true" className="size-4" />
            {failed || partialFailure ? "다시 시도" : "새로고침"}
          </Button>
        </div>
        {!entryId && (
          <div className="flex w-full flex-col gap-2 sm:flex-row">
            <label className="relative min-w-0 flex-1">
              <span className="sr-only">업데이트 검색</span>
              <Search aria-hidden="true" className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-[#1a1a1a]/45" />
              <Input type="search" maxLength={120} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="버전, 기능, 변경사항 검색" className="pl-9" />
            </label>
            <select aria-label="업데이트 종류" value={selectedArea} onChange={(event) => setArea(event.target.value)} className="h-10 rounded-(--radius-control) border border-[#e8e8e4] bg-white px-3 text-[13px] text-[#111110] focus-visible:outline-[#084734]">
              <option value="">모든 업데이트</option>
              {Object.entries(SETTINGS_UPDATE_AREAS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          </div>
        )}
      </header>

      <div aria-busy={loading} className="px-4 sm:px-6">
        {failed && <p role="alert" className="py-4 text-[13px] text-[#B85C33]">업데이트 로그를 불러오지 못했습니다.</p>}
        {!failed && partialFailure && <p role="alert" className="pt-4 text-[13px] text-[#B85C33]">ClassIn 제품 업데이트를 불러오지 못했습니다.</p>}
        {loading && !response && <p role="status" className="py-5 text-[13px] text-[#1a1a1a]/60">업데이트 로그를 불러오는 중입니다.</p>}
        {!loading && !failed && entries.length === 0 && (
          <p role="status" className="py-5 text-[13px] text-[#1a1a1a]/60">{listText}</p>
        )}
        {entries.length > 0 && (
          <ul className="divide-y divide-[#e8e8e4]">
            {entries.map((entry) => (
              <li key={entry.id} className="py-5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-baseline gap-x-2 text-[12px] text-[#1a1a1a]/60">
                      <span className="font-medium text-[#084734]">{SETTINGS_UPDATE_AREAS[entry.area]}</span>
                      {entry.version && <span>{entry.version}</span>}
                      <time dateTime={entry.date}>{formatDate(entry.date)}</time>
                    </p>
                    <h3 className="mt-1 break-words text-[14px] font-semibold text-[#111110]">{entry.title}</h3>
                  </div>
                  <CopyValueButton absolute value={`/admin/settings?tab=updates&update=${encodeURIComponent(entry.id)}`} label="업데이트 링크 복사" />
                </div>
                {entry.changes.length > 0 && (
                  <ul className="mt-3 space-y-2">
                    {entry.changes.map((change) => (
                      <li key={change.id} className="flex items-baseline gap-2 text-[13px] text-[#1a1a1a]/75">
                        <span className="shrink-0 font-medium text-[#084734]">{CHANGE_LABELS[change.type]}</span>
                        <span className="min-w-0 whitespace-pre-wrap break-words">{change.text}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}
