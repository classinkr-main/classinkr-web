# ClassIn 홈페이지 팀 테스트

기능별 예시를 정적 파일로 제공한다. 각 테스트 링크는 해당 기능의 화면과 샘플 데이터만 연다. 견적 편집·버전 저장·삭제·복구, 매출 필터, 정산 상태, 쇼룸 시간 선택, 요청 등록 결과는 브라우저에서만 바뀐다. 하단 신고 링크는 화면 경로와 테스트 버전을 홈페이지 관리자에 전달한다.

## 기능 선택과 링크

- `/`에는 기본적으로 열린 테스트 목록이 표시된다.
- `/tests/<slug>/`는 팀에 바로 공유할 기능 링크다. 예를 들어 견적 링크는 `/tests/quote/`이다. 기능 화면의 「테스트 주소 복사」는 첫 화면이 특정 기능으로 설정된 경우에도 해당 기능의 고유 주소를 복사한다.
- 테스트를 닫을 때는 [scenarios.mjs](scenarios.mjs)에서 `enabled: false`로 바꾼다. 목록에서 빠지며 직접 링크에는 닫힘 안내가 표시된다.
- 첫 화면에 특정 기능을 바로 띄우려면 `homeScenario`에 열린 테스트의 slug를 지정한다. `/?view=all`은 열린 기능 목록으로 연결된다.
- 기능을 추가할 때는 같은 파일에서 목록 항목을 추가하고 `tests/<slug>/index.html`의 `data-scenario`를 slug와 맞춘 뒤, 같은 폴더의 `scenario.js`에서 `mount(panel)`을 내보낸다. 수정한 기능의 `version`을 올린다.

## 별도 Vercel 프로젝트

`classin-home-test` 프로젝트에 아래 정적 파일과 테스트 폴더를 배포한다. 이 명령으로 테스트 화면을 배포할 때 홈페이지 프로젝트의 빌드는 실행되지 않는다. 같은 파일을 홈페이지의 Git 연결 브랜치로 푸시하면 기존 Git 배포 규칙은 그대로 적용된다.

```sh
node testing-site/check.mjs
stage_dir="$(mktemp -d -t classin-home-test)"
cp -R testing-site/index.html testing-site/style.css testing-site/app.js testing-site/scenarios.mjs testing-site/vercel.json testing-site/tests "$stage_dir/"
vercel deploy "$stage_dir" --project classin-home-test --scope classinkr-5135s-projects --prod --yes
```

프로젝트에 `test.classin.co.kr`을 추가하고 Gabia DNS에 Vercel이 출력한 CNAME을 설정한다. TLS 발급과 비로그인 상태의 페이지 접근을 확인한다. 팀 테스트 후 홈페이지 운영 반영에는 기존 Vercel Production 승격 절차를 사용한다. 홈페이지는 `ADMIN_TEST_SITE_URL`로 테스트 링크를 바꿀 수 있고 기본값은 `https://test.classin.co.kr`이다.
