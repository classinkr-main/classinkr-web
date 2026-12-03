"use client"

import { useEffect, useState } from "react"
import { RefreshCw } from "lucide-react"

import { Button } from "@/components/ui/button"
import { adminFetchJsonCached } from "@/lib/admin-client"
import { formatDate } from "@/lib/format"
import type { ChangeType, PatchNote } from "@/lib/patch-notes-data"

const CHANGE_LABELS: Record<ChangeType, string> = {
  feat: "신기능",
  fix: "수정",
  improve: "개선",
  breaking: "주의",
}

export function UpdatesPanel() {
  const [notes, setNotes] = useState<PatchNote[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)

  async function loadUpdates(force = false) {
    setLoading(true)
    setFailed(false)
    try {
      const data = await adminFetchJsonCached<PatchNote[]>("/api/admin/patch-notes?status=published", undefined, {
        ttlMs: 30_000,
        persist: false,
        staleIfError: false,
        staleWhileRevalidateMs: 0,
        force,
      })
      setNotes(data)
    } catch {
      setFailed(true)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadUpdates()
  }, [])

  return (
    <section aria-labelledby="settings-updates-title" className="overflow-hidden rounded-2xl border border-[#e8e8e4] bg-white">
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-[#e8e8e4] px-4 py-4 sm:px-6">
        <div>
          <h2 id="settings-updates-title" className="text-[15px] font-semibold text-[#111110]">업데이트 로그</h2>
          <p className="mt-1 text-[13px] text-[#1a1a1a]/60">팀에 게시된 패치노트와 변경사항을 최신순으로 확인하세요.</p>
        </div>
        <Button variant="outline" size="sm" disabled={loading} onClick={() => void loadUpdates(true)}>
          <RefreshCw aria-hidden="true" className="size-4" />
          {failed ? "다시 시도" : "새로고침"}
        </Button>
      </header>

      <div aria-busy={loading} className="px-4 sm:px-6">
        {failed && <p role="alert" className="py-4 text-[13px] text-[#B85C33]">업데이트 로그를 불러오지 못했습니다.</p>}
        {loading && !notes && <p role="status" className="py-5 text-[13px] text-[#1a1a1a]/60">업데이트 로그를 불러오는 중입니다.</p>}
        {!loading && !failed && notes?.length === 0 && (
          <p className="py-5 text-[13px] text-[#1a1a1a]/60">게시된 업데이트가 없습니다.</p>
        )}
        {notes && notes.length > 0 && (
          <ul className="divide-y divide-[#e8e8e4]">
            {notes.map((note) => (
              <li key={note.id} className="py-5">
                <p className="flex flex-wrap items-baseline gap-x-2 text-[12px] text-[#1a1a1a]/60">
                  <span>{note.version}</span>
                  <time dateTime={note.date}>{formatDate(note.date)}</time>
                </p>
                <h3 className="mt-1 break-words text-[14px] font-semibold text-[#111110]">{note.title}</h3>
                {note.changes.length > 0 && (
                  <ul className="mt-3 space-y-2">
                    {note.changes.map((change) => (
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
