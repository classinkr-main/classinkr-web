"use client"

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import Image from "next/image"
import { usePathname } from "next/navigation"
import { AnimatePresence, motion, useReducedMotion } from "framer-motion"
import { ArrowDown, X } from "lucide-react"

import { ClassInAIIcon } from "@/components/ui/ClassInAIIcon"
import { cn } from "@/lib/utils"
import { trackEvent } from "@/lib/analytics"
import { CHATBOT_DESKTOP_MEDIA_QUERY, shouldCloseChatbotAfterLinkClick, type ChatLinkClick } from "@/components/ui/chatbot-link-navigation"
import {
    CHATBOT_OPEN_EVENT,
    openChatbot,
    type ChatbotOpenDetail,
    type ChatbotOpenSource,
} from "@/lib/chatbot/open-chatbot"
import { useConsentBannerOpen } from "@/components/consent/banner-presence"
import { ChatbotTeaser } from "@/components/ui/ChatbotTeaser"
import { useChatbotTeaser } from "@/components/ui/useChatbotTeaser"
import { isNearBottom } from "@/components/ui/chatbot-input-autosize"
import { CHATBOT_MOTION, m } from "@/lib/chatbot/motion"
import {
    isMuted,
    setMuted,
    playOpenSound,
    playCloseSound,
} from "@/lib/chatbot/sound"
import { ChatbotHeader, NewChatUndoBar } from "@/components/ui/chatbot/ChatbotHeader"
import { ChatComposer, createComposerDraftStore } from "@/components/ui/chatbot/ChatComposer"
import { MessageList } from "@/components/ui/chatbot/MessageList"
import { DEEP_CONSULTATION_ICON_SRC, containerVariants, itemVariants } from "@/components/ui/chatbot/constants"
import { findQuestionAnchorId, latestMessageSignature } from "@/components/ui/chatbot/message-visibility"
import { useChatbotConversation } from "@/components/ui/chatbot/useChatbotConversation"
import {
    resolveMobilePanelLayout,
    useChatbotViewport,
    useIsMobileChatbotViewport,
} from "@/components/ui/chatbot/useChatbotViewport"
import { useChatbotHistoryEntry, useModalBackground } from "@/components/ui/chatbot/useMobileChatbotModal"

// 챗봇 위젯 셸: 런처·패널 틀·열기/닫기·포커스·스크롤·티저를 맡는다.
// 대화 상태는 chatbot/useChatbotConversation, 헤더·목록·입력 폼·상담 카드는 chatbot/ 아래 모듈이 그린다.

// 새 답을 맞출 때 질문 말풍선 위에 남기는 여백.
const ANSWER_SCROLL_TOP_OFFSET_PX = 12
// 질문 말풍선이 목록 높이의 이 비율보다 길면 질문 대신 답 머리를 맞춘다(긴 질문이 답을 밀어내지 않게).
const QUESTION_ANCHOR_MAX_RATIO = 0.5
// 끝 말풍선의 머리가 목록 아래 끝에서 이만큼 안쪽까지 내려가 있으면 '보이지 않는 새 답'으로 본다.
const JUMP_TO_LATEST_FOLD_SLACK_PX = 8
const FINE_POINTER_QUERY = "(hover: hover) and (pointer: fine)"


const hiddenPathPrefixes = [
    "/admin",
    "/api",
    "/checkout",
    "/pricing",
    "/receipt",
]

function shouldHideChatbot(pathname: string | null) {
    if (!pathname) return false
    return hiddenPathPrefixes.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`))
}

// 닫을 때 포커스를 돌려줄 수 있는 요소인지(연 버튼이 사라졌거나 가려졌으면 런처로 보낸다).
function canReturnFocusTo(element: HTMLElement | null): element is HTMLElement {
    if (!element || !element.isConnected) return false
    if (element.closest("[inert]")) return false
    if ((element as HTMLButtonElement).disabled) return false
    return element.getClientRects().length > 0
}

export function FloatingChatbot() {
    const pathname = usePathname()
    const shouldReduceMotion = useReducedMotion()
    const [isOpen, setIsOpen] = useState(false)
    const [isAtBottom, setIsAtBottom] = useState(true)
    const [showJumpToLatest, setShowJumpToLatest] = useState(false)
    const [muted, setMutedState] = useState(() => isMuted())
    const rootRef = useRef<HTMLDivElement | null>(null)
    const bottomRef = useRef<HTMLDivElement | null>(null)
    const messagesContainerRef = useRef<HTMLDivElement | null>(null)
    const dialogRef = useRef<HTMLDivElement | null>(null)
    const pendingAssistantScrollIdRef = useRef<string | null>(null)
    const inputRef = useRef<HTMLTextAreaElement | null>(null)
    const triggerRef = useRef<HTMLButtonElement | null>(null)
    // 창을 연 요소(문서 '챗봇에게 묻기' 버튼·런처 등). 닫을 때 여기로 포커스를 돌려준다(CX-09).
    const openerRef = useRef<HTMLElement | null>(null)
    const returnFocusOnCloseRef = useRef(false)
    // 답 안 링크로 다른 페이지로 가며 닫혔다 — 포커스를 옮기지 않고 history 항목도 걷지 않는다.
    const closedByNavigationRef = useRef(false)
    const hasUserMessagesRef = useRef(false)
    // '새 답변' 버튼: 목록 끝의 지문과, 사용자가 맨 아래에서 마지막으로 본 지문.
    const latestSignatureRef = useRef("")
    const seenSignatureRef = useRef("")
    // 입력 중인 글. 셸이 저장소를 들고 있어 창을 닫았다 열어도 이어지고, 글자를 칠 때는 ChatComposer 만 다시 그려진다.
    const [draftStore] = useState(createComposerDraftStore)

    const hidden = shouldHideChatbot(pathname)

    const {
        messages,
        sessionId,
        isSending,
        isStreaming,
        isSlow,
        cooldownSeconds,
        isDeepConsultation,
        setIsDeepConsultation,
        srAnnouncement,
        hasUserMessages,
        canUndoNewChat,
        sendQuestion,
        retryTurn,
        startNewChat,
        undoNewChat,
        markAnswerRevealed,
    } = useChatbotConversation({
        pathname,
        hidden,
        isOpen,
        pendingAssistantScrollIdRef,
        onBeforeSend: ({ clearDraft }) => {
            if (clearDraft) draftStore.set("")
            setIsAtBottom(true)
        },
    })

    const chatbotTeaser = useChatbotTeaser({ pathname, isOpen })
    const openSourceRef = useRef<ChatbotOpenSource>("button")
    const wasOpenRef = useRef(false)
    const teaserShownTrackedRef = useRef(false)

    // 휴대폰(< 48rem)에서 대화창이 보이는 동안은 모달이다: 뒤쪽 inert·문서 스크롤 잠금·뒤로가기로 닫기(CX-09·CX-11).
    // 휴대폰은 쿠키 배너가 떠 있으면 대화창을 숨기므로(site-base.css 동시 노출) 그동안은 모달로 다루지 않는다.
    const isMobileViewport = useIsMobileChatbotViewport()
    const consentBannerOpen = useConsentBannerOpen()
    const isPanelVisible = isOpen && !hidden && !(isMobileViewport && consentBannerOpen)
    const isModal = isPanelVisible && isMobileViewport
    // 보이는 화면(키보드·가로 모드·글꼴 확대)에 맞춘 높이와 compact(CX-10).
    const viewport = useChatbotViewport(isPanelVisible)
    const compact = viewport?.compact ?? false
    const mobilePanelLayout = isMobileViewport && viewport ? resolveMobilePanelLayout(viewport) : null
    const hideLauncher = isOpen && Boolean(mobilePanelLayout?.hideLauncher)

    useModalBackground(isModal, rootRef)
    const { release: releaseHistoryEntry, abandon: abandonHistoryEntry } = useChatbotHistoryEntry({
        active: isModal,
        // 뒤로가기(휴대폰 쓸어 넘기기 포함)는 페이지를 떠나지 않고 창만 닫는다.
        onBack: () => {
            returnFocusOnCloseRef.current = true
            setIsOpen(false)
        },
    })

    // 닫기 버튼·Esc·딤·런처로 닫는다. 연 요소로 포커스를 돌려주고, 휴대폰에서 쌓은 history 항목을 걷는다.
    const closeChatbot = useCallback(() => {
        returnFocusOnCloseRef.current = true
        releaseHistoryEntry()
        setIsOpen(false)
    }, [releaseHistoryEntry])

    const toggleMute = () => {
        const nextMute = !muted
        setMutedState(nextMute)
        setMuted(nextMute)
    }

    useLayoutEffect(() => {
        hasUserMessagesRef.current = hasUserMessages
    }, [hasUserMessages])

    // 다이얼로그 열기/닫기 시점에 음향 효과 재생
    useEffect(() => {
        if (isOpen) {
            playOpenSound()
        } else if (wasOpenRef.current) {
            playCloseSound()
        }
    }, [isOpen])

    // 열 때 연 요소를 기억한다(포커스를 옮기기 전에 읽는다).
    useLayoutEffect(() => {
        if (!isOpen) return
        const active = document.activeElement
        const dialog = document.getElementById("classin-chatbot-dialog")
        openerRef.current =
            active instanceof HTMLElement && active !== document.body && !dialog?.contains(active) ? active : null
    }, [isOpen])

    // 열면 정밀 포인터(마우스·트랙패드)는 입력창으로, 터치는 대화창 제목으로 포커스를 옮긴다.
    // 터치에서 키보드가 갑자기 뜨지 않게 입력창에는 주지 않는다(CX-09). 티저·문서 CTA 가 미리 채운 글은 끝에 커서를 둔다(CX-24).
    useEffect(() => {
        if (!isOpen) return

        const frame = window.requestAnimationFrame(() => {
            if (window.matchMedia(FINE_POINTER_QUERY).matches) {
                const input = inputRef.current
                if (!input) return
                input.focus()
                const end = input.value.length
                input.setSelectionRange(end, end)
                return
            }
            document.getElementById("classin-chatbot-title")?.focus({ preventScroll: true })
        })

        return () => window.cancelAnimationFrame(frame)
    }, [isOpen])

    // 닫히면 연 요소(없거나 가려졌으면 런처)로 포커스를 돌려준다. 답 안 링크로 떠나며 닫힌 경우는 다음 페이지로 가는 중이라 두고,
    // 쌓아 둔 history 항목도 걷지 않는다(걷으면 이동이 취소된다).
    useEffect(() => {
        if (isOpen) return
        if (closedByNavigationRef.current) {
            closedByNavigationRef.current = false
            returnFocusOnCloseRef.current = false
            abandonHistoryEntry()
            return
        }
        if (!returnFocusOnCloseRef.current) return
        returnFocusOnCloseRef.current = false
        const frame = window.requestAnimationFrame(() => {
            const opener = openerRef.current
            openerRef.current = null
            const target = canReturnFocusTo(opener) ? opener : triggerRef.current
            target?.focus()
        })
        return () => window.cancelAnimationFrame(frame)
    }, [isOpen, abandonHistoryEntry])

    // 처음 열면(아직 질문이 없으면) 환영 말풍선 머리부터 보이게 맨 위에서 시작하고, 이어지는 대화는 맨 아래로 간다(CX-12).
    useEffect(() => {
        if (!isOpen) return
        const frame = window.requestAnimationFrame(() => {
            const container = messagesContainerRef.current
            if (!container) return
            if (!hasUserMessagesRef.current) {
                container.scrollTop = 0
                setIsAtBottom(isNearBottom(container))
                return
            }
            container.scrollTo({ top: container.scrollHeight, behavior: shouldReduceMotion ? "auto" : "smooth" })
            seenSignatureRef.current = latestSignatureRef.current
            setIsAtBottom(true)
        })

        return () => window.cancelAnimationFrame(frame)
    }, [isOpen, shouldReduceMotion])

    // '새 답변' 버튼: 맨 아래가 아니고, 맨 아래에서 마지막으로 본 뒤 목록 끝이 바뀌었고, 끝 말풍선 머리가 화면 아래로 밀려나 있을 때만.
    // 답을 질문 기준으로 맞춘 직후처럼 새 답 머리가 보이는 동안에는 띄우지 않는다(CX-12).
    const updateJumpToLatest = useCallback(() => {
        const container = messagesContainerRef.current
        if (!container) return
        if (isNearBottom(container)) {
            seenSignatureRef.current = latestSignatureRef.current
            setShowJumpToLatest(false)
            return
        }
        const unseen = seenSignatureRef.current !== latestSignatureRef.current
        const items = container.querySelectorAll<HTMLElement>("[data-chat-message-id]")
        const last = items[items.length - 1]
        const belowFold =
            Boolean(last) &&
            last.getBoundingClientRect().top > container.getBoundingClientRect().bottom - JUMP_TO_LATEST_FOLD_SLACK_PX
        setShowJumpToLatest(unseen && belowFold)
    }, [])

    const latestSignature = useMemo(() => latestMessageSignature(messages), [messages])
    useLayoutEffect(() => {
        latestSignatureRef.current = latestSignature
    }, [latestSignature])

    useEffect(() => {
        if (!isOpen) return
        const frame = window.requestAnimationFrame(updateJumpToLatest)
        return () => window.cancelAnimationFrame(frame)
    }, [isOpen, latestSignature, updateJumpToLatest])

    const handleScroll = () => {
        const container = messagesContainerRef.current
        if (!container) return

        setIsAtBottom(isNearBottom(container))
        updateJumpToLatest()
    }

    const jumpToLatest = () => {
        const container = messagesContainerRef.current
        if (!container) return
        pendingAssistantScrollIdRef.current = null
        seenSignatureRef.current = latestSignatureRef.current
        container.scrollTo({ top: container.scrollHeight, behavior: shouldReduceMotion ? "auto" : "smooth" })
        setIsAtBottom(true)
        setShowJumpToLatest(false)
        // 버튼이 사라지므로 포커스를 옮겨 둔다: 정밀 포인터는 입력창, 터치는 대화 내용 영역.
        if (window.matchMedia(FINE_POINTER_QUERY).matches && inputRef.current) {
            inputRef.current.focus()
        } else {
            container.focus({ preventScroll: true })
        }
    }

    // 데스크톱 대화창 높이를 내용(헤더 + 대화 목록 + 입력창)에 맞춘다. 답이 길어지면 창이 위로 부드럽게 커지고,
    // CSS max-h(880px·화면-8rem)·min-h(360px)에 닿으면 목록 안에서 스크롤된다. 열려 있는 동안은 줄지 않는다. 휴대폰은 클래스 높이와
    // 보이는 화면 맞춤(useChatbotViewport 의 inline 높이)을 그대로 둔다. 토큰마다 리렌더하지 않게 style 에 바로 쓴다.
    useLayoutEffect(() => {
        const dialog = dialogRef.current
        const list = messagesContainerRef.current
        const column = dialog?.querySelector<HTMLElement>(":scope > div.flex-col")
        const content = list?.firstElementChild as HTMLElement | null | undefined
        if (!isOpen || !dialog || !list || !column || !content) return
        if (isMobileViewport) {
            if (dialog.dataset.fitHeight === "1") {
                dialog.style.removeProperty("height")
                delete dialog.dataset.fitHeight
            }
            return
        }

        // 열려 있는 동안은 커지기만 한다 — 칩이 사라지거나 생각 중 말풍선이 빈 답으로 바뀌는 순간 창이 출렁이지 않게.
        let floor = 0
        const applyHeight = () => {
            const listStyle = window.getComputedStyle(list)
            const listPadding = parseFloat(listStyle.paddingTop) + parseFloat(listStyle.paddingBottom)
            let others = 0
            for (const child of Array.from(column.children) as HTMLElement[]) {
                if (child.contains(list)) continue
                others += child.offsetHeight
            }
            const natural = others + content.offsetHeight + listPadding + (dialog.offsetHeight - dialog.clientHeight)
            // 높이 전환이 최대치를 넘는 목표로 달리면 첫 프레임에 바로 잘려 툭 튄다 — 미리 min/max 로 자른다.
            const dialogStyle = window.getComputedStyle(dialog)
            const maxHeight = parseFloat(dialogStyle.maxHeight)
            const minHeight = parseFloat(dialogStyle.minHeight)
            let next = Math.max(Math.ceil(natural), floor)
            if (Number.isFinite(maxHeight)) next = Math.min(next, maxHeight)
            if (Number.isFinite(minHeight)) next = Math.max(next, minHeight)
            floor = next
            dialog.style.height = `${next}px`
            dialog.dataset.fitHeight = "1"
        }

        applyHeight()
        window.addEventListener("resize", applyHeight)
        const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(applyHeight)
        observer?.observe(content)
        for (const child of Array.from(column.children)) observer?.observe(child)
        return () => {
            window.removeEventListener("resize", applyHeight)
            observer?.disconnect()
        }
    }, [isOpen, isMobileViewport])

    // 맨 아래를 보고 있으면 답을 받는 동안 따라간다. 마지막 meta(출처·칩·피드백)는 보내기가 끝나는 렌더와 함께 그려지므로
    // 끝난 직후 한 번 더 따라가 새 칩이 화면 밖에 남지 않게 한다.
    const followWasSendingRef = useRef(false)
    useEffect(() => {
        if (!isOpen) return
        const wasSending = followWasSendingRef.current
        followWasSendingRef.current = isSending

        if ((isSending || wasSending) && isAtBottom) {
            const container = messagesContainerRef.current
            if (container) {
                container.scrollTop = container.scrollHeight
            }
        }
    }, [messages, isSending, isAtBottom, isOpen])

    // 새 답은 그 답을 낳은 질문 말풍선을 목록 위쪽에 맞춰 질문과 답 머리가 함께 보이게 한다(CX-12).
    // 질문이 너무 길면 답 머리를 맞춘다.
    useEffect(() => {
        if (!isOpen) return
        const messageId = pendingAssistantScrollIdRef.current
        if (!messageId) return

        const container = messagesContainerRef.current
        const message = container?.querySelector<HTMLElement>(`[data-chat-message-id="${messageId}"]`)
        if (!container || !message || !isAtBottom) return

        const questionId = findQuestionAnchorId(messages, messageId)
        const question = questionId
            ? container.querySelector<HTMLElement>(`[data-chat-message-id="${questionId}"]`)
            : null
        const target =
            question && question.offsetHeight <= container.clientHeight * QUESTION_ANCHOR_MAX_RATIO ? question : message

        const containerRect = container.getBoundingClientRect()
        const targetRect = target.getBoundingClientRect()
        const nextTop = container.scrollTop + targetRect.top - containerRect.top - ANSWER_SCROLL_TOP_OFFSET_PX

        container.scrollTop = Math.max(0, nextTop)
        const alignedTop = target.getBoundingClientRect().top - container.getBoundingClientRect().top
        if (!isSending || alignedTop <= ANSWER_SCROLL_TOP_OFFSET_PX + 2) {
            pendingAssistantScrollIdRef.current = null
        }
    }, [isOpen, isSending, messages, isAtBottom])


    useEffect(() => {
        if (!isOpen) return

        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === "Escape" && !event.isComposing) {
                closeChatbot()
            }
        }

        document.addEventListener("keydown", handleKeyDown)
        return () => document.removeEventListener("keydown", handleKeyDown)
    }, [isOpen, closeChatbot])

    useEffect(() => {
        const handler = (event: Event) => {
            const detail = (event as CustomEvent<ChatbotOpenDetail>).detail
            openSourceRef.current = detail?.source ?? "cta"
            // 쓰던 글이 있으면 덮지 않는다(CX-24). 비어 있을 때만 미리 채운다.
            if (detail?.prefill && !draftStore.get().trim()) draftStore.set(detail.prefill)
            if (detail?.intent === "support") setIsDeepConsultation(true)
            setIsOpen(true)
        }
        window.addEventListener(CHATBOT_OPEN_EVENT, handler)
        return () => window.removeEventListener(CHATBOT_OPEN_EVENT, handler)
    }, [draftStore, setIsDeepConsultation])

    useEffect(() => {
        if (isOpen && !wasOpenRef.current) {
            trackEvent("chatbot_opened", { source: openSourceRef.current })
        }
        wasOpenRef.current = isOpen
    }, [isOpen])

    useEffect(() => {
        if (chatbotTeaser.show && !teaserShownTrackedRef.current) {
            teaserShownTrackedRef.current = true
            trackEvent("chatbot_teaser_shown", { path: pathname })
        }
    }, [chatbotTeaser.show, pathname])

    // 새 대화·되돌리기 뒤 포커스: 정밀 포인터면 입력창, 아니면 대화창 제목(h2 tabIndex=-1). 터치에서 키보드가 갑자기 뜨지 않게 한다.
    // 새 대화 버튼·되돌리기 버튼은 누른 뒤 사라지므로 포커스를 옮겨 둔다(CX-02).
    const focusAfterConversationReset = () => {
        window.requestAnimationFrame(() => {
            if (window.matchMedia(FINE_POINTER_QUERY).matches && inputRef.current) {
                inputRef.current.focus()
                return
            }
            document.getElementById("classin-chatbot-title")?.focus()
        })
    }

    const handleNewChat = () => {
        if (!startNewChat()) return
        setIsAtBottom(true)
        focusAfterConversationReset()
    }

    const handleUndoNewChat = () => {
        if (!undoNewChat()) return
        focusAfterConversationReset()
        window.requestAnimationFrame(() => {
            const container = messagesContainerRef.current
            if (container) container.scrollTop = container.scrollHeight
            seenSignatureRef.current = latestSignatureRef.current
            setIsAtBottom(true)
        })
    }

    // 휴대폰에서 답 안 링크로 다른 페이지(또는 같은 페이지 #앵커)로 가면 대화창과 딤이 목적지를 덮지 않게 닫는다.
    // 다음 페이지로 가는 중이라 런처로 포커스를 옮기지 않는다. 대화 상태(messages·sessionId)는 두므로 다시 열면 이어진다.
    const closeAfterInChatNavigation = useCallback((click: ChatLinkClick) => {
        const isDesktop = window.matchMedia(CHATBOT_DESKTOP_MEDIA_QUERY).matches
        if (!shouldCloseChatbotAfterLinkClick(click, isDesktop)) return
        closedByNavigationRef.current = true
        setIsOpen(false)
    }, [])

    if (hidden) return null

    return (
        <div
            ref={rootRef}
            style={mobilePanelLayout?.wrapperStyle}
            className="pointer-events-none fixed inset-x-0 bottom-0 z-(--z-chatbot) flex flex-col items-end px-3 pb-[calc(1rem+env(safe-area-inset-bottom))] md:inset-x-auto md:bottom-6 md:right-6 md:px-0 md:pb-0"
        >
            {/* 휴대폰 딤: scrim 토큰(blur 없음, DESIGN.md 면 6 · CX-14) */}
            <AnimatePresence>
                {isOpen && (
                    <motion.div
                        key="mobile-backdrop"
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: 0.18 }}
                        onClick={closeChatbot}
                        className="pointer-events-auto fixed inset-0 z-0 touch-none bg-surface-scrim md:hidden"
                        aria-hidden="true"
                    />
                )}
            </AnimatePresence>

            <AnimatePresence>
                {isOpen && (
                    <motion.div
                        ref={dialogRef}
                        id="classin-chatbot-dialog"
                        role="dialog"
                        // 휴대폰은 화면을 덮는 모달(뒤쪽 inert), 데스크톱은 페이지 옆에 떠 있는 비모달 창이다(CX-09).
                        aria-modal={isModal ? "true" : "false"}
                        aria-labelledby="classin-chatbot-title"
                        variants={containerVariants}
                        custom={shouldReduceMotion}
                        initial="initial"
                        animate="animate"
                        exit="exit"
                        style={mobilePanelLayout?.panelStyle}
                        // 불투명 면(CX-14): paper 지면 + 1px line-strong + Deep Shadow(떠 있는 층). 반투명 그라데이션·backdrop blur 없음 —
                        // 밝은 페이지 위에서 뒤 글자가 비치지 않고, 강제 색상(고대비)에서도 1px 선이 경계로 남는다.
                        // 반경(26px)은 챗봇 모양 결정 전이라 그대로 둔다(DESIGN.md '챗봇 위젯 면').
                        className="pointer-events-auto relative z-10 mb-3 flex h-[min(680px,calc(100svh-5.5rem))] w-full max-w-[36rem] origin-bottom overflow-hidden rounded-[26px] border border-line-strong bg-surface-paper text-fg-ink shadow-deep md:mb-4 md:h-auto md:max-h-[min(880px,calc(100svh-8rem))] md:min-h-[min(360px,calc(100svh-8rem))] md:w-[424px] md:max-w-[424px] md:origin-bottom-right md:transition-[height] md:duration-300 md:ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none"
                    >
                        <div className="relative flex min-h-0 w-full flex-col">
                            {/* 헤더 (Staggered Item 1) */}
                            <ChatbotHeader
                                isDeepConsultation={isDeepConsultation}
                                isSending={isSending}
                                isStreaming={isStreaming}
                                shouldReduceMotion={shouldReduceMotion}
                                muted={muted}
                                toggleMute={toggleMute}
                                closeChatbot={closeChatbot}
                                canStartNewChat={hasUserMessages}
                                onNewChat={handleNewChat}
                                compact={compact}
                            />
                            {canUndoNewChat ? <NewChatUndoBar onUndo={handleUndoNewChat} /> : null}

                            {/* 대화 내용 목록 (Staggered Item 2) */}
                            <div className="relative flex min-h-0 flex-1 flex-col">
                                <motion.div
                                    ref={messagesContainerRef}
                                    // 목록 스크롤을 framer 레이아웃 측정에 넣는다. 없으면 입력창이 커질 때 맞춘 맨 아래 위치를
                                    // 메시지 layout 애니메이션이 스크롤 이동으로 오해해 되돌린다.
                                    layoutScroll
                                    onScroll={handleScroll}
                                    variants={itemVariants}
                                    custom={shouldReduceMotion}
                                    // 대화 기록 영역(CX-27). 새 답은 셸의 안내 영역이 한 번 읽으므로 여기서는 낭독하지 않는다(aria-live off).
                                    // '새 답변' 버튼을 누른 뒤 포커스를 받을 수 있게 tabIndex=-1.
                                    role="log"
                                    aria-label="대화 내용"
                                    aria-live="off"
                                    tabIndex={-1}
                                    // 목록 끝에서 더 굴려도 뒤 페이지로 스크롤이 넘어가지 않는다(CX-11).
                                    className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3.5 py-4 [scrollbar-gutter:stable] [scrollbar-width:thin] md:px-4 [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-fg-accent/25 [&::-webkit-scrollbar-track]:bg-transparent"
                                >
                                    <MessageList
                                        messages={messages}
                                        sessionId={sessionId}
                                        isSending={isSending}
                                        isStreaming={isStreaming}
                                        isSlow={isSlow}
                                        cooldownSeconds={cooldownSeconds}
                                        shouldReduceMotion={shouldReduceMotion}
                                        compact={compact}
                                        sendQuestion={sendQuestion}
                                        onRetry={retryTurn}
                                        closeAfterInChatNavigation={closeAfterInChatNavigation}
                                        bottomRef={bottomRef}
                                        onAnswerRevealed={markAnswerRevealed}
                                    />
                                </motion.div>
                                {/* 위로 올려 읽는 동안 새 답이 아래에 오면 한 번에 내려가는 버튼(CX-12). 누름 영역 44px. */}
                                {showJumpToLatest ? (
                                    <button
                                        type="button"
                                        onClick={jumpToLatest}
                                        aria-label="새 답변으로 이동"
                                        className="absolute bottom-3 left-1/2 z-10 inline-flex min-h-11 -translate-x-1/2 items-center gap-1.5 rounded-(--radius-control) border border-line-strong bg-surface-sheet px-4 text-label text-fg-ink transition-colors hover:border-fg-accent hover:text-fg-accent"
                                    >
                                        <ArrowDown className="h-4 w-4" aria-hidden />
                                        새 답변
                                    </button>
                                ) : null}
                            </div>

                            {/* 하단 폼 및 에러 (Staggered Item 3) */}
                            <ChatComposer
                                draftStore={draftStore}
                                inputRef={inputRef}
                                messagesContainerRef={messagesContainerRef}
                                isVisible={isPanelVisible}
                                cooldownSeconds={cooldownSeconds}
                                isSending={isSending}
                                isStreaming={isStreaming}
                                shouldReduceMotion={shouldReduceMotion}
                                sendQuestion={sendQuestion}
                            />

                            {/* 스크린 리더용 안내 전용 영역 (A11y) */}
                            <div className="sr-only" aria-live="polite" aria-atomic="true">
                                {srAnnouncement}
                            </div>
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>

            <AnimatePresence>
                {!isOpen && chatbotTeaser.show ? (
                    <ChatbotTeaser
                        key="teaser"
                        text={chatbotTeaser.text}
                        onOpen={() => {
                            trackEvent("chatbot_teaser_clicked", { path: pathname })
                            chatbotTeaser.markClicked()
                            openChatbot({
                                source: "teaser",
                                prefill: chatbotTeaser.leadQuestion,
                                intent: chatbotTeaser.intent,
                            })
                        }}
                        onDismiss={() => {
                            trackEvent("chatbot_teaser_dismissed", { path: pathname })
                            chatbotTeaser.dismiss()
                            // 닫기 버튼이 사라지므로 런처로 포커스를 옮긴다(CX-09).
                            triggerRef.current?.focus()
                        }}
                    />
                ) : null}
            </AnimatePresence>
            {/* 낮은 화면·키보드가 열린 휴대폰에서는 런처를 감춰 목록 높이를 되찾는다(헤더에 닫기 버튼이 있다, CX-10). */}
            <div className={cn("pointer-events-auto relative flex h-14 w-14 items-center justify-center md:h-16 md:w-16", hideLauncher && "hidden")}>
                <motion.button
                    ref={triggerRef}
                    type="button"
                    whileHover={shouldReduceMotion ? undefined : { scale: 1.05 }}
                    whileTap={m(CHATBOT_MOTION.tap, shouldReduceMotion)}
                    onClick={() => {
                        if (isOpen) {
                            closeChatbot()
                            return
                        }
                        openSourceRef.current = "button"
                        setIsOpen(true)
                    }}
                    // 런처는 떠 있는 층이라 Deep Shadow 하나를 둔다. 원형은 챗봇 모양 결정 전까지의 예외(DESIGN.md §5 반경).
                    // 닫힌 런처의 선은 채움과 같은 색이라 평소에는 보이지 않고, 강제 색상에서만 경계로 남는다.
                    className={cn(
                        "relative flex h-14 w-14 items-center justify-center overflow-hidden rounded-full border shadow-deep transition-colors md:h-16 md:w-16",
                        isOpen
                            ? "border-line-strong bg-surface-sheet text-fg-ink hover:bg-surface-sunken"
                            : "border-fg-accent bg-fg-accent text-fg-on-accent hover:border-fg-accent-hover hover:bg-fg-accent-hover"
                    )}
                    aria-label={isOpen ? "챗봇 닫기" : "챗봇 열기"}
                    aria-expanded={isOpen}
                    aria-controls="classin-chatbot-dialog"
                >
                    <AnimatePresence mode="wait" initial={false}>
                        {isOpen ? (
                            <motion.div
                                key="close-icon"
                                initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, rotate: -90, scale: 0.8 }}
                                animate={shouldReduceMotion ? { opacity: 1 } : { opacity: 1, rotate: 0, scale: 1 }}
                                exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, rotate: 90, scale: 0.8 }}
                                transition={{ duration: 0.18, ease: "easeOut" }}
                                className="flex items-center justify-center"
                            >
                                <X className="h-6 w-6 text-fg-ink" />
                            </motion.div>
                        ) : isDeepConsultation ? (
                            <motion.div
                                key="deep-consult-icon"
                                initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.8 }}
                                animate={shouldReduceMotion ? { opacity: 1 } : { opacity: 1, scale: 1 }}
                                exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.8 }}
                                transition={{ duration: 0.18, ease: "easeOut" }}
                                className="relative h-full w-full"
                            >
                                <Image
                                    src={DEEP_CONSULTATION_ICON_SRC}
                                    alt=""
                                    fill
                                    className="object-cover"
                                    sizes="64px"
                                    aria-hidden
                                />
                            </motion.div>
                        ) : (
                            <motion.div
                                key="ai-icon"
                                initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, rotate: 90, scale: 0.8 }}
                                animate={shouldReduceMotion ? { opacity: 1 } : { opacity: 1, rotate: 0, scale: 1 }}
                                exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, rotate: -90, scale: 0.8 }}
                                transition={{ duration: 0.18, ease: "easeOut" }}
                                className="relative flex items-center justify-center"
                            >
                                <ClassInAIIcon size={28} variant="white" className="relative md:h-8 md:w-8" />
                            </motion.div>
                        )}
                    </AnimatePresence>

                    {/* 예전의 초록 핑 점('실시간 상담 대기')·후광은 사람 상담원이 기다리는 것처럼 읽혀 뺐다(CX-06).
                        이 창은 AI 안내이고, 사람 상담은 상담 연결 카드로 이어진다. */}
                </motion.button>
            </div>
        </div>
    )
}
