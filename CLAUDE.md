# 작업 규칙

## 버전 표기
- 화면 하단 버전은 `docs/config.js` 의 `VERSION` 한 곳에서만 관리한다.
- PR 을 올릴 때마다 `VERSION` 을 올린다.
  - 기능 추가·동작 변경(서버 `apps-script/Code.gs` 변경 포함): 두 번째 자리 +1 (v3.1 → v3.2)
  - 문구·주소(API_URL) 변경 같은 작은 수정: 세 번째 자리 +1 (v3.2 → v3.2.1)
- PR 설명에 바뀐 버전을 적는다.

## 배포
- `apps-script/Code.gs` 를 바꾸면, 머지 후 Apps Script 에디터에 붙여넣고 [배포 관리 → 편집 → 새 버전]으로 재배포해야 반영된다 (README 참고).
