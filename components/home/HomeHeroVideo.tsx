"use client"

import { useEffect, useState, type ReactNode } from "react"
import { Pause, Play } from "lucide-react"
import { HeroVideoBackdrop } from "@/components/media/HeroVideoBackdrop"

// 영상과 재생 버튼은 같은 조건에서 활성화된다.
const VIDEO_MEDIA = "(min-width: 64rem) and (prefers-reduced-motion: no-preference)"

type VideoLoad = "pending" | "poster" | "idle" | "immediate"
type Connection = EventTarget & { saveData: boolean }

export function HomeHeroVideo({
  src,
  pauseLabel,
  playLabel,
  poster,
  children,
}: {
  src: string
  pauseLabel: string
  playLabel: string
  poster: ReactNode
  children: ReactNode
}) {
  const [paused, setPaused] = useState(false)
  const [load, setLoad] = useState<VideoLoad>("pending")

  useEffect(() => {
    const connection = (navigator as Navigator & { connection?: Connection }).connection
    let lastSaveData: boolean | undefined
    const syncPreference = () => {
      const saveData = connection?.saveData === true
      // 속도만 바뀐 change 이벤트에서는 사용자가 시작한 재생을 유지한다.
      if (saveData === lastSaveData) return
      lastSaveData = saveData
      setLoad(saveData ? "poster" : "idle")
    }
    syncPreference()
    connection?.addEventListener?.("change", syncPreference)
    return () => connection?.removeEventListener?.("change", syncPreference)
  }, [])

  const showPlay = paused || load === "poster"
  const toggleVideo = () => {
    if (load === "poster") {
      setLoad("immediate")
      setPaused(false)
    } else {
      setPaused((previous) => !previous)
    }
  }

  return (
    <>
      <div aria-hidden="true" className="absolute inset-0 opacity-40">
        {poster}
        {(load === "idle" || load === "immediate") && (
          <HeroVideoBackdrop
            src={src}
            className="absolute inset-0"
            mediaQuery={VIDEO_MEDIA}
            loadStrategy={load}
            preload="auto"
            paused={paused}
          />
        )}
      </div>
      {children}
      {/* WCAG 2.2.2 재생 제어. 오른쪽 아래 고정 챗봇 버튼 옆에 둔다. */}
      <button
        type="button"
        onClick={toggleVideo}
        aria-label={showPlay ? playLabel : pauseLabel}
        className="hit-area absolute bottom-12 right-28 hidden size-6 items-center justify-center text-fg-muted hover:text-fg-ink motion-safe:lg:inline-flex"
      >
        {showPlay ? <Play aria-hidden className="size-4" /> : <Pause aria-hidden className="size-4" />}
      </button>
    </>
  )
}
