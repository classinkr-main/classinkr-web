# Apps Script 원본

구글 시트에 붙여 쓰는 Apps Script 원본을 저장소에 남겨 둔다. **저장소에서 자동으로 배포되지 않는다** — 시트 편집기에 붙여 넣고 트리거를 거는 것은 사람(시트 소유자)이 한다.

## branch-sheet-push.gs — 매출시트 수정 알림(push)

매출시트(FY26-27 Sales Ledger - Korea v2)의 `2. 매출` 탭을 고치면 홈페이지 매출 장부(`/admin/branch/ledger`)에 1~2분 안에 반영되게 앱에 알린다. 양방향 싱크 기획 P2-4(`docs/active/revenue-sheet-two-way-sync-plan-2026-12-04.md`).

- 받는 쪽: `POST /api/webhook/branch-sheet-edit`(`app/api/webhook/branch-sheet-edit/route.ts`). 앱은 REV만 다시 읽는다. 서버도 60초 디바운스를 한다.
- 이 알림이 없어도 15분 크론(KST 09:00~22:45)과 장부 화면을 열 때의 새로고침이 시트 수정을 가져온다. push는 그 지연을 줄일 뿐이다.
- 시트 고정(`BRANCH_REV_SHEET_LOCKED_AT`) 중에는 앱이 `locked`로 답하고 REV를 읽지 않는다.

### 설치(시트 소유자가 한 번)

1. **앱 쪽 먼저(관리자)** — Vercel Production env에 `BRANCH_SHEET_PUSH_TOKEN`(임의의 긴 무작위 문자열, 32자 이상 권장)을 넣고 재배포한다. 없으면 웹훅이 503을 돌려준다. `GOOGLE_BRANCH_DASHBOARD_SHEET_ID`는 이미 있다(보낸 스프레드시트 id와 같아야 받는다).
2. 시트에서 **확장 프로그램 → Apps Script**를 연다. 이미 있는 프로젝트(수정이력 등)에 새 파일 `branch-sheet-push.gs`를 만들어 이 파일 내용을 그대로 붙여 넣는다. 전역 이름은 `BranchSheetPush`와 `branchSheetPush_*`만 써서 다른 스크립트와 부딪히지 않는다. 단순 트리거 이름(`onEdit`·`onChange`)은 쓰지 않는다.
3. **프로젝트 설정 → 스크립트 속성**에 넣는다(토큰은 코드 · 시트 칸에 쓰지 않는다):
   - `PUSH_URL` = `https://<운영 도메인>/api/webhook/branch-sheet-edit`
   - `PUSH_TOKEN` = 1단계의 `BRANCH_SHEET_PUSH_TOKEN`과 같은 값
   - `REV_SHEET_GID`(선택) = `2. 매출` 탭 gid. 기본 `957802439`. 시트를 복사해 gid가 바뀌었을 때만.
4. 편집기에서 `branchSheetPush_installTriggers`를 한 번 실행하고 권한(외부 요청 · 트리거 · 시트 읽기)을 허용한다. **설치형** 트리거 두 개가 생긴다.
   - `branchSheetPush_onEdit` — 설치형 onEdit. 칸 값 수정. 단순 트리거는 `UrlFetchApp`을 못 쓰므로 반드시 설치형이다.
   - `branchSheetPush_onChange` — 설치형 onChange. 행 삽입 · 삭제 같은 구조 변경.
   설치형 트리거는 설치한 계정 권한으로 돈다. 그 계정이 시트 편집 권한을 잃으면 멈춘다.
5. 확인: `2. 매출`의 아무 칸이나 고친 뒤 Apps Script **실행 기록**에 오류가 없는지, 1~2분 안에 장부 상태 줄의 마지막 동기화가 바뀌는지 본다. 다른 탭을 고치면 아무것도 보내지 않는다(서버도 `ignored`로 답한다).

### 동작

- `2. 매출`(gid) 수정만 보낸다. 다른 탭 수정은 스크립트에서 버린다.
- **짧은 클라이언트 디바운스(CacheService)**: 60초 안에 이미 보냈으면 지금은 보내지 않고, 75초 뒤 한 번 더 보내는 1회성 시간 트리거를 건다 — 연달아 고친 마지막 수정이 빠지지 않게. 서버가 `debounced`로 답해도(다른 동기화가 막 돌았음) 같은 방법으로 다시 보낸다. 연속 3번까지만, 그 뒤는 15분 크론이 채운다.
- 보내는 것: 스프레드시트 id · 탭 gid · 고친 범위(A1) · 시각. 편집자 이메일 · 칸 값은 보내지 않는다.
- 앱이 받은 뒤 실패하면(권한 끊김 · 탭을 못 찾음) 앱이 운영방 + 벨로 알린다(하루 한 번). 스크립트는 응답 코드만 실행 기록에 남긴다.

### 끄기 · 토큰 바꾸기

- 끄기: 편집기에서 `branchSheetPush_uninstallTriggers` 실행. 또는 Vercel env `BRANCH_SHEET_PUSH_TOKEN`을 지우면 앱이 503으로 거절한다.
- 토큰 바꾸기: Vercel env와 스크립트 속성 `PUSH_TOKEN`을 같은 값으로 함께 바꾼다(env는 재배포 뒤 적용). 그 사이 알림은 401로 버려지고 크론이 채운다.
