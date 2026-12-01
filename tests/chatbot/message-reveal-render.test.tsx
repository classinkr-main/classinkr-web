import { createRef } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"

import { MessageList } from "@/components/ui/chatbot/MessageList"
import type { ChatMessage } from "@/components/ui/chatbot/types"

function render(messages: ChatMessage[]) {
    return renderToStaticMarkup(
        <MessageList
            messages={messages}
            sessionId="s1"
            isSending={false}
            isStreaming={false}
            isSlow={false}
            cooldownSeconds={0}
            shouldReduceMotion
            sendQuestion={async () => {}}
            onRetry={() => {}}
            closeAfterInChatNavigation={() => {}}
            bottomRef={createRef<HTMLDivElement>()}
        />
    )
}

const answer: ChatMessage = {
    id: "a1",
    role: "assistant",
    content: "설치는 세 단계예요.\n\n1. 교실 크기를 확인해요.\n\n2. 기사가 방문해 설치해요.\n\n3. 계정을 연결해요.",
    answerEventId: "e1",
    sessionId: "s1",
    sources: [{ title: "설치 안내", urlPath: "/docs/install", category: "docs", excerpt: "", score: 1 }],
    suggestedQuestions: ["설치 비용은 얼마인가요?"],
}

describe("답 글 번호 목록", () => {
    it("빈 줄로 나뉜 번호 항목을 한 목록으로 합치고 원래 번호를 보인다", () => {
        const html = render([{ id: "u1", role: "user", content: "설치 방법" }, answer])
        expect(html.match(/<ol/g)).toHaveLength(1)
        const numbers = [...html.matchAll(/tabular-nums[^>]*>(\d+)\.</g)].map((match) => match[1])
        expect(numbers).toEqual(["1", "2", "3"])
    })
})

describe("답 글 흐름과 마무리 요소", () => {
    it("지난 답(흐름 표시 없음)은 글 전체와 출처·칩·피드백을 바로 보인다", () => {
        const html = render([{ id: "u1", role: "user", content: "설치 방법" }, answer])
        expect(html).toContain("계정을 연결해요.")
        expect(html).toContain("설치 안내")
        expect(html).toContain("설치 비용은 얼마인가요?")
        expect(html).toContain('aria-label="도움됨"')
    })

    // 본문의 흐름은 브라우저 '동작 줄이기' 설정(useReducedMotion)을 직접 읽는다. 서버 렌더에는 설정이 없어 흐름이 켜진 쪽이다.
    it("막 받은 답(revealPending)은 첫 그림에서 글을 비워 흘리기 시작하고, 출처·칩·피드백은 아직 붙이지 않는다", () => {
        const html = render([{ id: "u1", role: "user", content: "설치 방법" }, { ...answer, revealPending: true }])
        expect(html).not.toContain("교실 크기를 확인해요.")
        expect(html).not.toContain("설치 안내")
        expect(html).not.toContain("설치 비용은 얼마인가요?")
        expect(html).not.toContain('aria-label="도움됨"')
    })
})
