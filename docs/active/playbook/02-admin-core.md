# 파트 가이드 — 어드민 코어 (Admin Core)

> 담당 에이전트: `.claude/agents/admin-core.md`

## 1. 책임 범위

Admin Core는 `/admin`의 셸·로그인·공통 내비와 관리자 인증/권한, 공통 API 응답·클라이언트 규약을 소유한다. Overview/Ops/Settings/Users/Dev처럼 도메인 공통 운영 화면도 이 파트에 포함한다.

다음은 Admin Core의 독점 소유가 아니다.

- `app/api/admin/*`: 공통 가드 규약은 Admin Core, 각 라우트의 비즈니스 로직은 해당 도메인 소유
- `components/admin/*`: Sidebar·Command Palette 같은 셸은 Admin Core, CRM·콘텐츠·CS 등 화면 컴포넌트는 해당 도메인 소유
- `lib/repositories/*`: repository 패턴은 공통 규약을 따르되 구현은 데이터 의미를 가진 도메인 소유

## 2. 핵심 파일

- `app/admin/layout.tsx`, `app/admin/login/page.tsx`, `app/admin/page.tsx`
- `components/admin/AdminSidebar.tsx`, `AdminCommandPalette*.tsx`, `admin-nav.ts`, `admin-nav-access.ts`
- `lib/admin-auth.ts`, `lib/admin-capabilities.ts`, `lib/admin-env.ts`, `lib/admin-auth-errors.ts`, `lib/admin-auth-logout.ts`
- `lib/admin-client.ts`, `lib/admin-api-response.ts`
- `lib/supabase/admin.ts`
- `app/api/admin/auth/route.ts`, `app/api/admin/auth/logout/route.ts`
- `app/admin/{overview,ops,settings,users,dev}`와 직접 연결된 API/repository

## 3. 계정과 권한 정본

- 운영 계정의 정본은 Supabase Auth와 `admin_profiles`다. 활성 프로필(`status=ACTIVE`)의 role과 capabilities가 API 권한 판정의 근거다.
- `ADMIN_USERS`와 `ADMIN_PASSWORD`는 로컬 개발 또는 전환기 레거시 로그인 폴백이다. 운영 회원 목록이나 권한 원장으로 취급하지 않는다.
- 프로덕션 세션 서명은 `SESSION_SECRET`을 사용한다. `ADMIN_PASSWORD`의 세션 시크릿 폴백은 비프로덕션에만 허용한다.
- 개발 bypass는 `lib/admin-env.ts` 조건을 통과한 로컬 환경에만 허용하며 Vercel에서는 차단한다.

### 역할

- 정규 역할: `SUPER_ADMIN`, `ADMIN`, `BRANCH`
- 레거시 호환 역할: `EDITOR`, `VIEWER`, `PARTNER`

레거시 값은 기존 DB·세션과 전환기 API 목록을 깨지 않기 위해 정규화한다. 신규 정책은 정규 역할과 capability를 기준으로 설계한다.

### 내비 배치와 보안 경계

사이드바의 기본값은 2026-11-20부터 전체 / 간소 둘이다. 판정은 `admin-nav-access.ts`의 `hasFullAdminNav` 하나다 — `SUPER_ADMIN` 역할이거나 `nav_preset`이 `super`인 지정 계정이면 전체, 그 밖은 간소다. 사이드바·모바일 메뉴·⌘K(전역·CRM 팔레트)·화면 안 탭이 이 함수만 쓰고, 역할이나 프리셋을 직접 비교하지 않는다.

- 전체 사이드바: `DEFAULT_PRIMARY_HREFS`가 상시 탭을 정하고 `DEFAULT_HIDDEN_HREFS`가 기본 숨김, 나머지는 범주별 접힘 묶음이다(순서·범주는 `ADMIN_NAV` 선언, 개수는 상수 위 주석이 정본).
- 간소 사이드바: `SIMPLE_NAV_PRIMARY_HREFS`가 상시 탭을 정한다. 요청은 접수 권한이 있는 계정의 접힘 메뉴에, 설정은 `ADMIN`의 시스템 메뉴에 표시한다.
- 설정의 업데이트 로그는 `lib/admin/settings-release-notes.ts`의 홈·어드민 변경과 게시된 제품 패치노트를 함께 읽는다. 랜딩페이지 주소는 캠페인 라우트와 `lib/landing-pages.ts`를 공유하고, 공개 행사와 다운로드 자료는 각각의 게시 목록을 조회한다. 팀 링크는 설정 화면의 검색·분류 또는 특정 업데이트를 열고, 고객 공유용 주소는 공개 사이트의 정식 URL을 쓴다.
- `nav_overrides`는 그 위에서 사람별로 자리와 숨김을 바꾼다(CRM 하위 탭은 `crm:<href>` 키). 개인 예외는 간소 기본값도 이긴다.
- `nav_preset`은 `super` 한 값만 뜻이 있다(전체 사이드바 지정). 지정 계정의 역할을 `SUPER_ADMIN`으로 올리지 않는다 — 역할은 API 권한이다. 설정 › 회원의 사이드바 배치에서 `SUPER_ADMIN`이 켜고 끈다.

숨김은 접근 통제가 아니다. 메뉴와 눈에 보이는 목록(사이드바·모바일 메뉴/하단 바로가기·접힘·"숨긴 탭 N"·⌘K 명령 목록)에서만 적용되고, 주소로 들어가면 모든 화면이 열린다. `getAccessibleAdminNavItems`는 간소 계정에서도 항상 전체를 돌려준다(active 판정·모바일 헤더 라벨이 의존) — ⌘K 목록은 팔레트가 `getPaletteAdminNavItems`로 따로 거른다. "차단(deny)" 배치를 되살리지 않는다.

착지 화면은 숨김 판정과 같은 파일에서 정한다. 로그인과 `/admin`은 `resolveAdminLandingHref`만 부르고(전체 → Overview, 간소 → 매출 장부), 그 계정의 착지 화면은 숨길 수 없다(`isNavHideable`). 착지 경로를 다른 파일에 글자로 적지 않는다 — 2026-09-10에 로그인 착지와 차단 목록이 따로 움직여 "로그인 직후 막힌 화면"이 났다.

어떤 배치도 API 접근권한을 부여하지 않는다 — API는 반드시 role/capability를 독립적으로 검증해야 한다.

## 4. 공통 구현 규약

- 모든 `app/api/admin/*` 라우트는 로그인 진입점처럼 명시적으로 예외인 경우를 제외하고 `verifyAdmin()` 또는 `requireVerifiedAdminContext()`를 호출한다.
- 역할만으로 부족한 위험 동작은 `requireAdminCapability()` 또는 동등한 capability 검사로 보호한다.
- 어드민 데이터 접근은 `createSupabaseAdminClient()`를 사용한다. 쿠키 기반 `createSupabaseServerClient()`를 어드민 API에 사용하면 RLS에 의해 빈 결과가 반환될 수 있다.
- route는 인증·입력 검증·응답 조립에 집중하고, 데이터 매핑과 쿼리는 해당 도메인의 repository에 둔다.
- 성공 응답은 `NextResponse.json()` 또는 `adminCachedJson()`, 오류는 `{ error, code? }`와 적절한 4xx/5xx 상태를 사용한다.
- 클라이언트는 `adminFetch`/`adminFetchJsonCached`의 Bearer·401 처리·캐시 무효화 규약을 재사용한다.
- 스키마 계약 변경에는 idempotent migration을 동반한다.

## 5. UI 규칙

색상, 보더, 상태색, 역할/팀 시각화와 어드민 예외는 `DESIGN.md`를 그대로 따른다. 이 문서에서 일부 팔레트를 별도 재정의하지 않는다. 내비 구조 정본은 `components/admin/admin-nav.ts`, 배치 정본은 `components/admin/admin-nav-access.ts`다.

## 6. 검증

```bash
npm run typecheck
npx eslint app components lib --max-warnings=0
npm run build
```

변경 범위에 따라 추가 확인한다.

- 새 admin route의 가드와 role/capability 검사
- 어드민 API에 `createSupabaseServerClient()`가 유입되지 않았는지 확인
- `admin_profiles` role/capabilities와 UI 표시가 일치하는지 확인
- 사이드바에 보이는 탭이라도 권한 없는 역할이 API를 직접 호출하면 서버가 막는지 확인
- 스키마 변경 시 대응 migration 존재 확인

## 7. 먼저 읽을 것

1. `lib/admin-auth.ts`, `lib/admin-capabilities.ts`
2. `components/admin/admin-nav.ts`, `components/admin/admin-nav-access.ts`
3. `app/admin/layout.tsx`
4. `lib/admin-client.ts`, `lib/admin-api-response.ts`
5. 변경 대상 도메인의 플레이북과 실제 route/repository
