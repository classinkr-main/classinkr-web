"use client"

import React, { useEffect, useRef, useState } from "react"
import { CircleCheck } from "lucide-react"

import { trackEvent, trackFormStart } from "@/lib/analytics"
import { useToast } from "@/components/ui/toast"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { EMPTY_AD_CONSENT } from "@/lib/consent/ad-consent"

type FormModule = typeof import("./DemoConsultationForm")

export function DemoModal({ children, trackingButton }: { children: React.ReactNode; trackingButton?: string }) {
    const [open, setOpen] = useState(false)
    const [formModule, setFormModule] = useState<FormModule | null>(null)
    const [loadFailed, setLoadFailed] = useState(false)
    const dialogRef = useRef<HTMLDivElement>(null)
    const Form = formModule?.default
    const [submitted, setSubmitted] = useState(false)
    const [loading, setLoading] = useState(false)
    const [error, setError] = useState("")
    const [warning, setWarning] = useState("")
    const [marketingConsent, setMarketingConsent] = useState(false)
    const [adConsent, setAdConsent] = useState(EMPTY_AD_CONSENT)
    const formRef = useRef<HTMLFormElement>(null)
    const resetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
    const formStartTrackedRef = useRef(false)
    const toast = useToast()

    const resetFormState = () => {
        setSubmitted(false)
        setLoading(false)
        setError("")
        setWarning("")
        setMarketingConsent(false)
        setAdConsent(EMPTY_AD_CONSENT)
        formRef.current?.reset()
    }

    useEffect(() => {
        return () => {
            if (resetTimerRef.current) {
                clearTimeout(resetTimerRef.current)
            }
        }
    }, [])

    const loadForm = () => {
        setLoadFailed(false)
        void import("./DemoConsultationForm").then(setFormModule, () => setLoadFailed(true))
    }

    const handleOpenChange = (nextOpen: boolean) => {
        if (nextOpen && !formModule) loadForm()
        if (resetTimerRef.current) {
            clearTimeout(resetTimerRef.current)
            resetTimerRef.current = null
        }
        if (nextOpen && trackingButton) {
            trackEvent("click_cta", { button: trackingButton })
        }
        if (!nextOpen) {
            resetTimerRef.current = setTimeout(() => {
                resetFormState()
                resetTimerRef.current = null
            }, 250)
        }
        setOpen(nextOpen)
    }

    const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        if (!formModule || loading) return
        setLoading(true)
        setError("")

        const form = e.currentTarget
        const formData = new FormData(form)

        try {
            const data = await formModule.submitDemoRequest(formData, trackingButton, marketingConsent, adConsent)
            setWarning(
                Array.isArray(data.warnings) && data.warnings.length > 0
                    ? "상담 요청은 접수되었지만 일부 알림 연동이 지연 중입니다. 내부 기록은 저장되었고 담당자가 확인합니다."
                    : ""
            )
            toast.success("상담 요청이 접수되었어요")
            setSubmitted(true)
        } catch (err) {
            const msg = err instanceof Error ? err.message : "상담 요청을 제출하지 못했습니다. 잠시 후 다시 시도해 주세요."
            setError(msg)
        } finally {
            setLoading(false)
        }
    }

    // contact_start — 실제 입력·클릭에서만 센다. 포커스로 세면 모달이 열릴 때 Radix 가 첫 입력칸에
    // 자동 포커스를 주는 것까지 "작성 시작"으로 잡혀 click_cta(모달 열기)와 같은 숫자가 된다.
    const markFormStart = () => {
        if (formStartTrackedRef.current) return
        formStartTrackedRef.current = true
        trackFormStart("contact_start", "demo")
    }

    return (
        <Dialog open={open} onOpenChange={handleOpenChange}>
            <DialogTrigger asChild>{children}</DialogTrigger>
            {/* overflow-hidden 을 주면 DialogContent 기본의 overflow-y-auto 를 덮어써 화면보다 긴 폼 아래가 잘린다.
                둥근 모서리는 overflow-y-auto 도 똑같이 자른다. 스크롤바는 얇게 */}
            <DialogContent
                ref={dialogRef}
                onOpenAutoFocus={(event) => {
                    if (submitted || formRef.current) return
                    event.preventDefault()
                    dialogRef.current?.focus()
                }}
                className="site sm:max-w-[560px] border-[#E4E8E2] bg-[#FBFCF9] p-0 [scrollbar-width:thin]">
                {submitted ? (
                    <div className="flex flex-col items-center justify-center space-y-4 px-8 py-12 text-center">
                        <div className="flex h-14 w-14 items-center justify-center rounded-full bg-fg-accent/8">
                            <CircleCheck className="h-7 w-7 text-fg-accent" />
                        </div>
                        <DialogTitle className="text-[24px] font-bold tracking-[-0.03em] text-[#111110]">
                            상담 요청이 접수되었습니다
                        </DialogTitle>
                        <DialogDescription className="max-w-sm text-sm leading-6 text-[#617067]">
                            {warning || "담당 매니저가 남겨주신 운영 상황을 먼저 확인한 뒤, 필요한 자료와 다음 상담 순서를 안내드릴게요."}
                        </DialogDescription>
                        <Button
                            onClick={() => handleOpenChange(false)}
                            variant="outline"
                            size="xl"
                            className="rounded-[18px] px-6"
                        >
                            닫기
                        </Button>
                    </div>
                ) : (
                    <>
                        <DialogHeader className="border-b border-[#E7ECE5] bg-[linear-gradient(180deg,#F6FBF7_0%,#FBFCF9_100%)] px-8 py-7">
                            <div className="mb-3 inline-flex w-fit items-center gap-2 rounded-full border border-[#DCE9E1] bg-white px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.18em] text-[#0E7A49]">
                                Consultation
                            </div>
                            <DialogTitle className="text-[28px] leading-[1.1] tracking-[-0.04em] text-[#111110]">
                                운영에 맞는 상담 흐름을 바로 잡아드립니다
                            </DialogTitle>
                            <DialogDescription className="mt-2 max-w-lg text-[15px] leading-7 text-[#617067]">
                                기관 규모, 현재 고민, 희망 도입 시점을 남겨주시면 제품 소개보다 더 실무적인 순서로 안내드릴게요.
                            </DialogDescription>
                        </DialogHeader>
                        {Form ? (
                            <Form
                                formRef={formRef}
                                onSubmit={handleSubmit}
                                onStart={markFormStart}
                                loading={loading}
                                error={error}
                                marketingConsent={marketingConsent}
                                onMarketingConsentChange={setMarketingConsent}
                                adConsent={adConsent}
                                onAdConsentChange={setAdConsent}
                            />
                        ) : loadFailed ? (
                            <div className="space-y-3 px-8 py-7">
                                <p role="alert">상담 양식을 불러오지 못했습니다.</p>
                                <Button variant="line" size="md" onClick={() => window.location.reload()}>
                                    페이지 새로고침
                                </Button>
                                <a href="/contact" className="ml-4 underline">도입 문의로 이동</a>
                            </div>
                        ) : <p role="status" className="px-8 py-7">상담 양식을 불러오는 중입니다.</p>}
                    </>
                )}
            </DialogContent>
        </Dialog>
    )
}
