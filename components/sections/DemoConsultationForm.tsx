import { useEffect, type FormEventHandler, type RefObject } from "react"
import { LoaderCircle } from "lucide-react"

import { Button } from "@/components/ui/button"
import { isAdConsentGiven, type AdConsentValue } from "@/lib/consent/ad-consent"
import { trackLeadSubmitted } from "@/lib/analytics"
import { submitLead } from "@/lib/submitLead"
import {
    FormCheckbox,
    FormHint,
    FormLabel,
    FormMessage,
    marketingFieldClassName,
    marketingSurfaceClassName,
} from "@/components/ui/marketing-form"
import { Input } from "@/components/ui/input"
import { ACADEMY_SIZE_OPTIONS, ACADEMY_SIZE_PLACEHOLDER } from "@/lib/contact/academy-size"
import { AdConsentCheckbox } from "@/components/consent/AdConsentCheckbox"

export async function submitDemoRequest(
    formData: FormData,
    trackingButton: string | undefined,
    marketingConsent: boolean,
    adConsent: AdConsentValue,
) {
    const goal = formData.get("goal") as string
    const timeline = formData.get("timeline") as string
    const message = [
        goal ? `상담 목표: ${goal}` : undefined,
        timeline ? `희망 시점: ${timeline}` : undefined,
    ]
        .filter(Boolean)
        .join("\n")

    const data = await submitLead({
        source: "demo_modal",
        sourceDetail: trackingButton,
        name: formData.get("name") as string,
        org: formData.get("org") as string,
        role: formData.get("role") as string,
        size: formData.get("size") as string,
        email: formData.get("email") as string,
        phone: formData.get("phone") as string,
        message: message || undefined,
        marketingConsent,
        adConsent: isAdConsentGiven(adConsent),
        website: (formData.get("website") as string) || undefined,
    })
    // stored:false(허니팟·60초 중복)는 보내지 않고, 같은 접수는 탭 안에서 1회만 센다.
    trackLeadSubmitted({
        formType: "demo",
        source: "demo_modal",
        stored: data.stored,
        dedupeKey: data.conversionEventId ?? data.leadId,
        eventId: data.conversionEventId,
        transactionId: data.leadId,
        adConsent: isAdConsentGiven(adConsent),
        userData: {
            email: formData.get("email") as string,
            phone: formData.get("phone") as string,
        },
        params: {
            lead_id: data.leadId,
            stored: data.stored,
            academy_size: formData.get("size") as string,
        },
    })
    return data
}

interface DemoConsultationFormProps {
    formRef: RefObject<HTMLFormElement | null>
    onSubmit: FormEventHandler<HTMLFormElement>
    onStart: () => void
    loading: boolean
    error: string
    marketingConsent: boolean
    onMarketingConsentChange: (value: boolean) => void
    adConsent: AdConsentValue
    onAdConsentChange: (value: AdConsentValue) => void
}

export default function DemoConsultationForm({
    formRef, onSubmit, onStart, loading, error,
    marketingConsent, onMarketingConsentChange, adConsent, onAdConsentChange,
}: DemoConsultationFormProps) {
    useEffect(() => {
        const form = formRef.current
        if (!form || document.activeElement !== form.closest('[role="dialog"][data-state="open"]')) return
        const name = form.elements.namedItem("name")
        if (name instanceof HTMLInputElement) name.focus({ preventScroll: true })
    }, [formRef])

    const fieldClassName = marketingFieldClassName
    return (
        <form
            ref={formRef}
            onSubmit={onSubmit}
            onInputCapture={onStart}
            onPointerDownCapture={onStart}
            className="grid gap-5 px-8 py-7"
        >
            {/* 스팸 봇 honeypot — 사용자에게 보이지 않으며 값이 채워지면 서버가 무시 */}
            <div aria-hidden="true" className="absolute -left-[9999px] top-0 h-px w-px overflow-hidden">
                <label htmlFor="demo-website">Website</label>
                <input id="demo-website" name="website" type="text" tabIndex={-1} autoComplete="off" />
            </div>
            <div className={`grid gap-5 rounded-[24px] p-5 ${marketingSurfaceClassName}`}>
                <div className="grid gap-5 md:grid-cols-2">
                    <div className="grid gap-2">
                        <FormLabel htmlFor="name">담당자 이름</FormLabel>
                        <Input id="name" name="name" placeholder="홍길동" required aria-invalid={!!error} aria-describedby="demo-error" className={fieldClassName} />
                    </div>
                    <div className="grid gap-2">
                        <FormLabel htmlFor="org">학원명 / 기관명</FormLabel>
                        <Input id="org" name="org" placeholder="예: 무궁화 학원" required aria-invalid={!!error} aria-describedby="demo-error" className={fieldClassName} />
                    </div>
                </div>
                <div className="grid gap-5 md:grid-cols-2">
                    <div className="grid gap-2">
                        <FormLabel htmlFor="role">직함</FormLabel>
                        <Input id="role" name="role" placeholder="원장 / 운영 매니저" required aria-invalid={!!error} aria-describedby="demo-error" className={fieldClassName} />
                    </div>
                    <div className="grid gap-2">
                        <FormLabel htmlFor="size">운영 규모</FormLabel>
                        {/* 자유 입력이던 자리다 — 같은 leads.size 컬럼에 버킷 값과
                            자유 문자열이 섞여 규모별 집계가 둘로 쪼개졌다.
                            Input 과 달리 select 는 기본 w-full·border 가 없다 — 없으면 가장 긴 선택지 폭으로 칸 밖까지 나간다 */}
                        <select id="size" name="size" required aria-invalid={!!error} aria-describedby="demo-error" className={`${fieldClassName} w-full min-w-0 border`} defaultValue="">
                            <option value="" disabled>{ACADEMY_SIZE_PLACEHOLDER}</option>
                            {ACADEMY_SIZE_OPTIONS.map((option) => (
                                <option key={option} value={option}>
                                    {option}
                                </option>
                            ))}
                        </select>
                    </div>
                </div>
                <div className="grid gap-5 md:grid-cols-2">
                    <div className="grid gap-2">
                        <FormLabel htmlFor="email">이메일</FormLabel>
                        <Input id="email" name="email" type="email" placeholder="name@classin.com" required aria-invalid={!!error} aria-describedby="demo-error" className={fieldClassName} />
                    </div>
                    <div className="grid gap-2">
                        <FormLabel htmlFor="phone">연락처</FormLabel>
                        <Input id="phone" name="phone" type="tel" placeholder="010-1234-5678" required aria-invalid={!!error} aria-describedby="demo-error" className={fieldClassName} />
                    </div>
                </div>
                <div className="grid gap-5 md:grid-cols-2">
                    <div className="grid gap-2">
                        <FormLabel htmlFor="goal">상담 우선순위</FormLabel>
                        <Input id="goal" name="goal" placeholder="예: 녹화, 칠판 견적" required aria-invalid={!!error} aria-describedby="demo-error" className={fieldClassName} />
                    </div>
                    <div className="grid gap-2">
                        <FormLabel htmlFor="timeline">희망 시점</FormLabel>
                        <Input id="timeline" name="timeline" placeholder="예: 2주 안, 방학 전" aria-invalid={!!error} aria-describedby="demo-error" className={fieldClassName} />
                    </div>
                </div>
            </div>

            <FormCheckbox
                checked={marketingConsent}
                onChange={(e) => onMarketingConsentChange(e.target.checked)}
                label={<>제품 업데이트와 교육 운영 인사이트를 이메일로 받아보겠습니다 <span className="text-[#6C776F]">(선택)</span></>}
                description="상담 일정 안내와 별도로 신규 기능, 웨비나, 운영 사례를 받아볼 수 있습니다."
            />
            <AdConsentCheckbox
                value={adConsent}
                onChange={onAdConsentChange}
                className="rounded-xl bg-surface-paper py-3.5"
            />

            <div className="space-y-3">
                {error ? (
                    <FormMessage id="demo-error" role="alert" aria-live="polite">
                        {error}
                    </FormMessage>
                ) : (
                    <FormHint>
                        제출 후 담당자가 운영 목적, 규모, 희망 시점을 확인해 가장 적합한 상담 흐름으로 연락드립니다.
                    </FormHint>
                )}
                <Button type="submit" disabled={loading} size="xl" className="h-12 w-full rounded-[18px] text-[15px] font-semibold">
                    {loading ? (
                        <span className="flex items-center gap-2"><LoaderCircle className="h-4 w-4 animate-spin" />상담 요청 접수 중</span>
                    ) : (
                        "상담 요청하기"
                    )}
                </Button>
            </div>
        </form>
    )
}
