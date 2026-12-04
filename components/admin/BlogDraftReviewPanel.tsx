"use client"

import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react"
import { adminFetch } from "@/lib/admin-client"
import { applyDraftReviewSuggestion, reviewSourceHash, type BlogDraftReview, type ReviewSelection } from "@/lib/blog-draft-review"
import type { RichMarkdownEditorHandle } from "./RichMarkdownEditor"

export interface DraftReviewTarget {
  selection: ReviewSelection
  markdown: string
  focusOpinion?: boolean
}

interface Props {
  postId?: string
  editorRef: React.RefObject<RichMarkdownEditorHandle | null>
  getMarkdown: () => string
  target: DraftReviewTarget | null
  setTarget: Dispatch<SetStateAction<DraftReviewTarget | null>>
  saveDraft: () => void
  saving: boolean
}

const button = "min-h-9 rounded-md border border-[#e8e8e4] bg-white px-3 text-xs font-medium text-[#31302E] hover:bg-[#FAFAF8] disabled:opacity-50"
const field = "w-full rounded-md border border-[#e8e8e4] bg-white px-2.5 py-2 text-sm"
const mergeReview = (rows: BlogDraftReview[], row: BlogDraftReview) =>
  [row, ...rows.filter(item => item.id !== row.id)].sort((a, b) => b.created_at.localeCompare(a.created_at))

export default function BlogDraftReviewPanel({ postId, editorRef, getMarkdown, target, setTarget, saveDraft, saving }: Props) {
  const [rows, setRows] = useState<BlogDraftReview[]>([])
  const anchor = target?.selection
  const [comment, setComment] = useState("")
  const [suggestion, setSuggestion] = useState("")
  const [message, setMessage] = useState("")
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(Boolean(postId))
  const [showResolved, setShowResolved] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const opinionRef = useRef<HTMLTextAreaElement>(null)
  const request = useRef<{ id: string; target: DraftReviewTarget | null } | null>(null)
  const lock = useRef(false)
  const api = `/api/admin/blog/${postId}/reviews`

  const load = useCallback(async (signal?: AbortSignal) => {
    if (!postId) return
    setLoading(true)
    try {
      const res = await adminFetch(api, { cache: "no-store", signal })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "첨삭 목록을 불러올 수 없습니다.")
      if (!signal?.aborted) {
        setRows(data.reviews)
        setLoaded(true)
        setMessage("")
      }
    } catch (error) {
      if (!signal?.aborted) setMessage(error instanceof Error ? error.message : "첨삭 목록을 불러올 수 없습니다.")
    } finally {
      if (!signal?.aborted) setLoading(false)
    }
  }, [api, postId])

  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal)
    return () => controller.abort()
  }, [load])

  useEffect(() => {
    if (target?.focusOpinion) opinionRef.current?.focus()
  }, [target])

  async function run(action: () => Promise<void>) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setMessage("")
    try { await action() }
    catch (error) { setMessage(error instanceof Error ? error.message : "첨삭을 처리할 수 없습니다.") }
    finally { lock.current = false; setBusy(false) }
  }

  async function capture() {
    const selection = editorRef.current?.getReviewSelection()
    if (!selection) throw new Error("본문의 한 문단 안에서 첨삭할 문구를 1,500자 이내로 선택해 주세요.")
    setTarget({ selection, markdown: getMarkdown() })
  }

  async function write(method: "POST" | "PATCH", body: object) {
    const res = await adminFetch(api, { method, body: JSON.stringify(body) })
    const data = await res.json()
    if (!res.ok) throw new Error(data.error || "첨삭을 저장할 수 없습니다.")
    setRows(previous => mergeReview(previous, data.review))
  }

  async function add() {
    if (!request.current || request.current.target !== target) {
      request.current = { id: crypto.randomUUID(), target }
    }
    const reviewAnchor = target
      ? { ...target.selection, source_hash: await reviewSourceHash(target.markdown) }
      : null
    await write("POST", { id: request.current.id, anchor: reviewAnchor, comment, suggestion })
    setComment("")
    setSuggestion("")
    setTarget(current => current === target ? null : current)
    request.current = null
    setMessage("첨삭을 등록했습니다.")
  }

  async function apply(review: BlogDraftReview) {
    const applied = await applyDraftReviewSuggestion(review, getMarkdown, (range, text) =>
      editorRef.current?.replaceReviewSelection(range, text) ?? false)
    if (!applied) throw new Error("첨삭 시점의 본문과 달라졌습니다. 원문을 확인해 직접 수정해 주세요.")
    setMessage("제안 문구를 반영했습니다. 글을 저장한 뒤 첨삭을 완료해 주세요.")
  }

  const resolvedCount = rows.filter(row => row.resolved_at).length
  const visible = showResolved ? rows : rows.filter(row => !row.resolved_at)
  return (
    <aside id="blog-draft-reviews" aria-label="초안 첨삭" className="min-w-0 self-start rounded-xl border border-[#e8e8e4] bg-white p-4 scroll-mt-40 xl:max-h-[75vh] xl:overflow-auto">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold text-[#31302E]">초안 첨삭</h3>
        {postId && <button type="button" className={button} disabled={busy || loading} onClick={() => void load()}>새로고침</button>}
      </div>
      {!postId ? (
        <button type="button" className={`${button} mt-3`} disabled={saving} onClick={saveDraft}>초안 저장 후 첨삭</button>
      ) : (
        <>
          <div className="mt-3 space-y-3">
            <button type="button" className={button} disabled={busy} onMouseDown={e => e.preventDefault()} onClick={() => void run(capture)}>선택한 본문 인용</button>
            {anchor && <div className="space-y-1">
              <blockquote className="border-l-2 border-[#084734] pl-2 text-sm break-words">{anchor.quote}</blockquote>
              <button className={button} type="button" disabled={busy} onClick={() => { setTarget(null); setSuggestion(""); request.current = null }}>인용 해제</button>
            </div>}
            <label className="block text-xs font-medium">첨삭 의견
              <textarea ref={opinionRef} rows={3} maxLength={2000} className={`${field} mt-1`} disabled={busy} value={comment} onChange={e => { setComment(e.target.value); request.current = null }} />
            </label>
            {anchor && <label className="block text-xs font-medium">제안 문구 (선택)
              <input maxLength={1500} className={`${field} mt-1`} disabled={busy} value={suggestion} onChange={e => { setSuggestion(e.target.value); request.current = null }} />
            </label>}
            <button type="button" disabled={busy || loading || (!comment.trim() && !suggestion.trim())} className="min-h-9 rounded-md bg-[#084734] px-3 text-xs font-semibold text-white disabled:opacity-50" onClick={() => void run(add)}>첨삭 등록</button>
          </div>
          <p role="status" className="mt-2 text-xs leading-5 text-[#615D59]">{message || (loading ? "첨삭을 불러오는 중…" : "")}</p>
          {resolvedCount > 0 && <label className="my-3 flex items-center gap-2 text-xs">
            <input type="checkbox" checked={showResolved} onChange={e => setShowResolved(e.target.checked)} />완료된 첨삭 포함 ({resolvedCount})
          </label>}
          {loaded && !visible.length && <p className="mt-3 text-sm text-[#615D59]">열린 첨삭이 없습니다.</p>}
          <ul className="mt-3 space-y-3">
            {visible.map(review => <li key={review.id} className="space-y-2 border-t border-[#e8e8e4] pt-3 text-sm break-words">
              <p className="text-xs text-[#615D59]">{review.author_name} · {new Date(review.created_at).toLocaleDateString("ko-KR")}</p>
              {review.quote && <blockquote className="border-l-2 border-[#e8e8e4] pl-2 text-[#615D59]">{review.quote}</blockquote>}
              {review.comment && <p className="whitespace-pre-wrap">{review.comment}</p>}
              {review.suggestion && <p><strong>제안 문구</strong> {review.suggestion}</p>}
              {review.resolved_at ? <p className="text-xs text-[#615D59]">처리 완료 · {review.resolved_by}</p> :
                <div className="flex flex-wrap gap-1.5">
                  {review.suggestion && <button type="button" className={button} disabled={busy || loading} onClick={() => void run(() => apply(review))}>편집기에 반영</button>}
                  <button type="button" className={button} disabled={busy || loading} onClick={() => void run(() => write("PATCH", { id: review.id }))}>처리 완료</button>
                </div>}
            </li>)}
          </ul>
        </>
      )}
    </aside>
  )
}
