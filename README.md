# 성적확인시스템

학생은 성적을 조회하고 확인 서명을 제출하며, 교사는 평가 영역 표시를 설정하는 웹 앱입니다.

- **화면**: GitHub Pages (`docs/` 폴더)
- **서버 / DB**: Google Apps Script + Google Sheets (`apps-script/Code.gs`)

```
GitHub Pages (docs/)  ──fetch(POST)──▶  Apps Script 웹 앱 (doPost)  ──▶  Google Sheets / Drive
```

## 폴더 구조

| 경로 | 내용 |
|---|---|
| `docs/index.html` | 화면 (기존 `index.html`) |
| `docs/style.css` | 스타일 (기존 `stylesheet.html`) |
| `docs/app.js` | 화면 동작 (기존 `script.html`, `google.script.run` → `fetch` 로 변경) |
| `docs/config.js` | Apps Script 웹 앱 주소, 화면 하단 버전(`VERSION`) 설정 |
| `apps-script/Code.gs` | Apps Script 서버 코드 (화면 제공 대신 JSON API 로 변경) |

## 배포 방법

### 1. Apps Script 업데이트

1. 기존 Apps Script 프로젝트를 엽니다.
2. `Code.gs` 내용을 이 저장소의 `apps-script/Code.gs` 로 **전체 교체**합니다.
3. `index.html`, `stylesheet.html`, `script.html` 파일은 더 이상 쓰지 않으므로 삭제해도 됩니다.
4. **배포 → 배포 관리 → 기존 배포의 연필(편집) 아이콘 → 버전: 새 버전** 으로 배포합니다.
   - 실행 사용자: **나**
   - 액세스 권한: **모든 사용자**
   - "새 배포"가 아니라 "기존 배포 편집"으로 해야 URL 이 바뀌지 않습니다.
5. URL 이 바뀌었다면 `docs/config.js` 의 `API_URL` 을 새 주소(`…/exec`)로 수정합니다.

배포 확인: 웹 앱 주소 뒤에 `?ping=1` 을 붙여 열면 `"version":"v3.2"` 처럼 배포된 서버 코드 버전이 보입니다.
화면 하단에 빨간색 **서버 업데이트 필요**가 보이면 Apps Script 를 아직 새 버전으로 재배포하지 않은 것입니다.

스크립트 속성(`ADMIN_MASTER_SPREADSHEET_ID`, `TEACHER_MASTER_SPREADSHEET_ID` 등)과 시트 구조는 그대로 사용합니다.

### 2. GitHub Pages 켜기

1. 저장소 **Settings → Pages**
2. **Source: Deploy from a branch**, Branch: 기본 브랜치 / 폴더: **`/docs`** → Save
3. 잠시 후 `https://<사용자명>.github.io/Check_grades/` 에서 접속됩니다.

> 비공개(private) 저장소에서 GitHub Pages 를 쓰려면 유료 요금제가 필요합니다.
> 이 저장소에는 성적 데이터가 없고 화면 코드만 있으므로 공개 저장소여도 괜찮습니다.

## 운영

- 학생·비밀번호·과목을 바꾼 뒤, 또는 Teachers 시트에 스프레드시트를 추가한 뒤에는
  Apps Script 에디터에서 **`rebuildStudentIndex`** 를 한 번 실행합니다. (기존과 동일)
- 위 작업을 자동으로 하려면 에디터에서 **`setupAutoRebuild`** 를 한 번 실행하세요. 10분마다 자동으로 반영됩니다. (끄기: `removeAutoRebuild`)
- 성적 점수는 조회할 때마다 시트를 직접 읽으므로 바로 반영됩니다.
- 비밀번호(학생·교사·관리자)는 로그인할 때마다 시트에서 직접 확인하므로, 시트에서 바꾸면 즉시 새 비밀번호만 통합니다.
- 로그인이 안 되면 에디터에서 **`checkSetup`** 을 실행해 실행 로그를 확인하세요.
- 첫 접속이 느리면 에디터에서 **`setupTriggersAndPrime`** 을 한 번 실행해 5분마다 서버를 깨워 둘 수 있습니다.

## 기존 버전과 달라진 점

- 외부에서 호출할 수 있는 서버 함수를 5개로 제한했습니다
  (`fastAuthAndSubjects`, `searchGrades`, `submitCanvasSignature`, `saveMyConfig`, `updateTeacherSsid`).
  기존 `google.script.run` 방식에서는 `rebuildStudentIndex` 같은 관리용 함수도 화면에서 호출할 수 있었습니다.
- 교사 로그인 응답에서 비밀번호를 제외했습니다.
- 시트 값(이름, 비고 등)을 화면에 넣을 때 HTML 이스케이프를 적용했습니다.
- 요청 중에는 버튼을 비활성화해 중복 제출을 막습니다.
