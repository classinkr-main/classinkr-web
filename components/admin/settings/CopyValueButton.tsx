"use client"

import { useEffect, useRef, useState } from "react"
import { Check, Copy, XCircle } from "lucide-react"

import { cn } from "@/lib/utils"

async function copyTextToClipboard(value: string) {
  try {
    await navigator.clipboard.writeText(value)
    return true
  } catch {
    if (typeof document === "undefined") return false
  }

  const textarea = document.createElement("textarea")
  textarea.value = value
  textarea.setAttribute("readonly", "")
  textarea.style.position = "fixed"
  textarea.style.left = "-9999px"
  textarea.style.top = "0"
  document.body.appendChild(textarea)

  try {
    textarea.focus()
    textarea.select()
    return document.execCommand("copy")
  } catch {
    return false
  } finally {
    document.body.removeChild(textarea)
  }
}

export function CopyValueButton({
  value,
  label = "복사",
  absolute = false,
}: {
  value: string
  label?: string
  absolute?: boolean
}) {
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle")

  const resetTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(resetTimer.current), [])

  const handleCopy = async () => {
    const text = absolute ? new URL(value, window.location.origin).href : value
    const copied = await copyTextToClipboard(text)
    setCopyState(copied ? "copied" : "failed")
    clearTimeout(resetTimer.current)
    resetTimer.current = setTimeout(() => setCopyState("idle"), 1800)
  }
  const copyStateClassName =
    copyState === "copied"
      ? "border-[#D1FAE5] bg-[#ECFDF5] text-[#084734]"
      : copyState === "failed"
        ? "border-[#F6D5C5] bg-[#FEF3EE] text-[#B85C33]"
        : "border-[#e8e8e4] bg-white text-[#1a1a1a]/60 hover:border-[#c8c8c4] hover:text-[#111110]"
  const copyStateIcon =
    copyState === "copied" ? (
      <Check className="h-3.5 w-3.5" />
    ) : copyState === "failed" ? (
      <XCircle className="h-3.5 w-3.5" />
    ) : (
      <Copy className="h-3.5 w-3.5" />
    )
  const copyStateLabel =
    copyState === "copied" ? "복사됨" : copyState === "failed" ? "복사 실패" : label

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      aria-live="polite"
      className={cn(
        "inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 py-2 text-[12px] font-medium transition-all",
        copyStateClassName
      )}
    >
      {copyStateIcon}
      {copyStateLabel}
    </button>
  )
}
