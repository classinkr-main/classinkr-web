"use client"

import { useEffect, useState } from "react"
import { ExternalLink, RefreshCw, Search } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { CopyValueButton } from "./CopyValueButton"
import { PanelCard } from "./PanelCard"
import { adminFetchJson } from "@/lib/admin-client"
import { SITE_URL, toAbsoluteUrl } from "@/lib/seo"
import {
  LIVE_SITE_LINK_GROUPS,
  SITE_LINK_GROUPS,
  filterSiteLinkGroups,
  formatSiteLinkGroupForCopy,
  type LiveSiteLinksResponse,
  type SiteLinkItem,
} from "@/lib/admin/site-link-catalog"
import { useUrlState } from "@/lib/use-url-state"

function SiteLinkRow({ link }: { link: SiteLinkItem }) {
  const siteUrl = toAbsoluteUrl(link.path)

  return (
    <div className="grid gap-3 border-b border-[#e8e8e4] py-4 last:border-0 lg:grid-cols-[minmax(0,1fr)_minmax(240px,0.9fr)_auto] lg:items-center">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-[13px] font-medium text-[#111110]">{link.label}</p>
          {link.badge ? (
            <span className="inline-flex rounded-full bg-[#ECFDF5] px-2 py-0.5 text-[11px] font-medium text-[#084734]">
              {link.badge}
            </span>
          ) : null}
        </div>
        <p className="mt-0.5 text-[12px] leading-relaxed text-[#1a1a1a]/45">
          {link.description}
        </p>
      </div>

      <div className="min-w-0 rounded-xl border border-[#e8e8e4] bg-[#fafaf8] px-3 py-2">
        <code className="block truncate text-[12px] text-[#111110]">{siteUrl}</code>
        <code className="mt-1 block truncate text-[11px] text-[#1a1a1a]/35">{link.path}</code>
      </div>

      <div className="flex flex-wrap items-center gap-2 lg:justify-end">
        <CopyValueButton value={siteUrl} label="URL 복사" />
        <CopyValueButton value={link.path} label="경로 복사" />
        <a
          href={siteUrl}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`${link.label} 새 창에서 열기`}
          className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[#e8e8e4] bg-white text-[#1a1a1a]/45 transition-colors hover:border-[#c8c8c4] hover:text-[#111110]"
        >
          <ExternalLink className="h-3.5 w-3.5" />
        </a>
      </div>
    </div>
  )
}

export function SiteLinksPanel() {
  const [query, setQuery] = useUrlState("link_q", "")
  const [groupParam, setGroup] = useUrlState("link_group", "")
  const [liveLinks, setLiveLinks] = useState<LiveSiteLinksResponse | null>(null)
  const [loading, setLoading] = useState(true)

  async function loadLiveLinks() {
    setLoading(true)
    try {
      setLiveLinks(await adminFetchJson<LiveSiteLinksResponse>("/api/admin/settings/site-links"))
    } catch {
      setLiveLinks({ links: {}, unavailable: LIVE_SITE_LINK_GROUPS.map((group) => group.id) })
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadLiveLinks()
  }, [])

  const allGroups = [
    ...SITE_LINK_GROUPS,
    ...LIVE_SITE_LINK_GROUPS.map((group) => ({ ...group, links: liveLinks?.links[group.id] ?? [] })),
  ]
  const groupId = allGroups.some((group) => group.id === groupParam) ? groupParam : ""
  const groups = filterSiteLinkGroups(allGroups, groupId, query)
  const count = groups.reduce((total, group) => total + group.links.length, 0)
  const filtered = Boolean(groupId || query.trim())
  const relevantLiveGroups = LIVE_SITE_LINK_GROUPS.filter((group) => !groupId || group.id === groupId)
  const unavailable = relevantLiveGroups.filter((group) => liveLinks?.unavailable.includes(group.id))
  const shareParams = new URLSearchParams({ tab: "links" })
  if (groupId) shareParams.set("link_group", groupId)
  if (query.trim()) shareParams.set("link_q", query.trim())

  return (
    <>
      <PanelCard title="랜딩페이지 주소" description={`고객 공유용 주소 · ${SITE_URL}`}>
        <div className="flex flex-col gap-2 sm:flex-row">
          <label className="relative min-w-0 flex-1">
            <span className="sr-only">랜딩페이지 주소 검색</span>
            <Search aria-hidden="true" className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-[#1a1a1a]/45" />
            <Input type="search" maxLength={120} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="페이지 이름 또는 주소 검색" className="pl-9" />
          </label>
          <select aria-label="주소 분류" value={groupId} onChange={(event) => setGroup(event.target.value)} className="h-10 rounded-(--radius-control) border border-[#e8e8e4] bg-white px-3 text-[13px] text-[#111110] focus-visible:outline-[#084734]">
            <option value="">모든 분류</option>
            {allGroups.map((group) => <option key={group.id} value={group.id}>{group.title}</option>)}
          </select>
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <p role="status" className="text-[12px] text-[#1a1a1a]/60">
            {loading && relevantLiveGroups.length > 0
              ? `현재 ${count}개 · 공개 목록 확인 중`
              : count > 0 ? `${count}개 주소` : "검색 조건에 맞는 주소가 없습니다."}
          </p>
          <div className="flex flex-wrap gap-2">
            {filtered && <CopyValueButton absolute value={`/admin/settings?${shareParams}`} label="검색 링크 복사" />}
            {count > 0 && <CopyValueButton value={groups.map(formatSiteLinkGroupForCopy).join("\n\n")} label={filtered ? "검색 결과 복사" : "전체 복사"} />}
            {relevantLiveGroups.length > 0 && (
              <Button variant="outline" size="sm" disabled={loading} onClick={() => void loadLiveLinks()}>
                <RefreshCw aria-hidden="true" className="size-4" />
                {unavailable.length ? "다시 시도" : "공개 목록 새로고침"}
              </Button>
            )}
          </div>
        </div>
        {!loading && unavailable.length > 0 && (
          <p role="alert" className="mt-3 text-[13px] text-[#B85C33]">
            {unavailable.map((group) => group.title).join("·")} 목록을 불러오지 못했습니다.
          </p>
        )}
      </PanelCard>
      {groups.map((group) => (
        <PanelCard key={group.id} title={group.title} description={group.description}>
          <div className="mb-1 flex justify-end">
            <CopyValueButton value={formatSiteLinkGroupForCopy(group)} label="그룹 복사" />
          </div>
          {group.links.map((link) => <SiteLinkRow key={link.path} link={link} />)}
        </PanelCard>
      ))}
    </>
  )
}
