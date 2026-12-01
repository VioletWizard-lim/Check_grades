/**
 * 성적확인시스템 v2.2 (지필평가 통합 + 다중 시트 + 사전 인덱스) — API 서버 버전
 * - 화면(HTML)은 GitHub Pages(docs/)에서 제공하고, 이 스크립트는 JSON API 만 담당합니다.
 * - 한 학생이 여러 스프레드시트에 있어도 모든 과목이 보임
 * - 학생/비밀번호/과목을 바꾼 뒤에는 에디터에서 rebuildStudentIndex 를 한 번 실행
 */


// ================= CONSTANTS & CONFIG =================
// 서버 코드 버전 — 이 파일을 바꿀 때마다 올리고, docs/config.js 의 SERVER_VERSION 과 맞춘다
// 배포 확인: 웹 앱 주소 뒤에 ?ping=1 을 붙여 열면 이 값이 보임
const SERVER_VERSION = 'v3.3';
const SHEETS = { STUDENTS:'학생정보', GRADES:'성적정보', SIGNATURES:'서명기록' };
const K = {
  ADMIN_MASTER_SSID_KEY:   'ADMIN_MASTER_SPREADSHEET_ID',
  TEACHER_MASTER_SSID_KEY: 'TEACHER_MASTER_SPREADSHEET_ID',
  CFG_PREFIX:  'CFG_',
};
const K2 = {
  STU_INDEX_V2: 'STU_INDEX_V2',   // (구버전, 인덱스 재생성 시 자동 삭제)
  PW_SALT_KEY:  'PW_SALT',
  SUBJECT_INDEX: 'SUBJECT_INDEX_V1',
  ROW_INDEX: 'ROW_INDEX_V1'
};

// 학생별 인덱스 키: STU_V3_<학생ID> → { homes:[{ssid, pw, name, school, subjects:[]}] }
const STU_KEY_PREFIX = 'STU_V3_';

// [설정 기본값] 수행평가 개수(4), 지필평가 사용여부(true)
const DEFAULT_CFG = { p1:4, p2:4, p3:4, useMid:true, useFinal:true, useP3:true };

// ================= UTILS =================
const _prop = () => PropertiesService.getScriptProperties();
const _s = v => String(v == null ? '' : v).trim();
const _n = v => { const n=Number(v); return Number.isFinite(n)?n:0; };

// ================= WEB API =================
// GitHub Pages 화면에서 호출할 수 있는 함수 목록 (이 외의 함수는 외부에서 호출 불가)
const API = {
  fastAuthAndSubjects:   fastAuthAndSubjects,
  searchGrades:          searchGrades,
  submitCanvasSignature: submitCanvasSignature,
  saveMyConfig:          saveMyConfig,
  updateTeacherSsid:     updateTeacherSsid,
};

function _json_(obj){
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function doGet(e){
  // ping (keepAlive / 화면 예열용)
  return _json_({ success:true, ok:true, version:SERVER_VERSION });
}

/**
 * 요청 형식(JSON 문자열, Content-Type: text/plain): { "fn": "searchGrades", "args": [id, pw, subject] }
 * 응답: 각 함수의 반환값을 그대로 JSON 으로 반환
 */
function doPost(e){
  try{
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const fn = _s(body.fn);
    const args = Array.isArray(body.args) ? body.args : [];
    if(!Object.prototype.hasOwnProperty.call(API, fn)) return _json_({ success:false, message:'알 수 없는 요청입니다.' });
    return _json_(API[fn].apply(null, args));
  }catch(err){
    return _json_({ success:false, message:'서버 오류: ' + (err && err.message ? err.message : err) });
  }
}

// ================= SPREADSHEET HELPERS =================
// 한 번의 요청 안에서 같은 스프레드시트는 한 번만 연다 (열기가 가장 느린 작업)
const _SS_MEMO_ = {};
function openSSOrThrow(ssid){
  const id = _s(ssid);
  return _SS_MEMO_[id] || (_SS_MEMO_[id] = SpreadsheetApp.openById(id));
}
function getAdminMasterSsidOrThrow(){
  const id = _s(_prop().getProperty(K.ADMIN_MASTER_SSID_KEY));
  if(!id) throw new Error('관리자 마스터 시트 ID 미설정');
  return id;
}
function getTeacherMasterSsidOrThrow(){
  const id = _s(_prop().getProperty(K.TEACHER_MASTER_SSID_KEY));
  if(!id) throw new Error('교사 마스터 시트 ID 미설정');
  return id;
}
// Teachers 시트에 등록된 모든 스프레드시트 ID (중복 제거)
function _allSsids_(){
  const th = openSSOrThrow(getTeacherMasterSsidOrThrow()).getSheetByName('Teachers');
  const tv = th.getDataRange().getValues();
  const iSSID = tv[0].map(_s).indexOf('SpreadsheetID');
  const set = new Set();
  for(let i=1;i<tv.length;i++){ const s=_s(tv[i][iSSID]); if(s) set.add(s); }
  return [...set];
}

// ================= SECURITY & AUTH =================
let _SALT_MEMO_ = null;
function _getSalt_(){
  if(_SALT_MEMO_) return _SALT_MEMO_;
  const p = _prop();
  let s = p.getProperty(K2.PW_SALT_KEY);
  if(!s){ s = Utilities.getUuid().replace(/-/g,'').slice(0,16); p.setProperty(K2.PW_SALT_KEY, s); }
  return (_SALT_MEMO_ = s);
}
function _hashPw_(pw){
  return Utilities.base64Encode(Utilities.computeHmacSha256Signature(_s(pw), _getSalt_()));
}

// ================= STUDENT INDEX =================
function _loadStuEntry_(studentId){
  const key = STU_KEY_PREFIX + studentId;
  const cache = CacheService.getScriptCache();
  const hit = cache.get(key);
  if(hit){ try{ return JSON.parse(hit); }catch(_){ } }
  const raw = _prop().getProperty(key);
  if(!raw) return null;
  try{ const obj = JSON.parse(raw); cache.put(key, raw, 600); return obj; }catch(_){ return null; }
}
function _saveStuEntry_(studentId, entry){
  const key = STU_KEY_PREFIX + studentId;
  const raw = JSON.stringify(entry);
  _prop().setProperty(key, raw);
  CacheService.getScriptCache().put(key, raw, 600);
}

// 스프레드시트 하나를 읽어 학생별 { ssid, pw(해시), name, school, subjects[] } 수집
// onlyId 를 주면 그 학생만 수집
function _collectFromSheet_(ssid, onlyId){
  const out = {};
  const ss = openSSOrThrow(ssid);
  const st = ss.getSheetByName(SHEETS.STUDENTS);
  if(!st) return out;
  const sv = st.getDataRange().getValues();
  for(let r=1;r<sv.length;r++){
    const [SID, SPW, SNAME, SSCHOOL] = sv[r].map(_s);
    if(!SID || (onlyId && SID!==onlyId)) continue;
    out[SID] = { ssid, pw:_hashPw_(SPW), name:SNAME, school:SSCHOOL, subjects:[] };
  }
  if(!Object.keys(out).length) return out;

  const gs = ss.getSheetByName(SHEETS.GRADES);
  if(gs && gs.getLastRow()>1){
    const v = gs.getDataRange().getValues();
    const H = v[0].map(_s);
    const iID=H.indexOf('ID'), iSub=H.indexOf('과목명');
    if(iID>=0 && iSub>=0){
      for(let i=1;i<v.length;i++){
        const id=_s(v[i][iID]), sub=_s(v[i][iSub]);
        if(out[id] && sub && !out[id].subjects.includes(sub)) out[id].subjects.push(sub);
      }
    }
  }
  return out;
}

/**
 * [관리용] 에디터에서 직접 실행
 * 학생·비밀번호·과목을 추가/수정한 뒤, 또는 Teachers 시트에 스프레드시트를 추가한 뒤 한 번 실행하세요.
 */
function rebuildStudentIndex(){
  const t0 = Date.now();
  const all = {};
  for(const ssid of _allSsids_()){
    try{
      const part = _collectFromSheet_(ssid);
      for(const id in part) (all[id] = all[id] || { homes:[] }).homes.push(part[id]);
    }catch(e){ Logger.log('시트 읽기 실패: ' + ssid + ' / ' + e.message); }
  }

  const props = _prop();
  const newProps = {};
  for(const id in all) newProps[STU_KEY_PREFIX + id] = JSON.stringify(all[id]);
  props.setProperties(newProps, false);

  // 더 이상 없는 학생 정리
  const stale = props.getKeys().filter(k => k.startsWith(STU_KEY_PREFIX) && !(k in newProps));
  stale.forEach(k => props.deleteProperty(k));
  props.deleteProperty(K2.STU_INDEX_V2); // 구버전 인덱스 삭제

  // 캐시 비우기
  const cache = CacheService.getScriptCache();
  const keys = Object.keys(newProps).concat(stale, [K2.STU_INDEX_V2, 'ADMIN_USERS_V1', 'TEACHERS_V1']);
  for(let i=0;i<keys.length;i+=100) cache.removeAll(keys.slice(i, i+100));

  Logger.log(`인덱스 완료: 학생 ${Object.keys(all).length}명 / 삭제 ${stale.length}건 / ${((Date.now()-t0)/1000).toFixed(1)}초`);
}

/**
 * [점검용] 에디터에서 직접 실행 → 실행 로그에서 결과 확인
 * 로그인이 안 될 때 스크립트 속성 / 시트 / 탭 이름 / 계정 수를 확인합니다. (캐시도 비웁니다)
 */
function checkSetup(){
  const p = _prop();
  const checks = [
    [K.ADMIN_MASTER_SSID_KEY,   'AdminUsers'],
    [K.TEACHER_MASTER_SSID_KEY, 'Teachers'],
  ];
  for(const [key, tab] of checks){
    const id = _s(p.getProperty(key));
    if(!id){ Logger.log('❌ 스크립트 속성 ' + key + ' 이(가) 없습니다. [프로젝트 설정 → 스크립트 속성]에 추가하세요.'); continue; }
    try{
      const ss = SpreadsheetApp.openById(id);
      const tabs = ss.getSheets().map(s => s.getName());
      Logger.log('✅ ' + key + ' → "' + ss.getName() + '" / 탭: ' + tabs.join(', '));
      if(!tabs.includes(tab)) Logger.log('❌ "' + tab + '" 탭이 없습니다. 탭 이름을 정확히 "' + tab + '" 로 바꾸세요.');
    }catch(e){
      Logger.log('❌ ' + key + ' 시트를 열 수 없습니다 (ID 오타 또는 이 계정에 권한 없음): ' + e.message);
    }
  }
  CacheService.getScriptCache().removeAll(['ADMIN_USERS_V1','TEACHERS_V1']);
  const admins = _getAdminUsersCached_(), teachers = _getTeachersCached_();
  Logger.log('관리자 ' + admins.length + '명: ' + admins.map(a => a.id).join(', '));
  Logger.log('교사 ' + teachers.length + '명: ' + teachers.map(t => t.id).join(', '));
  // 각 교사 성적 시트의 제목 줄 점검
  const labels = { id:'ID', sub:'과목명', p1s:'수행1 조건 1', p1t:'수행1 합계(총점)', p2s:'수행2 조건 1', p2t:'수행2 합계(총점)', p3s:'수행3 조건 1', p3t:'수행3 합계(총점)', total:'총점', grade:'성취도' };
  for(const t of teachers){
    if(!t.ssid) continue;
    try{
      const sh = openSSOrThrow(t.ssid).getSheetByName(SHEETS.GRADES);
      if(!sh){ Logger.log('❌ [' + t.id + '] "' + SHEETS.GRADES + '" 탭이 없습니다.'); continue; }
      const idx = _gradeHeaderIndex_(sh.getRange(1,1,1,sh.getLastColumn()).getValues()[0]);
      const missing = Object.keys(labels).filter(k => idx[k] < 0).map(k => labels[k]);
      Logger.log((missing.length ? '⚠️ ' : '✅ ') + '[' + t.id + '] 성적정보 제목' + (missing.length ? ' — 못 찾음: ' + missing.join(', ') : ' 정상'));
    }catch(e){ Logger.log('❌ [' + t.id + '] 성적 시트를 열 수 없습니다: ' + e.message); }
  }
  const stu = p.getKeys().filter(k => k.startsWith(STU_KEY_PREFIX)).length;
  Logger.log('학생 인덱스 ' + stu + '명' + (stu ? '' : ' → rebuildStudentIndex 를 실행하세요.'));
}

/**
 * [점검용] 학생 한 명의 과목이 왜 안 보이는지 확인 — 아래 ID 를 바꾸고 에디터에서 실행
 * 시트(교사)별로 학생정보 등록 여부, 비밀번호 일치 여부, 성적정보 과목을 로그로 보여줍니다. (비밀번호 자체는 표시하지 않음)
 */
function checkStudent(){
  const STUDENT_ID = '여기에_학생ID';

  const id = _s(STUDENT_ID);
  const teachers = _getTeachersCached_(true);
  const ent = _loadStuEntry_(id);
  Logger.log('학생 목록(인덱스)에 저장된 시트 수: ' + (ent && ent.homes ? ent.homes.length : 0) +
             (ent && ent.homes ? ' / 과목: ' + ent.homes.map(h => (h.subjects||[]).join(',')).join(' | ') : ''));
  let firstPw = null;
  for(const ssid of _allSsids_()){
    const who = teachers.filter(t => t.ssid === ssid).map(t => t.id).join(',') || ssid;
    try{
      const ss = openSSOrThrow(ssid);
      const st = ss.getSheetByName(SHEETS.STUDENTS);
      const gs = ss.getSheetByName(SHEETS.GRADES);
      let pwHash = null, inStudents = false;
      if(st){
        const sv = st.getDataRange().getValues();
        for(let r=1;r<sv.length;r++) if(_s(sv[r][0]) === id){ inStudents = true; pwHash = _hashPw_(_s(sv[r][1])); break; }
      }
      const subs = new Set();
      if(gs && gs.getLastRow()>1){
        const v = gs.getDataRange().getValues(), idx = _gradeHeaderIndex_(v[0]);
        if(idx.id>=0 && idx.sub>=0) for(let i=1;i<v.length;i++) if(_s(v[i][idx.id]) === id && _s(v[i][idx.sub])) subs.add(_s(v[i][idx.sub]));
      }
      if(!inStudents && !subs.size) continue;
      if(inStudents && firstPw === null) firstPw = pwHash;
      const pwNote = !inStudents ? '❌ 학생정보 탭에 이 ID 없음 (과목이 안 보이는 원인)'
                   : (pwHash === firstPw ? '✅ 학생정보 있음, 비밀번호 동일' : '⚠️ 학생정보 있음, 비밀번호가 다른 시트와 다름 (같은 비밀번호로 맞춰야 함)');
      Logger.log('[' + who + '] "' + ss.getName() + '" — ' + pwNote + ' / 성적정보 과목: ' + ([...subs].join(', ') || '없음'));
    }catch(e){ Logger.log('❌ [' + who + '] 시트를 열 수 없습니다: ' + e.message); }
  }
}

// 지정한 시트들에서 한 학생을 직접 읽어 온다
function _scanStudentIn_(ssids, studentId){
  const found = [];
  for(const ssid of ssids){
    try{ const part = _collectFromSheet_(ssid, studentId); if(part[studentId]) found.push(part[studentId]); }catch(_){}
  }
  return found;
}

// 한 시트의 학생정보 탭에서 학생 한 명만 읽음 (성적정보 탭은 읽지 않음)
function _readStudentRow_(ssid, studentId){
  const st = openSSOrThrow(ssid).getSheetByName(SHEETS.STUDENTS);
  if(!st) return null;
  const sv = st.getDataRange().getValues();
  for(let r=1;r<sv.length;r++){
    if(_s(sv[r][0]) === studentId) return { pw:_hashPw_(_s(sv[r][1])), name:_s(sv[r][2]), school:_s(sv[r][3]) };
  }
  return null;
}

// 학생 인증 — 비밀번호는 항상 시트에서 직접 확인 (시트에서 바꾸면 즉시 반영, 이전 비밀번호는 즉시 거부)
// 인덱스는 "이 학생이 어느 시트에 있는지"와 과목 목록에만 사용
// onlySsids 를 주면 그 시트들만 확인 (성적 조회 시 해당 과목 시트만)
function _studentHomes_(studentId, pw, onlySsids){
  const hash = _hashPw_(pw);
  const ent = _loadStuEntry_(studentId);
  const known = (ent && Array.isArray(ent.homes)) ? ent.homes : [];
  const list = onlySsids ? known.filter(h => onlySsids.includes(h.ssid)) : known;

  let checked = [];
  for(const h of list){
    try{ const row = _readStudentRow_(h.ssid, studentId); if(row) checked.push({ ...h, ...row }); }catch(_){}
  }
  if(!checked.length){
    // 인덱스에 없는 신규 학생이거나 기존 시트에서 빠진 경우 → 전체 시트 검색 (과목도 새로 수집)
    checked = _scanStudentIn_(_allSsids_(), studentId);
    if(!checked.length) return null;
    try{ _saveStuEntry_(studentId, { homes: checked }); }catch(_){}
  }
  const homes = checked.filter(h => h.pw === hash);
  if(!homes.length) return null;
  const h0 = homes[0];
  return { student:{ id:studentId, name:h0.name, school:h0.school, ssid:h0.ssid }, homes };
}

// 이 과목이 들어 있는 시트 목록 (인덱스 기준, 없으면 null)
function _subjectSsids_(studentId, subject){
  const ent = _loadStuEntry_(studentId);
  const list = (ent && Array.isArray(ent.homes)) ? ent.homes.filter(h => (h.subjects||[]).includes(subject)).map(h => h.ssid) : [];
  return list.length ? list : null;
}

function openStudentHomesOrThrow(studentId, pw, onlySsids){
  const r = _studentHomes_(studentId, pw, onlySsids);
  if(!r) throw new Error('ID 또는 비밀번호가 올바르지 않습니다.');
  return r;
}

// ================= ACCOUNT LISTS =================
// fresh=true: 캐시를 쓰지 않고 시트를 직접 읽음 (비밀번호 확인용)
function _getAdminUsersCached_(fresh){
  const key='ADMIN_USERS_V1'; const c=CacheService.getScriptCache();
  const hit=fresh?null:c.get(key); if(hit) try{return JSON.parse(hit)}catch(_){}
  const out=[];
  try{
    const ad=openSSOrThrow(getAdminMasterSsidOrThrow()).getSheetByName('AdminUsers');
    if(!ad) throw new Error("관리자 시트에 'AdminUsers' 탭이 없습니다.");
    const v=ad.getDataRange().getValues(); for(let i=1;i<v.length;i++) if(v[i][0]) out.push({id:_s(v[i][0]), pw:_s(v[i][1]), name:_s(v[i][2])});
  }catch(e){ Logger.log('관리자 목록 읽기 실패: ' + e.message); return out; } // 실패 결과는 캐시하지 않음
  c.put(key, JSON.stringify(out), 300); return out;
}
function _getTeachersCached_(fresh){
  const key='TEACHERS_V1'; const c=CacheService.getScriptCache();
  const hit=fresh?null:c.get(key); if(hit) try{return JSON.parse(hit)}catch(_){}
  const out=[];
  try{
    const th=openSSOrThrow(getTeacherMasterSsidOrThrow()).getSheetByName('Teachers');
    if(th){
      const v=th.getDataRange().getValues();
      for(let i=1;i<v.length;i++) if(v[i][0]) out.push({id:_s(v[i][0]), pw:_s(v[i][1]), name:_s(v[i][2]), school:_s(v[i][3]), ssid:_s(v[i][4])});
    } else throw new Error("교사 시트에 'Teachers' 탭이 없습니다.");
  }catch(e){ Logger.log('교사 목록 읽기 실패: ' + e.message); return out; } // 실패 결과는 캐시하지 않음
  c.put(key, JSON.stringify(out), 300); return out;
}

// ================= CONFIG MANAGEMENT =================
function _cfgKey(ssid){ return K.CFG_PREFIX + _s(ssid); }
function getConfigForSsid(ssid){
  try{
    const raw = _prop().getProperty(_cfgKey(ssid));
    if(!raw) return { success:true, config:{...DEFAULT_CFG} };
    const parsed = JSON.parse(raw);
    return { success:true, config: { ...DEFAULT_CFG, ...parsed } };
  }catch(e){
    return { success:false, message:e.message };
  }
}
function saveMyConfig(teacherId, pw, newCfg){
  try{
    teacherId = _s(teacherId); pw = _s(pw); newCfg = newCfg || {};
    const teachers = _getTeachersCached_(true);
    const t = teachers.find(x => x.id === teacherId && x.pw === pw);
    const admins = _getAdminUsersCached_(true);
    const a = admins.find(x => x.id === teacherId && x.pw === pw);

    if(!t && !a) return { success:false, message:'권한이 없습니다.' };
    if(!t) return { success:false, message:'관리자는 설정을 변경할 수 없습니다.' };

    const ssid = t.ssid;
    if(!ssid) return { success:false, message:'연결된 스프레드시트가 없습니다. SSID를 먼저 설정해주세요.' };

    const safeCfg = {
      p1: Math.max(1, Math.min(10, Number(newCfg.p1)||4)),
      p2: Math.max(1, Math.min(10, Number(newCfg.p2)||4)),
      p3: Math.max(1, Math.min(10, Number(newCfg.p3)||4)),
      useMid: !!newCfg.useMid,
      useFinal: !!newCfg.useFinal,
      useP3: newCfg.useP3 === false ? false : true
    };
    _prop().setProperty(_cfgKey(ssid), JSON.stringify(safeCfg));
    CacheService.getScriptCache().remove(_cfgKey(ssid));
    return { success:true, config:safeCfg };
  }catch(e){
    return { success:false, message:e.message };
  }
}

// ================= CORE: SEARCH GRADES =================
// 성적정보 제목 줄에서 각 칸의 위치 찾기 (띄어쓰기·줄바꿈 무시, 비슷한 이름 허용)
// 예) '수행1 합계' / '수행1 총점' / '수행1합계' / '수행1 계' 모두 같은 칸으로 인식
function _gradeHeaderIndex_(headerRow){
  const norm = v => String(v == null ? '' : v).replace(/\s+/g, '');
  const H = headerRow.map(norm);
  const find = (...names) => { for(const n of names){ const i = H.indexOf(norm(n)); if(i>=0) return i; } return -1; };
  const perf = n => ({
    s: find(`수행${n} 조건 1`, `수행${n} 조건1`),
    t: find(`수행${n} 합계`, `수행${n} 총점`, `수행${n} 계`, `수행${n} 소계`),
    r: find(`수행${n} 비고`),
  });
  const p1 = perf(1), p2 = perf(2), p3 = perf(3);
  return {
    id: find('ID'), sub: find('과목명', '과목'),
    school: find('학교'), name: find('학생이름', '이름'), sem: find('학기'),
    mSel: find('중간선택'), mEss: find('중간서답'), mTot: find('중간합계', '중간총점', '중간계'),
    fSel: find('기말선택'), fEss: find('기말서답'), fTot: find('기말합계', '기말총점', '기말계'),
    p1s: p1.s, p1t: p1.t, p1r: p1.r,
    p2s: p2.s, p2t: p2.t, p2r: p2.r,
    p3s: p3.s, p3t: p3.t, p3r: p3.r,
    total: find('총점', '합계'), grade: find('성취도'),
  };
}

function _readGradeRows_(ss, studentId, subject, config){
  const sh = ss.getSheetByName(SHEETS.GRADES);
  if(!sh) return [];
  const lastRow = sh.getLastRow();
  const lastCol = sh.getLastColumn();
  if(lastRow<=1) return [];

  const H = sh.getRange(1,1,1,lastCol).getValues()[0];
  const idx = _gradeHeaderIndex_(H);
  if(idx.id<0 || idx.sub<0) return [];

  const data = sh.getRange(2,1,lastRow-1,lastCol).getValues();
  const results = [];
  for(const row of data){
    if(_s(row[idx.id]) !== studentId || _s(row[idx.sub]) !== subject) continue;

    const parseP = (start, cnt, tot, rem) => {
      if(start<0) return null;
      const conds=[]; for(let i=0;i<cnt;i++) conds.push(row[start+i]);
      // 합계 칸이 없거나 비어 있으면 조건 점수를 더해서 표시
      const t = tot>=0 ? row[tot] : '';
      const total = (t === '' || t == null) ? conds.reduce((a,v)=>a+_n(v),0) : t;
      return { conds, total, remark: rem>=0?_s(row[rem]):'' };
    };

    results.push({
      school: idx.school>=0 ? _s(row[idx.school]) : '',
      name: idx.name>=0 ? _s(row[idx.name]) : '',
      subject: subject,
      sem: idx.sem>=0 ? _s(row[idx.sem]) : '1학기',
      mid: { sel: idx.mSel>=0?row[idx.mSel]:'', ess: idx.mEss>=0?row[idx.mEss]:'', tot: idx.mTot>=0?row[idx.mTot]:'' },
      final: { sel: idx.fSel>=0?row[idx.fSel]:'', ess: idx.fEss>=0?row[idx.fEss]:'', tot: idx.fTot>=0?row[idx.fTot]:'' },
      p1: parseP(idx.p1s, config.p1, idx.p1t, idx.p1r),
      p2: parseP(idx.p2s, config.p2, idx.p2t, idx.p2r),
      p3: parseP(idx.p3s, config.p3, idx.p3t, idx.p3r),
      total: idx.total>=0 ? row[idx.total] : '',
      finalgrade: idx.grade>=0 ? _s(row[idx.grade]) : ''
    });
  }
  return results;
}

function searchGrades(studentId, pw, subject){
  try{
    const SID = _s(studentId), PW = _s(pw), SUB = _s(subject);
    const { homes } = openStudentHomesOrThrow(SID, PW, _subjectSsids_(SID, SUB));

    // 이 과목이 들어 있는 시트만 연다
    const targets = homes.filter(h => (h.subjects||[]).includes(SUB));
    const results = [];
    let firstCfg = null;
    for(const h of targets){
      try{
        const config = getConfigForSsid(h.ssid).config || {...DEFAULT_CFG};
        const rows = _readGradeRows_(openSSOrThrow(h.ssid), SID, SUB, config);
        rows.forEach(r => { r.cfg = config; results.push(r); });
        if(rows.length && !firstCfg) firstCfg = config;
      }catch(_){}
    }
    // 날짜 등 JSON 직렬화 불가 값을 안전하게 변환
    return JSON.parse(JSON.stringify({ success:true, results, config: firstCfg || {...DEFAULT_CFG} }));
  }catch(e){
    return { success:false, message:'조회 실패: '+e.message };
  }
}

// ================= INITIAL LOAD =================
// 로그인 — 비밀번호는 매번 시트에서 직접 확인
function fastAuthAndSubjects(id, pw){
  const ID=_s(id), PW=_s(pw);
  const asStudent = () => {
    const r = _studentHomes_(ID, PW);
    if(!r) return null;
    const set = new Set();
    r.homes.forEach(h => (h.subjects||[]).forEach(s => set.add(s)));
    const cfgRes = getConfigForSsid(r.student.ssid);
    return { success:true, role:'STUDENT', student:r.student, subjects:[...set].sort(), config:(cfgRes.config||DEFAULT_CFG) };
  };
  try{
    // 학생 목록에 있는 ID 면 학생부터 확인 → 학생 로그인 시 관리자·교사 시트를 열지 않음
    const isKnownStudent = !!_loadStuEntry_(ID);
    if(isKnownStudent){ const st = asStudent(); if(st) return st; }

    // 1. ADMIN check
    const ad=_getAdminUsersCached_(true).find(a=>a.id===ID && a.pw===PW);
    if(ad) return { success:true, role:'ADMIN', admin:{id:ad.id, name:ad.name}, subjects:[], config:{...DEFAULT_CFG} };

    // 2. TEACHER check (비밀번호는 응답에 포함하지 않음)
    const te=_getTeachersCached_(true).find(t=>t.id===ID && t.pw===PW);
    if(te){
      const cfgRes = te.ssid ? getConfigForSsid(te.ssid) : {config:{...DEFAULT_CFG}};
      const { pw:_omit, ...teacher } = te;
      return { success:true, role:'TEACHER', teacher, subjects:[], config:cfgRes.config };
    }

    // 3. 학생 목록에 없는 신규 학생
    if(!isKnownStudent){ const st = asStudent(); if(st) return st; }
  }catch(_){}
  return { success:false, message:'ID 또는 비밀번호가 올바르지 않습니다.' };
}

// ================= SIGNATURE =================
function submitCanvasSignature(studentId, pw, name, school, subject, dataUrl) {
  try {
    const SID = _s(studentId), PW = _s(pw), SUB = _s(subject);
    const { homes } = openStudentHomesOrThrow(SID, PW, _subjectSsids_(SID, SUB));

    const m = /^data:image\/png;base64,(.+)$/.exec(_s(dataUrl));
    if(!m) throw new Error('서명 이미지 형식이 올바르지 않습니다.');

    // 이 과목이 들어 있는 시트에 서명 기록
    const home = homes.find(h => (h.subjects||[]).includes(SUB)) || homes[0];
    const ssid = home.ssid;
    const ss = openSSOrThrow(ssid);

    const teachers = _getTeachersCached_();
    const teacher = teachers.find(t => t.ssid === ssid);
    if(!teacher) throw new Error('담당 교사를 찾을 수 없습니다.');

    // 드라이브 저장
    const rootName = '서명파일';
    const folderName = teacher.id || 'unknown';
    let root = DriveApp.getFoldersByName(rootName);
    let rf = root.hasNext() ? root.next() : DriveApp.createFolder(rootName);
    let tfIter = rf.getFoldersByName(folderName);
    let tf = tfIter.hasNext() ? tfIter.next() : rf.createFolder(folderName);

    const blob = Utilities.newBlob(Utilities.base64Decode(m[1]), 'image/png', `${SID}_${Date.now()}.png`);
    const file = tf.createFile(blob);
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);

    let sh = ss.getSheetByName(SHEETS.SIGNATURES);
    if(!sh) { sh = ss.insertSheet(SHEETS.SIGNATURES); sh.appendRow(['ID','이름','학교','과목','파일','URL','일시']); }
    sh.appendRow([SID, _s(name), _s(school), SUB, file.getName(), file.getUrl(), new Date()]);

    return { success:true, fileUrl:file.getUrl() };
  } catch (e) {
    return { success:false, message:e.message };
  }
}

function updateTeacherSsid(teacherId, pw, newSsid) {
  try {
    teacherId = _s(teacherId); pw = _s(pw);
    const rawId = _s(newSsid);
    if (!rawId) throw new Error('ID를 입력해주세요.');

    const masterId = getTeacherMasterSsidOrThrow();
    const ss = SpreadsheetApp.openById(masterId);
    const sheet = ss.getSheetByName('Teachers');
    const data = sheet.getDataRange().getValues();

    let foundRow = -1;
    const headers = data[0].map(_s);
    const idIdx = headers.indexOf('ID');
    const pwIdx = headers.indexOf('PW');
    const ssidIdx = headers.indexOf('SpreadsheetID');

    if (idIdx < 0 || ssidIdx < 0) throw new Error('Teachers 시트 양식이 올바르지 않습니다.');

    for (let i = 1; i < data.length; i++) {
      if (_s(data[i][idIdx]) === teacherId && _s(data[i][pwIdx]) === pw) {
        foundRow = i + 1;
        break;
      }
    }

    if (foundRow === -1) throw new Error('교사 정보를 찾을 수 없습니다.');

    sheet.getRange(foundRow, ssidIdx + 1).setValue(rawId);
    CacheService.getScriptCache().remove('TEACHERS_V1');

    return { success: true };
  } catch (e) {
    return { success: false, message: e.message };
  }
}

// ================= SETUP & TRIGGERS =================
function keepAlive(){ try{ const url=_prop().getProperty('WEBAPP_URL'); if(url) UrlFetchApp.fetch(url+'?ping=1',{muteHttpExceptions:true}); }catch(_){} }

// [선택] 응답 속도 개선용 — 에디터에서 한 번 실행하면 5분마다 서버를 깨워 둠
function setupTriggersAndPrime() {
  const URL = 'https://script.google.com/macros/s/AKfycbw84D_aPD_8aK28NF5qDUGvONzl8fahiZp84LyTAobX00MACctIzFSwrPt1pMHwkrTF/exec';
  _prop().setProperty('WEBAPP_URL', URL);

  const all = ScriptApp.getProjectTriggers();
  for(const t of all) if(t.getHandlerFunction() === 'keepAlive') ScriptApp.deleteTrigger(t);

  ScriptApp.newTrigger('keepAlive').timeBased().everyMinutes(5).create();
}

// [선택] 시트 변경 자동 반영 — 에디터에서 한 번 실행하면 10분마다 rebuildStudentIndex 가 자동 실행됨
// (학생 ID·비밀번호·이름·과목, 관리자·교사 계정 변경이 최대 10분 안에 반영)
function setupAutoRebuild() {
  for(const t of ScriptApp.getProjectTriggers()) if(t.getHandlerFunction() === 'rebuildStudentIndex') ScriptApp.deleteTrigger(t);
  ScriptApp.newTrigger('rebuildStudentIndex').timeBased().everyMinutes(10).create();
  rebuildStudentIndex();
}
// 자동 반영 끄기
function removeAutoRebuild() {
  for(const t of ScriptApp.getProjectTriggers()) if(t.getHandlerFunction() === 'rebuildStudentIndex') ScriptApp.deleteTrigger(t);
}
