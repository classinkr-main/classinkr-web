"use client"

import { useState } from "react"
import { BLOG_AUDIENCES } from "@/lib/blog-reader-link"
import { copyText } from "@/lib/share/share-links"

type Visibility = keyof typeof BLOG_AUDIENCES

export function BlogVisibilityControl({ value, onChange, id, readerPath, canRestrict }: {
  value: Visibility
  onChange: (value: Visibility) => void
  id: string
  canRestrict: boolean
  readerPath: string | null
}) {
  const [copyState, setCopyState] = useState<{ path: string; success: boolean } | null>(null)
  return (
    <div className="space-y-1.5 py-2">
      <label htmlFor={id} className="block text-[13px] font-semibold text-[#31302E]">열람 범위</label>
      <select id={id} value={value} aria-describedby={`${id}-hint`}
        onChange={(event) => onChange(event.target.value as Visibility)}
        className="min-h-10 w-full rounded-md border border-[#e8e8e4] bg-white px-2 text-sm">
        {Object.entries(BLOG_AUDIENCES).map(([key, option]) =>
          <option key={key} value={key} disabled={key !== "public" && !canRestrict}>{option.label}</option>
        )}
      </select>
      <p id={`${id}-hint`} className="text-xs text-[#615D59]">{BLOG_AUDIENCES[value].hint}</p>
      {readerPath && (
        <div className="flex flex-wrap items-center gap-3 text-[13px] text-[#084734]">
          <a href={readerPath} target="_blank" rel="noopener noreferrer" className="underline">글 열기</a>
          <button type="button" className="min-h-9 font-semibold" onClick={async () => {
            const success = await copyText(new URL(readerPath, window.location.origin).href)
            setCopyState({ path: readerPath, success })
          }}>열람 링크 복사</button>
          <span role="status">{copyState?.path === readerPath && (copyState.success ? "복사했습니다." : "‘글 열기’에서 링크 주소를 복사해 주세요.")}</span>
        </div>
      )}
    </div>
  )
}
