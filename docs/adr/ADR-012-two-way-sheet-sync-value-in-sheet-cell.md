# ADR-012: 매출 장부 ↔ 시트 양방향 싱크 — 값은 시트 칸에만 있다

Status: proposed(초안 — 코드는 들어갔고, 켜기는 런북대로 사람이 한다)

Date: 2026-12-04

대체: [ADR-011](ADR-011-rev-sheet-writeback-from-ledger.md)의 결정 1(쓰는 때 = 반영 때만), 2(쓰는 것 — 새 행·속성·칸 비우기 제외,
확정 빨강 쓰기), 3(지난 주차 금액 금지), 7(권한 = 반영 가능한 사람 전원), 8(행 ID 열 위치 CG), 11의 대상 상수(탭 이름 `2. REV`).
ADR-011의 나머지(baseline 비교·감사 행·한 번만 보내기·되읽기 확인·행 이동 되돌리기·요청 허용 목록)는 그대로다.
기획: [양방향 싱크 기획](../active/revenue-sheet-two-way-sync-plan-2026-12-04.md) §0·§1·§8(T-D1~T-D5 — 추천안 채택).

## 1. Context

- 시트 탭 이름이 `2. REV` → `2. 매출`로 바뀌었다(gid 957802439 그대로). 12월부터 주차 칸마다 확정 체크 칸 `✓`가 붙는다(마지막 머리 CY).
- 같은 매출이 장부 항목과 시트 행에 따로 저장되면 숫자가 틀어진다. 양방향의 원인은 거의 이것 하나다.
- 사용자 결정: 확정(`✓`·빨강)은 시트에서만, 장부 입력은 저장 즉시 시트에, 매니저는 자기 행만, 이번 달 지난 주 금액 허용, 새 고객 행·속성 칸도 쓴다.

## 2. Decision

1. **값은 시트 칸에만 있다.** 장부에서 저장하면 서버가 시트 칸에 바로 쓰고(`POST /api/admin/branch/ledger-drafts/direct`), 되읽은 그 행을
   동기화와 같은 파서로 읽어 미러(`branch_rev_deals`) 한 행을 바로 바꾼다. 장부 초안·항목·감사 행은 "누가 무엇을 바꿨나" 기록이다.
2. **얹지 않는다.** 시트 쓰기 모드가 켜지면 서버 합계(`ledger-revenue.ts`·`ledger-overlay.ts valueLivesInSheet`)는 장부 항목·적용 초안을
   시트 값 위에 얹지 않는다. 예외는 시트에 쓰고 확인한 정정이 흡수 전(가진 행이 그 쓰기보다 오래됨)에 그 (행, 달)을 바꾸는 것뿐이다.
   바로 저장 표지(`metadata.saveMode: "direct"`)가 붙은 초안·항목은 모드와 상관없이 얹지 않는다.
3. **탭은 gid로 찾는다.** 이름은 쓰기 직전 라이브 시트에서 읽는다(`lib/branch/sheet-tabs.ts resolveBranchTab`). 쓰기 허용 목록은 gid 하나다
   (env gid 덮어쓰기·이름 후보 폴백은 쓰기에 쓰지 않는다). 읽기 범위는 `A1:DF1000`.
4. **`✓` 칸은 주차가 아니다.** 머리 해석이 건너뛰고 위치만 남긴다. 앱은 읽지도 쓰지도 않는다(허용 목록이 막는다).
5. **색은 파랑·검정만.** 값 있는 빨간 칸(확정)은 앱에서 잠근다(`confirmed_cell`). 확도로 '확정'을 고르면 `confirm_in_sheet`.
   빨강은 행 이동 되돌리기(남의 칸 원래 색 되쓰기)에서만 보낸다.
6. **지난 달 이전만 막는다.** 이번 달은 지난 주도 금액·색을 쓴다(`past_week` = 지난 달 이전). 주는 월~일, w1은 1일, w2..w5는 그 뒤 월요일.
7. **같은 달 옮기기·비우기.** 주차를 고른 월 칸은 그 주차로 옮기고 원래 칸을 비운다. 비우기 = 값 없음 + 검정, baseline이 같을 때만.
   바로 저장의 비우기(금액 0 + `metadata.clear`)와 속성 칸(`metadata.operation: "attribute-edit"`)은 감사 전용이다 — 장부 항목을 만들지 않고
   초안은 `cancelled` + `metadata.directResult`로 닫는다(금액 0은 DB CHECK상 checked·applied가 될 수 없다 — 마이그레이션 없음).
8. **새 고객 행은 시트에 끼운다.** 그 담당의 마지막 행 아래(없으면 마지막 고객 행 다음)에 `insertDimension` 한 줄, A~L 속성·주차 금액·Row ID를
   쓰고, 수식 칸(Status·Sum·월 합계)은 쓰지 않고 위 행에서 `PASTE_FORMULA`로 복사한다. Row ID는 초안 id에서 정해져 재시도가 두 번 끼우지 않는다.
9. **권한.** SUPER_ADMIN·ADMIN은 전체 행, 그 밖(BRANCH·EDITOR)은 시트 Manager 칸이 자기 이름인 행만(`not_own_row`, 바로 저장 403).
   계정 → 매니저 이름은 기존 매핑(`resolvePersonalBranchManager`)이다. 팀장 역할·능력은 아직 없다 — 팀장은 ADMIN 역할로 전체 행을 고친다.
10. **Row ID 열은 사람이 CZ에 만든다.** 스크립트는 gid로 탭을 찾고 빈 칸에만 ID를 채운다. 동기화 뒤(쓰기 모드 켜짐) 새로 낀 행의 빈 ID는
    `fillMissingRevRowIds`가 채운다(`assignMissingRevRowIds` 계획).
11. **같은 칸 다시 고치기.** 미러 행을 그 자리에서 바꾸므로 딜 id가 그대로다. 같은 (딜, 월)의 앞 정정이 시트에 쓴 것이면 새 정정을 적기 직전에
    앞 항목을 "시트 쓰기로 대체됨"으로 상쇄한다(장부 유일성 인덱스 유지). 시트에 안 쓴 정정이면 지금처럼 `active_correction`.

## 3. Consequences

- 장부 → 시트는 즉시, 시트 → 장부는 동기화 주기(화면은 받은 미러 행으로 바로 바뀐다). 이중 계상은 구조적으로 없다.
- **액티브 임포트 지연**: 서버 집계가 액티브 임포트(`branch_rev_lines`)를 읽는 동안에는 미러만 바뀐 행을 다음 동기화·재캡처 전까지 못 본다.
  시트에 쓴 정정의 흡수 전 대체(결정 2 예외)가 그 사이를 메운다. 바로 저장(saveMode)은 오버레이에서 빠지므로 서버 합계는 다음 동기화를 기다린다.
- 행 삽입은 아래 행 번호를 민다. 다른 탭 스크립트(`3. 수정필요`·`5. 수정이력`)가 행 번호에 기대는지 사본에서 한 번 확인한다(기획 W-9).
- 실측하지 못한 가정(사본 시험에서 확인): 월 합계 수식이 `✓` 칸까지 범위로 덮어도 규칙적이라고 본다(SUM은 체크박스를 건너뜀), 행 삽입 뒤
  행별 수식이 따라오지 않는다고 보고 복사한다, 드롭다운은 `ONE_OF_LIST`만 푼다.

## 4. Related

- [REV 시트 쓰기 런북](../active/rev-sheet-writeback-runbook.md) §0-1(v2)
- `lib/branch/sheet-writeback/` — config·layout·target·plan·new-row·attributes·row-id-fill(-service)·mirror-row·ownership·apply-service·sheets-client
- `app/api/admin/branch/ledger-drafts/direct/route.ts`
- `lib/repositories/branch-deals.ts` `updateBranchRevDealFromSheetRow`·`insertBranchRevDealFromSheetRow`
