"use client"

import * as React from "react"
import Image from "next/image"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { TrackedLink } from "@/components/TrackedLink"
import { SessionNavEntry } from "@/components/auth/SessionNavEntry"
import { cn } from "@/lib/utils"
import { Menu, X, Pencil, Presentation, FileText } from "lucide-react"

const navItems = [
    { name: "제품 소개", href: "/product" },
    { name: "회사 소개", href: "/about" },
    { name: "블로그", href: "/blog" },
    { name: "행사", href: "/events" },
    { name: "가이드", href: "/docs" },
]

const productTabs = [
    { name: "Classin 소프트웨어", href: "/product/sw", icon: Pencil },
    { name: "Classin Board", href: "/product/hw", icon: Presentation },
    // 서비스 소개서 랜딩(/introduction). 상단 1단 메뉴는 md 구간이 빠듯해(아래 주석) 제품 드롭다운에 둔다.
    { name: "서비스 소개서", href: "/introduction", icon: FileText },
]

// 하위 경로(/introduction/story 등)에서도 해당 탭을 현재 위치로 표시한다
const isTabCurrent = (pathname: string, href: string) => pathname === href || pathname.startsWith(`${href}/`)

const HEADER_SCROLL_THRESHOLD = 10

export function Header() {
    const [isScrolled, setIsScrolled] = React.useState(false)
    const [isMobileMenuOpen, setIsMobileMenuOpen] = React.useState(false)
    const isScrolledRef = React.useRef(false)
    const pathname = usePathname()

    React.useEffect(() => {
        const updateScrolledState = () => {
            const nextIsScrolled = window.scrollY > HEADER_SCROLL_THRESHOLD
            if (isScrolledRef.current === nextIsScrolled) return

            isScrolledRef.current = nextIsScrolled
            setIsScrolled(nextIsScrolled)
        }

        updateScrolledState()
        window.addEventListener("scroll", updateScrolledState, { passive: true })
        return () => window.removeEventListener("scroll", updateScrolledState)
    }, [])

    React.useEffect(() => {
        setIsMobileMenuOpen(false)
    }, [pathname])

    // 넓힘 닫기: md 이상에선 토글이 숨으므로 열린 메뉴(inert·플로팅 숨김)를 닫는다
    React.useEffect(() => {
        const mq = window.matchMedia("(min-width: 48rem)")
        const close = () => { if (mq.matches) setIsMobileMenuOpen(false) }
        mq.addEventListener("change", close)
        return () => mq.removeEventListener("change", close)
    }, [])

    // 모바일 메뉴가 열리면 본문·푸터를 inert로 (숨김은 site-base CSS)
    React.useEffect(() => {
        const targets = [
            document.getElementById("main"),
            ...document.querySelectorAll<HTMLElement>("[data-inert-with-menu]"),
        ].filter((el): el is HTMLElement => el !== null)
        targets.forEach((el) => { el.inert = isMobileMenuOpen })
        return () => targets.forEach((el) => { el.inert = false })
    }, [isMobileMenuOpen])

    return (
        <header
            className={cn(
                "fixed inset-x-0 top-0 z-(--z-header) flex h-(--header-h) items-center transition-[background-color,border-color,box-shadow] duration-300",
                isScrolled
                    ? "bg-white/95 border-b border-black/[0.08] shadow-[0_8px_24px_rgba(0,0,0,0.06)]"
                    : "bg-white/80"
            )}
        >
            <div className="container relative z-10 mx-auto flex h-full items-center justify-between gap-4">
                <Link href="/" prefetch={false} className="flex items-center gap-2">
                    <Image
                        src="/images/logo.png"
                        alt="Classin Logo"
                        width={674}
                        height={244}
                        sizes="(min-width: 48rem) 5.53rem, 4.84rem"
                        className="h-7 md:h-8 w-auto aspect-[674/244] object-contain"
                    />
                </Link>

                <button
                    type="button"
                    className="inline-flex h-11 w-11 items-center justify-center rounded-[8px] text-[#111110] transition-colors hover:bg-black/[0.05] md:hidden"
                    onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
                    aria-label={isMobileMenuOpen ? "메뉴 닫기" : "메뉴 열기"}
                    aria-expanded={isMobileMenuOpen}
                    aria-controls="site-mobile-menu"
                >
                    {isMobileMenuOpen ? <X size={24} /> : <Menu size={24} />}
                </button>

                <nav className={cn(
                    "items-center gap-8",
                    isMobileMenuOpen
                        ? "absolute left-0 top-full flex max-h-[calc(100svh-5rem)] w-full flex-col items-stretch gap-1 overflow-y-auto border-b border-black/[0.08] bg-white px-5 py-5 shadow-[0_14px_34px_rgba(0,0,0,0.08)]"
                        : "hidden md:flex"
                )}
                    id="site-mobile-menu"
                >
                    {navItems.map((item) => {
                        const isActive = pathname === item.href || pathname.startsWith(`${item.href}/`);
                        const isProduct = item.href === "/product"
                        return isProduct ? (
                            <div key={item.name} className="relative group w-full md:w-auto">
                                <Link
                                    href={item.href}
                                    prefetch={false}
                                    onClick={() => setIsMobileMenuOpen(false)}
                                    className={cn(
                                        "flex min-h-11 items-center justify-between rounded-[8px] px-3 text-[15px] font-semibold transition-colors md:min-h-0 md:rounded-none md:px-0",
                                        isActive
                                            ? "bg-fg-accent/8 text-fg-accent md:bg-transparent"
                                            : "text-[#111110] hover:bg-[#F6F5F4] hover:text-fg-accent md:hover:bg-transparent"
                                    )}
                                >
                                    {item.name}
                                </Link>
                                {isMobileMenuOpen ? (
                                    <div className="mt-2 grid grid-cols-2 gap-2 px-1 md:hidden">
                                        {productTabs.map((tab, index) => {
                                            const isTabActive = isTabCurrent(pathname, tab.href)
                                            // 탭 수가 홀수면 마지막 탭이 두 칸을 다 쓴다
                                            const spansRow = productTabs.length % 2 === 1 && index === productTabs.length - 1
                                            return (
                                                <Link
                                                    key={tab.href}
                                                    href={tab.href}
                                                    prefetch={false}
                                                    onClick={() => setIsMobileMenuOpen(false)}
                                                    className={cn(
                                                        "inline-flex min-h-11 items-center justify-center gap-2 whitespace-nowrap rounded-[8px] border px-3 text-sm font-semibold transition-colors",
                                                        spansRow && "col-span-2",
                                                        isTabActive
                                                            ? "border-fg-accent/20 bg-fg-accent/8 text-fg-accent"
                                                            : "border-black/[0.08] bg-white text-[#615D59] hover:bg-[#F6F5F4]"
                                                    )}
                                                >
                                                    <tab.icon className="h-4 w-4" />
                                                    {tab.name}
                                                </Link>
                                            )
                                        })}
                                    </div>
                                ) : null}
                                <div className="pointer-events-none absolute top-full left-1/2 z-10 hidden w-48 -translate-x-1/2 pt-3 opacity-0 transition-all duration-200 group-hover:pointer-events-auto group-hover:translate-y-0 group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:translate-y-0 group-focus-within:opacity-100 md:block">
                                    <div className="translate-y-1 rounded-2xl border border-black/[0.08] bg-white p-1.5 shadow-[0_12px_28px_rgba(0,0,0,0.08)] transition-transform duration-200 group-hover:translate-y-0 group-focus-within:translate-y-0">
                                        <div className="flex flex-col gap-1">
                                            {productTabs.map((tab) => {
                                                const isTabActive = isTabCurrent(pathname, tab.href)
                                                return (
                                                    <Link
                                                        key={tab.href}
                                                        href={tab.href}
                                                        prefetch={false}
                                                        className={cn(
                                                            "inline-flex items-center gap-2 px-4 py-3 rounded-xl text-sm font-semibold transition-all whitespace-nowrap",
                                                            isTabActive
                                                                ? "bg-fg-accent/8 text-fg-accent shadow-sm"
                                                                : "text-[#615D59] hover:text-[#111110] hover:bg-[#F6F5F4]"
                                                        )}
                                                    >
                                                        <tab.icon className="w-4 h-4" />
                                                        {tab.name}
                                                    </Link>
                                                )
                                            })}
                                        </div>
                                    </div>
                                </div>
                            </div>
                        ) : (
                            <Link
                                key={item.name}
                                href={item.href}
                                prefetch={false}
                                onClick={() => setIsMobileMenuOpen(false)}
                                className={cn(
                                    "flex min-h-11 w-full items-center rounded-[8px] px-3 text-[15px] font-semibold transition-colors md:min-h-0 md:w-auto md:rounded-none md:px-0",
                                    isActive
                                        ? "bg-fg-accent/8 text-fg-accent md:bg-transparent"
                                        : "text-[#111110] hover:bg-[#F6F5F4] hover:text-fg-accent md:hover:bg-transparent"
                                )}
                            >
                                {item.name}
                            </Link>
                        )
                    })}
                    {isMobileMenuOpen ? (
                        <div className="mt-3 grid gap-2 border-t border-black/[0.08] pt-4 md:hidden">
                            {/* 쇼룸은 도입 검토 단계의 가장 강한 CTA인데 그동안 헤더에서 닿을 수 없었다.
                                문의(넓은 입구)를 대체하지 않고 그 옆에 둔다. */}
                            <TrackedLink
                                href="/showroom"
                                prefetch={false}
                                ctaId="gnb_mobile_showroom"
                                onClick={() => setIsMobileMenuOpen(false)}
                                className="flex min-h-11 w-full items-center justify-center rounded-[8px] border border-fg-accent/30 bg-fg-accent/8 px-4 text-[15px] font-semibold text-fg-accent transition-colors hover:bg-fg-accent/14"
                            >
                                쇼룸 예약
                            </TrackedLink>
                            <TrackedLink
                                href="/download"
                                prefetch={false}
                                ctaId="gnb_mobile_download"
                                onClick={() => setIsMobileMenuOpen(false)}
                                className="flex min-h-11 w-full items-center justify-center rounded-[8px] border border-black/[0.08] bg-white px-4 text-[15px] font-semibold text-[#615D59] transition-colors hover:bg-[#F6F5F4]"
                            >
                                다운로드
                            </TrackedLink>
                            <TrackedLink
                                href="/contact"
                                prefetch={false}
                                ctaId="gnb_mobile_contact"
                                onClick={() => setIsMobileMenuOpen(false)}
                                className="inline-flex min-h-11 w-full items-center justify-center rounded-[8px] bg-fg-accent px-4 text-[15px] font-semibold text-fg-on-accent shadow-sm transition-colors hover:bg-fg-accent-hover"
                            >
                                도입 문의
                            </TrackedLink>
                        </div>
                    ) : null}
                </nav>

                <div className="hidden md:flex items-center gap-4">
                    <SessionNavEntry />
                    {/* md 구간은 내비 5개 + CTA 2개로 이미 빠듯해 lg 부터 노출한다.
                        md~lg 는 푸터·홈 FinalCTA·제품 페이지가 쇼룸 경로를 받는다. */}
                    <TrackedLink
                        href="/showroom"
                        prefetch={false}
                        ctaId="gnb_showroom"
                        className="hidden font-semibold text-[15px] text-fg-accent transition-colors hover:text-fg-accent-hover lg:flex"
                    >
                        쇼룸 예약
                    </TrackedLink>
                    <TrackedLink
                        href="/download"
                        prefetch={false}
                        ctaId="gnb_download"
                        className="hidden font-semibold text-[15px] text-[#615D59] transition-colors hover:text-fg-accent md:flex"
                    >
                        다운로드
                    </TrackedLink>
                    <TrackedLink
                        href="/contact"
                        prefetch={false}
                        ctaId="gnb_contact"
                        className="inline-flex items-center justify-center whitespace-nowrap rounded-[6px] bg-fg-accent px-5 py-2 text-[15px] font-semibold text-fg-on-accent shadow-sm transition-all hover:bg-fg-accent-hover active:scale-[0.97]"
                    >
                        도입 문의
                    </TrackedLink>
                </div>
            </div>
        </header>
    )
}
