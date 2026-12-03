import type { SettingsUpdate } from "./settings-updates"

// 홈·어드민 변경은 배포에 포함된 코드의 동작을 기준으로 이 목록에 기록한다.
export const SITE_RELEASE_NOTES: readonly SettingsUpdate[] = [
  {
    id: "settings-20261203",
    area: "site",
    version: "",
    date: "2026-12-03",
    title: "매니저 설정과 고객 공유 주소 개선",
    changes: [
      { id: "manager-settings", type: "feat", text: "매니저 사이드바의 시스템 메뉴에서 설정과 업데이트 로그를 열 수 있습니다." },
      { id: "live-links", type: "improve", text: "공개 행사와 다운로드 자료의 주소가 게시 목록을 따라 갱신됩니다. 검색·분류 결과를 팀원에게 링크로 보낼 수 있습니다." },
      { id: "canonical-links", type: "improve", text: "다지점·관리형·온라인·유아·초등·OMO 페이지 주소를 고객 공유용 도메인으로 복사할 수 있습니다." },
    ],
  },
  {
    id: "operations-20261201",
    area: "site",
    version: "",
    date: "2026-12-01",
    title: "하드웨어 견적과 매출 장부 작업 개선",
    changes: [
      { id: "reseller-settlement", type: "fix", text: "하드웨어 견적을 다시 저장할 때 이미 만든 총판 정산이 덮이지 않게 했습니다." },
      { id: "ledger-confidence", type: "fix", text: "매출 장부의 주차 반영이 화면과 같은 영업일 기준으로 확도를 판정합니다." },
      { id: "customer-count", type: "improve", text: "Overview의 누적 고객 수에 매출 장부에 기록한 고객이 반영됩니다." },
    ],
  },
]
