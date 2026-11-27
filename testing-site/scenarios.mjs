// slug는 tests/<slug>/ 주소에 대응한다. 수정한 기능만 version을 올린다.
export const homeScenario = null

export const scenarios = [
  {
    slug: "quote",
    title: "견적 편집·삭제",
    category: "견적",
    description: "초안 편집과 저장, 삭제 취소, 삭제함 이동, 복구를 확인합니다.",
    screen: "/admin/quotes",
    version: "quote-v2",
    enabled: true,
  },
  {
    slug: "sales-summary",
    title: "매출 집계",
    category: "매출",
    description: "기간과 매출 구분을 선택하고, 목록과 합계가 함께 바뀌는지 확인합니다.",
    screen: "/admin/branch/ledger",
    version: "sales-summary-v1",
    enabled: true,
  },
  {
    slug: "settlement",
    title: "매출 정산",
    category: "매출",
    description: "정산 대기 건을 검토하고 완료 처리 후 남은 정산액을 확인합니다.",
    screen: "/admin/branch/ledger",
    version: "settlement-v1",
    enabled: true,
  },
  {
    slug: "showroom",
    title: "쇼룸 방문 시간 선택",
    category: "홈페이지",
    description: "방문 날짜와 가능한 시간을 고르고 확인 화면까지 진행합니다.",
    screen: "/showroom",
    version: "showroom-v1",
    enabled: true,
  },
  {
    slug: "requests",
    title: "요청 등록",
    category: "요청",
    description: "오류 로그와 스크린샷을 붙여 테스트 요청을 등록합니다.",
    screen: "/admin/requests",
    version: "requests-v1",
    enabled: true,
  },
]
