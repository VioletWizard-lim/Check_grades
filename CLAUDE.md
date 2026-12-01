# 작업 규칙

## 버전 표기
- 화면 하단 버전은 `docs/config.js` 의 `VERSION` 한 곳에서만 관리한다.
- PR 을 올릴 때마다 `VERSION` 을 올린다.
  - 기능 추가·동작 변경(서버 `apps-script/Code.gs` 변경 포함): 두 번째 자리 +1 (v3.1 → v3.2)
  - 문구·주소(API_URL) 변경 같은 작은 수정: 세 번째 자리 +1 (v3.2 → v3.2.1)
- `apps-script/Code.gs` 를 바꾸면 그 파일의 `SERVER_VERSION` 과 `docs/config.js` 의 `SERVER_VERSION` 을 같은 값(그 PR 의 `VERSION`)으로 올린다.
  - Code.gs 를 안 바꾼 PR 에서는 `SERVER_VERSION` 을 건드리지 않는다 (재배포가 필요 없도록).
  - 화면은 서버 `?ping=1` 응답의 version 이 config.js 의 SERVER_VERSION 과 다르면 푸터에 '서버 업데이트 필요'를 표시한다.
- PR 설명에 바뀐 버전을 적는다.

## 배포
- `apps-script/Code.gs` 를 바꾸면, 머지 후 Apps Script 에디터에 붙여넣고 [배포 관리 → 편집 → 새 버전]으로 재배포해야 반영된다 (README 참고).
