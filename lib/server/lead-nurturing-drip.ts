import "server-only"

import { sendEmail, wrapCampaignHtml } from "@/lib/email"
import { getLeads, updateLead, type LeadRecord } from "@/lib/repositories/leads"

const DAY_MS = 24 * 60 * 60 * 1000

export interface NurturingDripResult {
  dryRun: boolean
  enabled: boolean
  scanned: number
  sentD3: number
  sentD7: number
  sentD14: number
  errors: string[]
}

/** 1회 배치당 최대 발송 상한 — 백로그 대량 발송 사고 방지(운영 안전 지침 ADR-010). */
export const NURTURING_DRIP_BATCH_LIMIT = 20

/**
 * 실발송 킬스위치 — 환경변수 LEAD_NURTURING_DRIP_ENABLED 가 켜져 있을 때만 실제 메일을 발송한다.
 * 꺼져 있으면 dryRun 이 아니더라도 실발송을 건너뛰고 집계만 수행한다(안전 기본값).
 */
export function isLeadNurturingDripEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return /^(on|1|true|enabled)$/i.test((env.LEAD_NURTURING_DRIP_ENABLED ?? "").trim())
}

interface DripStageContent {
  stage: "d3" | "d7" | "d14"
  subject: string
  headline: string
  leadParagraph: string
  bullets: string[]
  ctaText: string
  ctaHref: string
}

function getDripContent(stage: "d3" | "d7" | "d14", lead: LeadRecord): DripStageContent {
  const name = lead.name ? `${lead.name} 원장님/선생님` : "원장님"
  const org = lead.org ? `${lead.org}의 ` : "학원의 "

  if (stage === "d3") {
    return {
      stage: "d3",
      subject: `[Classin] ${name}, 진단표의 3개 이상 항목에 해당되셨나요?`,
      headline: `${org}수업 운영에서 가장 시간이 누수되는 지점`,
      leadParagraph: `안녕하세요 ${name}. 얼마 전 다운로드하신 학원 수업 운영 진단표는 확인해보셨나요? 전국의 많은 단과·종합 학원 원장님들과 상담해보면, 80% 이상이 '수업 후 결석생 보강'과 '강사별 교안 관리'에서 가장 큰 병목을 겪고 계셨습니다.`,
      bullets: [
        "결석생 보강을 위해 강사가 주말에 따로 나오거나 수업을 재촬영하는 반복 업무",
        "우수 강사의 판서와 자료가 강사 개인 노트북에만 머물러 퇴사 시 사라지는 불안",
        "학부모의 수업 피드백 문의에 매번 강사에게 일일이 확인해야 하는 소통 비용",
      ],
      ctaText: "목동 쇼룸에서 실제 수업 화면 시연 확인하기",
      ctaHref: "https://classin.co.kr/showroom?utm_source=nurturing&utm_campaign=d3",
    }
  }

  if (stage === "d7") {
    return {
      stage: "d7",
      subject: `[Classin] "강사가 바뀌어도 수업은 남습니다" — 실제 학원 도입 변화`,
      headline: `칠판은 지워져도, 수업이 학원의 영구 자산으로 남는 방법`,
      leadParagraph: `안녕하세요 ${name}. 에이스 강사가 독립하거나 교체될 때 학원의 수업 경쟁력이 흔들리지 않으려면, 수업 방식이 '개인기'가 아닌 '학원의 시스템'으로 정착되어야 합니다.`,
      bullets: [
        "청주 이** 국어: 첨삭·과제·판서 이력을 EDB 교안으로 누적해 신규 강사 온보딩 기간 70% 단축",
        "대치 세** 학원: 보드로 수업을 시작하면 클라우드에 자동 녹화되어 결석생 복습 링크 즉시 공유",
        "부산 과** 학원: 수업 직후 AI 강의 평가 리포트로 강사별 수업 퀄리티를 균일하게 유지",
      ],
      ctaText: "학원 도입 사례집 자세히 보기",
      ctaHref: "https://classin.co.kr/blog?utm_source=nurturing&utm_campaign=d7",
    }
  }

  return {
    stage: "d14",
    subject: `[Classin] 전면 도입 부담 없이, 1개 교실 파일럿으로 검증하세요`,
    headline: `1개 대표 교실에서 90일 파일럿으로 시작하는 수업 시스템 OS`,
    leadParagraph: `안녕하세요 ${name}. 학원의 모든 교실을 한 번에 바꾸는 것은 강사 분들에게도 큰 부담입니다. 클래스인을 성공적으로 정착시킨 학원들은 모두 '가장 손이 많이 가는 대표 수업 1개'부터 파일럿을 시작했습니다.`,
    bullets: [
      "1단계 대표 수업 선정: 보강이나 교안 정리가 가장 잦은 핵심 강의 1개 지정",
      "2단계 1:1 강사 온보딩: 목동 쇼룸 또는 방문 설치 후 EDB 판서·자동 녹화 교육",
      "3단계 결과 검증 후 확대: 30일간 실제 보강 만족도와 강사 리소스 절감 확인 후 단계별 도입",
    ],
    ctaText: "1개 교실 파일럿 상담 신청하기",
    ctaHref: "https://classin.co.kr/contact?topic=도입상담&utm_source=nurturing&utm_campaign=d14",
  }
}

function buildDripEmailHtml(content: DripStageContent): string {
  const bulletItems = content.bullets
    .map((b) => `<li style="margin-bottom:8px;line-height:1.6;color:#31302e;">${b}</li>`)
    .join("")

  const bodyHtml = `
    <div style="font-family:-apple-system,BlinkMacSystemFont,'Pretendard',sans-serif;color:#111110;line-height:1.7;">
      <p style="font-size:12px;font-weight:700;color:#0B7A52;letter-spacing:0.05em;text-transform:uppercase;margin-bottom:8px;">CLASSIN ACADEMY BRIEF</p>
      <h2 style="font-size:22px;font-weight:700;line-height:1.3;margin-top:0;margin-bottom:16px;color:#111110;">${content.headline}</h2>
      <p style="font-size:15px;color:#31302e;margin-bottom:20px;line-height:1.7;">${content.leadParagraph}</p>
      <div style="background-color:#f6f5f4;border-left:3px solid #0B7A52;padding:16px 20px;border-radius:4px;margin-bottom:24px;">
        <ul style="margin:0;padding-left:18px;font-size:14px;">
          ${bulletItems}
        </ul>
      </div>
      <div style="margin-top:28px;margin-bottom:24px;">
        <a href="${content.ctaHref}" style="display:inline-block;background-color:#0B7A52;color:#ffffff;text-decoration:none;padding:12px 24px;border-radius:6px;font-size:14px;font-weight:600;">
          ${content.ctaText} →
        </a>
      </div>
      <hr style="border:0;border-top:1px solid #e8e8e4;margin:28px 0;" />
      <p style="font-size:12px;color:#8a857f;line-height:1.5;">
        본 메일은 클래스인(Classin) 수업 운영 자료를 신청하신 원장님/선생님께 유용한 학원 운영 가이드를 제공해드리기 위해 발송되었습니다.<br />
        문의: 02-6958-8566 (목동 쇼룸) · 주소: 서울시 양천구 목동동로 233-1, 806호
      </p>
    </div>
  `

  return wrapCampaignHtml(bodyHtml, "https://classin.co.kr/unsubscribe")
}

/**
 * 14일 자동 드립 너쳐링 프로세서
 * 크론 또는 수동 트리거로 실행되며, D+3, D+7, D+14 일차 대상 리드에게 이메일을 발송합니다.
 */
export async function processNurturingDrip(options: { dryRun?: boolean } = {}): Promise<NurturingDripResult> {
  const dryRun = options.dryRun ?? false
  const enabled = isLeadNurturingDripEnabled()
  const effectivelyDryRun = dryRun || !enabled
  const result: NurturingDripResult = {
    dryRun,
    enabled,
    scanned: 0,
    sentD3: 0,
    sentD7: 0,
    sentD14: 0,
    errors: [],
  }

  try {
    const leads = await getLeads()
    const now = Date.now()

    for (const lead of leads) {
      if (!lead.email || lead.status === "closed" || lead.status === "converted") continue
      if (!lead.timestamp) continue

      const createdAt = new Date(lead.timestamp).getTime()
      if (Number.isNaN(createdAt)) continue

      const ageDays = (now - createdAt) / DAY_MS
      if (ageDays < 3 || ageDays > 30) continue

      result.scanned++

      const notes = lead.notes || ""
      const hasD3 = /\[drip:d3(:|\])/.test(notes)
      const hasD7 = /\[drip:d7(:|\])/.test(notes)
      const hasD14 = /\[drip:d14(:|\])/.test(notes)

      let targetStage: "d3" | "d7" | "d14" | null = null

      if (ageDays >= 3 && ageDays < 7 && !hasD3) {
        targetStage = "d3"
      } else if (ageDays >= 7 && ageDays < 14 && !hasD7) {
        targetStage = "d7"
      } else if (ageDays >= 14 && !hasD14) {
        targetStage = "d14"
      }

      if (!targetStage) continue

      const content = getDripContent(targetStage, lead)
      const html = buildDripEmailHtml(content)

      if (effectivelyDryRun) {
        if (targetStage === "d3") result.sentD3++
        if (targetStage === "d7") result.sentD7++
        if (targetStage === "d14") result.sentD14++
        continue
      }

      // 배치 발송 상한 도달 시 추가 발송 중단(백로그 보호)
      const sentTotal = result.sentD3 + result.sentD7 + result.sentD14
      if (sentTotal >= NURTURING_DRIP_BATCH_LIMIT) {
        result.errors.push(`Batch send limit (${NURTURING_DRIP_BATCH_LIMIT}) reached. Remaining skipped.`)
        break
      }

      try {
        const sendRes = await sendEmail({
          to: lead.email,
          subject: content.subject,
          html,
        })

        if (sendRes.sent > 0) {
          const updatedNotes = `${notes} [drip:${targetStage}:${new Date().toISOString().slice(0, 10)}]`.trim()
          await updateLead(lead.id, { notes: updatedNotes })

          if (targetStage === "d3") result.sentD3++
          if (targetStage === "d7") result.sentD7++
          if (targetStage === "d14") result.sentD14++
        } else {
          result.errors.push(`Failed to send ${targetStage} to ${lead.id}: ${sendRes.errors?.join(", ")}`)
        }
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err)
        result.errors.push(`Error sending ${targetStage} to ${lead.id}: ${errMsg}`)
      }
    }
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err)
    result.errors.push(`processNurturingDrip fatal error: ${errMsg}`)
  }

  return result
}
