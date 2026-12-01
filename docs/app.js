// ================= 전역 변수 =================
let currentUser = null;
let currentPw = null;
let isDrawing = false;
let sigCanvas, sigCtx;
// Undo 기능을 위한 히스토리 스택
let canvasHistory = [];
let historyStep = -1;

// ================= 유틸리티 함수 =================
// Apps Script 웹 앱(API) 호출.
// 기존 google.script.run 대신 fetch 로 doPost 를 부른다.
// Content-Type 을 text/plain 으로 보내야 CORS 사전요청(preflight) 없이 동작한다.
async function gas(fn, ...args) {
  const url = window.APP_CONFIG && window.APP_CONFIG.API_URL;
  if (!url) throw new Error('config.js 에 API_URL 이 설정되지 않았습니다.');
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ fn, args })
    });
  } catch (_) {
    throw new Error('서버에 연결할 수 없습니다. 잠시 후 다시 시도해주세요.');
  }
  if (!res.ok) throw new Error(`서버 오류 (${res.status})`);
  const text = await res.text();
  try { return JSON.parse(text); }
  catch (_) { throw new Error('서버 응답을 해석할 수 없습니다. Apps Script 배포 설정(액세스: 모든 사용자)을 확인해주세요.'); }
}

const _n = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
// 시트 값이 HTML 로 해석되지 않도록 이스케이프
const esc = v => String(v == null ? '' : v)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

// ================= 초기화 =================
document.addEventListener('DOMContentLoaded', () => {
  document.documentElement.classList.add('ready');

  document.getElementById('loginForm').addEventListener('submit', handleLogin);
  document.getElementById('btnSearch').addEventListener('click', handleSearch);
  document.getElementById('btnSaveCfg').addEventListener('click', handleSaveCfg);
  document.getElementById('btnLogout').addEventListener('click', handleLogout);
  document.getElementById('btnUpdateSsid').addEventListener('click', handleUpdateSsid);

  const ver = window.APP_CONFIG && window.APP_CONFIG.VERSION;
  if (ver) document.getElementById('appVersion').textContent = `버전 ${ver}`;

  initSig();
  showSection('loginSection');

  // 서버 예열 (Apps Script 콜드 스타트 완화) + 배포된 서버 코드 버전 확인
  const url = window.APP_CONFIG && window.APP_CONFIG.API_URL;
  if (url) fetch(url + '?ping=1')
    .then(r => r.json())
    .then(res => checkServerVersion(res && res.version))
    .catch(() => {});
});

// 배포된 Apps Script 코드가 기대 버전과 다르면 푸터에 표시 (재배포 누락 확인용)
function checkServerVersion(serverVer) {
  const want = window.APP_CONFIG && window.APP_CONFIG.SERVER_VERSION;
  if (!want || serverVer === want) return;
  const el = document.getElementById('appVersion');
  const note = document.createElement('span');
  note.className = 'text-danger';
  note.textContent = ` · 서버 업데이트 필요 (서버 ${serverVer || '구버전'})`;
  el.appendChild(note);
}

function showSection(id) {
  const sections = ['loginSection', 'userPanel', 'studentSection', 'signatureSection', 'teacherSection'];
  sections.forEach(secId => document.getElementById(secId).style.display = 'none');
  const target = document.getElementById(id);
  if (target) target.style.display = 'block';
  if (id !== 'loginSection') document.getElementById('userPanel').style.display = 'block';
}

function showAlert(msg, type = 'info') {
  const container = document.getElementById('alertContainer');
  const safe = esc(msg);
  container.innerHTML = `<div class="alert alert-${type} alert-dismissible fade show">${safe}<button type="button" class="btn-close" data-bs-dismiss="alert"></button></div>`;
  setTimeout(() => { if (container.innerHTML.includes(safe)) container.innerHTML = ''; }, 3000);
}

// 요청 중 버튼 중복 클릭 방지 + 진행 중 표시
async function withBusy(btnId, fn, label = '처리 중…') {
  const btn = document.getElementById(btnId);
  const orig = btn ? btn.innerHTML : '';
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = `<span class="spinner-border spinner-border-sm me-1" role="status" aria-hidden="true"></span>${esc(label)}`;
  }
  try { return await fn(); } finally { if (btn) { btn.disabled = false; btn.innerHTML = orig; } }
}

// ================= 로그인 / 로그아웃 =================
async function handleLogin(e) {
  e.preventDefault();
  const id = document.getElementById('studentId').value;
  const pw = document.getElementById('password').value;
  if (!id || !pw) return showAlert('ID와 비밀번호를 입력하세요.', 'warning');

  await withBusy('btnLogin', async () => {
    try {
      const res = await gas('fastAuthAndSubjects', id, pw);
      if (!res.success) throw new Error(res.message);

      currentUser = res.role === 'STUDENT' ? res.student : (res.role === 'TEACHER' ? res.teacher : res.admin);
      currentUser.role = res.role;
      currentPw = pw;
      window.__cfg__ = res.config;

      document.getElementById('userInfo').textContent = `${currentUser.name} (${currentUser.role})`;

      if (res.role === 'STUDENT') {
        showSection('studentSection');
        const sel = document.getElementById('subjectSelect');
        sel.innerHTML = '<option value="">과목 선택</option>';
        (res.subjects || []).forEach(s => sel.add(new Option(s, s)));
      } else {
        showSection('teacherSection');
        // 설정 UI 채우기
        document.getElementById('cfgUseMid').checked = res.config.useMid;
        document.getElementById('cfgUseFinal').checked = res.config.useFinal;
        document.getElementById('cfgUseP3').checked = res.config.useP3 !== false; // 기본값 true
        document.getElementById('teacherSsidInput').value = currentUser.ssid || '';

        document.getElementById('cfgP1').value = res.config.p1;
        document.getElementById('cfgP2').value = res.config.p2;
        document.getElementById('cfgP3').value = res.config.p3;
      }
      showAlert('로그인 성공!', 'success');
    } catch (err) { showAlert(err.message, 'danger'); }
  }, '로그인 중…');
}

function handleLogout() {
  currentUser = null; currentPw = null;
  document.getElementById('loginForm').reset();
  document.getElementById('gradeResults').innerHTML = '';
  document.getElementById('subjectSelect').innerHTML = '<option value="">과목 선택</option>';
  clearCanvas();
  showSection('loginSection');
  showAlert('로그아웃 되었습니다.', 'success');
}

// ================= 성적 조회 =================
async function handleSearch() {
  const subj = document.getElementById('subjectSelect').value;
  if (!subj) return showAlert('과목을 선택하세요', 'warning');

  await withBusy('btnSearch', async () => {
    try {
      const res = await gas('searchGrades', currentUser.id, currentPw, subj);
      if (!res.success) throw new Error(res.message);
      renderTable(res.results, res.config);
      if (res.results.length > 0) {
        document.getElementById('signatureSection').style.display = 'block';
        setTimeout(resizeCanvas, 100);
      }
    } catch (err) { showAlert(err.message, 'danger'); }
  }, '조회 중…');
}

function renderTable(rows, baseCfg) {
  const div = document.getElementById('gradeResults');
  if (!rows || rows.length === 0) { div.innerHTML = '<div class="alert alert-warning">조회 결과 없음</div>'; return; }

  let html = `<div class="d-flex flex-column gap-3">`;
  rows.forEach(r => {
    // 1. 헤더
    const cfg = r.cfg || baseCfg;
    const row1 = `<div class="bg-light p-2 border-bottom fw-bold d-flex justify-content-between rounded-top align-items-center"><span><i class="bi bi-person-badge"></i> ${esc(r.school)} ${esc(r.name)}</span><span class="badge bg-primary">${esc(r.subject)}</span></div>`;

    // 2. 지필평가
    let row2 = '';
    if (cfg.useMid || cfg.useFinal) {
      row2 = `<div class="table-responsive"><table class="table table-bordered mb-0 text-center table-sm fs-6" style="font-size:0.9rem;"><thead class="table-secondary"><tr>${cfg.useMid ? '<th colspan="3">중간</th>' : ''}${cfg.useFinal ? '<th colspan="3">기말</th>' : ''}</tr><tr>${cfg.useMid ? '<th>선택</th><th>서답</th><th>계</th>' : ''}${cfg.useFinal ? '<th>선택</th><th>서답</th><th>계</th>' : ''}</tr></thead><tbody><tr>${cfg.useMid ? `<td>${_n(r.mid.sel)}</td><td>${_n(r.mid.ess)}</td><td class="fw-bold">${_n(r.mid.tot)}</td>` : ''}${cfg.useFinal ? `<td>${_n(r.final.sel)}</td><td>${_n(r.final.ess)}</td><td class="fw-bold">${_n(r.final.tot)}</td>` : ''}</tr></tbody></table></div>`;
    }

    // 3. 수행평가 (cfg.useP3 체크)
    let pHead = '<tr>', pBody = '<tr>';
    const pList = (cfg.useP3 === false) ? [1, 2] : [1, 2, 3];

    pList.forEach(i => {
      const cnt = cfg[`p${i}`], color = ['success', 'info', 'warning'][i - 1];
      const p = r[`p${i}`] || { conds: [], total: 0 };
      pHead += `<th colspan="${cnt}" class="table-${color}">수행${i}</th><th class="table-${color}">계</th>`;
      for (let j = 0; j < cnt; j++) pBody += `<td>${_n(p.conds[j])}</td>`;
      pBody += `<td class="fw-bold">${_n(p.total)}</td>`;
    });
    const row3 = `<div class="table-responsive"><table class="table table-bordered mb-0 text-center table-sm fs-6" style="font-size:0.85rem;"><thead>${pHead}</tr></thead><tbody>${pBody}</tr></tbody></table></div>`;

    // 4. 비고 (P3 숨김 반영)
    const rem = i => esc((r[`p${i}`] && r[`p${i}`].remark) || '-');
    let remRows = `<tr><th class="bg-light text-center" style="width:20%">수행1</th><td>${rem(1)}</td></tr><tr><th class="bg-light text-center">수행2</th><td>${rem(2)}</td></tr>`;
    if (cfg.useP3 !== false) remRows += `<tr><th class="bg-light text-center">수행3</th><td>${rem(3)}</td></tr>`;
    const row4 = `<table class="table table-bordered mb-0 table-sm fs-6" style="font-size:0.9rem;">${remRows}</table>`;

    // 5. 총점
    const row5 = `<div class="p-3 bg-light border-top d-flex justify-content-between rounded-bottom align-items-center"><span class="fs-5">총점: <b>${_n(r.total).toFixed(2)}</b></span><span class="badge bg-dark fs-6">${esc(r.finalgrade)}</span></div>`;

    html += `<div class="card border-0 shadow-sm mb-3">${row1}${row2}${row3}${row4}${row5}</div>`;
  });
  div.innerHTML = html + `</div>`;
}

// ================= 교사 기능 =================
async function handleUpdateSsid() {
  const newId = document.getElementById('teacherSsidInput').value;
  if (!newId) return showAlert('ID를 입력해주세요', 'warning');
  await withBusy('btnUpdateSsid', async () => {
    try {
      const res = await gas('updateTeacherSsid', currentUser.id, currentPw, newId);
      if (res.success) {
        showAlert('SSID가 업데이트되었습니다. 다시 로그인해주세요.', 'success');
        setTimeout(handleLogout, 2000);
      } else showAlert(res.message, 'danger');
    } catch (e) { showAlert(e.message, 'danger'); }
  }, '저장 중…');
}

async function handleSaveCfg() {
  const cfg = {
    useMid: document.getElementById('cfgUseMid').checked,
    useFinal: document.getElementById('cfgUseFinal').checked,
    useP3: document.getElementById('cfgUseP3').checked,
    p1: document.getElementById('cfgP1').value,
    p2: document.getElementById('cfgP2').value,
    p3: document.getElementById('cfgP3').value
  };
  await withBusy('btnSaveCfg', async () => {
    try {
      const res = await gas('saveMyConfig', currentUser.id, currentPw, cfg);
      if (res.success) { showAlert('저장되었습니다.', 'success'); window.__cfg__ = res.config; }
      else showAlert(res.message, 'danger');
    } catch (e) { showAlert(e.message, 'danger'); }
  }, '저장 중…');
}

// ================= 서명 및 Undo 로직 =================
function initSig() {
  sigCanvas = document.getElementById('sigCanvas');
  if (!sigCanvas) return;
  sigCtx = sigCanvas.getContext('2d');

  ['pointerdown', 'pointermove', 'pointerup', 'pointerleave'].forEach(evt => sigCanvas.addEventListener(evt, handlePen, { passive: false }));

  document.getElementById('btnClear').addEventListener('click', clearCanvas);
  document.getElementById('btnUndo').addEventListener('click', undoCanvas);
  document.getElementById('btnUpload').addEventListener('click', uploadSig);
  window.addEventListener('resize', () => { if (document.getElementById('signatureSection').style.display !== 'none') resizeCanvas(); });
}

// 캔버스 상태 저장 (Undo용)
function saveHistory() {
  historyStep++;
  if (historyStep < canvasHistory.length) { canvasHistory.length = historyStep; }
  canvasHistory.push(sigCanvas.toDataURL());
}

function undoCanvas() {
  if (historyStep > 0) {
    historyStep--;
    const img = new Image();
    img.src = canvasHistory[historyStep];
    img.onload = () => {
      sigCtx.clearRect(0, 0, sigCanvas.width, sigCanvas.height);
      sigCtx.drawImage(img, 0, 0);
    };
  } else {
    clearCanvas();
  }
}

function clearCanvas() {
  if (!sigCtx) return;
  sigCtx.clearRect(0, 0, sigCanvas.width, sigCanvas.height);
  canvasHistory = [];
  historyStep = -1;
  saveHistory(); // 빈 상태 저장
}

function handlePen(e) {
  if (e.target !== sigCanvas) return;
  e.preventDefault();
  const rect = sigCanvas.getBoundingClientRect();
  const x = (e.clientX - rect.left) * (sigCanvas.width / rect.width);
  const y = (e.clientY - rect.top) * (sigCanvas.height / rect.height);

  if (e.type === 'pointerdown') {
    isDrawing = true;
    sigCtx.beginPath();
    sigCtx.moveTo(x, y);
  } else if (e.type === 'pointermove' && isDrawing) {
    sigCtx.lineTo(x, y);
    sigCtx.stroke();
  } else if ((e.type === 'pointerup' || e.type === 'pointerleave') && isDrawing) {
    isDrawing = false;
    sigCtx.closePath();
    saveHistory();
  }
}

function resizeCanvas() {
  if (!sigCanvas) return;
  const saved = sigCanvas.toDataURL();

  sigCanvas.width = sigCanvas.parentElement.clientWidth;
  sigCanvas.height = 200;

  sigCtx.lineWidth = 2.5;
  sigCtx.lineCap = 'round';
  sigCtx.strokeStyle = '#000000';

  const img = new Image();
  img.src = saved;
  img.onload = () => sigCtx.drawImage(img, 0, 0, sigCanvas.width, sigCanvas.height);

  if (canvasHistory.length === 0) saveHistory();
}

async function uploadSig() {
  if (historyStep <= 0) return showAlert('서명을 먼저 해주세요.', 'warning');

  const progress = document.getElementById('uploadProgress');
  const bar = progress.querySelector('.progress-bar');
  progress.style.display = 'flex'; bar.style.width = '30%';

  await withBusy('btnUpload', async () => {
    try {
      const dataUrl = sigCanvas.toDataURL('image/png');
      bar.style.width = '60%';
      const res = await gas('submitCanvasSignature', currentUser.id, currentPw, currentUser.name, currentUser.school, document.getElementById('subjectSelect').value, dataUrl);
      bar.style.width = '100%';
      if (res.success) {
        showAlert('제출 완료!', 'success');
        clearCanvas();
        document.getElementById('signatureSection').style.display = 'none';
      } else showAlert(res.message, 'danger');
    } catch (e) { showAlert(e.message, 'danger'); }
    finally { setTimeout(() => { progress.style.display = 'none'; bar.style.width = '0%'; }, 1000); }
  }, '제출 중…');
}
