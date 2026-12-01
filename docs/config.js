// Apps Script 웹 앱 배포 URL (…/exec 로 끝나는 주소)
// Apps Script 에서 [배포 관리 → 편집 → 새 버전]으로 재배포하면 URL 은 바뀌지 않습니다.
// 화면 하단에 표시되는 버전 (PR 마다 올림: 기능 변경 → v3.1, v3.2 … / 작은 수정 → v3.1.1)
window.APP_CONFIG = {
  VERSION: 'v3.3',
  // 배포돼 있어야 하는 Apps Script 서버 코드 버전 (apps-script/Code.gs 의 SERVER_VERSION)
  // 실제 서버 버전과 다르면 화면 하단에 '서버 업데이트 필요'가 표시됨 → Apps Script 재배포 필요
  SERVER_VERSION: 'v3.3',
  API_URL: 'https://script.google.com/macros/s/AKfycbw84D_aPD_8aK28NF5qDUGvONzl8fahiZp84LyTAobX00MACctIzFSwrPt1pMHwkrTF/exec'
};
