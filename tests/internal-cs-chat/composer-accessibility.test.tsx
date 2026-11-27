import {renderToStaticMarkup} from "react-dom/server"
import {describe,it,expect,vi} from "vitest"
import ChatPanel from "@/components/admin/cs-chat/panels/ChatPanel"
describe("chat composer accessibility",()=>{
 it("names the input independently of placeholder and links keyboard help",()=>{
  const html=renderToStaticMarkup(
      <ChatPanel
        detail={null}
        loading={false}
        isPending={false}
        reviewOpen={false}
        setReviewOpen={vi.fn()}
        selectedId="conv-1"
        queueConversations={[]}
        handleSelect={vi.fn()}
        startNewConversation={vi.fn()}
        modelMode="fast"
        setModelMode={vi.fn()}
        requestHqConfirmation={vi.fn()}
        hqPendingActionId={null}
        pendingMessage={null}
        latestAssistant={null}
        expanded="hq"
        setExpanded={vi.fn()}
        rerunWithPro={vi.fn()}
        copyText={vi.fn()}
        communicationTemplates={[
          { id: "customer_holding", label: "고객 대기 안내 초안", content: "확인 중입니다." },
        ]}
        regressionCandidate={false}
        setRegressionCandidate={vi.fn()}
        promotingMessageId={null}
        promotionResults={{}}
        promoteMessageToKnowledge={vi.fn()}
        assets={[]}
        selectedAsset={null}
        setSelectedAssetId={vi.fn()}
        assetReviewingId={null}
        approveSelectedAsset={vi.fn()}
        submitQuestion={vi.fn()}
        fileInputRef={{ current: null }}
        handleAssetFiles={vi.fn()}
        pendingFiles={[]}
        removePendingFile={vi.fn()}
        uploadingAssets={false}
        uploadProgress={{ current: 0, total: 0 }}
        assetError={null}
        composer=""
        setComposer={vi.fn()}
      />
  )
  const textarea=html.match(/<textarea[^>]*>/)?.[0] ?? ""
  expect(textarea).toContain('aria-label="CS 질문 입력"')
  const described=textarea.match(/aria-describedby="([^"]+)"/)?.[1]
  expect(described).toBeTruthy()
  expect(html).toContain(`id="${described}"`)
  expect(html).toContain("Enter로 보내기 · Shift+Enter로 줄바꿈")
 })
})
