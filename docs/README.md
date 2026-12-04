# Docs Index

기준 시점: 2026-10-28
문서 목적: 현재 저장소에서 무엇을 먼저 읽어야 하는지, 어떤 문서를 믿어야 하는지, 어떤 문서가 역사 기록인지 빠르게 구분한다.

## Admin OS 정본 우선순위

Admin 관련 작업은 [Admin 지침 맵](./active/admin-guidance-map.md)에서 해당 화면·도메인의 정본을 먼저 찾고, 아래 순서로 적용한다. 지침 맵은 라우팅 진입점이며 정책 정본 자체를 대체하지 않는다. 상위 문서는 정책을, 하위 문서는 그 정책 안의 구체적 화면 또는 실행 범위를 정의한다.

1. [Admin OS 운영 결정](./active/admin-os-operating-decisions-2026-07-11.md)
   - 역할·권한, 데이터 정본, 상태·삭제·공개 기준의 최우선 정책 문서다.
2. [어드민 탭 재구성](./active/admin-tab-restructure-2026-07-29.md)
   - 운영 결정 안에서 내비게이션, 탭 노출, 화면 배치를 정의하는 UI 구조 정본이다.
3. [CS 어드민 콘솔 IA](./active/cs-admin-console-ia-2026-07-27.md)
   - CS 영역의 정보 구조와 작업 흐름을 정의한다. 상위 두 문서의 권한·탭 배치를 바꾸지는 않는다.
4. [Classin KR Team 스킬](../.codex/skills/classin-kr-team/SKILL.md)
   - `/admin/branch`와 매출 장부·동기화 정합성 작업을 안전하게 라우팅하는 실행 지침이다. Admin 전체 정책의 정본이 아니다.

## 1. Start Here

- [active/admin-guidance-map.md](./active/admin-guidance-map.md)
  - **Admin 작업 라우팅 정본.** 화면·도메인별로 읽을 운영 결정, UI 구조, 실행 지침을 연결하는 진입점.
- [active/admin-os-operating-decisions-2026-07-11.md](./active/admin-os-operating-decisions-2026-07-11.md)
  - **Admin OS 현재 운영 결정.** 관리자 역할·기능 권한, V2 정본, CRM 5작업면, 상태·삭제·공개 기준의 최우선 문서.
- [active/admin-tab-restructure-2026-07-29.md](./active/admin-tab-restructure-2026-07-29.md)
  - **Admin UI 구조 정본.** 상시 탭과 기타 메뉴, 모바일 내비게이션, 경로별 화면 배치 기준.
- [active/site-admin-separation-plan-2026-08-28.md](./active/site-admin-separation-plan-2026-08-28.md)
  - **홈페이지·Admin 실행 경계 분리 계획.** 단일 저장소·DB를 유지하면서 레이아웃, 앱, Vercel, Cron·Webhook을 단계적으로 분리하는 실행 기준.
- [active/cs-admin-console-ia-2026-07-27.md](./active/cs-admin-console-ia-2026-07-27.md)
  - **CS 영역 IA 정본.** CS 콘솔의 정보 구조, 작업 큐, 상세 화면 관계 기준.
- [active/playbook/README.md](./active/playbook/README.md)
  - **파트별 운영 플레이북.** 작업이 어느 파트(홈/어드민/콘텐츠/그로스/챗봇/플랫폼)인지 판별 → 담당 에이전트(`.claude/agents/`)·가이드·공통 철칙 적용. 업무 분담의 진입점.
- [active/prd.md](./active/prd.md)
  - Classin Home 공개 사이트의 현재 기준 PRD
- [active/brand-canon/README.md](./active/brand-canon/README.md)
  - **브랜드·콘텐츠 단일 기준 인덱스.** 정체성·카피·보이스·세그먼트·회사 팩트의 SSOT 계층(카테고리명 "수업 시스템 OS", 보이스 헌장, EEO 회사 팩트). 브랜드/마케팅 카피 작업의 진입점.
- [active/content-hook-lab/README.md](./active/content-hook-lab/README.md)
  - **콘텐츠 후킹 루프 랩.** 새벽 예약 작업이 블로그·리드마그넷·카피·후킹을 TOFU·MOFU·BOFU별로 20개 생성 → 테스트 → 랭킹 → Top3 루프로 다듬는 절차, 단계별 원장(실측 피드백·명예의 전당), 실행 보고서 위치
- [active/classin-korea-positioning-guidelines.md](./active/classin-korea-positioning-guidelines.md)
  - 한국 학원 시장용 Classin 메시지·CTA·비교 프레임 **규칙**(literal 카피 값은 lib/classin-positioning.ts)
- [active/classin-pre-adoption-question-matrix-2026-06-18.md](./active/classin-pre-adoption-question-matrix-2026-06-18.md)
  - 도입 전 22가지 질문의 답변 가능 범위, 확인 필요 항목, 상담·챗봇·리드마그넷 반영 기준
- [active/partner-portal-redistribution-plan-2026-06-26.md](./active/partner-portal-redistribution-plan-2026-06-26.md)
  - 파트너 포털/Portal V2/견적 문서 기능을 어드민·하드웨어 운영·공개 공유 링크·제한형 파트너 액션 포털로 재분배하는 최신 기획안
- [active/quote-feature-agent-audit-2026-06-26.md](./active/quote-feature-agent-audit-2026-06-26.md)
  - 견적 작성/저장/발송/기록/응답/열람 기능축별 에이전트 점검 결과와 P0/P1 구현 큐
- [active/architecture-schema-erd.md](./active/architecture-schema-erd.md)
  - 현재 아키텍처/스키마 입구
- [active/chatbot-knowledgebase-faq-analytics-plan.md](./active/chatbot-knowledgebase-faq-analytics-plan.md)
  - 문서/정보 탭 기반 챗봇 지식베이스와 FAQ 통계 설계
- [active/chatbot-cs-symptom-triage-2026-11-06.md](./active/chatbot-cs-symptom-triage-2026-11-06.md)
  - **챗봇 증상형 CS 질문 트리아지.** "기관 등록 안됨", "에러나요" 같은 증상 질문을 공개 문제 해결 문서 섹션으로 잇는 규칙, 4회 평가 루프 수치(기준선 32% → 블라인드 43/43), 평가셋·커버리지 검사 재실행 방법
- [active/chatbot-first-contact-audit-2026-11-13.md](./active/chatbot-first-contact-audit-2026-11-13.md)
  - **챗봇 첫 방문자 질문 점검.** 이상 답변 화면 11장의 원인(종료된 모델, 낱말 하나로 정한 주제, 잘린 근거), 기본 사실 답 68개와 근거 선별(모델은 문서 문장만 고름) 도입, 방식별 측정 수치(첫 방문자 질문 좋은 답 24% → 95%, 모델이 쓴 답의 근거 밖 단정 51%), `CHATBOT_FINAL_ANSWER_LLM` 스위치, 확인이 필요한 답 기준
- [active/chatbot-structure-round-2026-11-18.md](./active/chatbot-structure-round-2026-11-18.md)
  - **챗봇 구조 변경과 측정 기록(2026-11-18).** 질문마다 정규식·정해 둔 답을 더하는 방식이 처음 보는 질문에 통하지 않은 측정(29% → 30%), 정해 둔 답 확인 관문·두 번째 검색 도입, 크레딧 소진(HTTP 402)으로 무효가 된 측정, 모델이 죽은 상태의 결함과 고정 문구·차단기 수정, 아직 재지 못한 것과 다시 재는 명령, 사람이 정할 일(확인할 사실 17건·문서 공백 50건). 현재 구조의 정본은 [플레이북 05](./active/playbook/05-chatbot.md)
- [active/docs-center-content-guidelines.md](./active/docs-center-content-guidelines.md)
  - 공개 문서 탭의 가이드/매뉴얼/도움말 작성 지침과 미완성 콘텐츠 처리 규칙
- [active/classin-software-feature-inventory.md](./active/classin-software-feature-inventory.md)
  - 제품 캡처 기준 소프트웨어 도구·활동 유형·하드웨어 차별점 단일 진실 소스(SSOT)
- [active/classin-board-s-series-safe-manual-guidelines.md](./active/classin-board-s-series-safe-manual-guidelines.md)
  - ClassIn Board S 시리즈 설명서 기반 한국어 안전 사용·기본 조작 기준
- [hardware-ops/README.md](./hardware-ops/README.md)
  - 하드웨어 운영 허브 문서의 상위 인덱스
- [active/hardware-order-revenue-link-plan-2026-10-22.md](./active/hardware-order-revenue-link-plan-2026-10-22.md)
  - **하드웨어·오더·매출 연결 로직.** 리드→고객→견적→오더→출고→매출을 앱 데이터로 묶는 과도기 로직과, 하드웨어·매출 구글 시트를 어드민으로 편입하는 순서(T0~T4)
- [active/hardware-inventory-process-gap-2026-10-28.md](./active/hardware-inventory-process-gap-2026-10-28.md)
  - 하드웨어 재고관리 프로세스 정의서(2026-10-27)와 현재 구현의 차이, 결정 대기 질문, 만드는 순서
- [hardware-ops/distributor-settlement.md](./hardware-ops/distributor-settlement.md)
  - **하드웨어 C방식/H방식 총판 정산.** 총판용 견적서 발행(고객 동의·설치 완료·직접), 원가 미수금, 방식별 매출 원장 초안 시점
- [active/distributor-quote-with-customer-quote-plan-2026-11-20.md](./active/distributor-quote-with-customer-quote-plan-2026-11-20.md)
  - **고객 견적 작성 시 총판(퀴드러닝) 견적서 같이 만들기(구현 · 결정 확정).** FY2026 정책표 → 원가 템플릿 공급가, 작성기 총판 공급가 표·저장 시 정산 초안, 수신 대표 조혜리·참조 배철웅, 프로모션 증정 토글, 누적 대수 구간가 추천
- [active/erp-blueprint-2026-06-22.md](./active/erp-blueprint-2026-06-22.md)
  - 어드민 → 지사 운영 OS(ERP) 청사진 & 실행 로드맵(Account 360 스파인·귀속·노션 캘린더 라이브 연동·거버넌스 결정)
- [active/marketing-tab-dashboard-restructure-2026-09-14.md](./active/marketing-tab-dashboard-restructure-2026-09-14.md)
  - **마케팅 허브(/admin/campaigns) 실행 로드맵.** 한눈에·상세·데이터 3층 IA, 컴포넌트 재배치표, 개선 후보 ID(G/D/T/N), 확정 결정, 진척 기록. Compass(mkt.classin.co.kr)와의 역할 경계 정본
- [active/marketing-ads-campaign-weekly-plan-2026-11-05.md](./active/marketing-ads-campaign-weekly-plan-2026-11-05.md)
  - **마케팅 탭 운영 중 광고 · 캠페인 분석 · 주간(월~일) 분석 기획(결정 대기).** 흩어진 캠페인 화면·리드 기준 세 가지·주간 보고서 한계 진단, "광고" 탭(운영 중 · 캠페인 · 주간) 제안, 주 기간·8주 추이 API, 데이터 보강(상태 조회·리드 광고 id), 결정 D1~D8
- [active/admin-lead-visitor-glance-plan-2026-11-04.md](./active/admin-lead-visitor-glance-plan-2026-11-04.md)
  - **어드민 첫 화면 방문·문의 바로 보기 기획(결정 대기).** Overview 리드 숫자가 "내 담당·확인됨"만 세어 새 문의가 0으로 보이는 원인, 최상단 "지금" 띠·전사 범위·사이드바 문의 배지(P0), 방문·문의 추이·화면 안 알림(P1), 담당 원천(P2), 결정 D1~D8
- [active/admin-compass-audit-2026-11-25.md](./active/admin-compass-audit-2026-11-25.md)
  - **어드민 · Compass 점검과 브랜치 통합 기록(2026-11-25).** 브랜치 71개 분류(병합 15 · 이미 반영 33 · 보류 23)와 PR #112, 운영 DB 읽기 전용 실측, 고친 것(시트 동기화 0행 가드 · 1000행 절단 · 오류 은폐 · 직렬 읽기 · 하이드레이션), 남은 위험(발송 중복 · 결제 복구 · 접근 정책 · 미등록 크론), 색인 마이그레이션 2개(미적용), 사람이 정할 일 14건, Compass 저장소 코드 점검과 브랜치 표(§4), 결정 뒤 후속 진행 기록(§6 — 적용한 마이그레이션 · 확인 대기 · 후속 수정)
- [active/admin-sidebar-reorder-fold-plan-2026-11-09.md](./active/admin-sidebar-reorder-fold-plan-2026-11-09.md)
  - **어드민 사이드바 순서 재배치·접기 — D안(상시 고정 + 범주별 접기) 구현, CS 콘솔은 콘텐츠 밑.** 지금 배열의 문제(한 소제목 아래 7개, CRM·CS 콘솔 5·8번째, 마케팅·분석 소제목 중복, 이름 없는 "기타"), 공통 바닥 F1~F6(업무 단위 범주·하루 동선 순서·도달성 불변), 시안 A 순서만 · B 범주 아코디언 · C 상시 최소 · D 상시 고정 + 범주별 접기(권장), 결정 D1~D6. 목업 [mockups/admin-sidebar-reorder-fold-2026-11-09.html](./active/mockups/admin-sidebar-reorder-fold-2026-11-09.html)
- [active/sales-workspace-simplification-plan-2026-11-20.md](./active/sales-workspace-simplification-plan-2026-11-20.md)
  - **매출 장부 · 견적 문서 · 사이드바 간소화 기획.** 2026-11-20 회의 결정(12월 1일 시트 잠금 · 장부가 원본, 시트와 같은 건별 표, 확도 5단계, 견적 탭 셋 · 첫 화면 템플릿, 관리자 외 간소 사이드바)과 현재 코드의 차이, 작업 묶음 W0~W5, 결정 D1~D9, 진행 중 세션과 겹치는 곳
- [active/ledger-filter-plan-2026-11-24.md](./active/ledger-filter-plan-2026-11-24.md)
  - **매출 장부 필터 고도화 · 편의 기능 · 디자인 디벨롭 기획 — P0 구현됨(2026-11-25, §8), P1 · P2 결정 대기.** 로컬에서 써 본 결과(주 칸 금액 앞자리 잘림, `#`이 시트 행 번호가 아님, 기본 필터와 열 필터가 몰래 겹침, 접힌 필터가 안 보임, 체크 큐 카드가 커서 3건만 보임), 회의 업무별 클릭 수, P0 5개(12월 1일 시트 잠금 전) · P1(기한 지난 예정 알림 · 한 주 자동 연장 포함 — D8~D10 확정, 경고 아닌 알림 톤) · P2, 결정 D1~D10
- [active/ledger-revenue-usage-review-2026-11-25.md](./active/ledger-revenue-usage-review-2026-11-25.md)
  - **매출 장부 전체 평가 · 매출 정보 활용 방안 · 예상 피드백 점검(결정 대기).** 8개 기준 평가표(종합 C+ — 정확성 · 원본 전환 준비도가 관건), 화면별 매출 숫자 지도와 불일치 10건(장부 한 화면 안 3건), 시트 잠금 때 같이 멈추는 숫자(DSH 실적 · Compass 매출), 활용 방안 U-1~U-10, 견적 피드백에서 옮겨 온 예상 피드백 E-1~E-26, 12월 1일 전 우선순위, 결정 D1~D10
- [active/ledger-convenience-trim-plan-2026-11-30.md](./active/ledger-convenience-trim-plan-2026-11-30.md)
  - **매출 장부 편의 기능 · 덜어낼 것 기획(결정 대기).** 지금 화면 실측(1440 · 1920, 가명 데이터), 같은 것이 여러 곳에 있는 목록(대기 건수 4곳 · 확인/반영 3곳 · 체크/확인 · 적용/반영 이름 섞임), 시트 · 그리드 도구 조사 대조표, 덜어낼 것 T-1~T-11(하단 띠 겹침 · 접힘 정리 · 잠금 뒤 동기화 · 주차 검수 표 · 시트 쓰기 코드 은퇴), 편의 K-1~K-9(`/` 검색 · Ctrl+Z · 고른 칸 합계 · 칸 메모 · 칸 이력), 결정 D1~D8
- [active/ledger-daily-workflow-review-2026-12-03.md](./active/ledger-daily-workflow-review-2026-12-03.md)
  - **매출 장부 일상 업무 점검 · 디벨롭 시안(결정 대기).** 운영 DB 읽기 전용 사용 실측(장부 초안 3건 · 반영 0 · 12/1 잠금 뒤 입력 0), 조례 · 매니저별 주/월 · 모아보기 필터 · 입력 · 콕핏 · 보드 판단, 줄마다 A/B/C 시안 18장(Design 캔버스) · 추천, 결정 D1~D5
- [active/ledger-my-accounts-default-plan-2026-12-03.md](./active/ledger-my-accounts-default-plan-2026-12-03.md)
  - **매출 장부 첫 화면 = 매니저별 내 고객사 × 월 · 필터 · 로직 점검(결정 대기).** 지금 기본값, 시안 D1~D5, 기본 전환 전 고칠 로직(새 고객 행 담당 빈칸 · 월 칸 입력이 주차를 지움 · 여러 건 칸 입력 · 0행 안내 · 필터가 보기마다 다름), 곧/나중 항목, 결정 D1~D5
- [active/rev-sheet-sync-alerts-plan-2026-12-04.md](./active/rev-sheet-sync-alerts-plan-2026-12-04.md)
  - **매출시트 동기화 주기 · 시트 ↔ 앱 연계 · 알림과 알림 탭 기획(결정 대기).** 읽기 전용 실측(고정 스위치는 12/1 오후부터 켜짐 · 장부 항목 0 · v2 시트 `2. 매출`에서 수정 계속 · 12/4 탭 이름 변경으로 DSH 동기화 실패), 현재 읽기/쓰기/실패 신호 지도, 원본 S1~S3 · 주기 Q1~Q4(Vercel 40항목 · Sheets 한도 · 캐시 만료) · 연계 L1~L4, 알림 조건 A-01~A-10 · 심각도 · 지문 묶음 · 저절로 해결, `ops_alerts` 마이그레이션 초안(미적용), `/admin/alerts` 화면과 벨 · 사이드바 관계, 시안 A~D(Design 캔버스, D = 매출 장부 하위 알림 탭: 안 맞는 것 · 수정 기록), P0~P2, 결정 S-D1~S-D10, 예상 피드백 F-1~F-8
- [active/revenue-sheet-two-way-sync-plan-2026-12-04.md](./active/revenue-sheet-two-way-sync-plan-2026-12-04.md)
  - **매출 장부 ↔ 매출시트 양방향 싱크 · 입력 기획(결정 대기).** 사용자 결정(양방향 최우선 · `✓`는 홈페이지에서 안 다룸 · 최종은 홈페이지 장부), 설계 "값은 시트 칸 하나, 장부는 그 칸을 바로 고치는 화면", 막힌 곳 G-1~G-12(file:line), P0 시트 → 앱 복구 · P1 앱 → 시트 바로 쓰기 · P2 새 행 · 속성 · P3 홈페이지 전환, 위험 W-1~W-11, 비용, R 항목, 결정 T-D1~T-D7
- [active/revenue-single-input-dev-plan-2026-12-04.md](./active/revenue-single-input-dev-plan-2026-12-04.md)
  - **(대체됨 — 위 양방향 기획) 매출 입력을 한 곳으로 — 개발 기획과 조정.** 시트 v2 가이드가 이미 "입력은 `2. 매출` 하나"로 운영 → A안(시트 입력 · 앱 확인) 추천. v2 규칙과 앱 차이 V-1~V-12(✓ = 입금 + CRM 처리 = 확정, 끝난 달 금액 전체 실적, 월~일 주차, 탭 이름), A-0~A-5 개발 목록(gid 탭 찾기 → 고정 해제 → 장부 입력 닫기 → v2 규칙 → 코드 정리 → 확인 화면, file:line), R-01~R-31 운명(대부분 사라짐), B안 비교, 비용, 되돌릴 결정 · 문서 · 시트 관리자 합의, 결정 U-D1~U-D8
- [active/revenue-sync-status-2026-12-04.md](./active/revenue-sync-status-2026-12-04.md)
  - **매출 장부 · 매출시트 · NEO CRM 동기화 현황(사실 확인, 12/4 12:30 기준).** 흐름 지도 ①~⑨(시트 → 미러 · 고정 스위치 · NEO → DB · 장부 → 시트 · Compass 브리지, file:line), 운영 읽기 전용 결과(고정 12/1 오후 켜짐 · DSH 탭 이름 변경으로 실패 · 장부 항목 0 · 시트 수정 계속 · NEO 크론 6월부터 전부 skipped, 손 실행 11/23이 마지막 · Compass 매출 11/13 멈춤), 문제 P-1~P-9, R 항목 운영 발생 여부, 확인 못 한 것, 다음 할 일
- [active/ledger-prelock-debug-2026-11-25.md](./active/ledger-prelock-debug-2026-11-25.md)
  - **매출 장부 12월 1일 시트 고정 전 미리 디버깅 — 구현 3단계 커밋됨, 검토 확인 31건(막는 것 4) 미수정 · 배포 보류.** 찾은 문제 48건 상태표, 채택한 결정(매출 하나 = 시트 + 장부, 환불 포함, 고정 스위치 `BRANCH_REV_SHEET_LOCKED_AT`, 확도 읽을 때 판정, KST 날짜, DSH 실적 장부 계산), 검토 결과 R-01~R-31, 검증 못 한 23건, 남은 일 순서
- [active/admin-usage-triage-2026-09-25.md](./active/admin-usage-triage-2026-09-25.md)
  - **어드민 사용 실측·탭 정리.** 운영 DB 읽기 전용 집계로 본 화면별 사람 사용 흔적(Home 어드민 쓰기 ≈0, 매니저 업무는 Compass), 멈춘 원천(NEO env 누락·시트 권한), 기본 숨김·매니저별 숨기기, 심폐소생 Top 5, 결정 대기 D1~D8
- [active/crm-tab-develop-plan-2026-09-12.md](./active/crm-tab-develop-plan-2026-09-12.md)
  - **CRM 탭 실행 로드맵.** 5작업면·돈흐름·데이터층의 현황 진단, 정책-코드 불일치 총괄, 개선 후보 ID(H/C/R/D)와 4 Wave 실행 순서, 사용자 결정 항목, 문서 정리 제안
- [active/crm-inquiry-notable-plan-2026-11-05.md](./active/crm-inquiry-notable-plan-2026-11-05.md)
  - **CRM 문의·특이사항 바로 보기 — B(리드 수신함) 선택, 종류 라벨 확정판.** 홈페이지 문의·빠른 리드가 안 보이고 특이사항이 먼저 오지 않으며 타고 들어가는 게 많은 이유(코드 근거), 공통 바닥 F1~F6(특이사항 규칙 하나·재문의 내용 연결 등), 시안 A 현황 띠 · B 리드 수신함 2단 · C 시트형 표 · D 전역 패널 비교, B 확정판의 리드 종류 라벨 체계(문의·데모·쇼룸·도입·광고 리드폼·행사 신청·리드마그넷·구독 × 채널, §10), 결정 D1~D10. 목업 [mockups/crm-inquiry-notable-2026-11-05.html](./active/mockups/crm-inquiry-notable-2026-11-05.html)
- [active/crm-customer-events-manual-note-format-2026-11-26.md](./active/crm-customer-events-manual-note-format-2026-11-26.md)
  - **CRM 활동 기록 수기 적재 형식(고객 이력).** 전달본 정리 건을 `crm_customer_events` 수기 기록 행(`neo_account`·`manual_note`·태그 billing/quote/as/api/cs-case·`source_id`=영문 파일 이름)으로 넣는 형식, 마이그레이션에서 확인한 제약(수기 기록은 유니크 색인 없음), 다시 돌려도 안전한 적재·되돌리기 SQL 틀, 갈매봇 "고객 이력" 갈래가 읽는 방식. 적재는 사람이 한다
- [active/internal-crm-backend-operating-plan-2026-06-26.md](./active/internal-crm-backend-operating-plan-2026-06-26.md)
  - 자체 CRM 백엔드/운영 기준. 시트·OCRM·HQ CRM은 참고/동기화 원천으로 두고, Admin CRM의 고객 스파인·회의록·녹음·다음 액션 구조를 정의
- [active/internal-cs-ai-bridge.md](./active/internal-cs-ai-bridge.md)
  - 내부 CS 캡처·사진 분석, 담당자 검토, 서명된 AI/MCP 수신·송신 계약과 운영 경계
- [active/internal-cs-content-arrangement-2026-07-15.md](./active/internal-cs-content-arrangement-2026-07-15.md)
  - 기존 정본과 전달 자료의 중복·충돌을 정리한 내부 CS 지식 등급, 소통 템플릿, 태그·자산 적용 기준
- [active/cs-error-cases-index-2026-10-02.md](./active/cs-error-cases-index-2026-10-02.md)
  - **기술지원 오류 케이스 인덱스.** 2026-06 ~ 2026-09 발생 장애·오류 76건의 증상·원인·HQ 담당자·조치·진단 패턴 목록
- [active/cs-error-cases-workflow-rules-2026-10-02.md](./active/cs-error-cases-workflow-rules-2026-10-02.md)
  - **기술지원 업무 규칙과 확인 흐름.** 사실과 추정 분리 원칙, 고객 안내문 작성 규칙, HQ 에스컬레이션 템플릿, 5대 증상별(네트워크·녹화·카메라·HW·계정) 확인 흐름
- [active/cs-error-cases-supplementary-records-2026-10-02.md](./active/cs-error-cases-supplementary-records-2026-10-02.md)
  - 케이스 문서가 따로 없던 현장·고객 건(S-01~S-40) 및 내부 테스트 건(T-01~T-05) 상세 기록
- [active/cs-troubleshooting/README.md](./active/cs-troubleshooting/README.md)
  - **기술지원 트러블슈팅 지식(내부 전용).** 증상별 플레이북 12편, HQ 보고 템플릿, 조회표, 비식별 케이스 표. 내부 CS 코파일럿 적재용이며 공개 문서로 쓰지 않는다. 상태는 2026-09-29 기준 스냅샷
- [active/admin-3-revenue-sheet-workspace-plan-2026-06-29.md](./active/admin-3-revenue-sheet-workspace-plan-2026-06-29.md)
  - REV/매출 시트를 Admin CRM 안의 별도 매출시트 탭으로 승격하고, 이후 자체 매출 원장으로 옮기는 실행안

## 2. Product

- [active/prd.md](./active/prd.md)
  - 홈페이지, CTA, 리드 수집, 콘텐츠 운영 기준
- [active/partner-portal-redistribution-plan-2026-06-26.md](./active/partner-portal-redistribution-plan-2026-06-26.md)
  - 파트너 포털 기능 재배치, 견적 문서 라이프사이클, Admin Hardware 편입 기준
- [active/admin-ai-widget-remote-order-plan-2026-09-28.md](./active/admin-ai-widget-remote-order-plan-2026-09-28.md)
  - **갈매봇(어드민 전역 AI 위젯)·AI 올인원 탭·원격 오더 기획.** 오더 등급(R0~R4), 오더 카드 사양, 안전 설계, 프론트 구현 현황과 서버 연결 지점
- [active/admin-ai-structure-worklist-2026-09-29.md](./active/admin-ai-structure-worklist-2026-09-29.md)
  - **갈매봇 실행 로드맵.** 서버 구조(조율기·오더 레지스트리·확인 API), 조회·쓰기 후보 함수와 되돌리기 가능 여부, 단계별 작업 id(S0~S5, F)와 완료 기준
- [active/home-mcp-operations.md](./active/home-mcp-operations.md)
  - **홈페이지 MCP(`/api/mcp`) 운영.** 토큰 두 형식(옛 `이름:토큰`·넓힌 scope/만료), 범위 뜻, 옮기는 절차, 쓰기 안전장치(묶음 1개·분당 상한·idempotency_key)와 인스턴스 메모리 한계, 연락처 가림·감사, 공용 도구 레지스트리
- [active/internal-crm-backend-operating-plan-2026-06-26.md](./active/internal-crm-backend-operating-plan-2026-06-26.md)
  - 내부 동료가 매일 쓰는 자체 CRM의 기록 입력, 회의록/녹음 모으기, 고객 360, 다음 액션 운영 기준
- [active/admin-3-revenue-sheet-workspace-plan-2026-06-29.md](./active/admin-3-revenue-sheet-workspace-plan-2026-06-29.md)
  - 매출시트 별도 탭, REV 동기화본 운영화, 매칭 커버리지, app-owned revenue ledger 전환 기준
- [active/quote-lifecycle-execution-plan.md](./active/quote-lifecycle-execution-plan.md)
  - 견적 문서 라이프사이클 실행 기준
- [active/quote-feature-agent-audit-2026-06-26.md](./active/quote-feature-agent-audit-2026-06-26.md)
  - 견적 작성/저장/발송/기록/응답/열람 기능축별 결손과 구현 우선순위
- [active/software-checkout-revamp-plan.md](./active/software-checkout-revamp-plan.md)
  - /checkout 구독형/충전형 재정렬 실행안
- [active/contact-showroom-checkout-develop-round2-2026-09-20.md](./active/contact-showroom-checkout-develop-round2-2026-09-20.md)
  - **같은 세 화면의 2차 기획(최신).** 1차가 만든 것을 실측해 쇼룸 진입 경로 부재, 접수 확정 어드민 화면 부재, 퍼널 뒤쪽 리드의 source·귀속·계측 결손을 닫는다. 쇼룸 캘린더 UI/UX 사양과 구매 신청 금액 일관성 사양 포함
- [active/public-site-audit-motion-plan-2026-10-26.md](./active/public-site-audit-motion-plan-2026-10-26.md)
  - **공개 사이트 전수 점검 + 모션·디자인 디벨롭 기획.** 홈·셸·제품·콘텐츠·전환·랜딩·쿠키 동의의 P0~P2(운영 재현 표기), 운영자 결정 D1~D8, 모션 토큰·Act별 안무·Phase 0~3, 실행 웨이브 W0~W4
- [active/public-site-design-language-2026-10-26.md](./active/public-site-design-language-2026-10-26.md)
  - **공개 사이트 디자인 언어 「편집 지면 · OS판」(V1~V9·V10~V18 A 확정, P0·P1 커밋).** 폰트·색·표면·카드 모션·아이콘·이미지·컨트롤·레이아웃의 방향과 운영자 결정 V1~V9, 정본 규칙 C01~C28·X01~X16, 구현 단계 P0~P5와 되돌림 기준. 상세 스펙 7종은 같은 이름 폴더
- [active/public-site-premium-elevation-2026-10-28.md](./active/public-site-premium-elevation-2026-10-28.md)
  - **디자인 언어 위의 고급화 기획(V10~V18 A 확정 2026-10-28).** 홈 11지면 목차·왼쪽 레일 조판·그린과 반경의 배급·종이와 먹 값·도판 출처 장부·잉크 한 획 모션, 규칙 개정안과 P2~P5 편입, 디자인과 별개인 정직성·개인정보 핫픽스(H)
- [active/seo-aeo-improvement-worklist-2026-10-28.md](./active/seo-aeo-improvement-worklist-2026-10-28.md)
  - **SEO·AEO 개선 워크리스트.** 외부 예비 진단(2026-10-27)을 코드와 대조해 수치·Zoom 비교·요금 조건·홈 메타·허브 링크·답변형 FAQ·canonical/lastmod·GA4 계측을 항목별로 "반영 / 코드 가능 / 사람 확인 / 콘솔"로 분류. 결정 대기 D1~D13, 운영자 콘솔 체크리스트, 90일 실행 순서
- [active/seo-analytics-console-runbook-2026-10-28.md](./active/seo-analytics-console-runbook-2026-10-28.md)
  - **검색·분석 콘솔 실행 런북.** GSC 도메인 속성·네이버 서치어드바이저·GA4(향상된 측정 OFF·데이터 수정·맞춤 측정기준·주요 이벤트·MP 중복 결정)·GTM 점검·Google Ads·Vercel 환경변수를 순서·값·검증 시나리오와 함께 정리
- [active/meta-crm-stage-signal-2026-11-04.md](./active/meta-crm-stage-signal-2026-11-04.md)
  - **메타 리드 영업 단계 → Meta 전환 리드 신호(기본 꺼짐).** 보내는 단계·시각·멱등 규칙, Meta 스펙 요약, dryRun 결과, 법무·이벤트 관리자 확인 항목과 켜는 순서
- [active/integration-followups-2026-10-28.md](./active/integration-followups-2026-10-28.md)
  - **2026-10-28 통합 병합 기록.** main + 열린 PR 7건(#34·#38~#42·#44) + 10-28 핫픽스를 한 브랜치로 합치며 내린 결정(정본 선택·순서·모듈 통합), 운영 적용 대기 마이그레이션 4건, 병합 중 드러난 후속 과제 F1~F10. §7 에 10-30 상태(PR #45 로 main 병합 완료, 운영 배포·마이그레이션·Vercel env 대기, 사람이 할 배포 절차)
- [active/docs-center-db-design.md](./active/docs-center-db-design.md)
  - 공개 가이드/매뉴얼/도움말/문제 해결/업데이트 문서센터와 챗봇 지식 베이스 설계
- [active/docs-center-content-guidelines.md](./active/docs-center-content-guidelines.md)
  - 문서센터 콘텐츠 작성 순서, 공개/보류 기준, 운영 가이드 우선순위
- [active/classin-korea-positioning-guidelines.md](./active/classin-korea-positioning-guidelines.md)
  - 홈페이지, 블로그, 가이드, 자료실, 챗봇, 상담 CTA에 적용하는 Classin 한국 시장 포지셔닝 기준
- [active/classin-pre-adoption-question-matrix-2026-06-18.md](./active/classin-pre-adoption-question-matrix-2026-06-18.md)
  - 실제 도입 전 질문 리스트를 상담 대응과 자료실 콘텐츠로 전환하는 기준
- [active/classin-board-s-series-safe-manual-guidelines.md](./active/classin-board-s-series-safe-manual-guidelines.md)
  - 하드웨어 안전 안내와 기본 매뉴얼 답변의 한국어 기준
- [active/chatbot-knowledgebase-faq-analytics-plan.md](./active/chatbot-knowledgebase-faq-analytics-plan.md)
  - 문서/정보 탭을 챗봇 답변 원천으로 쓰고 질문 통계를 FAQ 개선으로 되돌리는 설계

## 3. Architecture

- [active/site-admin-separation-plan-2026-08-28.md](./active/site-admin-separation-plan-2026-08-28.md)
  - 홈페이지와 Admin의 레이아웃·앱·배포 경계, 공용 패키지, Cron·Webhook 이전 순서
- [adr/ADR-009-site-admin-deployment-boundary.md](./adr/ADR-009-site-admin-deployment-boundary.md)
  - 한 저장소·한 Supabase 정본을 유지하고 Site/Admin 실행·배포 경계를 단계적으로 분리하는 결정
- [active/supabase-shared-db-consolidation-analysis-2026-09-02.md](./active/supabase-shared-db-consolidation-analysis-2026-09-02.md)
  - Compass 마케팅 앱과 공유하는 Supabase DB의 동기화·스키마·거버넌스 감사, 도메인별 통폐합 판정과 4단계 로드맵
- [active/compass-integration-2026-09-14.md](./active/compass-integration-2026-09-14.md)
  - **Compass ↔ 어드민 리드·CRM 연동 2차.** 전화 키 함수·링크/연락/역브리지 뷰 마이그레이션 적용 순서(Compass 배포 → 서울 적용 → 20260902 재실행), NEO lead 생성 닫기, 연락 상태 동기화 정렬 메모
- [active/compass-home-lead-push-2026-11-04.md](./active/compass-home-lead-push-2026-11-04.md)
  - **홈페이지 폼 리드 → Compass 밀어 넣기.** 저장 직후 `POST /api/webhook/home-lead`(전용 토큰·HTTPS), 보내는 소스·본문·멱등 키·실패 처리, Compass 쪽 규칙(인바운드 「홈페이지」·알림톡은 어드민 몫)과 켜는 순서
- [active/showroom-compass-confirm-2026-11-06.md](./active/showroom-compass-confirm-2026-11-06.md)
  - **쇼룸 방문: 신청 → Compass 컨펌·담당 지정 → 확정 → 확정 문자.** Compass 「쇼룸 데모」 회차를 확정 신호로 읽는 5분 크론, 판정 규칙(링크만·미래 회차·한 회차 한 예약), 확정 문자 선점, 켜는 순서(마이그레이션 → dry-run → `SHOWROOM_CONFIRM_ENABLED`)
- [active/compass-kr-team-sync.md](./active/compass-kr-team-sync.md)
  - KR Team의 Compass 월별 과정지표·현재 팀 명부·매출 조정 읽기 계약, 전용 토큰 설정과 검증·배포 순서
- [active/kr-data-source-contract.md](./active/kr-data-source-contract.md)
  - **NEO·Compass·Admin 데이터 연결 기준.** 현재 BD/MKT 조직과 CSM 이력, 본사 실적·장부·활동·평가의 원본 경계, 노션 개정 목표의 대조·반영 절차, 기존 스킬·보류 설계의 적용 범위
- [active/admin-performance-plan-2026-09-02.md](./active/admin-performance-plan-2026-09-02.md)
  - Admin 속도 가설 판정(인증 왕복·팬아웃·메모이제이션·플랜), 적용한 조치와 측정 방법, 운영 확인 목록
- [active/admin-performance-round2-2026-09-04.md](./active/admin-performance-round2-2026-09-04.md)
  - Admin 속도 2라운드: 탭 전환 RSC 왕복 제거(라우터 캐시·hover 전체 프리페치·시드 신선도)와 콜드 인스턴스 모듈 메모의 Data Cache 승격, 전후 실측
- [active/admin-performance-round3-2026-09-10.md](./active/admin-performance-round3-2026-09-10.md)
  - Admin 속도 3라운드 계획: 현재 캐시 5층 구조와 외부 원천별 자체 DB 미러 준수 여부, DB 스냅샷 RPC의 stale-first 전환, 미승격 조회 엔드포인트·캐시 태그 무효화 공백 정리
- [active/compass-admin-feature-exchange-2026-09-02.md](./active/compass-admin-feature-exchange-2026-09-02.md)
  - Compass와 Admin 사이 알고리즘·편의 기능 교차 적용 판정, 기능·엔지니어링 소유권 분할과 끊을 중복, PR 단위 실행 순서
- [active/architecture-schema-erd.md](./active/architecture-schema-erd.md)
  - 엔티티와 스키마 관점의 입구
- [active/internal-crm-backend-operating-plan-2026-06-26.md](./active/internal-crm-backend-operating-plan-2026-06-26.md)
  - `crm_customer_events`, private recording storage, future `crm_tasks`/attachments/transcripts, 외부 CRM write request 경계 기준
- [active/docs-center-db-design.md](./active/docs-center-db-design.md)
  - 문서센터 DB, RLS, SEO 노출 정책, AI 청크 파이프라인
- [active/admin-settings-webhook-toggles-and-schedule-2026-09-07.md](./active/admin-settings-webhook-toggles-and-schedule-2026-09-07.md)
  - 웹훅 활성 스위치·일일 보고 발송 시간·DB 적용 순서와 발송 없는 검증 기준
- [active/notification-architecture-plan.md](./active/notification-architecture-plan.md)
  - 알림 아키텍처 계획
- [active/chatbot-knowledgebase-faq-analytics-plan.md](./active/chatbot-knowledgebase-faq-analytics-plan.md)
  - 챗봇 지식베이스, 질문 이벤트, FAQ 통계 스키마와 API 설계
- [adr/README.md](./adr/README.md)
  - ADR 작성 규칙과 초기 백로그
- [adr/ADR-010-operational-failure-containment.md](./adr/ADR-010-operational-failure-containment.md)
  - **Cron 인증·복구 실행·Webhook·외부 의존성의 폭주와 유실 방지 결정.**
- [adr/ADR-011-rev-sheet-writeback-from-ledger.md](./adr/ADR-011-rev-sheet-writeback-from-ledger.md)
  - **매출 장부 반영 때 '2. REV' 주차 칸에도 쓰는 결정.** 쓰는 칸·색, 지난 주차 거절, 시트 우선 충돌 판정, 행 ID, Production 전용 스위치, 예전 "역방향 쓰기 비권장" 대체 범위

## 4. Domains

- [hardware-ops/README.md](./hardware-ops/README.md)
  - 하드웨어 운영 문서 모음

## 5. Runbooks And Incidents

- [active/supabase-korea-migration-status.md](./active/supabase-korea-migration-status.md)
  - 2026-09-14 한국 리전 이관 결과, 현재 운영 프로젝트, 원본 쓰기 차단 및 후속 배포 주의점.
- [active/rev-sheet-writeback-runbook.md](./active/rev-sheet-writeback-runbook.md)
  - **REV 시트 쓰기 런북.** 장부 반영 → '2. REV' 쓰기의 켜기·끄기 순서, 행 ID 스크립트(`npm run rev:row-ids`) 미리보기·적용, 결과 코드 대응, 감사 조회 SQL
- [active/db-migration-runbook.md](./active/db-migration-runbook.md)
  - **DB 마이그레이션 적용 런북.** 수동 적용 절차, `check:db` 스키마 계약, 서울 프로젝트 기준 미적용 목록(배포 전 필수 표시), 적용 보류 중인 마이그레이션
- [active/integration-followups-2026-09-21.md](./active/integration-followups-2026-09-21.md)
  - **2026-09-21 통합 시점 과제 목록.** 갈라져 있던 작업 줄기를 한 줄기로 합치며 정리한 우선순위(P0 배포 전 필수 → P1 배포 직후 → P2 결정 대기 → P3 백로그)와 합치며 내린 판단 기록
- [active/operational-failure-handling-guidelines.md](./active/operational-failure-handling-guidelines.md)
  - **운영 장애·Cron·Webhook 현재 지침.** 미응답 Webhook 폐기 상태, Cron 인증·백로그 상한,
    비밀값, Supabase·외부 API·캐시·배포 장애의 공통 대응 기준.
- [active/supabase-operational-recovery-hardening-plan-2026-09-01.md](./active/supabase-operational-recovery-hardening-plan-2026-09-01.md)
  - **Supabase 운영 복구·하드닝 현재 실행 계획.** 2026-09-01 Admin 접속 장애의 인과관계, 즉시 복구, 실패 의미·캐시·권한·토큰 키·CRM 성능 개선의 독립 배포 순서와 종료 조건.
- [active/cs-ops-standard-runbook-2026-08.md](./active/cs-ops-standard-runbook-2026-08.md)
  - CS 운영 데스크, 문서 보강 큐, 회귀 검수와 채널톡 실제 원인 검토 절차
- 2026-10-28 보관 이동(역사 기록, 현재 기준으로 쓰지 않는다)
  - 파트너 포털(`/partner` UI 제거됨): [master-spec](./archive/partner-portal-master-spec.md), [implementation-roadmap](./archive/partner-portal-implementation-roadmap.md), [front-back-contract](./archive/partner-portal-front-back-contract.md), [document-hub-guidelines](./archive/partner-portal-document-hub-guidelines.md), [document-hub-wireframes](./archive/partner-portal-document-hub-wireframes.md). 기능 재배치 판단은 [재분배 기획](./active/partner-portal-redistribution-plan-2026-06-26.md)이 남아 있다.
  - [마케팅 이메일 시스템 구현 스냅샷](./archive/MARKETING_EMAIL_SYSTEM.md)
  - [컨택·쇼룸·구매 1차 기획(2026-08-29)](./archive/contact-showroom-store-develop-plan-2026-08-29.md) — 현재 기준은 [2차 기획](./active/contact-showroom-checkout-develop-round2-2026-09-20.md)
- [archive/repository-status-2026-06-08.md](./archive/repository-status-2026-06-08.md)
  - 2026-06-08 시점의 저장소 상태 스냅샷. 현재 상태 판단에는 사용하지 않는다.
- [archive/repository-audit-2026-04-15.md](./archive/repository-audit-2026-04-15.md)
  - 2026-04-15 시점의 역사적 감사 스냅샷. 파일 위치와 무관하게 현재 상태 판단이나 선행 지침으로 사용하지 않는다.
- [archive/error-fix-notes.md](./archive/error-fix-notes.md)
  - 과거 에러/불안 요소 메모
  - 현재 상태 단정에 쓰지 말고, 히스토리 참고용으로만 사용
- [archive/error_handle.md](./archive/error_handle.md)
  - 관리자 로그인/배포 설정 관련 과거 장애 메모
  - 현재 운영 기준은 항상 실제 코드와 이 인덱스가 지정한 최신 정본으로 재검증

## 6. Operating Rules

- 한 제품 영역에는 `기준 문서`를 하나만 둔다.
- 구현 순서는 이니셔티브당 `로드맵 문서` 하나에 모은다.
- 사고/장애 문서는 `archive/`에 두되, 현재 상태처럼 읽히지 않도록 역사 기록으로 표시한다.
- 문서 링크는 항상 repo-relative 경로만 사용한다.
- 브랜치명, 로컬 절대경로, 실제 비밀번호 예시를 기준 문서에 남기지 않는다.
