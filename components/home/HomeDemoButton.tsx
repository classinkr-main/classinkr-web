"use client"

import { ArrowRight } from "lucide-react"
import { DemoModal } from "@/components/sections/DemoModal"
import { Button } from "@/components/ui/button"

// Radix DialogTrigger가 버튼에 클릭 핸들러와 ref를 전달할 수 있도록 함께 렌더링한다.
export function HomeDemoButton({ label, trackingButton }: { label: string; trackingButton: string }) {
  return (
    <DemoModal trackingButton={trackingButton}>
      <Button variant="line" size="cta" className="w-full sm:w-auto">
        {label}
        <ArrowRight aria-hidden className="arrow-nudge" />
      </Button>
    </DemoModal>
  )
}
