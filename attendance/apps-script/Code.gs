/**
 * 출퇴근 기록 시스템 (구글 시트 + Apps Script)
 *
 * 탭 구성 (setup 실행 시 자동 생성)
 *  - 직원 : 이름 | PIN(4자리) | 시급(원) | 사용(체크) | 연차(일, 1년) | 생일(MM-DD) 
 *  - 근무표 : 이름 | 요일(월수금·평일·매일) 또는 날짜 | 시작 | 끝 | 메모  ← 파트타임 등 (적힌 사람은 이 일정 기준으로 미출근 알림)
 *  - 공지 : 내용 | 시작일(선택) | 종료일(선택)  ← 출퇴근 단말기 화면에 표시
 *  - 기록 : 시각 | 이름 | 구분(출근/퇴근/휴가) | 단말기 | 비고   ← 관리자가 직접 고쳐도 됩니다
 *          (비고가 '외근'인 출근은 외근으로 표시, 구분 '휴가'는 그날 휴가)
 *  - 설정 : 정규 출퇴근 시각, 점심, 가산율 등
 *  - 휴일 : 날짜 | 이름  (일요일은 자동, 공휴일은 setup 때 구글 캘린더에서 가져옴)
 *    토요일은 '토요일 정규 퇴근'(기본 14:00) 이후가 연장근무
 *  - YYYY-MM 집계 : 메뉴 [근태 → 집계]로 생성
 *
 * 설정 방법은 attendance/SETUP.md 참고.
 */
const KEY = 'CHANGE-ME-to-a-long-random-string';
const TZ = 'Asia/Seoul';

const DEFAULT_SETTINGS = [
  ['회사명', '우리 회사', '단말기 화면 위에 표시'],
  ['정규 출근', '09:00', ''],
  ['정규 퇴근', '18:00', '평일: 이 시각 이후 근무가 연장근무'],
  ['토요일 정규 퇴근', '14:00', '토요일: 이 시각 이후가 연장근무 (비우면 토요일 전체를 휴일근무로 계산)'],
  ['점심 시작', '12:00', '근무시간에서 빠짐'],
  ['점심 끝', '13:00', ''],
  ['연장 인정 단위(분)', 1, '근로기준법상 실제 일한 시간은 분 단위로 모두 인정 (계산은 항상 1분 단위)'],
  ['연장 가산율', 1.5, '연장 1시간 수당 = 시급 × 이 값'],
  ['야간 가산율', 0.5, '22:00~06:00 근무에 추가 (5인 미만 사업장이면 0으로)'],
  ['휴일 가산율(8시간 이내)', 1.5, '주말·휴일 근무'],
  ['휴일 가산율(8시간 초과)', 2.0, ''],
  ['중복 기록 무시(분)', 2, '같은 사람이 이 시간 안에 다시 찍으면 무시'],
  ['반대 기록 막기(분)', 3, '자동 모드에서 출근(퇴근) 직후 이 시간 안에 다시 인증하면 반대로 찍지 않음 (카메라 앞에 그대로 있을 때 잘못 찍히는 것 막기). 0이면 끔'],
  ['요약 메일 받을 주소', '', '매달 1일 아침 지난달 근태 요약을 보낼 주소. 비우면 이 스크립트 주인 메일, 여러 명은 쉼표로, "끔"이면 안 보냄'],
  ['관리자 PIN', '', '단말기 ⚙(설정·관리자 화면)를 열 때 묻는 숫자 4자리. 비우면 누구나 열 수 있어요'],
  ['관리자 이름', '', '얼굴 인증으로 ⚙(관리자 화면)를 열 수 있는 직원 이름 — 쉼표로 여러 명 (얼굴 등록이 되어 있어야 함)'],
  ['단말기 꺼짐 알림(분)', 30, '단말기가 이 시간 넘게 연결되지 않으면 요약 메일 주소로 알림 (다시 켜지면 한 번 더 알림). 0이면 끔'],
  ['출퇴근 음성 인사', '켬', '출퇴근하면 단말기가 「○○님 출근했어요」처럼 말해요. 끔이면 소리 없이 (딩동 소리는 그대로)'],
  ['마감한 달', '', '이 달(yyyy-MM)까지는 기록을 고치거나 지울 수 없어요 — 급여 정산 뒤 관리자 화면 「지난달 마감」으로 채워져요. 비우면 잠금 없음'],
  ['휴가 승인', '켬', '켬이면 직원이 예약한 휴가·반차는 관리자가 승인해야 적용돼요 (신청하면 요약 메일 주소로 알림). 끔이면 바로 확정'],
  ['주간 요약 메일', '켬', '월요일 아침 8시에 지난주(월~일) 사람별 근무·연장·지각·퇴근 누락·미출근을 요약 메일 주소로. 끔이면 안 보냄'],
  ['자동 백업(일)', 7, '이 날짜마다 시트 전체 사본을 구글 드라이브 「출퇴근 백업」 폴더에 저장 (최근 8개만 남김). 0이면 끔'],
  ['퇴근 깜빡 알림(분)', 60, '퇴근 시각(근무표 또는 정규 퇴근)에서 이만큼 지나도 출근 상태면 요약 메일 주소로 알림. 0이면 끔'],
  ['지각 알림(분)', 30, '출근 예정 시각(근무표 또는 정규 출근)에서 이만큼 지나도 아무 기록이 없으면 요약 메일 주소로 알림 (사람마다 하루 한 번). 0이면 끔']
];

function doGet(e) {
  const p = (e && e.parameter) || {};
  if (p.key !== KEY) return json_({ ok: false, error: 'unauthorized' });
  try {
    if (p.action === 'punch') return json_(punch_(p));
    if (p.action === 'me') return json_(me_(p));
    if (p.action === 'auth') return json_(auth_(p));
    if (p.action === 'reserve') return json_(reserve_(p));
    if (p.action === 'unreserve') return json_(unreserve_(p));
    if (p.action === 'faces') return json_(faces_());
    if (p.action === 'faceDel') return json_(faceDel_(p));
    if (p.action === 'pinChange') return json_(pinChange_(p));
    if (p.action === 'pinReset') return json_(pinReset_(p));
    if (p.action === 'admin') return json_(admin_(p));
    if (p.action === 'absent') return json_(absentReason_(p));
    if (p.action === 'faceFail') return json_(faceFail_(p));
    if (p.action === 'noticeAck') return json_(noticeAck_(p));
    if (p.action === 'monthOk') return json_(monthOk_(p));
    if (p.action === 'adminData') return json_(adminData_(p));
    if (p.action === 'adminOp') return json_(adminOp_(p));
    return json_(init_(p));
  } catch (err) {
    return json_({ ok: false, error: String(err.message || err) });
  }
}

// 얼굴 등록은 데이터가 길어서 POST (본문 JSON에 key 포함)
function doPost(e) {
  let p = {};
  try { p = JSON.parse((e && e.postData && e.postData.contents) || '{}'); } catch (_) {}
  if (p.key !== KEY) return json_({ ok: false, error: 'unauthorized' });
  try {
    if (p.action === 'faceSet') return json_(faceSet_(p));
    if (p.action === 'faceLearn') return json_(faceLearn_(p));
    if (p.action === 'pinForce') return json_(pinForce_(p));
    return json_({ ok: false, error: '알 수 없는 동작' });
  } catch (err) {
    return json_({ ok: false, error: String(err.message || err) });
  }
}

/* ---------- 시트 ---------- */
function book_() {
  const id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  return id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
}

function sheet_(name) {
  const sh = book_().getSheetByName(name);
  if (!sh) throw new Error('"' + name + '" 탭이 없어요. 편집기에서 setup을 먼저 실행하세요.');
  return sh;
}

function settings_() {
  const rows = sheet_('설정').getDataRange().getValues();
  const s = {};
  rows.slice(1).forEach(r => { s[String(r[0]).trim()] = r[1]; });
  const num = (k, d) => { const v = parseFloat(s[k]); return isNaN(v) ? d : v; };
  return {
    company: String(s['회사명'] || ''),
    start: hm_(s['정규 출근'], 540),
    end: hm_(s['정규 퇴근'], 1080),
    satEnd: ('토요일 정규 퇴근' in s) ? (String(s['토요일 정규 퇴근']).trim() ? hm_(s['토요일 정규 퇴근'], 840) : null) : 840,
    lunchS: hm_(s['점심 시작'], 720),
    lunchE: hm_(s['점심 끝'], 780),
    unit: 1, // 근로기준법: 연장근로를 30분 단위로 내리면 임금 체불 → 항상 1분 단위
    otRate: num('연장 가산율', 1.5),
    nightRate: num('야간 가산율', 0.5),
    hol8: num('휴일 가산율(8시간 이내)', 1.5),
    holOver: num('휴일 가산율(8시간 초과)', 2.0),
    dup: num('중복 기록 무시(분)', 2),
    flip: num('반대 기록 막기(분)', 3),
    mailTo: String(s['요약 메일 받을 주소'] || '').trim(),
    adminPin: pin_(s['관리자 PIN']),
    adminNames: String(s['관리자 이름'] || '').split(/[,，\s]+/).map(x => x.trim()).filter(Boolean),
    forgotMin: num('퇴근 깜빡 알림(분)', 60),
    lateAlert: num('지각 알림(분)', 30),
    downMin: num('단말기 꺼짐 알림(분)', 30),
    backupDays: num('자동 백업(일)', 7),
    weekly: String(s['주간 요약 메일'] == null ? '켬' : s['주간 요약 메일']).trim() !== '끔',
    closed: (v => v instanceof Date ? Utilities.formatDate(v, TZ, 'yyyy-MM') : (/^\d{4}-\d{2}$/.test(String(v || '').trim()) ? String(v).trim() : ''))(s['마감한 달']),
    vacApprove: String(s['휴가 승인'] == null ? '켬' : s['휴가 승인']).trim() !== '끔',
    voice: String(s['출퇴근 음성 인사'] == null ? '켬' : s['출퇴근 음성 인사']).trim() !== '끔'
  };
}

// '09:00' 문자열 또는 시트가 시간으로 바꾼 Date → 하루 중 분
function hm_(v, def) {
  if (v instanceof Date) return v.getHours() * 60 + v.getMinutes();
  const m = String(v || '').match(/(\d{1,2})\s*:\s*(\d{2})/);
  return m ? (+m[1]) * 60 + (+m[2]) : def;
}

function staff_() {
  const sh = sheet_('직원');
  const n = sh.getLastRow();
  if (n < 2) return [];
  if (!String(sh.getRange(1, 5).getValue()).trim()) { // 예전 시트에 새 칸 머리글 추가
    sh.getRange(1, 5, 1, 2).setValues([['연차(일)', '생일(MM-DD)']]).setFontWeight('bold').setBackground('#eef2f7');
    sh.getRange('F2:F100').setNumberFormat('@');
  }
  if (!String(sh.getRange(1, 7).getValue()).trim()) sh.getRange(1, 7).setValue('입사일(연차 자동)').setFontWeight('bold').setBackground('#eef2f7');
  return sh.getRange(2, 1, n - 1, 7).getValues()
    .filter(r => String(r[0]).trim() && r[3] !== false)
    .map(r => {
      const hire = hireDay_(r[6]);
      return { name: String(r[0]).trim(), pin: pin_(r[1]), wage: +r[2] || 0, leave: r[4] === '' ? null : +r[4] || 0, bday: md_(r[5]), hire: hire };
    });
}

// 입사일 칸 → 'yyyy-MM-dd' (날짜, 20260101, 2026-01-01, 2026.1.1, 2026/01/01 모두)
function hireDay_(v) {
  if (v instanceof Date) return day_(v);
  const m = String(v == null ? '' : v).trim().match(/^(\d{4})(?:[-./\s]*)(\d{1,2})(?:[-./\s]*)(\d{1,2})\.?$/);
  if (!m || +m[2] < 1 || +m[2] > 12 || +m[3] < 1 || +m[3] > 31) return '';
  return m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2);
}

// 생일 칸 → 'MM-dd' (시트가 날짜로 바꾼 값, '3/15', '03-15', '1990-03-15' 모두)
function md_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, TZ, 'MM-dd');
  const m = String(v || '').match(/(\d{1,2})\s*[-./월]\s*(\d{1,2})\s*일?\s*$/);
  return m ? ('0' + m[1]).slice(-2) + '-' + ('0' + m[2]).slice(-2) : '';
}

// 근로기준법 제60조 연차: 입사 1년 미만 → 한 달 개근마다 1일(최대 11일), 1년 이상 → 15일 + 2년마다 1일(최대 25일)
// 반환 { total, from }: from = 이 연차를 세기 시작하는 날 (1년 미만은 입사일, 이후는 최근 입사 기념일)
function legalLeave_(hire, now) {
  const h = Utilities.parseDate(hire, TZ, 'yyyy-MM-dd'), y0 = h.getFullYear(), m0 = h.getMonth(), d0 = h.getDate();
  const ny = +Utilities.formatDate(now, TZ, 'yyyy'), nm = +Utilities.formatDate(now, TZ, 'M') - 1, nd = +Utilities.formatDate(now, TZ, 'd');
  let months = (ny - y0) * 12 + (nm - m0); if (nd < d0) months--;
  if (months < 0) return { total: 0, from: hire };
  const years = Math.floor(months / 12);
  if (years < 1) return { total: Math.min(11, months), from: hire };
  const ann = Utilities.formatDate(new Date(y0 + years, m0, d0, 12), TZ, 'yyyy-MM-dd');
  return { total: Math.min(25, 15 + Math.floor((years - 1) / 2)), from: ann };
}
// 사람의 연차 { total, used } — 연차 칸에 숫자가 있으면 그 값(올해 사용), 비우고 입사일만 있으면 법정 계산
function leaveOf_(s, now) {
  if (s.leave != null) return { total: s.leave, used: leaveUsed_(now.getFullYear())[s.name] || 0 };
  if (!s.hire) return null;
  const L = legalLeave_(s.hire, now);
  return { total: L.total, used: leaveUsedSince_(s.name, L.from), legal: true, from: L.from };
}
function leaveUsedSince_(name, from) {
  const sh = sheet_('기록'), n = sh.getLastRow(); let used = 0;
  if (n >= 2) sh.getRange(2, 1, n - 1, 5).getValues().forEach(r => {
    if (!(r[0] instanceof Date) || String(r[2]).trim() !== '휴가' || String(r[1]).trim() !== name || day_(r[0]) < from) return;
    used += String(r[4]).trim() === '반차' ? 0.5 : 1;
  });
  return used;
}

// 올해 쓴 연차 (휴가 1, 반차 0.5) — 5분 캐시
function leaveUsed_(year) {
  const cache = CacheService.getScriptCache(), ck = 'leave_' + year, hit = cache.get(ck);
  if (hit) return JSON.parse(hit);
  const sh = sheet_('기록'), n = sh.getLastRow(), used = {};
  if (n >= 2) sh.getRange(2, 1, n - 1, 5).getValues().forEach(r => {
    if (!(r[0] instanceof Date) || String(r[2]).trim() !== '휴가' || Utilities.formatDate(r[0], TZ, 'yyyy') !== String(year)) return;
    const nm = String(r[1]).trim();
    used[nm] = (used[nm] || 0) + (String(r[4]).trim() === '반차' ? 0.5 : 1);
  });
  cache.put(ck, JSON.stringify(used), 300);
  return used;
}

// 오늘 근무표 (이름 → {start, end, memo, off}) — 근무표 탭에 한 줄이라도 있는 사람만
function schedules_(today) {
  const out = { has: {}, today: {}, off: {} };
  if (schedRows_ === null) {
    const sh = book_().getSheetByName('근무표');
    schedRows_ = !sh || sh.getLastRow() < 2 ? [] : sh.getRange(2, 1, sh.getLastRow() - 1, 5).getValues().filter(r => String(r[0]).trim());
  }
  if (!schedRows_.length) return out;
  const ymd = day_(today), wd = '일월화수목금토'.charAt(+Utilities.formatDate(today, TZ, 'u') % 7);
  const t = v => v instanceof Date ? Utilities.formatDate(v, TZ, 'HH:mm') : String(v || '').trim();
  const rows = schedRows_;
  const dated = {}, weekly = {};
  rows.forEach(r => {
    const nm = String(r[0]).trim(); out.has[nm] = true;
    const when = r[1] instanceof Date ? day_(r[1]) : String(r[1] || '').trim();
    const item = { start: t(r[2]), end: t(r[3]), memo: String(r[4] || '').trim() };
    item.off = /쉼|휴무|없음/.test(item.start);
    if (/^\d{4}-\d{2}-\d{2}$/.test(when)) { if (when === ymd) dated[nm] = item; return; }
    const days = when === '매일' ? '일월화수목금토' : when === '평일' ? '월화수목금' : when === '주말' ? '토일' : when;
    if (days.indexOf(wd) >= 0) weekly[nm] = item;
  });
  Object.keys(out.has).forEach(nm => { const x = dated[nm] || weekly[nm]; if (x && !x.off) out.today[nm] = x; else out.off[nm] = true; });
  return out;
}
let schedRows_ = null;

/* ---------- 미출근 (결근) ----------
 * 출근해야 하는 날(평일 · 근무표에 있는 날, 일요일·휴일 제외)에 출근·휴가 기록이 하나도 없으면 미출근.
 * 오늘은 12시가 지나야 미출근. 토요일은 근무표에 있는 사람만. 처음 기록이 생긴 날 이전은 세지 않음. */
function absentSheet_() { return mk_(book_(), '미출근 사유', ['날짜', '이름', '사유', '입력 시각'], sh => { sh.getRange('A2:A1000').setNumberFormat('@'); sh.setColumnWidth(3, 260); }); }
function absentReasons_() {
  const sh = absentSheet_(), n = sh.getLastRow(), m = {};
  if (n >= 2) sh.getRange(2, 1, n - 1, 3).getValues().forEach(r => { const d = dstr_(r[0]); if (d) m[String(r[1]).trim() + '|' + d] = String(r[2] || ''); });
  return m;
}
function workday_(name, d, st) {
  const kind = kindOf_(d, st);
  if (kind === 'holiday') return false;
  const sc = schedules_(d);
  if (sc.has[name]) return !!sc.today[name];
  return kind === 'weekday';
}
// 이번 달 1일 ~ 오늘의 미출근 날짜 [{d, wd, reason}]
function absentDays_(name, now, recsAll) {
  const st = settings_(), today = day_(now), afterNoon = minOfDay_(now) >= 12 * 60;
  const all = recsAll || recent_(5000);
  const mine = all.filter(r => r.name === name);
  if (!mine.length) return [];
  const first = day_(mine[0].t), have = {};
  mine.forEach(r => { have[day_(r.t)] = true; });
  const reasons = absentReasons_(), out = [];
  const y = +Utilities.formatDate(now, TZ, 'yyyy'), mo = +Utilities.formatDate(now, TZ, 'M');
  for (let dd = 1; dd <= 31; dd++) {
    const d = new Date(y, mo - 1, dd, 12);
    if (d.getMonth() !== mo - 1) break;
    const ds = day_(d);
    if (ds > today || ds < first) continue;
    if (ds === today && !afterNoon) continue;
    if (have[ds] || !workday_(name, d, st)) continue;
    out.push({ d: ds, wd: '일월화수목금토'.charAt(d.getDay()), reason: reasons[name + '|' + ds] || '' });
  }
  return out;
}
// 미출근 사유 쓰기 (본인 인증)
function absentReason_(p) {
  const name = String(p.name || '').trim();
  const bad = authOf_(name, p);
  if (bad) return bad;
  const date = String(p.date || ''), reason = String(p.reason || '').trim().slice(0, 200);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, error: '날짜 형식 오류' };
  if (!reason) return { ok: false, error: '사유를 적어 주세요' };
  const now = new Date();
  if (!absentDays_(name, now).some(x => x.d === date)) return { ok: false, error: '그날은 미출근 날이 아니에요' };
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const sh = absentSheet_(), n = sh.getLastRow();
    const rows = n >= 2 ? sh.getRange(2, 1, n - 1, 2).getValues() : [];
    const i = rows.findIndex(r => dstr_(r[0]) === date && String(r[1]).trim() === name);
    if (i >= 0) sh.getRange(i + 2, 3, 1, 2).setValues([[reason, now]]);
    else sh.appendRow([date, name, reason, now]);
  } finally { lock.releaseLock(); }
  return { ok: true, name: name, date: date, absent: absentDays_(name, now) };
}

// 단말기 연결 기록 (5분에 한 번만 저장)
// 단말기 살아 있음 기록. id(단말기마다 고유)가 있으면 이름이 바뀌어도 같은 단말기로 봄
function heartbeat_(device, id, ver, q) {
  device = String(device || '').trim().slice(0, 30);
  ver = String(ver || '').slice(0, 12); q = Math.max(0, Math.min(999, +q || 0));
  id = String(id || '').replace(/[^\w-]/g, '').slice(0, 40);
  if (!device || !id) return; // 고유 ID가 있는 단말기만 (점검용 호출은 기록 안 함)
  const k = 'id:' + id;
  const cache = CacheService.getScriptCache();
  const ck = 'hbw_' + k + '|' + device + '|' + ver + '|' + q;
  if (cache.get(ck)) return; // 이름·버전·저장 기록 수가 바뀌면 바로 반영
  cache.put(ck, '1', 280);
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(3000)) return;
  try {
    const props = PropertiesService.getScriptProperties();
    const hb = JSON.parse(props.getProperty('HB') || '{}');
    if (id) {
      // 예전 방식(이름으로만 기록)과 같은 이름은 정리
      Object.keys(hb).forEach(x => { if (typeof hb[x] === 'string') delete hb[x]; });
      hb[k] = { n: device, t: new Date().toISOString(), v: ver, q: q };
    } else hb[k] = new Date().toISOString();
    props.setProperty('HB', JSON.stringify(hb));
  } finally { lock.releaseLock(); }
}
function devices_() {
  const hb = JSON.parse(PropertiesService.getScriptProperties().getProperty('HB') || '{}'), now = Date.now();
  return Object.keys(hb).filter(k => typeof hb[k] === 'object').map(k => {
    const v = hb[k], name = typeof v === 'string' ? k : v.n, last = typeof v === 'string' ? v : v.t;
    return { name: name, last: last, min: Math.round((now - new Date(last).getTime()) / 60000), ver: (typeof v === 'object' && v.v) || '', q: (typeof v === 'object' && v.q) || 0 };
  }).filter(d => d.min < 3 * 1440); // 3일 넘게 안 보인 단말기는 치움
}

function notices_(today) {
  const sh = book_().getSheetByName('공지');
  if (!sh || sh.getLastRow() < 2) return [];
  const ymd = day_(today), d = v => v instanceof Date ? day_(v) : String(v || '').trim();
  return sh.getRange(2, 1, sh.getLastRow() - 1, 3).getValues()
    .filter(r => String(r[0]).trim() && (!d(r[1]) || d(r[1]) <= ymd) && (!d(r[2]) || d(r[2]) >= ymd))
    .map(r => String(r[0]).trim().slice(0, 120)).slice(0, 5);
}

// 최근 7일(오늘 제외) 퇴근 누락: 그날 마지막 기록이 출근
function missingOuts_(recs, today) {
  const t0 = day_(today), from = day_(new Date(today.getTime() - 7 * 86400000)), g = {};
  recs.forEach(r => { const d = day_(r.t); if (d >= t0 || d < from || r.type === '휴가') return; const k = r.name + '|' + d; (g[k] = g[k] || []).push(r); });
  return Object.keys(g).map(k => {
    const list = g[k], last = list[list.length - 1];
    if (last.type !== '출근') return null;
    return { name: last.name, date: day_(last.t), wd: '일월화수목금토'.charAt(+Utilities.formatDate(last.t, TZ, 'u') % 7), in: clock_(last.t) };
  }).filter(Boolean).sort((a, b) => a.date < b.date ? 1 : -1).slice(0, 10);
}

function pin_(v) { const s = String(v == null ? '' : v).trim(); return s && /^\d+$/.test(s) ? s.padStart(4, '0') : s; }

// 최근 기록 (오늘 상태 확인용)
function recent_(limit) {
  const sh = sheet_('기록');
  const n = sh.getLastRow();
  if (n < 2) return [];
  const from = Math.max(2, n - limit + 1);
  return sh.getRange(from, 1, n - from + 1, 5).getValues()
    .map((r, i) => ({ row: from + i, r: r }))
    .filter(x => x.r[0] instanceof Date && String(x.r[1]).trim())
    .map(x => ({ t: x.r[0], name: String(x.r[1]).trim(), type: String(x.r[2]).trim(), src: String(x.r[3] || '').trim(), note: String(x.r[4] || '').trim(), row: x.row }))
    .sort((a, b) => a.t - b.t); // 관리자가 시각을 고치거나 오프라인 기록이 늦게 들어와도 시각 순서로
}

// 오늘 기록 → 상태: in(근무) | field(외근) | out(퇴근) | vac(휴가) | half(반차) | none
function stateOf_(mine) {
  const last = mine[mine.length - 1];
  if (!last) return 'none';
  if (last.type === '휴가') return last.note === '반차' ? 'half' : 'vac';
  if (last.type === '출근') return last.note === '외근' ? 'field' : 'in';
  return last.note === '조퇴' ? 'early' : 'out';
}

function day_(d) { return Utilities.formatDate(d, TZ, 'yyyy-MM-dd'); }
function clock_(d) { return Utilities.formatDate(d, TZ, 'HH:mm'); }

/* ---------- 단말기 API ---------- */
function init_(p) {
  p = p || {};
  heartbeat_(p.device, p.devId, p.ver, p.q);
  try { applyDue_(false); } catch (_) {}
  const now = new Date(), today = day_(now);
  const all = recent_(1500);
  const recs = all.filter(r => day_(r.t) === today);
  const st = settings_();
  const kind = kindOf_(now, st);
  const sched = schedules_(now);
  const staff = staff_();
  const out = {
    ok: true,
    company: st.company,
    workStart: st.start, workEnd: st.end, flipMin: st.flip, voice: st.voice, adminLock: !!st.adminPin || st.adminNames.length > 0, adminNames: st.adminNames,
    dayKind: kind,
    now: now.toISOString(),
    notices: notices_(now),
    noticeKeys: notices_(now).map(noticeKey_),
    noticeAck: (() => { const a = noticeAcks_(), o = {}; Object.keys(a).forEach(k => { o[k] = Object.keys(a[k]); }); return o; })(),
    faceVer: PropertiesService.getScriptProperties().getProperty('FACE_VER') || '',
    recent: recs.slice(-8).reverse().map(r => ({ name: r.name, type: r.type === '출근' && r.note === '외근' ? '외근' : r.type === '휴가' && r.note === '반차' ? '반차' : r.type === '퇴근' && r.note === '조퇴' ? '조퇴' : r.type, time: clock_(r.t) })),
    staff: staff.map(s => {
      const mine = recs.filter(r => r.name === s.name);
      const last = mine[mine.length - 1];
      const firstIn = mine.filter(r => r.type === '출근')[0];
      const state = stateOf_(mine);
      const sc = sched.today[s.name];
      // 오늘 출근 예정 시각: 근무표가 있는 사람은 근무표대로, 아니면 정규 출근 (일요일·휴일은 없음)
      const exp = sc ? sc.start : sched.has[s.name] ? '' : kind === 'holiday' ? '' : hhmm_(st.start);
      return {
        name: s.name,
        state: state === 'field' ? 'in' : state === 'half' ? 'vac' : state === 'early' ? 'out' : state, // 단말기 화면용
        detail: state,
        since: last ? clock_(last.t) : '',
        firstIn: firstIn ? clock_(firstIn.t) : '',
        exp: exp, sched: sc ? sc.start + '~' + sc.end + (sc.memo ? ' ' + sc.memo : '') : '',
        bday: s.bday,
        // 단말기가 PIN을 바로 확인하도록 (키를 가진 단말기만 받음 · PIN 자체는 보내지 않음)
        pinH: p.full ? undefined : pinHash_(s.name, s.pin),
        temp: tempPins_()[s.name] ? true : undefined // 관리자가 준 임시 PIN → 처음 쓸 때 새 PIN으로
      };
    })
  };
  if (p.full) { // 대시보드용 추가 정보
    out.staff.forEach((x, i) => { const lv = leaveOf_(staff[i], now); if (lv) x.leave = lv; });
    out.missing = missingOuts_(all, now);
    out.devices = devices_();
    out.workEndStr = hhmm_(st.end);
  }
  return out;
}
function pinHash_(name, pin) {
  if (!pin) return '';
  const b = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, name + '|' + pin + '|' + KEY, Utilities.Charset.UTF_8);
  return b.map(x => ('0' + (x & 255).toString(16)).slice(-2)).join('');
}
function hhmm_(m) { return ('0' + Math.floor(m / 60)).slice(-2) + ':' + ('0' + (m % 60)).slice(-2); }

// PIN 확인: 틀리면 { ok:false, error }, 맞으면 null. 5번 틀리면 5분 잠김
function checkPin_(name, pin) {
  const cache = CacheService.getScriptCache();
  const failKey = 'fail_' + name;
  const fails = +(cache.get(failKey) || 0);
  if (fails >= 5) return { ok: false, error: 'PIN을 5번 틀려서 5분간 잠겼어요' };
  const person = staff_().filter(s => s.name === name)[0];
  if (!person) return { ok: false, error: '등록되지 않은 이름이에요' };
  if (!person.pin || pin_(pin) !== person.pin) {
    cache.put(failKey, String(fails + 1), 300);
    return { ok: false, error: 'PIN이 맞지 않아요', left: 4 - fails };
  }
  cache.remove(failKey);
  return null;
}

// PIN 또는 얼굴 인증(단말기가 얼굴을 확인하고 face=1로 보냄 — KEY를 가진 단말기만 가능)
function authOf_(name, p) {
  if (String(p.face || '') === '1') {
    if (!staff_().some(s => s.name === name)) return { ok: false, error: '등록되지 않은 이름이에요' };
    return null;
  }
  return checkPin_(name, p.pin);
}

// 단말기 개인 화면: 인증 후 내 현황
function auth_(p) {
  const name = String(p.name || '').trim();
  const bad = authOf_(name, p);
  if (bad) return bad;
  try { applyDue_(false); } catch (_) {}
  return me_(p);
}

// op: (없음·auto) 자동 전환 | in 출근만 | out 퇴근만 | field 외근 | back 외근→사무실 복귀 | vac 휴가 | half 반차
function punch_(p) {
  const name = String(p.name || '').trim();
  const bad = authOf_(name, p);
  if (bad) return bad;
  const op = String(p.op || 'auto');
  const queued = String(p.queued || '') === '1';
  const device = (String(p.device || '단말기').slice(0, 24) || '단말기') + (String(p.face || '') === '1' ? '·얼굴' : '') + (queued ? '·오프라인' : '');
  if (['field', 'back', 'vac', 'half', 'early', 'undo'].indexOf(op) >= 0) return admin_({ name: name, op: op === 'back' ? 'in' : op }, device);

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    let now = new Date();
    if (queued) { // 인터넷이 끊겼을 때 단말기에 저장해 둔 기록: 그때 시각으로 (48시간 안, 미래 안 됨)
      const at = new Date(+p.at);
      if (isNaN(at) || at > new Date(now.getTime() + 120000) || now - at > 48 * 3600e3) return { ok: false, error: '저장된 기록 시각이 맞지 않아요', drop: true };
      if (isClosed_(day_(at))) return { ok: false, error: '마감한 달의 기록이라 넣지 못했어요 (' + clock_(at) + ')', drop: true };
      if (recent_(800).some(r => r.name === name && Math.abs(r.t - at) < 60000)) return { ok: true, dup: true, name: name, type: '', time: clock_(at) }; // 이미 들어감
      now = at;
    }
    const st = settings_();
    const mine = recent_(800).filter(r => r.name === name && day_(r.t) === day_(now) && r.t <= now);
    const last = mine[mine.length - 1];
    // 같은 동작을 연달아 누른 것만 중복으로 무시 (출근 직후 퇴근처럼 다른 동작은 그대로 기록)
    const want = op === 'in' ? '출근' : op === 'out' ? '퇴근' : (last && last.type === '출근' ? '퇴근' : '출근');
    if (last && last.type === want && now - last.t < st.dup * 60000) {
      return { ok: true, dup: true, name: name, type: last.type, time: clock_(last.t) };
    }
    // 자동 모드: 방금 출근(퇴근)한 사람이 바로 다시 인증되면 반대로 찍지 않음 (다른 단말기에서 찍힌 것도)
    if (!queued && String(p.auto || '') === '1' && st.flip > 0 && last && last.type !== want && (last.type === '출근' || last.type === '퇴근') && now - last.t < st.flip * 60000) {
      const left = Math.max(1, Math.ceil((st.flip * 60000 - (now - last.t)) / 60000));
      return { ok: false, recent: true, name: name, type: last.type, time: clock_(last.t), error: '방금 ' + last.type + '했어요 (' + clock_(last.t) + ') · 잘못 찍힌 게 아니면 ' + left + '분 뒤에 다시 해 주세요' };
    }
    let type = last && last.type === '출근' ? '퇴근' : '출근';
    if (op === 'in') {
      if (last && last.type === '출근') return { ok: false, error: '이미 ' + (last.note === '외근' ? '외근' : '근무') + ' 중이에요 (' + clock_(last.t) + ' 출근)' };
      type = '출근';
    } else if (op === 'out') {
      if (!last || last.type !== '출근') return { ok: false, error: '오늘 출근 기록이 없어요' };
      type = '퇴근';
    }
    sheet_('기록').appendRow([now, name, type, device, '']);

    const res = { ok: true, name: name, type: type, time: clock_(now) };
    if (type === '퇴근') {
      const firstIn = mine.filter(r => r.type === '출근')[0];
      if (firstIn) {
        res.since = clock_(firstIn.t);
        const ot = overtimeOf_(minOfDay_(firstIn.t), minOfDay_(now), st, kindOf_(now, st));
        res.workMin = ot.work; res.otMin = Math.floor(ot.ot / st.unit) * st.unit; res.holiday = ot.holiday; // 집계와 같은 단위로 내림
      }
    } else {
      const m = minOfDay_(now);
      if (kindOf_(now, st) !== 'holiday' && m > st.start && !mine.length) res.lateMin = m - st.start;
      // 오늘 첫 출근인데 지난 근무일 마지막 기록이 출근이면 → 그날 퇴근을 안 찍음
      if (!mine.length) {
        const prev = recent_(800).filter(r => r.name === name && day_(r.t) < day_(now)).pop();
        if (prev && prev.type === '출근' && now - prev.t < 7 * 864e5) res.missPrev = { date: Utilities.formatDate(prev.t, TZ, 'M/d'), in: clock_(prev.t) };
      }
    }
    return res;
  } finally {
    lock.releaseLock();
  }
}

/* ---------- 대시보드에서 대신 처리 (PIN 없이 KEY로만 — 기록 비고에 '대시보드'로 남음) ----------
 * op: in(출근) | out(퇴근) | field(외근 출근) | vac(오늘 휴가) | undo(오늘 마지막 기록 삭제) */
function admin_(p, src) {
  src = src || '대시보드';
  const by = src === '대시보드' ? '대시보드' : ''; // 단말기에서 본인 PIN으로 한 건 비고를 비움
  const name = String(p.name || '').trim(), op = String(p.op || '');
  if (!staff_().some(s => s.name === name)) return { ok: false, error: '직원 탭에 없는 이름이에요' };
  if (src === '대시보드' && op !== 'fixout') { const bad = checkPin_(name, p.pin); if (bad) return bad; } // 대시보드에서도 본인 PIN 필요
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try { return adminCore_(name, op, src, by, p, new Date()); } finally { lock.releaseLock(); }
}
// 잠금 없이 처리 (부르는 쪽에서 잠금). now = 기록할 시각
function adminCore_(name, op, src, by, p, now) {
  {
    const sh = sheet_('기록');
    const mine = recent_(800).filter(r => r.name === name && day_(r.t) === day_(now));
    const last = mine[mine.length - 1];
    if (op === 'undo') {
      if (!last) return { ok: false, error: '오늘 지울 기록이 없어요' };
      sh.deleteRow(last.row);
      if (last.type === '휴가') CacheService.getScriptCache().remove('leave_' + now.getFullYear());
      return { ok: true, name: name, undone: last.type + ' ' + clock_(last.t) };
    }
    if (op === 'fixout') { // 지난 날 퇴근 누락 고치기: date=yyyy-MM-dd, time=HH:mm
      const date = String(p.date || ''), tm = String(p.time || '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{1,2}:\d{2}$/.test(tm)) return { ok: false, error: '날짜·시각 형식 오류' };
      const stC = settings_(); if (isClosed_(date, stC)) return { ok: false, error: closedMsg_(stC) };
      const dayRecs = recent_(1500).filter(r => r.name === name && day_(r.t) === date);
      const lastD = dayRecs[dayRecs.length - 1];
      if (!lastD || lastD.type !== '출근') return { ok: false, error: '그날은 퇴근 누락이 아니에요' };
      const when = Utilities.parseDate(date + ' ' + tm, TZ, 'yyyy-MM-dd H:mm');
      if (when <= lastD.t) return { ok: false, error: '퇴근 시각이 출근(' + clock_(lastD.t) + ')보다 늦어야 해요' };
      if (when > now) return { ok: false, error: '아직 오지 않은 시각이에요' };
      sh.appendRow([when, name, '퇴근', '대시보드', '사후 입력']);
      return { ok: true, name: name, type: '퇴근', time: date.slice(5).replace('-', '/') + ' ' + tm };
    }
    const map = { in: ['출근', by], out: ['퇴근', by], early: ['퇴근', '조퇴'], field: ['출근', '외근'], vac: ['휴가', by], half: ['휴가', '반차'] };
    const m = map[op];
    if (!m) return { ok: false, error: '알 수 없는 동작' };
    if ((op === 'out' || op === 'early') && (!last || last.type !== '출근')) return { ok: false, error: '출근 기록이 없어서 퇴근 처리할 수 없어요' };
    if ((op === 'in' || op === 'field') && last && last.type === '출근' && (last.note === '외근') === (op === 'field')) return { ok: false, error: '이미 ' + (op === 'field' ? '외근' : '근무') + ' 중이에요' };
    if ((op === 'vac' || op === 'half') && mine.some(r => r.type === '휴가')) return { ok: false, error: '이미 휴가·반차로 처리돼 있어요' };
    if (op === 'vac' || op === 'half') CacheService.getScriptCache().remove('leave_' + now.getFullYear());
    // 근무 중에 외근↔출근 전환은 퇴근 없이 바로 바꾸면 근무시간이 끊기므로, 기존 출근 행의 비고만 바꿈
    if ((op === 'in' || op === 'field') && last && last.type === '출근') {
      sh.getRange(last.row, 5).setValue(op === 'field' ? '외근' : by);
      return { ok: true, name: name, type: op === 'field' ? '외근' : '출근', time: clock_(last.t) };
    }
    sh.appendRow([now, name, m[0], src, m[1]]);
    return { ok: true, name: name, type: op === 'field' ? '외근' : op === 'half' ? '반차' : op === 'early' ? '조퇴' : m[0], time: clock_(now) };
  }
}

/* ---------- 개인 현황 (책상 대시보드용) ---------- */
// 오늘 출퇴근 상태와 이번 달 연장·수당. PIN 없이 KEY만으로 조회하므로 KEY는 대시보드 스크립트에만 두세요.
function me_(p) {
  const name = String(p.name || '').trim();
  const person = staff_().filter(s => s.name === name)[0];
  if (!person) return { ok: false, error: '직원 탭에 없는 이름이에요' };
  const now = new Date(), st = settings_();
  const rep = buildReport_(Utilities.formatDate(now, TZ, 'yyyy-MM'));
  const sum = rep.summary.filter(x => x.name === name)[0] || {};
  const mine = recent_(800).filter(r => r.name === name && day_(r.t) === day_(now));
  const last = mine[mine.length - 1];
  const firstIn = mine.filter(r => r.type === '출근')[0];
  const st0 = stateOf_(mine);
  const out = { ok: true, name: name, month: rep.month, state: st0 === 'field' ? 'in' : st0 === 'early' ? 'out' : st0 === 'half' ? 'vac' : st0, detail: st0,
    firstIn: firstIn ? clock_(firstIn.t) : '', lastOut: last && last.type === '퇴근' ? clock_(last.t) : '',
    days: sum.days || 0, otMin: sum.ot || 0, nightMin: sum.night || 0, holMin: sum.hol || 0, pay: sum.pay || 0,
    hasWage: person.wage > 0, late: sum.late || 0, miss: sum.miss || 0, early: sum.early || 0, unit: st.unit,
    today: mine.map(r => ({ type: r.type, time: clock_(r.t), note: r.note === '대시보드' ? '' : r.note })) };
  const lv = leaveOf_(person, now); if (lv) out.leave = lv;
  out.workMin = (sum.work || 0) + (sum.hol || 0); out.vacDays = sum.vac || 0;
  const ins = rep.detail.filter(x => x.name === name && x.in && !x.absent).map(x => { const t = x.in.split(':'); return (+t[0]) * 60 + (+t[1]); });
  if (ins.length) { const a = Math.round(ins.reduce((t, v) => t + v, 0) / ins.length); out.avgIn = ('0' + Math.floor(a / 60)).slice(-2) + ':' + ('0' + a % 60).slice(-2); }
  out.absent = absentDays_(name, now);
  out.resv = myResv_(name);
  out.face = faceNames_().indexOf(name) >= 0;
  // 주간 리포트용 일별 근무·연장 (월초면 지난달도)
  let det = rep.detail;
  if (+Utilities.formatDate(now, TZ, 'd') < 8) {
    const prev = new Date(now.getFullYear(), now.getMonth() - 1, 15);
    det = buildReport_(Utilities.formatDate(prev, TZ, 'yyyy-MM')).detail.concat(det);
  }
  out.daily = det.filter(x => x.name === name).map(x => ({ d: x.date, work: x.work, ot: x.ot }));
  // 지난달 근무 확인 (마감 전 본인 확인 · 근무 시간 분쟁 대비)
  const pm = prevMonth_(now), ps = buildReport_(pm).summary.filter(x => x.name === name)[0];
  if (ps && ((ps.days || 0) > 0 || (ps.vac || 0) > 0))
    out.prevMonth = { month: pm, days: ps.days || 0, workMin: (ps.work || 0) + (ps.hol || 0), otMin: ps.ot || 0, late: ps.late || 0, miss: ps.miss || 0, vac: ps.vac || 0, pay: person.wage > 0 ? ps.pay || 0 : 0, ok: monthOks_(pm)[name] || '' };
  // 근무 중이면 지금 퇴근했을 때 기준 오늘 연장 (집계에는 아직 '퇴근 누락'으로 빠져 있음)
  if (out.state === 'in' && last && last.type === '출근') {
    const kind = kindOf_(now, st);
    const s0 = minOfDay_(last.t), x = overtimeOf_(s0, s0 + Math.round((now - last.t) / 60000), st, kindOf_(last.t, st));
    out.todayOtMin = x.ot;
    out.todayWorkMin = x.work;
    if (out.miss > 0) out.miss--; // 오늘 진행 중인 건 누락으로 치지 않음
  }
  return out;
}

function minOfDay_(d) { const s = clock_(d).split(':'); return (+s[0]) * 60 + (+s[1]); }

/* ---------- 계산 ---------- */
function overlap_(a1, a2, b1, b2) { return Math.max(0, Math.min(a2, b2) - Math.max(a1, b1)); }

// 날짜 구분: 'holiday'(일요일·휴일 탭) | 'sat'(토요일, 토요일 정규 퇴근이 있을 때) | 'weekday'
function kindOf_(d, st) {
  if (isHoliday_(d)) return 'holiday';
  const wd = +Utilities.formatDate(d, TZ, 'u');
  if (wd === 6) return st.satEnd == null ? 'holiday' : 'sat';
  return 'weekday';
}

/* 한 구간(s~e, 시작일 기준 분 · 자정을 넘기면 e > 1440)의 실근로·야간 — 근로기준법 기준
 * 휴게(제54조): 4시간에 30분, 8시간에 1시간 이상. 점심시간과 겹친 만큼과 법정 최소 휴게 중 큰 값을 뺌
 * 야간(제56조③): 22:00~06:00 (다음 날 새벽 포함)
 * 연장(제53조·56조①)은 하루 8시간 · 주 40시간 넘는 실근로라서 날짜별로 모은 뒤 buildReport_에서 계산 */
function overtimeOf_(s, e, st, kind) {
  if (e < s) e = s;
  const span = e - s;
  const lunch = kind === 'sat' ? 0 : overlap_(s, e, st.lunchS, st.lunchE) + overlap_(s, e, st.lunchS + 1440, st.lunchE + 1440);
  const need = span >= 540 ? 60 : span >= 270 ? 30 : 0;
  const work = Math.max(0, span - Math.max(lunch, need));
  const night = overlap_(s, e, 22 * 60, 30 * 60) + overlap_(s, e, 0, 6 * 60) + overlap_(s, e, 46 * 60, 54 * 60);
  return { work: work, night: Math.min(night, work), ot: kind === 'holiday' ? 0 : Math.max(0, work - 480), holiday: kind === 'holiday' };
}

let holidayCache_ = null;
function isHoliday_(d) {
  if (+Utilities.formatDate(d, TZ, 'u') === 7) return true; // 일요일 (토요일은 kindOf_에서 처리)
  if (!holidayCache_) {
    holidayCache_ = {};
    const sh = book_().getSheetByName('휴일');
    if (sh && sh.getLastRow() >= 2) {
      sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues().forEach(r => {
        if (r[0] instanceof Date) holidayCache_[day_(r[0])] = true;
        else if (/^\d{4}-\d{2}-\d{2}$/.test(String(r[0]).trim())) holidayCache_[String(r[0]).trim()] = true;
      });
    }
  }
  return !!holidayCache_[day_(d)];
}

/**
 * 월 집계: 사람·날짜별로 출근→퇴근 짝을 맞춰 근무/연장/야간/휴일 시간과 추가수당 계산
 * month: 'yyyy-MM'
 */
function buildReport_(month) {
  const st = settings_();
  const staff = staff_();
  const wage = {};
  staff.forEach(s => { wage[s.name] = s.wage; });

  const sh = sheet_('기록');
  const n = sh.getLastRow();
  const rows = n < 2 ? [] : sh.getRange(2, 1, n - 1, 5).getValues();
  // 주 40시간 계산에 이번 달 첫 주의 지난달 날짜가 필요해서 7일 앞부터 읽음 (출력은 이번 달만)
  const mStart = Utilities.parseDate(month + '-01', TZ, 'yyyy-MM-dd');
  const from = day_(new Date(mStart.getTime() - 7 * 864e5)), nextM = day_(new Date(mStart.getFullYear(), mStart.getMonth() + 1, 1, 12)).slice(0, 7);
  const recs = rows.filter(r => r[0] instanceof Date && String(r[1]).trim())
    .map(r => ({ t: r[0], name: String(r[1]).trim(), type: String(r[2]).trim(), note: String(r[4] || '').trim() }))
    .filter(r => { const d = day_(r.t); return d >= from && d.slice(0, 7) <= month; })
    .sort((a, b) => a.t - b.t);

  // 사람별로 출근 → 다음 퇴근을 짝지음 (자정을 넘겨 다음 날 퇴근해도 출근한 날의 근무로)
  const days = {}; // name|date → { name, date, d, segs:[], ins:[], outs:[], notes:[], vac, half, early }
  const dayOf = (name, t) => { const k = name + '|' + day_(t); return days[k] = days[k] || { name: name, date: day_(t), d: t, segs: [], ins: [], outs: [], notes: [], vacF: false, vacH: false, early: false }; };
  const open = {};
  recs.forEach(r => {
    const D = dayOf(r.name, r.t);
    if (r.note && ['대시보드', '반차', '사후 입력', '조퇴', '외근'].indexOf(r.note) < 0) D.notes.push(r.note);
    if (r.type === '휴가') { if (r.note === '반차') D.vacH = true; else D.vacF = true; return; }
    if (r.type === '출근') {
      const o = open[r.name];
      if (o) dayOf(r.name, o.t).notes.push('퇴근 누락(' + clock_(o.t) + ')');
      open[r.name] = r; D.ins.push(r); return;
    }
    if (r.type === '퇴근') {
      const o = open[r.name];
      if (!o || r.t - o.t > 24 * 3600e3) { D.notes.push('출근 누락(' + clock_(r.t) + ')'); return; }
      const OD = dayOf(r.name, o.t);
      const s0 = minOfDay_(o.t), e0 = s0 + Math.round((r.t - o.t) / 60000);
      OD.segs.push([s0, e0]); OD.outs.push(r); if (r.note === '조퇴') OD.early = true;
      if (OD !== D) OD.notes.push('익일 ' + clock_(r.t) + ' 퇴근');
      open[r.name] = null;
    }
  });
  Object.keys(open).forEach(nm => { if (open[nm]) dayOf(nm, open[nm].t).notes.push('퇴근 누락'); });

  const reasons = absentReasons_();
  const weekReg = {}; // name|월요일 → 이번 주 소정(8시간 이내) 근로 합
  const monday = d => { const w = +Utilities.formatDate(d, TZ, 'u'); return day_(new Date(d.getTime() - (w - 1) * 864e5)); };
  const detail = [];
  Object.keys(days).map(k => days[k]).sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : (a.name < b.name ? -1 : 1)).forEach(D => {
    const kind = kindOf_(D.d, st), holiday = kind === 'holiday';
    let work = 0, night = 0;
    D.segs.forEach(g => { const x = overtimeOf_(g[0], g[1], st, kind); work += x.work; night += x.night; });
    // 연장 = 하루 8시간 초과 + (8시간 이내 부분이) 주 40시간을 넘는 만큼. 휴일근로는 연장과 따로 (휴일 가산)
    let ot = 0;
    if (!holiday) {
      const dayOt = Math.max(0, work - 480), reg = work - dayOt, wk = D.name + '|' + monday(D.d);
      const before = weekReg[wk] || 0; weekReg[wk] = before + reg;
      ot = dayOt + Math.max(0, Math.min(reg, before + reg - 2400));
    }
    if (D.date.slice(0, 7) !== month) return; // 지난달 날짜는 주 합계에만 씀
    const hol8 = holiday ? Math.min(work, 480) : 0, holOver = holiday ? Math.max(0, work - 480) : 0;
    const w = wage[D.name] || 0;
    // 가산수당 = 통상시급 × (연장 0.5배 가산분이 아니라 '연장 가산율' 그대로 — 설정에서 정함)
    const pay = Math.round(w / 60 * (ot * st.otRate + night * st.nightRate + hol8 * st.hol8 + holOver * st.holOver));
    const vac = D.vacF || D.vacH, half = D.vacH && !D.vacF;
    const sc = schedules_(D.d).today[D.name], expIn = sc ? hm_(sc.start, st.start) : st.start;
    const late = !holiday && !D.vacF && D.ins.length > 0 && minOfDay_(D.ins[0].t) > expIn && !half;
    const tags = [];
    if (vac) tags.push(half ? '반차' : '휴가');
    if (holiday) tags.push('휴일');
    if (D.early) tags.push('조퇴');
    detail.push({
      date: D.date, wd: '일월화수목금토'.charAt(+Utilities.formatDate(D.d, TZ, 'u') % 7), name: D.name,
      in: D.ins.length ? clock_(D.ins[0].t) : '', out: D.outs.length ? clock_(D.outs[D.outs.length - 1].t) : '',
      work: work, ot: ot, night: night, hol: hol8 + holOver, pay: pay, late: late, early: D.early,
      note: tags.concat(D.notes).join(' ').trim(), vac: vac, half: half
    });
  });
  // 미출근(결근) 날도 상세에 (사유 포함)
  const nowD = new Date(), all = recs.length ? recent_(5000) : [];
  if (month <= day_(nowD).slice(0, 7)) staff.forEach(s => {
    const ref = month === day_(nowD).slice(0, 7) ? nowD : new Date(mStart.getFullYear(), mStart.getMonth() + 1, 0, 23, 59);
    absentDays_(s.name, ref, all).forEach(x => {
      detail.push({ date: x.d, wd: x.wd, name: s.name, in: '', out: '', work: 0, ot: 0, night: 0, hol: 0, pay: 0, late: false, early: false,
        note: '미출근' + (x.reason ? ' (사유: ' + x.reason + ')' : ' (사유 없음)'), vac: false, half: false, absent: true });
    });
  });
  detail.sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : (a.name < b.name ? -1 : 1));

  const sum = {};
  staff.map(s => s.name).concat(detail.map(x => x.name)).forEach(nm => {
    if (!sum[nm]) sum[nm] = { name: nm, days: 0, work: 0, ot: 0, night: 0, hol: 0, pay: 0, late: 0, miss: 0, vac: 0, early: 0, absent: 0 };
  });
  detail.forEach(x => {
    const s = sum[x.name];
    if (x.absent) { s.absent++; return; }
    if (x.early) s.early++;
    if (x.vac) s.vac += x.half ? 0.5 : 1;
    if (x.vac && !x.work) return;
    s.days++; s.work += x.work; s.ot += x.ot; s.night += x.night; s.hol += x.hol; s.pay += x.pay;
    if (x.late) s.late++;
    if (/누락/.test(x.note)) s.miss++;
  });
  return { month: month, settings: st, wage: wage, detail: detail, summary: Object.keys(sum).map(k => sum[k]) };
}

function h_(min) { return Math.round(min / 60 * 100) / 100; }

function writeReport_(month) {
  const rep = buildReport_(month);
  const ss = book_();
  const title = month + ' 집계';
  let sh = ss.getSheetByName(title);
  if (sh) sh.clear(); else sh = ss.insertSheet(title);

  const head1 = [['이름', '근무일', '총 근무(시간)', '연장(시간)', '야간(시간)', '휴일(시간)', '시급(원)', '추가수당(원)', '지각', '기록 누락', '조퇴', '미출근', '휴가(일)']];
  const body1 = rep.summary.map(s => [s.name, s.days, h_(s.work), h_(s.ot), h_(s.night), h_(s.hol), rep.wage[s.name] || 0, s.pay, s.late, s.miss, s.early || 0, s.absent || 0, s.vac || 0]);
  sh.getRange(1, 1).setValue(month + ' 근태 집계 (만든 시각 ' + Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm') + ')').setFontWeight('bold').setFontSize(13);
  sh.getRange(2, 1).setValue('기록 탭을 고친 뒤 메뉴 [근태 → 집계]를 다시 실행하면 새로 계산됩니다. 수당 = 시급 × (연장×' + rep.settings.otRate + ' + 야간×' + rep.settings.nightRate + ' + 휴일×' + rep.settings.hol8 + '/' + rep.settings.holOver + ') · 근로기준법: 실근로 1분 단위, 휴게 4시간당 30분, 연장 = 하루 8시간·주 40시간 초과, 야간 22~06시').setFontColor('#666');
  sh.getRange(4, 1, 1, head1[0].length).setValues(head1).setFontWeight('bold').setBackground('#eef2f7');
  if (body1.length) {
    sh.getRange(5, 1, body1.length, head1[0].length).setValues(body1);
    sh.getRange(5, 7, body1.length, 2).setNumberFormat('#,##0');
  }
  const totalRow = 5 + body1.length;
  sh.getRange(totalRow, 1, 1, 8).setValues([['합계', '', h_(sum_(rep.summary, 'work')), h_(sum_(rep.summary, 'ot')), h_(sum_(rep.summary, 'night')), h_(sum_(rep.summary, 'hol')), '', sum_(rep.summary, 'pay')]])
    .setFontWeight('bold');
  sh.getRange(totalRow, 8).setNumberFormat('#,##0');

  const top = totalRow + 3;
  const head2 = [['날짜', '요일', '이름', '출근', '퇴근', '근무(시간)', '연장(시간)', '야간(시간)', '휴일(시간)', '추가수당(원)', '비고']];
  sh.getRange(top - 1, 1).setValue('일별 상세').setFontWeight('bold');
  sh.getRange(top, 1, 1, head2[0].length).setValues(head2).setFontWeight('bold').setBackground('#eef2f7');
  const body2 = rep.detail.map(x => [x.date, x.wd, x.name, x.in, x.out, h_(x.work), h_(x.ot), h_(x.night), h_(x.hol), x.pay, ((x.late ? '지각 ' : '') + x.note).trim()]);
  if (body2.length) {
    sh.getRange(top + 1, 1, body2.length, 1).setNumberFormat('@');
    sh.getRange(top + 1, 4, body2.length, 2).setNumberFormat('@');
    sh.getRange(top + 1, 1, body2.length, head2[0].length).setValues(body2);
    sh.getRange(top + 1, 10, body2.length, 1).setNumberFormat('#,##0');
    body2.forEach((r, i) => { if (/누락|미출근/.test(r[10])) sh.getRange(top + 1 + i, 1, 1, head2[0].length).setBackground('#fff3cd'); });
  }
  sh.setFrozenRows(0);
  sh.autoResizeColumns(1, 11);
  return rep;
}

function sum_(arr, k) { return arr.reduce((a, x) => a + (x[k] || 0), 0); }

/* ---------- 메뉴 ---------- */
function onOpen() {
  SpreadsheetApp.getUi().createMenu('근태')
    .addItem('이번 달 집계', 'reportThisMonth')
    .addItem('지난 달 집계', 'reportLastMonth')
    .addSeparator()
    .addItem('공휴일 가져오기 (올해·내년)', 'importHolidays')
    .addSeparator()
    .addItem('지난 달 요약 메일 지금 보내기', 'sendLastMonthMail')
    .addItem('이번 달(지금까지) 요약 메일 보내기', 'sendThisMonthMail')
    .addToUi();
}

function reportThisMonth() { writeReport_(Utilities.formatDate(new Date(), TZ, 'yyyy-MM')); }
function reportLastMonth() {
  const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1);
  writeReport_(Utilities.formatDate(d, TZ, 'yyyy-MM'));
}

/* ---------- 자동 집계 + 체크박스로 집계 ---------- */
const REPORT_NOW = '이번 달 집계 만들기';
const REPORT_PREV = '지난 달 집계 만들기';

// 1시간마다: 이번 달 집계 갱신 (매월 1~7일에는 지난 달도 갱신)
function autoReport() {
  reportThisMonth();
  if (+Utilities.formatDate(new Date(), TZ, 'd') <= 7) reportLastMonth();
}

// 설정 탭의 '집계 만들기' 체크박스를 누르면 바로 집계 (설치형 트리거)
function onAttendanceEdit(e) {
  const r = e.range, sh = r.getSheet();
  if (sh.getName() !== '설정' || r.getColumn() !== 2 || r.getValue() !== true) return;
  const label = String(sh.getRange(r.getRow(), 1).getValue()).trim();
  if (label !== REPORT_NOW && label !== REPORT_PREV) return;
  if (label === REPORT_NOW) reportThisMonth(); else reportLastMonth();
  r.setValue(false);
}

/* ---------- 월말 근태 요약 메일 ----------
 * 매달 1일 8~9시 사이 지난달 집계를 '요약 메일 받을 주소'로 보냅니다.
 * 처음 한 번 편집기에서 setupMonthlyMail 을 실행하면 (메일 권한 허용 후) 예약되고, 이번 달 지금까지 요약이 시험으로 발송됩니다. */
function setupMonthlyMail() {
  const have = ScriptApp.getProjectTriggers().map(t => t.getHandlerFunction());
  if (have.indexOf('monthlyMail') < 0) ScriptApp.newTrigger('monthlyMail').timeBased().onMonthDay(1).atHour(8).inTimezone(TZ).create();
  addMissingSettings_(sheet_('설정'));
  const to = sendSummaryMail_(Utilities.formatDate(new Date(), TZ, 'yyyy-MM'), true);
  Logger.log(to ? '예약 완료! 시험 메일을 보냈어요 → ' + to : '예약은 했지만 받을 주소가 "끔"이라 시험 메일은 안 보냈어요');
}
function monthlyMail() {
  const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1);
  const month = Utilities.formatDate(d, TZ, 'yyyy-MM');
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('mailed_' + month)) return; // 같은 달 두 번 보내지 않음
  if (sendSummaryMail_(month, false)) props.setProperty('mailed_' + month, new Date().toISOString());
}
function sendLastMonthMail() { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); sendSummaryMail_(Utilities.formatDate(d, TZ, 'yyyy-MM'), false); }
function sendThisMonthMail() { sendSummaryMail_(Utilities.formatDate(new Date(), TZ, 'yyyy-MM'), true); }

function mailRecipients_(st) {
  if (/^(끔|off|없음)$/i.test(st.mailTo)) return '';
  return st.mailTo || Session.getEffectiveUser().getEmail();
}
function sendSummaryMail_(month, partial) {
  const st = settings_();
  const to = mailRecipients_(st);
  if (!to) return '';
  const rep = writeReport_(month); // 집계 탭도 최신으로
  const sh = book_().getSheetByName(month + ' 집계');
  const url = book_().getUrl() + (sh ? '#gid=' + sh.getSheetId() : '');
  const [y, m] = month.split('-');
  const title = (st.company ? '[' + st.company + '] ' : '') + y + '년 ' + (+m) + '월 근태 요약' + (partial ? ' (' + Utilities.formatDate(new Date(), TZ, 'M월 d일') + '까지)' : '');
  const hr = min => { const h = Math.floor(min / 60), mm = min % 60; return min ? (h ? h + '시간' : '') + (mm ? (h ? ' ' : '') + mm + '분' : '') : '–'; };
  const won = n => n ? Number(n).toLocaleString('ko-KR') + '원' : '–';
  const td = 'padding:6px 8px;border-bottom:1px solid #e5e7eb;text-align:right;white-space:nowrap';
  const th = td.replace('text-align:right', 'text-align:right;background:#f3f4f6;font-weight:600');
  const rows = rep.summary;
  const lv = {}; staff_().forEach(x => { if (x.leave != null) lv[x.name] = x.leave; });
  const hasLv = Object.keys(lv).length > 0, usedY = hasLv ? leaveUsed_(+y) : {};
  const lvTxt = nm => lv[nm] == null ? '–' : (usedY[nm] || 0) + ' / ' + lv[nm] + '일 (남음 ' + (lv[nm] - (usedY[nm] || 0)) + ')';
  const head = ['이름', '근무일', '총 근무', '연장', '야간', '휴일', '휴가', '지각', '누락', '추가수당'].concat(hasLv ? ['연차 (올해 사용/전체)'] : []);
  let html = '<div style="font-family:sans-serif;color:#111;font-size:14px">' +
    '<h2 style="margin:0 0 4px">' + esc_(title) + '</h2>' +
    '<div style="color:#666;margin-bottom:14px">합계: 근무 ' + hr(sum_(rep.summary, 'work')) + ' · 연장 ' + hr(sum_(rep.summary, 'ot')) +
    ' · 추가수당 <b>' + won(sum_(rep.summary, 'pay')) + '</b></div>' +
    '<table style="border-collapse:collapse;font-size:13px"><tr>' + head.map((h, i) => '<th style="' + (i ? th : th.replace('text-align:right', 'text-align:left')) + '">' + h + '</th>').join('') + '</tr>' +
    rows.map(x => '<tr><td style="' + td.replace('text-align:right', 'text-align:left') + '"><b>' + esc_(x.name) + '</b></td>' +
      [x.days + '일', hr(x.work), hr(x.ot), hr(x.night), hr(x.hol), x.vac ? x.vac + '일' : '–', x.late ? x.late + '회' : '–',
       x.miss ? '<span style="color:#c2410c;font-weight:600">' + x.miss + '건</span>' : '–', won(x.pay)].concat(hasLv ? [lvTxt(x.name)] : []).map(v => '<td style="' + td + '">' + v + '</td>').join('') + '</tr>').join('') +
    '</table>';
  const miss = rep.detail.filter(x => /누락/.test(x.note));
  if (miss.length) {
    html += '<h3 style="margin:18px 0 6px;color:#c2410c">확인이 필요한 기록 ' + miss.length + '건</h3><ul style="margin:0;padding-left:18px">' +
      miss.map(x => '<li>' + x.date.slice(5).replace('-', '/') + ' (' + x.wd + ') ' + esc_(x.name) + ' — ' + esc_(x.note) + '</li>').join('') +
      '</ul><div style="color:#666;margin-top:4px">기록 탭에서 고친 뒤 메뉴 [근태 → ' + (partial ? '이번' : '지난') + ' 달 집계]를 다시 실행하세요.</div>';
  }
  html += '<p style="margin-top:18px"><a href="' + url + '">시트에서 일별 상세 보기 →</a></p>' +
    '<p style="color:#888;font-size:12px">추가수당 = 시급 × (연장×' + rep.settings.otRate + ' + 야간×' + rep.settings.nightRate +
    ' + 휴일×' + rep.settings.hol8 + '/' + rep.settings.holOver + '). 시급이 비어 있는 직원은 수당이 0원으로 계산됩니다. 받을 주소는 설정 탭 \'요약 메일 받을 주소\'에서 바꿀 수 있어요.</p></div>';
  const mail = { to: to, subject: title, htmlBody: html, name: (st.company || '출퇴근') + ' 근태' };
  if (!partial) { try { mail.attachments = [workPdf_(rep, st, month)].concat(workCsv_(rep, month)); } catch (e) { Logger.log('PDF·엑셀 실패: ' + e); } }
  MailApp.sendEmail(mail);
  return to;
}

/* 월 근무 확인서 PDF: 사람마다 한 쪽 (근로기준법 기준 집계 · 확인 서명란) */
function workPdf_(rep, st, month) {
  const [y, m] = month.split('-');
  const hr = min => { min = Math.round(min || 0); const h = Math.floor(min / 60), mm = min % 60; return min ? h + ':' + ('0' + mm).slice(-2) : '-'; };
  const won = n => n ? Number(n).toLocaleString('ko-KR') + '원' : '-';
  const cell = 'border:1px solid #999;padding:3px 5px;font-size:10px;text-align:center';
  const now = new Date();
  const pages = staff_().map(s => {
    const sum = rep.summary.filter(x => x.name === s.name)[0] || {};
    const det = rep.detail.filter(x => x.name === s.name);
    const lv = leaveOf_(s, now);
    const rows = det.map(x => '<tr>' + [x.date.slice(5).replace('-', '/') + '(' + x.wd + ')', x.in || '-', x.out || '-', hr(x.work), hr(x.ot), hr(x.night), hr(x.hol),
      esc_(((x.late ? '지각 ' : '') + x.note).trim()) || ''].map((v, i) => '<td style="' + cell + (i === 7 ? ';text-align:left' : '') + '">' + v + '</td>').join('') + '</tr>').join('');
    return '<div style="page-break-after:always;font-family:sans-serif;color:#111">' +
      '<h2 style="text-align:center;margin:0 0 4px">근 무 확 인 서</h2>' +
      '<div style="text-align:center;color:#555;font-size:11px;margin-bottom:12px">' + esc_(st.company || '') + ' · ' + y + '년 ' + (+m) + '월</div>' +
      '<table style="border-collapse:collapse;width:100%;margin-bottom:10px">' +
      '<tr>' + ['성명', '근무일', '총 근로', '연장', '야간', '휴일', '휴가', '지각', '조퇴', '미출근', '가산수당'].map(h => '<th style="' + cell + ';background:#eee">' + h + '</th>').join('') + '</tr>' +
      '<tr>' + [esc_(s.name), (sum.days || 0) + '일', hr(sum.work), hr(sum.ot), hr(sum.night), hr(sum.hol), (sum.vac || 0) + '일', (sum.late || 0) + '회', (sum.early || 0) + '회', (sum.absent || 0) + '일', won(sum.pay)]
        .map(v => '<td style="' + cell + '">' + v + '</td>').join('') + '</tr></table>' +
      (lv ? '<div style="font-size:11px;margin-bottom:8px">연차: 발생 ' + lv.total + '일 · 사용 ' + lv.used + '일 · 남음 ' + (lv.total - lv.used) + '일</div>' : '') +
      '<table style="border-collapse:collapse;width:100%"><tr>' + ['날짜', '출근', '퇴근', '근로', '연장', '야간', '휴일', '비고'].map(h => '<th style="' + cell + ';background:#eee">' + h + '</th>').join('') + '</tr>' +
      (rows || '<tr><td colspan="8" style="' + cell + '">기록 없음</td></tr>') + '</table>' +
      '<div style="font-size:9px;color:#555;margin-top:8px">근로기준법 기준: 휴게(4시간 30분·8시간 1시간) 공제, 연장 = 하루 8시간·주 40시간 초과, 야간 22:00~06:00, 휴일 8시간 이내 ' + st.hol8 + '배·초과 ' + st.holOver + '배, 1분 단위. 시간은 시:분.</div>' +
      '<div style="margin-top:24px;font-size:12px;display:flex;justify-content:space-between"><span>위 근무 내용을 확인합니다.</span><span>' + Utilities.formatDate(now, TZ, 'yyyy년 M월 d일') + '</span></div>' +
      '<div style="margin-top:18px;font-size:12px;text-align:right">근로자 ' + esc_(s.name) + ' (서명) ________ &nbsp;&nbsp; 사업주 (서명) ________</div></div>';
  });
  const html = '<html><head><meta charset="utf-8"></head><body style="margin:24px">' + pages.join('') + '</body></html>';
  return Utilities.newBlob(html, 'text/html', 'work.html').getAs('application/pdf').setName(y + '년 ' + (+m) + '월 근무 확인서.pdf');
}

function esc_(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]); }

/* ---------- 처음 한 번: 편집기에서 setup 실행 ---------- */
// 시트에 붙은 스크립트면 그 시트를, 따로 만든 스크립트면 '출퇴근 기록' 시트를 새로 만들어 씁니다.
function setup() {
  const props = PropertiesService.getScriptProperties();
  let ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss && props.getProperty('SHEET_ID')) ss = SpreadsheetApp.openById(props.getProperty('SHEET_ID'));
  if (!ss) ss = SpreadsheetApp.create('출퇴근 기록');
  props.setProperty('SHEET_ID', ss.getId());
  ss.setSpreadsheetTimeZone(TZ);

  mk_(ss, '직원', ['이름', 'PIN(4자리)', '시급(원)', '사용'], sh => {
    sh.getRange('B2:B100').setNumberFormat('@');
    sh.getRange('C2:C100').setNumberFormat('#,##0');
    sh.getRange('D2:D100').setDataValidation(SpreadsheetApp.newDataValidation().requireCheckbox().build());
    sh.getRange(2, 1, 1, 4).setValues([['홍길동(예시)', '1234', 10320, true]]);
    sh.getRange(2, 2).setNumberFormat('@').setValue('1234');
  });
  mk_(ss, '기록', ['시각', '이름', '구분', '단말기', '비고'], sh => {
    sh.getRange('A2:A').setNumberFormat('yyyy-mm-dd hh:mm');
    sh.setColumnWidth(1, 150);
  });
  mk_(ss, '설정', ['항목', '값', '설명'], sh => {
    sh.getRange(2, 2, DEFAULT_SETTINGS.length, 1).setNumberFormat('@');
    sh.getRange(2, 1, DEFAULT_SETTINGS.length, 3).setValues(DEFAULT_SETTINGS.map(r => [r[0], String(r[1]), r[2]]));
    sh.setColumnWidth(1, 200); sh.setColumnWidth(3, 360);
  });
  mk_(ss, '휴일', ['날짜', '이름'], sh => { sh.getRange('A2:A').setNumberFormat('yyyy-mm-dd'); });
  extraTabs_(ss);
  const setSh = ss.getSheetByName('설정');
  addMissingSettings_(setSh);
  // 집계 체크박스 두 줄 (설정 탭 맨 아래)
  const labels = setSh.getDataRange().getValues().map(r => String(r[0]).trim());
  [[REPORT_NOW, '체크하면 바로 집계 탭을 만들어요 (1시간마다 자동으로도 갱신)'], [REPORT_PREV, '월초 급여 정산용']].forEach(x => {
    if (labels.indexOf(x[0]) >= 0) return;
    const row = setSh.getLastRow() + 1;
    setSh.getRange(row, 1, 1, 3).setValues([[x[0], false, x[1]]]);
    setSh.getRange(row, 2).setNumberFormat('General').setDataValidation(SpreadsheetApp.newDataValidation().requireCheckbox().build());
    setSh.getRange(row, 1).setFontWeight('bold');
  });
  const first = ss.getSheets()[0];
  if (first.getName() !== '직원' && first.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(first);

  // 트리거 (중복 없이)
  const have = ScriptApp.getProjectTriggers().map(t => t.getHandlerFunction());
  if (have.indexOf('onAttendanceEdit') < 0) ScriptApp.newTrigger('onAttendanceEdit').forSpreadsheet(ss).onEdit().create();
  if (have.indexOf('autoReport') < 0) ScriptApp.newTrigger('autoReport').timeBased().everyHours(1).create();
  if (have.indexOf('monthlyMail') < 0) ScriptApp.newTrigger('monthlyMail').timeBased().onMonthDay(1).atHour(8).inTimezone(TZ).create();

  importHolidays();
  Logger.log('준비 완료! 시트 주소: ' + ss.getUrl());
}

// 근무표·공지 탭 (없으면 만듦). 기존 시트는 편집기에서 setupExtras 한 번 실행
function extraTabs_(ss) {
  mk_(ss, '근무표', ['이름', '요일 또는 날짜', '시작', '끝', '메모'], sh => {
    sh.getRange('C2:D200').setNumberFormat('@');
    sh.getRange(2, 1, 2, 5).setValues([['파트타임(예시)', '월수금', '10:00', '15:00', '이 줄은 지워도 돼요'], ['파트타임(예시)', '2026-12-24', '쉼', '', '날짜 줄이 요일 줄보다 우선']]);
    sh.setColumnWidth(2, 140); sh.setColumnWidth(5, 220);
  });
  mk_(ss, '공지', ['내용', '시작일(선택)', '종료일(선택)'], sh => {
    sh.getRange('B2:C100').setNumberFormat('yyyy-mm-dd');
    sh.setColumnWidth(1, 360);
  });
}
function setupExtras() {
  extraTabs_(book_());
  staff_(); // 직원 탭 새 칸 머리글
  addMissingSettings_(sheet_('설정'));
  resvSheet_(); faceSheet_();
  if (!ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'reserveTick')) {
    ScriptApp.newTrigger('reserveTick').timeBased().everyMinutes(5).create();
  }
  Logger.log('근무표·공지·예약·얼굴 탭과 예약 자동 처리(5분마다)를 준비했어요');
}

// 예전 버전으로 만든 설정 탭에 새 항목을 추가
function addMissingSettings_(sh) {
  const have = sh.getDataRange().getValues().map(r => String(r[0]).trim());
  DEFAULT_SETTINGS.forEach(r => {
    if (have.indexOf(r[0]) >= 0) return;
    const row = sh.getLastRow() + 1;
    sh.getRange(row, 2).setNumberFormat('@');
    sh.getRange(row, 1, 1, 3).setValues([[r[0], String(r[1]), r[2]]]);
  });
}

function mk_(ss, name, header, init) {
  let sh = ss.getSheetByName(name);
  if (sh) return sh;
  sh = ss.insertSheet(name);
  sh.getRange(1, 1, 1, header.length).setValues([header]).setFontWeight('bold').setBackground('#eef2f7');
  sh.setFrozenRows(1);
  if (init) init(sh);
  return sh;
}

// 구글 '대한민국의 휴일' 캘린더에서 공휴일만 가져와 휴일 탭에 추가 (기념일은 제외, 이미 있는 날짜는 건너뜀)
function importHolidays() {
  const sh = sheet_('휴일');
  const cal = CalendarApp.getCalendarById('ko.south_korea#holiday@group.v.calendar.google.com');
  if (!cal) { Logger.log('공휴일 캘린더를 찾지 못했어요. 휴일 탭에 직접 입력하세요.'); return 0; }
  const y = +Utilities.formatDate(new Date(), TZ, 'yyyy');
  const have = {};
  if (sh.getLastRow() >= 2) sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues().forEach(r => { if (r[0] instanceof Date) have[day_(r[0])] = 1; });
  const add = [];
  cal.getEvents(new Date(y, 0, 1), new Date(y + 2, 0, 1)).forEach(ev => {
    const desc = String(ev.getDescription() || '');
    if (/기념일|observance/i.test(desc)) return;
    const d = ev.getAllDayStartDate ? ev.getAllDayStartDate() : ev.getStartTime();
    const k = day_(d);
    if (have[k]) return;
    have[k] = 1;
    add.push([k, ev.getTitle()]);
  });
  add.sort((a, b) => a[0] < b[0] ? -1 : 1);
  if (add.length) sh.getRange(sh.getLastRow() + 1, 1, add.length, 2).setValues(add);
  Logger.log('공휴일 ' + add.length + '건 추가');
  return add.length;
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/* ---------- 예약: 정해 둔 날짜·시각에 외근·휴가·반차 자동 처리 ----------
 * 예약 탭: ID | 이름 | 종류(외근/휴가/반차) | 날짜 | 시작 | 끝 | 끝나고(복귀/퇴근) | 상태(대기/외근중/완료/취소/지남) | 등록 | 메모
 * 단말기가 1분마다, 그리고 5분마다 트리거가 확인해서 처리합니다. */
const RESV_KIND = { field: '외근', vac: '휴가', half: '반차' };
function resvSheet_() {
  return mk_(book_(), '예약', ['ID', '이름', '종류', '날짜', '시작', '끝', '끝나고', '상태', '등록', '메모'], sh => {
    sh.getRange('D2:G2000').setNumberFormat('@');
    sh.setColumnWidth(10, 200);
  });
}
function dstr_(v) { return v instanceof Date ? day_(v) : String(v || '').trim(); }
function tstr_(v) {
  if (v instanceof Date) return clock_(v);
  const m = String(v || '').trim().match(/^(\d{1,2}):(\d{2})/);
  return m ? ('0' + m[1]).slice(-2) + ':' + m[2] : '';
}
function tmin_(t) { const x = String(t).split(':'); return (+x[0]) * 60 + (+x[1] || 0); }
function vacAskMail_(name, kind, days, memo, st) {
  const to = mailRecipients_(st); if (!to) return;
  const ds = days.map(d => d.slice(5).replace('-', '/')).join(', ');
  MailApp.sendEmail({ to: to, name: (st.company || '출퇴근') + ' 근태', subject: '🌴 ' + kind + ' 승인 요청: ' + name + ' (' + ds + ')',
    htmlBody: '<div style="font-family:sans-serif;font-size:14px"><b>' + esc_(name) + '</b>님이 <b>' + kind + '</b>를 신청했어요<br>날짜: ' + esc_(ds) + (memo ? '<br>메모: ' + esc_(memo) : '') +
      '<p style="color:#666">단말기 ⚙ → 관리자 화면 「🌴 휴가 승인」에서 승인하거나 반려해 주세요. 승인하지 않으면 적용되지 않아요.</p></div>' });
}
// 승인 대기 휴가·반차를 신청 묶음(같은 사람·같은 신청 시각)으로
function pendingVac_() {
  const today = day_(new Date()), g = {};
  resvRows_().filter(r => r.status === '승인 대기').forEach(r => {
    const k = r.name + '|' + r.kind + '|' + r.at;
    (g[k] = g[k] || { name: r.name, kind: r.kind, memo: r.memo, at: r.at, ids: [], dates: [], past: false }).ids.push(r.id);
    g[k].dates.push(r.date); if (r.date < today) g[k].past = true;
  });
  return Object.keys(g).map(k => g[k]).sort((a, b) => a.dates[0] < b.dates[0] ? -1 : 1);
}
function vacDecide_(ids, ok, who) {
  const want = String(ids || '').split(',').filter(Boolean);
  if (!want.length) return { ok: false, msg: '고를 신청이 없어요' };
  const lock = LockService.getScriptLock(); lock.waitLock(15000);
  let n = 0, name = '', kind = '';
  try {
    const sh = resvSheet_();
    resvRows_().filter(r => want.indexOf(r.id) >= 0 && r.status === '승인 대기').forEach(r => {
      sh.getRange(r.row, 8).setValue(ok ? '대기' : '반려');
      sh.getRange(r.row, 10).setValue((r.memo ? r.memo + ' · ' : '') + (ok ? '승인 ' : '반려 ') + who);
      n++; name = r.name; kind = r.kind;
    });
  } finally { lock.releaseLock(); }
  if (!n) return { ok: false, msg: '이미 처리된 신청이에요' };
  if (ok) applyDue_(true);
  return { ok: true, msg: name + ' ' + kind + ' ' + n + '일을 ' + (ok ? '승인했어요' : '반려했어요') };
}
function resvRows_() {
  const sh = resvSheet_(), n = sh.getLastRow();
  if (n < 2) return [];
  return sh.getRange(2, 1, n - 1, 10).getValues().map((r, i) => ({
    row: i + 2, id: String(r[0]), name: String(r[1]).trim(), kind: String(r[2]).trim(), date: dstr_(r[3]),
    start: tstr_(r[4]), end: tstr_(r[5]), after: String(r[6]).trim(), status: String(r[7]).trim(), memo: String(r[9] || ''),
    at: r[8] instanceof Date ? Utilities.formatDate(r[8], TZ, 'MM/dd HH:mm') : String(r[8] || '')
  })).filter(r => r.name && r.id);
}
function myResv_(name) {
  const today = day_(new Date());
  return resvRows_().filter(r => r.name === name && (r.status === '대기' || r.status === '외근중' || r.status === '승인 대기' || r.status === '반려') && r.date >= today)
    .sort((a, b) => (a.date + a.start < b.date + b.start ? -1 : 1))
    .map(r => ({ id: r.id, kind: r.kind, date: r.date, start: r.start, end: r.end, after: r.after, status: r.status, memo: r.memo }));
}

// p: name, (pin|face), kind=field|vac|half, from, to(휴가만), start, end(외근), after=back|out, part(반차: 오전/오후), memo
function reserve_(p) {
  const name = String(p.name || '').trim();
  const bad = authOf_(name, p);
  if (bad) return bad;
  const kind = RESV_KIND[p.kind];
  if (!kind) return { ok: false, error: '종류를 골라 주세요' };
  const from = String(p.from || ''), to = kind === '휴가' ? String(p.to || p.from || '') : from;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return { ok: false, error: '날짜를 골라 주세요' };
  const now = new Date(), today = day_(now);
  if (from < today) return { ok: false, error: '지난 날짜는 예약할 수 없어요' };
  if (to < from) return { ok: false, error: '끝나는 날이 시작일보다 빨라요' };
  let start = '', end = '', after = '';
  if (kind === '외근') {
    start = tstr_(p.start); end = tstr_(p.end);
    if (!start) return { ok: false, error: '외근 시작 시각을 골라 주세요' };
    if (end && tmin_(end) <= tmin_(start)) return { ok: false, error: '끝나는 시각이 시작보다 늦어야 해요' };
    after = end ? (p.after === 'out' ? '퇴근' : '복귀') : '';
  }
  const memo = [kind === '반차' ? String(p.part || '') : '', String(p.memo || '').slice(0, 60)].filter(Boolean).join(' · ');
  const st = settings_();
  const needOk = st.vacApprove && kind !== '외근';
  const days = [];
  for (let d = Utilities.parseDate(from, TZ, 'yyyy-MM-dd'); day_(d) <= to; d = new Date(d.getTime() + 864e5)) {
    if (days.length > 31) return { ok: false, error: '한 번에 31일까지만 예약할 수 있어요' };
    // 여러 날 휴가는 일요일·휴일을 빼고 (하루만 고르면 그대로)
    if (from !== to && kindOf_(new Date(d.getTime() + 12 * 3600e3), st) === 'holiday') continue;
    days.push(day_(new Date(d.getTime() + 12 * 3600e3)));
  }
  if (!days.length) return { ok: false, error: '고른 기간이 모두 휴일이에요' };
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const have = resvRows_().filter(r => r.name === name && (r.status === '대기' || r.status === '외근중' || r.status === '승인 대기'));
    const clash = days.filter(d => have.some(r => r.date === d && (r.kind !== '외근' || kind !== '외근')));
    if (clash.length) return { ok: false, error: clash[0].slice(5).replace('-', '/') + '에 이미 예약이 있어요' };
    const sh = resvSheet_();
    days.forEach(d => sh.appendRow([Utilities.getUuid().slice(0, 8), name, kind, d, start, end, after, needOk ? '승인 대기' : '대기', now, memo]));
  } finally {
    lock.releaseLock();
  }
  if (needOk) { try { vacAskMail_(name, kind, days, memo, st); } catch (e) { Logger.log(e); } }
  const applied = applyDue_(true);
  return { ok: true, name: name, kind: kind, days: days.length, applied: applied.filter(x => x.name === name), resv: myResv_(name) };
}

function unreserve_(p) {
  const name = String(p.name || '').trim();
  const bad = authOf_(name, p);
  if (bad) return bad;
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const r = resvRows_().filter(x => x.id === String(p.id || '') && x.name === name)[0];
    if (!r) return { ok: false, error: '예약을 찾지 못했어요' };
    if (r.status !== '대기' && r.status !== '승인 대기' && r.status !== '반려') return { ok: false, error: '이미 ' + r.status + ' 상태라 취소할 수 없어요' };
    resvSheet_().getRange(r.row, 8).setValue('취소');
  } finally {
    lock.releaseLock();
  }
  return { ok: true, resv: myResv_(name) };
}

// 때가 된 예약 처리. force=false면 50초에 한 번만
function applyDue_(force) {
  const cache = CacheService.getScriptCache();
  if (!force && cache.get('resv_t')) return [];
  cache.put('resv_t', '1', 50);
  const done = [];
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return done;
  try {
    const rows = resvRows_().filter(r => r.status === '대기' || r.status === '외근중');
    if (!rows.length) return done;
    const sh = resvSheet_(), now = new Date(), today = day_(now), nowM = minOfDay_(now);
    const at = (date, hm) => Utilities.parseDate(date + ' ' + hm, TZ, 'yyyy-MM-dd H:mm');
    const mark = (r, st, note) => { sh.getRange(r.row, 8).setValue(st); if (note) sh.getRange(r.row, 10).setValue((r.memo ? r.memo + ' · ' : '') + note); };
    rows.forEach(r => {
      if (r.status === '대기') {
        if (r.date > today) return;
        if (r.kind === '휴가' || r.kind === '반차') {
          const when = r.date < today ? at(r.date, '09:00') : now;
          const res = adminCore_(r.name, r.kind === '휴가' ? 'vac' : 'half', '예약', '', {}, when);
          mark(r, res.ok ? '완료' : '지남', res.ok ? '' : res.error);
          if (res.ok) { cache.remove('leave_' + when.getFullYear()); done.push({ name: r.name, kind: r.kind }); }
          return;
        }
        // 외근
        if (r.date < today) { mark(r, '지남'); return; }
        if (nowM < tmin_(r.start)) return;
        const res = adminCore_(r.name, 'field', '예약', '', {}, at(r.date, r.start));
        mark(r, res.ok ? (r.end ? '외근중' : '완료') : '지남', res.ok ? '' : res.error);
        if (res.ok) done.push({ name: r.name, kind: '외근' });
        return;
      }
      // 외근중 → 끝 시각이 되면 복귀 또는 퇴근
      if (r.date === today && r.end && nowM < tmin_(r.end)) return;
      const recs = recent_(800).filter(x => x.name === r.name && day_(x.t) === r.date);
      const last = recs[recs.length - 1];
      if (last && last.type === '출근' && last.note === '외근') {
        const when = r.date < today ? at(r.date, r.end) : at(r.date, r.end);
        adminCore_(r.name, r.after === '퇴근' ? 'out' : 'in', '예약', '', {}, when);
      }
      mark(r, '완료');
      done.push({ name: r.name, kind: r.after === '퇴근' ? '외근 후 퇴근' : '외근 후 복귀' });
    });
  } finally {
    lock.releaseLock();
  }
  return done;
}
/* ---------- 새 직원 임시 PIN ---------- */
function randomPin_() {
  const weak = /^(\d)\1{3}$|^(0123|1234|2345|3456|4567|5678|6789|9876|8765|7654|6543|5432|4321|3210)$/;
  for (;;) { const x = ('000' + Math.floor(Math.random() * 10000)).slice(-4); if (!weak.test(x) && x !== PIN_DEFAULT) return x; }
}
function tempPins_() { try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('TEMP_PIN') || '{}'); } catch (_) { return {}; } }
function tempPinSet_(name, on) {
  const t = tempPins_(); if (on) t[name] = 1; else delete t[name];
  PropertiesService.getScriptProperties().setProperty('TEMP_PIN', JSON.stringify(t));
}

/* ---------- 지각 알림: 출근 예정 시각 + N분이 지나도 아무 기록이 없으면 ---------- */
function lateCheck_() {
  const st = settings_(); if (!(st.lateAlert > 0)) return;
  const now = new Date(), today = day_(now), kind = kindOf_(now, st);
  const sched = schedules_(now), nowMin = minOfDay_(now);
  const recs = recent_(800).filter(r => day_(r.t) === today);
  const props = PropertiesService.getScriptProperties(), key = 'LATE_' + today;
  const done = JSON.parse(props.getProperty(key) || '[]');
  const list = staff_().map(s => {
    const sc = sched.today[s.name];
    // 주말(토·일)은 근무표에 그날 근무가 있는 사람만 알림
    const wk = +Utilities.formatDate(now, TZ, 'u') >= 6;
    const exp = sc ? sc.start : sched.has[s.name] || wk ? '' : kind === 'holiday' ? '' : hhmm_(st.start);
    if (!exp || !/^\d{1,2}:\d{2}$/.test(exp)) return null;
    const e = exp.split(':'), em = (+e[0]) * 60 + (+e[1]);
    if (nowMin < em + st.lateAlert || nowMin > em + 240) return null; // 4시간 넘게 지난 건 안 보냄(늦게 켜진 트리거)
    if (recs.some(r => r.name === s.name) || done.indexOf(s.name) >= 0) return null;
    return { name: s.name, exp: exp };
  }).filter(Boolean);
  if (!list.length) return;
  const to = mailRecipients_(st);
  if (to) MailApp.sendEmail({ to: to, name: (st.company || '출퇴근') + ' 근태',
    subject: '🕘 아직 출근 기록이 없어요: ' + list.map(x => x.name).join(', '),
    htmlBody: '<div style="font-family:sans-serif;font-size:14px">' + list.map(x => '<div><b>' + esc_(x.name) + '</b> — 출근 예정 ' + x.exp + '</div>').join('') +
      '<p style="color:#666">휴가·외근인데 기록이 안 된 거라면 관리자 화면에서 넣어 주세요. 이 알림은 사람마다 하루 한 번만 가요 · 끄려면 설정 탭 「지각 알림(분)」을 0으로.</p></div>' });
  props.setProperty(key, JSON.stringify(done.concat(list.map(x => x.name))));
  props.getKeys().forEach(k => { if (/^LATE_/.test(k) && k !== key) props.deleteProperty(k); });
}

/* ---------- 월 근무 확인: 직원이 지난달 기록을 보고 「확인했어요」 ---------- */
function prevMonth_(d) { const x = new Date(d.getFullYear(), d.getMonth() - 1, 15); return Utilities.formatDate(x, TZ, 'yyyy-MM'); }
function monthOks_(month) { try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('MONTHOK_' + month) || '{}'); } catch (_) { return {}; } }
function monthOk_(p) {
  const name = String(p.name || '').trim();
  const bad = authOf_(name, p); if (bad) return bad;
  const month = prevMonth_(new Date());
  if (String(p.month || '') !== month) return { ok: false, error: '지난달(' + month + ') 기록만 확인할 수 있어요' };
  const lock = LockService.getScriptLock(); lock.waitLock(15000);
  try {
    const o = monthOks_(month); o[name] = Utilities.formatDate(new Date(), TZ, 'MM/dd HH:mm') + (p.device ? ' · ' + String(p.device).slice(0, 20) : '');
    const props = PropertiesService.getScriptProperties();
    props.setProperty('MONTHOK_' + month, JSON.stringify(o));
    // 1년 넘은 확인 기록은 지움
    const old = Utilities.formatDate(new Date(new Date().getFullYear() - 1, new Date().getMonth(), 1), TZ, 'yyyy-MM');
    props.getKeys().forEach(k => { if (/^MONTHOK_/.test(k) && k.slice(8) < old) props.deleteProperty(k); });
    return { ok: true, month: month, at: o[name] };
  } finally { lock.releaseLock(); }
}
function monthStat_() {
  const month = prevMonth_(new Date()), o = monthOks_(month);
  const sum = buildReport_(month).summary.filter(x => (x.days || 0) > 0 || (x.vac || 0) > 0);
  return { month: month, ok: sum.filter(x => o[x.name]).map(x => x.name + ' ' + o[x.name].split(' · ')[0]), not: sum.filter(x => !o[x.name]).map(x => x.name) };
}

function reserveTick() {
  applyDue_(true);
  try { forgotOutCheck_(); } catch (e) { Logger.log(e); }
  try { lateCheck_(); } catch (e) { Logger.log(e); }
  try { deviceDownCheck_(); } catch (e) { Logger.log(e); }
  try { backupTick_(); } catch (e) { Logger.log(e); }
  try { weeklyTick_(); } catch (e) { Logger.log(e); }
  try { holidayTick_(); } catch (e) { Logger.log(e); }
  try { purgeFaces_(); } catch (e) { Logger.log(e); }
}

/* ---------- 관리자: 직원 관리 ---------- */
function staffAll_() {
  const sh = sheet_('직원'), n = sh.getLastRow();
  if (n < 2) return [];
  const faces = faceNames_(), tp = tempPins_();
  return sh.getRange(2, 1, n - 1, 7).getValues().map((r, i) => ({ row: i + 2, r: r })).filter(x => String(x.r[0]).trim()).map(x => {
    const h = hireDay_(x.r[6]);
    return { row: x.row, name: String(x.r[0]).trim(), wage: +x.r[2] || 0, active: x.r[3] !== false, hire: h || '', face: faces.indexOf(String(x.r[0]).trim()) >= 0, temp: !!tp[String(x.r[0]).trim()] };
  });
}
function staffOp_(p, op) {
  const sh = sheet_('직원'), name = String(p.name || '').trim();
  const wage = Math.max(0, Math.round(+String(p.wage || '').replace(/[^\d.]/g, '') || 0));
  const hire = /^\d{4}-\d{2}-\d{2}$/.test(String(p.hire || '')) ? +String(p.hire).replace(/-/g, '') : '';
  const lock = LockService.getScriptLock(); lock.waitLock(15000);
  try {
    const all = staffAll_();
    if (op === 'staffAdd') {
      if (!name || name.length > 12 || /[,|<>]/.test(name)) return { ok: false, msg: '이름을 12자 안으로 넣어 주세요' };
      if (all.some(x => x.name === name)) return { ok: false, msg: '같은 이름이 이미 있어요 (퇴사 처리된 사람이면 다시 사용으로 바꿔 주세요)' };
      // 빈 줄(이름 없음)에 넣고, 없으면 맨 아래
      const n = sh.getLastRow(), names = n < 2 ? [] : sh.getRange(2, 1, n - 1, 1).getValues().map(r => String(r[0]).trim());
      const i = names.indexOf(''), row = i >= 0 ? i + 2 : n + 1;
      const tp = randomPin_();
      sh.getRange(row, 1, 1, 7).setValues([[name, tp, wage, true, '', '', hire]]);
      tempPinSet_(name, true);
      return { ok: true, msg: name + '님을 추가했어요 · 임시 PIN ' + tp + ' — 지금 본인에게 알려 주세요 (처음 쓸 때 새 PIN으로 바꾸게 돼요 · 이 번호는 다시 보여 주지 않아요)' };
    }
    const x = all.filter(s => s.row === +p.row && s.name === name)[0];
    if (!x) return { ok: false, msg: '직원을 찾지 못했어요 · 화면을 새로 불러와 주세요' };
    if (op === 'staffEdit') {
      if (p.wage != null && p.wage !== '') sh.getRange(x.row, 3).setValue(wage);
      if (hire) sh.getRange(x.row, 7).setValue(hire);
      return { ok: true, msg: name + '님 정보를 바꿨어요' };
    }
    if (op === 'staffOff' || op === 'staffOn') {
      sh.getRange(x.row, 4).setValue(op === 'staffOn');
      let gone = [];
      if (op === 'staffOff') gone = purgeFaces_();
      return { ok: true, msg: op === 'staffOn' ? name + '님을 다시 사용으로 바꿨어요' : name + '님을 퇴사 처리했어요' + (gone.indexOf(name) >= 0 ? ' · 얼굴 정보도 지웠어요' : '') + ' (기록은 남아요)' };
    }
    return { ok: false, msg: '알 수 없는 동작' };
  } finally { lock.releaseLock(); }
}

/* ---------- 관리자: 근무표 ---------- */
function schedSheet_() { return mk_(book_(), '근무표', ['이름', '요일 또는 날짜', '시작', '끝', '메모'], () => {}); }
function schedAll_() {
  const sh = book_().getSheetByName('근무표');
  if (!sh || sh.getLastRow() < 2) return [];
  const t = v => v instanceof Date ? Utilities.formatDate(v, TZ, 'HH:mm') : String(v || '').trim();
  return sh.getRange(2, 1, sh.getLastRow() - 1, 5).getValues().map((r, i) => ({ row: i + 2, name: String(r[0]).trim(), when: r[1] instanceof Date ? day_(r[1]) : String(r[1] || '').trim(), start: t(r[2]), end: t(r[3]), memo: String(r[4] || '').trim() }))
    .filter(x => x.name);
}
function schedOp_(p, op) {
  const lock = LockService.getScriptLock(); lock.waitLock(15000);
  try {
    const sh = schedSheet_();
    if (op === 'schedAdd') {
      const name = String(p.name || '').trim(), when = String(p.when || '').trim().replace(/\s+/g, '');
      const off = String(p.off || '') === '1', start = tstr_(p.start), end = tstr_(p.end);
      if (staff_().every(s => s.name !== name)) return { ok: false, msg: '직원을 골라 주세요' };
      if (!(/^\d{4}-\d{2}-\d{2}$/.test(when) || /^(매일|평일|주말|[월화수목금토일]+)$/.test(when))) return { ok: false, msg: '요일(예: 월수금, 평일) 또는 날짜를 넣어 주세요' };
      if (!off && (!start || !end || tmin_(end) <= tmin_(start))) return { ok: false, msg: '시작·끝 시각을 넣어 주세요 (끝이 시작보다 늦게)' };
      sh.getRange(sh.getLastRow() + 1, 1, 1, 5).setNumberFormat('@').setValues([[name, when, off ? '쉼' : start, off ? '' : end, String(p.memo || '').slice(0, 40)]]);
      return { ok: true, msg: name + ' ' + when + ' ' + (off ? '쉼' : start + '~' + end) + ' 넣었어요' };
    }
    if (op === 'schedDel') {
      const x = schedAll_().filter(r => r.row === +p.row && r.name === String(p.name || '').trim())[0];
      if (!x) return { ok: false, msg: '그 줄을 찾지 못했어요 · 화면을 새로 불러와 주세요' };
      sh.deleteRow(x.row);
      return { ok: true, msg: x.name + ' ' + x.when + ' 줄을 지웠어요' };
    }
    return { ok: false, msg: '알 수 없는 동작' };
  } finally { lock.releaseLock(); }
}

/* ---------- 공지 읽음 확인 ---------- */
function noticeKey_(t) { return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, t, Utilities.Charset.UTF_8).slice(0, 6).map(b => ('0' + (b & 255).toString(16)).slice(-2)).join(''); }
function noticeAcks_() { return JSON.parse(PropertiesService.getScriptProperties().getProperty('NOTICE_ACK') || '{}'); }
function noticeAck_(p) {
  const name = String(p.name || '').trim(), keys = String(p.keys || '').split(',').filter(k => /^[0-9a-f]{12}$/.test(k));
  if (!keys.length || staff_().every(s => s.name !== name)) return { ok: false };
  const lock = LockService.getScriptLock(); if (!lock.tryLock(5000)) return { ok: false };
  try {
    const live = notices_(new Date()).map(noticeKey_), acks = noticeAcks_(), now = Utilities.formatDate(new Date(), TZ, 'M/d HH:mm');
    keys.filter(k => live.indexOf(k) >= 0).forEach(k => { acks[k] = acks[k] || {}; if (!acks[k][name]) acks[k][name] = now; });
    Object.keys(acks).forEach(k => { if (live.indexOf(k) < 0) delete acks[k]; }); // 끝난 공지는 정리
    PropertiesService.getScriptProperties().setProperty('NOTICE_ACK', JSON.stringify(acks));
  } finally { lock.releaseLock(); }
  return { ok: true };
}

/* ---------- 얼굴 인증 실패 기록 (최근 7일, 사람별) ---------- */
function faceFail_(p) {
  const name = String(p.name || '').trim().slice(0, 20), key = name || '?';
  if (name && staff_().every(s => s.name !== name)) return { ok: true };
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(3000)) return { ok: true };
  try {
    const props = PropertiesService.getScriptProperties(), ff = JSON.parse(props.getProperty('FACEFAIL') || '{}'), now = Date.now();
    const d = +p.d || 0;
    ff[key] = (ff[key] || []).filter(x => now - x.t < 7 * 864e5).concat([{ t: now, d: d > 0 && d < 9 ? Math.round(d * 1000) / 1000 : 0 }]).slice(-30);
    props.setProperty('FACEFAIL', JSON.stringify(ff));
  } finally { lock.releaseLock(); }
  return { ok: true };
}
function faceFails_() {
  const ff = JSON.parse(PropertiesService.getScriptProperties().getProperty('FACEFAIL') || '{}'), now = Date.now();
  return Object.keys(ff).map(k => {
    const a = ff[k].filter(x => now - x.t < 7 * 864e5);
    if (!a.length) return null;
    const ds = a.map(x => x.d).filter(Boolean);
    return { name: k === '?' ? '' : k, n: a.length, last: Utilities.formatDate(new Date(a[a.length - 1].t), TZ, 'M/d HH:mm'), d: ds.length ? Math.min.apply(null, ds) : 0 };
  }).filter(Boolean).sort((a, b) => b.n - a.n);
}
function faceFailClear_(name) {
  const props = PropertiesService.getScriptProperties(), ff = JSON.parse(props.getProperty('FACEFAIL') || '{}');
  delete ff[name || '?']; props.setProperty('FACEFAIL', JSON.stringify(ff));
}

/* ---------- 주간 요약 메일: 월요일 8시대에 지난주 월~일 ---------- */
function weeklyTick_() {
  const st = settings_();
  if (!st.weekly) return;
  const now = new Date();
  if (+Utilities.formatDate(now, TZ, 'u') !== 1 || +Utilities.formatDate(now, TZ, 'H') !== 8) return;
  const props = PropertiesService.getScriptProperties(), key = day_(now);
  if (props.getProperty('WEEKLY_AT') === key) return;
  props.setProperty('WEEKLY_AT', key);
  sendWeeklyMail_(now);
}
// 지난주(월~일) 요약 · now 기준
function weeklySummary_(now) {
  const mon = new Date(now.getTime() - 7 * 864e5), sun = new Date(now.getTime() - 864e5);
  const from = day_(mon), to = day_(sun);
  const months = [from.slice(0, 7)]; if (to.slice(0, 7) !== months[0]) months.push(to.slice(0, 7));
  let det = [];
  months.forEach(m => { det = det.concat(buildReport_(m).detail); });
  det = det.filter(x => x.date >= from && x.date <= to);
  const people = staff_().map(s => {
    const mine = det.filter(x => x.name === s.name);
    const o = { name: s.name, days: 0, work: 0, ot: 0, night: 0, hol: 0, late: [], miss: [], absent: [], vac: 0 };
    mine.forEach(x => {
      if (x.absent) { o.absent.push(x.date.slice(5).replace('-', '/') + (/사유 없음/.test(x.note) ? '' : '✓')); return; }
      if (x.vac) o.vac += x.half ? 0.5 : 1;
      if (x.vac && !x.work) return;
      o.days++; o.work += x.work; o.ot += x.ot; o.night += x.night; o.hol += x.hol;
      if (x.late) o.late.push(x.date.slice(5).replace('-', '/') + ' ' + x.in);
      if (/누락/.test(x.note)) o.miss.push(x.date.slice(5).replace('-', '/'));
    });
    return o;
  }).filter(o => o.days || o.absent.length || o.vac);
  return { from: from, to: to, people: people };
}
function sendWeeklyMail_(now) {
  const st = settings_(), to = mailRecipients_(st);
  if (!to) return '';
  const w = weeklySummary_(now || new Date());
  const hm = m => m ? Math.floor(m / 60) + '시간' + (m % 60 ? ' ' + (m % 60) + '분' : '') : '-';
  const red = t => '<span style="color:#e5484d">' + t + '</span>';
  const rows = w.people.map(o => '<tr><td><b>' + esc_(o.name) + '</b></td><td>' + o.days + '일</td><td>' + (o.work + o.hol > 52 * 60 ? red(hm(o.work + o.hol) + ' ⚠') : hm(o.work + o.hol)) + '</td><td>' + hm(o.ot) + '</td><td>' + hm(o.night) + '</td><td>' + hm(o.hol) + '</td>' +
    '<td>' + (o.late.length ? red(o.late.length + '번') + '<br><small>' + o.late.join(', ') + '</small>' : '-') + '</td>' +
    '<td>' + (o.miss.length ? red(o.miss.join(', ')) : '-') + '</td><td>' + (o.absent.length ? red(o.absent.join(', ')) : '-') + '</td><td>' + (o.vac || '-') + '</td></tr>').join('');
  const lateN = w.people.reduce((n, o) => n + o.late.length, 0), missN = w.people.reduce((n, o) => n + o.miss.length, 0);
  const html = '<div style="font-family:sans-serif;font-size:14px"><h3 style="margin:0 0 8px">' + w.from.slice(5).replace('-', '/') + ' ~ ' + w.to.slice(5).replace('-', '/') + ' 주간 근태</h3>' +
    '<p>지각 ' + lateN + '번 · 퇴근 누락 ' + missN + '번' + (missN ? ' — 단말기 ⚙ 관리자 화면에서 고쳐 주세요' : '') + '</p>' +
    '<table border="1" cellpadding="6" style="border-collapse:collapse;font-size:13px"><tr style="background:#f2f5fa"><th>이름</th><th>근무일</th><th>총 근무</th><th>연장</th><th>야간</th><th>휴일</th><th>지각</th><th>퇴근 누락</th><th>미출근</th><th>휴가</th></tr>' +
    (rows || '<tr><td colspan="10">지난주 기록이 없어요</td></tr>') + '</table>' +
    '<p style="color:#666;font-size:12px">총 근무가 52시간을 넘으면 ⚠ 표시 · 미출근의 ✓는 사유를 적은 날 · 끄려면 시트 설정 탭 「주간 요약 메일」을 끔으로</p></div>';
  MailApp.sendEmail({ to: to, name: (st.company || '출퇴근') + ' 근태', subject: '📋 주간 근태 요약 (' + w.from.slice(5).replace('-', '/') + '~' + w.to.slice(5).replace('-', '/') + ')', htmlBody: html });
  return to;
}
function sendWeeklyMailNow() { return sendWeeklyMail_(new Date()); } // 편집기에서 시험용

/* ---------- 공휴일: 12월·1월에 내년(올해) 공휴일이 없으면 캘린더에서 가져오기 ---------- */
function holidayTick_() {
  const now = new Date(), m = +Utilities.formatDate(now, TZ, 'M'), y = +Utilities.formatDate(now, TZ, 'yyyy');
  if (m !== 12 && m !== 1) return;
  const target = m === 12 ? y + 1 : y, props = PropertiesService.getScriptProperties();
  if (props.getProperty('HOLI_' + target)) return;
  if (holidaysOf_(target).length < 10) importHolidays();
  props.setProperty('HOLI_' + target, '1');
}
function holidaysOf_(y) {
  const sh = book_().getSheetByName('휴일');
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, 2).getValues().map(r => ({ d: r[0] instanceof Date ? day_(r[0]) : String(r[0]).trim(), name: String(r[1] || '').trim() }))
    .filter(x => x.d.slice(0, 4) === String(y)).sort((a, b) => a.d < b.d ? -1 : 1);
}

// 단말기 꺼짐 알림: 단말기 앱은 1분마다 서버에 연결하고 서버는 5분마다 기록 → downMin 넘게 소식이 없으면 메일 (꺼질 때·다시 켜질 때 한 번씩)
function deviceDownCheck_() {
  const st = settings_();
  if (!(st.downMin > 0)) return;
  const props = PropertiesService.getScriptProperties();
  const hb = JSON.parse(props.getProperty('HB') || '{}'), down = JSON.parse(props.getProperty('DOWN') || '{}'), now = Date.now();
  const gone = [], back = [];
  Object.keys(hb).forEach(k => {
    const v = hb[k];
    if (typeof v !== 'object' || !v.t || !v.v || v.v === 'web') return; // 전용 앱 단말기만 (브라우저로 잠깐 연 건 빼고)
    const min = (now - new Date(v.t).getTime()) / 60000;
    if (min > 3 * 1440) return; // 3일 넘게 안 보인 건 치운 단말기로 봄
    if (min >= st.downMin && !down[k]) { down[k] = v.t; gone.push({ n: v.n, last: new Date(v.t) }); }
    else if (min < st.downMin && down[k]) { delete down[k]; back.push({ n: v.n }); }
  });
  Object.keys(down).forEach(k => { if (!hb[k]) delete down[k]; });
  props.setProperty('DOWN', JSON.stringify(down));
  if (!gone.length && !back.length) return;
  const to = mailRecipients_(st);
  if (!to) return;
  const subj = gone.length ? '📟 단말기 연결 끊김: ' + gone.map(x => x.n).join(', ') : '✅ 단말기 다시 연결됨: ' + back.map(x => x.n).join(', ');
  const body = gone.map(x => '<div>⚠ <b>' + esc_(x.n) + '</b> — 마지막 연결 ' + Utilities.formatDate(x.last, TZ, 'M/d HH:mm') + '</div>').join('') +
    back.map(x => '<div>✅ <b>' + esc_(x.n) + '</b> — 다시 연결됐어요</div>').join('') +
    (gone.length ? '<p style="color:#666">전원 케이블·와이파이를 확인해 주세요. 그동안 찍은 기록은 단말기에 저장됐다가 연결되면 들어와요(앱이 켜져 있을 때).</p>' : '');
  MailApp.sendEmail({ to: to, name: (st.company || '출퇴근') + ' 근태', subject: subj, htmlBody: '<div style="font-family:sans-serif;font-size:14px">' + body + '</div>' });
}

// 시트 자동 백업: backupDays마다 구글 드라이브 「출퇴근 백업」 폴더에 사본 (최근 8개)
function backupTick_() {
  const st = settings_();
  if (!(st.backupDays > 0)) return;
  const props = PropertiesService.getScriptProperties(), last = +(props.getProperty('BACKUP_AT') || 0);
  if (Date.now() - last < st.backupDays * 864e5 - 600000) return;
  const h = +Utilities.formatDate(new Date(), TZ, 'H');
  if (last && (h < 2 || h > 5)) return; // 처음이 아니면 새벽에
  backupNow();
}
// 편집기에서 한 번 실행하면 드라이브 권한을 허락하고 바로 백업해요
function backupNow() {
  const ss = book_(), file = DriveApp.getFileById(ss.getId());
  const it = DriveApp.getFoldersByName('출퇴근 백업');
  const folder = it.hasNext() ? it.next() : DriveApp.createFolder('출퇴근 백업');
  const name = ss.getName() + ' 백업 ' + Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HHmm');
  file.makeCopy(name, folder);
  PropertiesService.getScriptProperties().setProperty('BACKUP_AT', String(Date.now()));
  // 오래된 백업 정리 (최근 8개만)
  const list = [], fs = folder.getFiles();
  while (fs.hasNext()) { const f = fs.next(); list.push(f); }
  list.sort((a, b) => b.getDateCreated() - a.getDateCreated()).slice(8).forEach(f => f.setTrashed(true));
  return name;
}

/* ---------- 관리자 (단말기 ⚙) ---------- */
function adminAuth_(p) {
  try { addMissingSettings_(sheet_('설정')); } catch (_) {}
  const st = settings_();
  if (!st.adminPin && !st.adminNames.length) return null; // 관리자 PIN·이름을 안 정했으면 열림
  // 얼굴: 단말기가 얼굴로 누군지 확인하고 보냄 (KEY를 가진 단말기만) — '관리자 이름'에 있는 사람만
  if (String(p.aface || '') === '1') {
    return st.adminNames.indexOf(String(p.aname || '').trim()) >= 0 ? null : { ok: false, error: '관리자로 등록되지 않은 사람이에요' };
  }
  if (!st.adminPin) return { ok: false, error: '관리자 PIN이 없어요 · 얼굴 인증으로 열어 주세요' };
  const cache = CacheService.getScriptCache(), fails = +(cache.get('fail_admin') || 0);
  if (fails >= 5) return { ok: false, error: '관리자 PIN을 5번 틀려서 5분간 잠겼어요' };
  if (pin_(p.apin) !== st.adminPin) { cache.put('fail_admin', String(fails + 1), 300); return { ok: false, error: '관리자 PIN이 맞지 않아요', left: 4 - fails }; }
  cache.remove('fail_admin');
  return null;
}
// 오늘 퇴근 시각(분): 근무표가 있으면 그 끝, 없으면 정규(토요일은 토요일 정규). 쉬는 날이면 null
function endMinToday_(name, now, st, sched) {
  const sc = sched.today[name];
  if (sc && sc.end) return hm_(sc.end, st.end);
  if (sched.has[name]) return null;
  const kind = kindOf_(now, st);
  return kind === 'holiday' ? null : kind === 'sat' ? st.satEnd : st.end;
}
// 퇴근 시각 + N분이 지났는데 아직 출근 상태인 사람
function forgotOuts_(now, recs) {
  const st = settings_();
  if (!(st.forgotMin > 0)) return [];
  const today = day_(now), nowM = minOfDay_(now), sched = schedules_(now), out = [];
  staff_().forEach(s => {
    const mine = recs.filter(r => r.name === s.name && day_(r.t) === today);
    const last = mine[mine.length - 1];
    if (!last || last.type !== '출근') return;
    let end = endMinToday_(s.name, now, st, sched);
    if (end == null) end = Math.max(st.end, minOfDay_(last.t) + 480); // 휴일 근무: 출근 + 8시간 기준
    if (nowM >= end + st.forgotMin) out.push({ name: s.name, in: clock_(last.t), end: hhmm_(end), field: last.note === '외근' });
  });
  return out;
}
function forgotOutCheck_() {
  const now = new Date(), list = forgotOuts_(now, recent_(800));
  if (!list.length) return;
  const props = PropertiesService.getScriptProperties(), key = 'FORGOT_' + day_(now);
  const done = JSON.parse(props.getProperty(key) || '[]');
  const fresh = list.filter(x => done.indexOf(x.name) < 0);
  if (!fresh.length) return;
  const st = settings_(), to = mailRecipients_(st);
  if (to) MailApp.sendEmail({ to: to, name: (st.company || '출퇴근') + ' 근태',
    subject: '⏰ 퇴근 기록이 없어요: ' + fresh.map(x => x.name).join(', '),
    htmlBody: '<div style="font-family:sans-serif;font-size:14px">' + fresh.map(x => '<div><b>' + esc_(x.name) + '</b> — ' + x.in + ' 출근' + (x.field ? ' (외근)' : '') + ', 퇴근 예정 ' + x.end + '</div>').join('') +
      '<p style="color:#666">실제로 퇴근했다면 단말기 ⚙ → 관리자 화면에서 퇴근 시각을 넣어 주세요. 이 알림은 사람마다 하루 한 번만 가요.</p></div>' });
  props.setProperty(key, JSON.stringify(done.concat(fresh.map(x => x.name))));
  // 지난 날 기록 지우기
  props.getKeys().forEach(k => { if (/^FORGOT_/.test(k) && k !== key) props.deleteProperty(k); });
}
function adminData_(p) {
  const bad = adminAuth_(p);
  if (bad) return bad;
  const now = new Date(), st = settings_(), all = recent_(5000), today = day_(now);
  const day = /^\d{4}-\d{2}-\d{2}$/.test(String(p.date || '')) && p.date <= today ? String(p.date) : today; // 기록 볼 날
  const staff = staff_();
  return {
    ok: true, hasPin: !!st.adminPin || st.adminNames.length > 0, today: today, day: day,
    staff: staff.map(s => {
      const mine = all.filter(r => r.name === s.name && day_(r.t) === day);
      const todayRecs = day === today ? mine : all.filter(r => r.name === s.name && day_(r.t) === today);
      return { name: s.name, state: stateOf_(todayRecs), recs: mine.map(r => ({ type: r.type, time: clock_(r.t), note: r.note, src: r.src, row: r.row, ts: r.t.getTime() })) };
    }),
    missing: missingOuts_(all, now),
    forgot: forgotOuts_(now, all),
    absent: staff.map(s => ({ name: s.name, days: absentDays_(s.name, now, all) })).filter(x => x.days.length),
    workEnd: hhmm_(st.end),
    devices: devices_(),
    faceFails: faceFails_(),
    closed: st.closed, vacApprove: st.vacApprove,
    pendingVac: pendingVac_(),
    staffAll: staffAll_(),
    sched: schedAll_(),
    monthStat: (() => { try { return monthStat_(); } catch (_) { return null; } })(),
    noticeStat: (() => { const a = noticeAcks_(), act = staff.map(s => s.name); return notices_(now).map(t => { const k = noticeKey_(t), ok = a[k] || {}; return { text: t, ok: act.filter(n => ok[n]).map(n => n + ' ' + ok[n]), not: act.filter(n => !ok[n]) }; }); })(),
    holidays: (() => { const y = +Utilities.formatDate(now, TZ, 'M') >= 11 ? +Utilities.formatDate(now, TZ, 'yyyy') + 1 : +Utilities.formatDate(now, TZ, 'yyyy'); return { year: y, list: holidaysOf_(y) }; })()
  };
}
// 관리자 고치기: in/out/undo (오늘), fixout (지난 날 퇴근 넣기), mail (지난 달 확인서 메일)
// 운영 시작 전 테스트 기록 정리: 기록·미출근 사유·예약 탭을 '백업 날짜' 탭으로 복사한 뒤 머리줄만 남기고 비움
// (직원·PIN·얼굴·설정·근무표·공지는 그대로) · 한 번만 됨 (다시 하려면 스크립트 속성 WIPE_DONE 삭제)
function wipeTest_(p) {
  if (String(p.confirm || '') !== '테스트 기록 초기화') return { ok: false, error: '확인 문구가 맞지 않아요' };
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('WIPE_DONE')) return { ok: false, error: '이미 초기화했어요 (' + props.getProperty('WIPE_DONE') + ')' };
  const lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    const ss = book_(), stamp = Utilities.formatDate(new Date(), TZ, 'MMdd HHmm'), out = {};
    absentSheet_(); resvSheet_();
    ['기록', '미출근 사유', '예약'].forEach(n => {
      const sh = ss.getSheetByName(n); if (!sh) return;
      const rows = Math.max(0, sh.getLastRow() - 1);
      out[n] = rows;
      if (!rows) return;
      sh.copyTo(ss).setName('백업 ' + stamp + ' ' + n);
      sh.getRange(2, 1, rows, sh.getLastColumn()).clearContent();
    });
    props.getKeys().forEach(k => { if (/^FORGOT_/.test(k)) props.deleteProperty(k); });
    props.setProperty('WIPE_DONE', stamp);
    return { ok: true, cleared: out, backup: '백업 ' + stamp };
  } finally { lock.releaseLock(); }
}
function adminOp_(p) {
  const bad = adminAuth_(p);
  if (bad) return bad;
  const op = String(p.op || '');
  if (op === 'mail') {
    const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1);
    const to = sendSummaryMail_(Utilities.formatDate(d, TZ, 'yyyy-MM'), false);
    const r = adminData_(p); r.result = { ok: !!to, msg: to ? '지난 달 요약·근무 확인서를 메일로 보냈어요' : '메일 받을 주소가 꺼져 있어요' }; return r;
  }
  if (op === 'ffclear') { faceFailClear_(String(p.name || '').trim()); const r = adminData_(p); r.result = { ok: true, msg: '얼굴 실패 기록을 지웠어요' }; return r; }
  if (op === 'holi') { const n = importHolidays(); holidayCache_ = null; const r = adminData_(p); r.result = { ok: true, msg: '공휴일 ' + n + '일을 새로 넣었어요' }; return r; }
  if (op === 'weekly') { const to = sendWeeklyMail_(new Date()); const r = adminData_(p); r.result = { ok: !!to, msg: to ? '지난주 근태 요약을 메일로 보냈어요' : '메일 받을 주소가 꺼져 있어요' }; return r; }
  if (op === 'wipe') return wipeTest_(p);
  const who = String(p.aface || '') === '1' ? String(p.aname || '') : '관리자';
  const wrap = res => { const r = adminData_(p); r.result = res; return r; };
  if (op === 'vacOk' || op === 'vacNo') return wrap(vacDecide_(p.ids, op === 'vacOk', who));
  if (/^staff(Add|Edit|Off|On)$/.test(op)) return wrap(staffOp_(p, op));
  if (op === 'schedAdd' || op === 'schedDel') return wrap(schedOp_(p, op));
  if (op === 'close' || op === 'unclose') {
    const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1);
    const m = op === 'close' ? Utilities.formatDate(d, TZ, 'yyyy-MM') : '';
    setSetting_('마감한 달', m);
    return wrap({ ok: true, msg: m ? (+m.slice(5)) + '월까지 마감했어요 · 이제 그 기록은 고칠 수 없어요' : '마감을 풀었어요' });
  } // 운영 시작 전 테스트 기록 한 번만 정리
  if (op === 'csv') { // 이번 달(또는 month=yyyy-MM) 근무 엑셀(CSV) 메일
    const month = /^\d{4}-\d{2}$/.test(String(p.month || '')) ? String(p.month) : Utilities.formatDate(new Date(), TZ, 'yyyy-MM');
    const to = mailRecipients_(settings_());
    if (!to) { const r0 = adminData_(p); r0.result = { ok: false, msg: '메일 받을 주소가 꺼져 있어요' }; return r0; }
    const rep = buildReport_(month);
    MailApp.sendEmail({ to: to, subject: '[근태] ' + month.replace('-', '년 ') + '월 근무 엑셀', body: '사람별 근무 요약과 날짜별 출퇴근을 엑셀(CSV)로 보내요. 첨부 파일을 엑셀로 열면 돼요.', attachments: workCsv_(rep, month) });
    const r1 = adminData_(p); r1.result = { ok: true, msg: month.slice(5) + '월 근무 엑셀을 메일로 보냈어요' }; return r1;
  }
  if (op === 'edit' || op === 'del') return recEdit_(p, op);
  if (['in', 'out', 'undo', 'fixout'].indexOf(op) < 0) return { ok: false, error: '알 수 없는 동작' };
  const name = String(p.name || '').trim();
  if (!staff_().some(s => s.name === name)) return { ok: false, error: '직원 탭에 없는 이름이에요' };
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  let res;
  try {
    let when = new Date();
    if ((op === 'in' || op === 'out') && /^\d{1,2}:\d{2}$/.test(String(p.time || ''))) { // 오늘 시각을 정해서
      when = Utilities.parseDate(day_(when) + ' ' + p.time, TZ, 'yyyy-MM-dd H:mm');
      if (when > new Date()) return { ok: false, error: '아직 오지 않은 시각이에요' };
    }
    res = adminCore_(name, op, '관리자', '관리자', p, when);
  } finally { lock.releaseLock(); }
  CacheService.getScriptCache().remove('leave_' + new Date().getFullYear());
  const r = adminData_(p); r.result = res;
  if (!res.ok) { r.ok = false; r.error = res.error; }
  return r;
}

// 관리자: 기록 한 줄 시각·구분 고치기(edit) 또는 지우기(del). 무엇을 바꿨는지 '수정 기록' 탭에 남김
function editLogSheet_() { return mk_(book_(), '수정 기록', ['수정 시각', '관리자', '동작', '이름', '원래 기록', '바뀐 기록'], sh => sh.setColumnWidths(5, 2, 200)); }
function isClosed_(ymd, st) { st = st || settings_(); return !!st.closed && String(ymd).slice(0, 7) <= st.closed; }
function closedMsg_(st) { return (+st.closed.slice(5)) + '월까지 마감해서 고칠 수 없어요 · 고쳐야 하면 시트 설정 탭 「마감한 달」을 바꿔 주세요'; }
function setSetting_(key, val) {
  const sh = sheet_('설정'), n = sh.getLastRow();
  const keys = sh.getRange(1, 1, n, 1).getValues().map(r => String(r[0]).trim()), i = keys.indexOf(key);
  if (i < 0) return false;
  sh.getRange(i + 1, 2).setNumberFormat('@').setValue(val);
  return true;
}
function recEdit_(p, op) {
  const name = String(p.name || '').trim(), row = +p.row;
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  let res;
  try {
    const sh = sheet_('기록');
    if (!(row >= 2 && row <= sh.getLastRow())) res = { ok: false, error: '기록을 찾지 못했어요 · 화면을 새로 불러와 주세요' };
    else {
      const v = sh.getRange(row, 1, 1, 5).getValues()[0];
      const stC = settings_();
      if (!(v[0] instanceof Date) || v[0].getTime() !== +p.ts || String(v[1]).trim() !== name) res = { ok: false, error: '그 사이 기록이 바뀌었어요 · 화면을 새로 불러와 주세요' };
      else if (isClosed_(day_(v[0]), stC)) res = { ok: false, error: closedMsg_(stC) };
      else {
        const before = Utilities.formatDate(v[0], TZ, 'MM/dd HH:mm') + ' ' + v[2] + (v[4] ? '(' + v[4] + ')' : '');
        const who = String(p.aface || '') === '1' ? String(p.aname || '') + '(얼굴)' : '관리자 PIN';
        if (op === 'del') {
          sh.deleteRow(row);
          editLogSheet_().appendRow([new Date(), who, '지우기', name, before, '']);
          res = { ok: true, msg: name + ' ' + clock_(v[0]) + ' ' + v[2] + ' 기록을 지웠어요' };
        } else {
          const tm = String(p.time || ''), type = String(p.type || v[2]);
          if (!/^\d{1,2}:\d{2}$/.test(tm)) res = { ok: false, error: '시각을 넣어 주세요' };
          else if (['출근', '퇴근'].indexOf(type) < 0 && type !== v[2]) res = { ok: false, error: '출근·퇴근만 바꿀 수 있어요' };
          else {
            const when = Utilities.parseDate(day_(v[0]) + ' ' + tm, TZ, 'yyyy-MM-dd H:mm');
            if (when > new Date()) res = { ok: false, error: '아직 오지 않은 시각이에요' };
            else {
              sh.getRange(row, 1).setValue(when);
              if (type !== v[2]) sh.getRange(row, 3).setValue(type);
              const after = Utilities.formatDate(when, TZ, 'MM/dd HH:mm') + ' ' + type + (v[4] ? '(' + v[4] + ')' : '');
              editLogSheet_().appendRow([new Date(), who, '고치기', name, before, after]);
              res = { ok: true, msg: name + ' 기록을 ' + clock_(when) + ' ' + type + '(으)로 고쳤어요' };
            }
          }
        }
      }
    }
  } finally { lock.releaseLock(); }
  CacheService.getScriptCache().remove('leave_' + new Date().getFullYear());
  const r = adminData_(p); r.result = res;
  if (!res.ok) { r.ok = false; r.error = res.error; }
  return r;
}
// 근무 엑셀(CSV, 엑셀에서 바로 열림): 사람별 요약 + 날짜별 출퇴근
function workCsv_(rep, month) {
  const q = v => { const t = String(v == null ? '' : v); return /[",\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
  const line = a => a.map(q).join(',');
  const H = m => h_(m || 0);
  const out = [line([month.replace('-', '년 ') + '월 근무 요약'])];
  out.push(line(['이름', '근무일', '근로시간(h)', '연장(h)', '야간(h)', '휴일(h)', '추가 수당(원)', '지각(회)', '조퇴(회)', '퇴근 누락(회)', '휴가(일)', '미출근(일)']));
  (rep.summary || []).forEach(x => out.push(line([x.name, x.days, H(x.work), H(x.ot), H(x.night), H(x.hol), Math.round(x.pay || 0), x.late, x.early, x.miss, x.vac, x.absent])));
  out.push('');
  out.push(line(['날짜', '요일', '이름', '출근', '퇴근', '근로(h)', '연장(h)', '야간(h)', '휴일(h)', '추가 수당(원)', '비고']));
  (rep.detail || []).forEach(d => out.push(line([d.date, d.wd, d.name, d.in, d.out, H(d.work), H(d.ot), H(d.night), H(d.hol), Math.round(d.pay || 0), d.note])));
  return [Utilities.newBlob('\uFEFF' + out.join('\r\n'), 'text/csv', month.replace('-', '년 ') + '월 근무.csv')];
}

/* ---------- 얼굴 인증 데이터: 얼굴 탭 (이름 | 등록 | 특징값) ----------
 * 사진은 저장하지 않고, 단말기가 계산한 숫자(얼굴 특징값)만 저장합니다. */
function faceSheet_() {
  const sh = mk_(book_(), '얼굴', ['이름', '등록', '특징값(사진 아님)', '생체정보 동의'], x => x.setColumnWidth(3, 200));
  if (!String(sh.getRange(1, 4).getValue()).trim()) sh.getRange(1, 4).setValue('생체정보 동의').setFontWeight('bold').setBackground('#eef2f7');
  return sh;
}
// 얼굴 등록 동의 문구 (단말기 동의 화면과 같은 내용 · 기록에 남김)
const FACE_CONSENT = '얼굴 특징값(사진 아님)을 출퇴근 본인 확인에만 쓰고, 퇴사하거나 삭제를 요청하면 바로 지우는 데 동의함';
function consentText_(p) { return '동의 ' + Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm') + ' · ' + String(p.device || '단말기').slice(0, 24); }
// 퇴사(직원 탭 '사용' 끔·이름 삭제)한 사람의 얼굴 정보 지우기
function purgeFaces_() {
  const sh = book_().getSheetByName('얼굴');
  if (!sh || sh.getLastRow() < 2) return [];
  const active = staff_().map(s => s.name), gone = [];
  const names = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues().map(r => String(r[0]).trim());
  for (let i = names.length - 1; i >= 0; i--) {
    if (names[i] && active.indexOf(names[i]) < 0) { sh.deleteRow(i + 2); gone.push(names[i]); try { faceFailClear_(names[i]); } catch (_) {} }
  }
  if (gone.length) PropertiesService.getScriptProperties().setProperty('FACE_VER', String(Date.now()));
  return gone;
}
function faceNames_() {
  const sh = book_().getSheetByName('얼굴');
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues().map(r => String(r[0]).trim()).filter(Boolean);
}
function faces_() {
  const sh = book_().getSheetByName('얼굴');
  const ver = PropertiesService.getScriptProperties().getProperty('FACE_VER') || '';
  if (!sh || sh.getLastRow() < 2) return { ok: true, ver: ver, faces: [] };
  const out = [];
  sh.getRange(2, 1, sh.getLastRow() - 1, 3).getValues().forEach(r => {
    const name = String(r[0]).trim(); if (!name) return;
    try { out.push({ name: name, d: JSON.parse(String(r[2])) }); } catch (_) {}
  });
  return { ok: true, ver: ver, faces: out };
}
function faceSet_(p) {
  const name = String(p.name || '').trim();
  const bad = checkPin_(name, p.pin); // 등록·변경은 PIN으로만
  if (bad) return bad;
  const d = p.d;
  if (!Array.isArray(d) || !d.length || d.length > 8 || d.some(x => !Array.isArray(x) || x.length !== 128 || x.some(v => typeof v !== 'number' || !isFinite(v))))
    return { ok: false, error: '얼굴 데이터가 올바르지 않아요' };
  if (String(p.consent || '') !== '1') return { ok: false, error: '얼굴 정보 사용에 동의해야 등록할 수 있어요' };
  const data = JSON.stringify(d.map(x => x.map(v => Math.round(v * 10000) / 10000)));
  try { faceFailClear_(name); } catch (_) {}
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const sh = faceSheet_(), n = sh.getLastRow();
    const names = n < 2 ? [] : sh.getRange(2, 1, n - 1, 1).getValues().map(r => String(r[0]).trim());
    const i = names.indexOf(name);
    const row = [name, new Date(), data, consentText_(p)];
    if (i >= 0) sh.getRange(i + 2, 1, 1, 4).setValues([row]); else sh.appendRow(row);
    PropertiesService.getScriptProperties().setProperty('FACE_VER', String(Date.now()));
  } finally {
    lock.releaseLock();
  }
  return { ok: true, name: name, n: d.length };
}
// 얼굴 인증에 성공할 때마다 그때 얼굴을 조금씩 더해 스스로 정확해지게
// 처음 등록한 5장은 그대로 두고, 학습한 얼굴은 최근 15장까지만 (오래된 것부터 지움)
const FACE_BASE = 5, FACE_MAX = 20;
function faceDist_(a, b) { let s = 0; for (let i = 0; i < 128; i++) { const d = a[i] - b[i]; s += d * d; } return Math.sqrt(s); }
function faceLearn_(p) {
  const name = String(p.name || '').trim();
  // d: 얼굴 하나 · ds: 여러 개(좌우로 돌린 얼굴 등, 최대 4) · side=1이면 옆얼굴이라 조금 넓게 받음 (정면은 방금 확인됨)
  const arr = Array.isArray(p.ds) ? p.ds.slice(0, 4) : [p.d];
  if (arr.some(d => !Array.isArray(d) || d.length !== 128 || d.some(v => typeof v !== 'number' || !isFinite(v)))) return { ok: false, error: '얼굴 데이터가 올바르지 않아요' };
  const far = String(p.side || '') === '1' ? 0.55 : 0.42;
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(8000)) return { ok: true, skipped: 'busy' };
  try {
    const sh = book_().getSheetByName('얼굴');
    if (!sh || sh.getLastRow() < 2) return { ok: false, error: '등록된 얼굴이 없어요' };
    const names = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues().map(r => String(r[0]).trim());
    const i = names.indexOf(name);
    if (i < 0) return { ok: false, error: '등록된 얼굴이 없어요' };
    let list; try { list = JSON.parse(String(sh.getRange(i + 2, 3).getValue())); } catch (_) { list = []; }
    const added = [];
    arr.forEach(d => {
      const x = d.map(v => Math.round(v * 10000) / 10000);
      const near = Math.min.apply(null, list.map(y => faceDist_(x, y)));
      // 본인이 확실할 때만 (다른 사람 얼굴이 섞이지 않게), 거의 똑같은 얼굴은 더해도 의미 없음
      if (!(near < far) || near < 0.08) return;
      list.push(x); added.push(x);
    });
    if (!added.length) return { ok: true, skipped: 'far-or-same' };
    if (list.length > FACE_MAX) list.splice(FACE_BASE, list.length - FACE_MAX);
    sh.getRange(i + 2, 3).setValue(JSON.stringify(list));
    const ver = String(Date.now());
    PropertiesService.getScriptProperties().setProperty('FACE_VER', ver);
    return { ok: true, learned: true, n: list.length, ver: ver, added: added };
  } finally {
    lock.releaseLock();
  }
}
/* ---------- PIN 변경 · 초기화 ----------
 * 변경: 얼굴 인증 + 출근 상태 + 지금 PIN → 새 PIN
 * 초기화: 얼굴 인증 + 출근 상태 → PIN을 1234로 (잊어버렸을 때)
 * 1234(초기 PIN)를 넣으면 단말기가 새 PIN을 정하게 하고, 새 PIN + 새 얼굴로 한 번에 바꿈(pinForce) */
const PIN_DEFAULT = '1234';
function workingNow_(name) {
  const now = new Date();
  const st = stateOf_(recent_(800).filter(r => r.name === name && day_(r.t) === day_(now)));
  return st === 'in' || st === 'field';
}
function newPinBad_(np) {
  if (!/^\d{4}$/.test(np)) return { ok: false, error: '새 PIN은 숫자 4자리예요' };
  if (np === PIN_DEFAULT) return { ok: false, error: PIN_DEFAULT + '는 초기화용이라 쓸 수 없어요' };
  return null;
}
function setPin_(name, np) {
  const sh = sheet_('직원'), n = sh.getLastRow();
  const i = sh.getRange(2, 1, n - 1, 1).getValues().map(r => String(r[0]).trim()).indexOf(name);
  if (i < 0) return false;
  // PIN 칸은 시트에서 유형(숫자 등)이 정해진 열일 수 있어 서식은 건드리지 않고 값만 씀 (0으로 시작해도 읽을 때 4자리로 맞춤)
  sh.getRange(i + 2, 2).setValue(np);
  return true;
}
function faceRowsOk_(d) {
  return Array.isArray(d) && d.length && d.length <= 8 && !d.some(x => !Array.isArray(x) || x.length !== 128 || x.some(v => typeof v !== 'number' || !isFinite(v)));
}
function pinChange_(p) {
  const name = String(p.name || '').trim();
  if (String(p.face || '') !== '1') return { ok: false, error: '얼굴 인증이 필요해요' };
  const bad = checkPin_(name, p.pin);
  if (bad) return bad;
  if (!workingNow_(name)) return { ok: false, error: '출근한 상태에서만 PIN을 바꿀 수 있어요' };
  const np = String(p.newPin || ''), nb = newPinBad_(np);
  if (nb) return nb;
  const lock = LockService.getScriptLock(); lock.waitLock(15000);
  try { if (!setPin_(name, np)) return { ok: false, error: '직원 탭에 없는 이름이에요' }; tempPinSet_(name, false); } finally { lock.releaseLock(); }
  return { ok: true, name: name };
}
function pinReset_(p) {
  const name = String(p.name || '').trim();
  if (String(p.face || '') !== '1') return { ok: false, error: '얼굴 인증이 필요해요' };
  if (!staff_().some(s => s.name === name)) return { ok: false, error: '직원 탭에 없는 이름이에요' };
  if (!workingNow_(name)) return { ok: false, error: '출근한 상태에서만 초기화할 수 있어요' };
  const lock = LockService.getScriptLock(); lock.waitLock(15000);
  try { setPin_(name, PIN_DEFAULT); tempPinSet_(name, false); } finally { lock.releaseLock(); }
  CacheService.getScriptCache().remove('fail_' + name);
  return { ok: true, name: name, pin: PIN_DEFAULT };
}
// 초기 PIN(1234)으로 들어온 사람: 새 PIN + 새 얼굴을 한 번에 (예전 얼굴은 바뀜)
function pinForce_(p) {
  const name = String(p.name || '').trim();
  if (pin_(p.pin) !== PIN_DEFAULT && !tempPins_()[name]) return { ok: false, error: '초기 PIN이 아니에요' };
  const bad = checkPin_(name, p.pin);
  if (bad) return bad;
  const np = String(p.newPin || ''), nb = newPinBad_(np);
  if (nb) return nb;
  if (np === pin_(p.pin)) return { ok: false, error: '임시 PIN과 다른 번호를 정해 주세요' };
  // 얼굴: 새로 찍은 얼굴(d)로 바꾸거나, 단말기가 등록된 얼굴로 본인 확인(face=1)
  const hasD = p.d != null;
  if (hasD && !faceRowsOk_(p.d)) return { ok: false, error: '얼굴 데이터가 올바르지 않아요' };
  if (hasD && String(p.consent || '') !== '1') return { ok: false, error: '얼굴 정보 사용에 동의해야 등록할 수 있어요' };
  // 얼굴 등록에 동의하지 않은 사람(얼굴이 없음)은 PIN만 바꿈 · 얼굴이 있는 사람은 얼굴 인증 필수
  const noFace = String(p.noface || '') === '1' && faceNames_().indexOf(name) < 0;
  if (!hasD && String(p.face || '') !== '1' && !noFace) return { ok: false, error: '얼굴 인증이 필요해요' };
  const lock = LockService.getScriptLock(); lock.waitLock(15000);
  try {
    if (!setPin_(name, np)) return { ok: false, error: '직원 탭에 없는 이름이에요' };
    tempPinSet_(name, false);
    if (!hasD) return { ok: true, name: name };
    const fs = faceSheet_(), fn = fs.getLastRow();
    const fnames = fn < 2 ? [] : fs.getRange(2, 1, fn - 1, 1).getValues().map(r => String(r[0]).trim());
    const row = [name, new Date(), JSON.stringify(p.d.map(x => x.map(v => Math.round(v * 10000) / 10000))), consentText_(p)];
    const j = fnames.indexOf(name);
    if (j >= 0) fs.getRange(j + 2, 1, 1, 4).setValues([row]); else fs.appendRow(row);
    PropertiesService.getScriptProperties().setProperty('FACE_VER', String(Date.now()));
  } finally { lock.releaseLock(); }
  return { ok: true, name: name };
}
function faceDel_(p) {
  const name = String(p.name || '').trim();
  const bad = checkPin_(name, p.pin);
  if (bad) return bad;
  const sh = book_().getSheetByName('얼굴');
  if (sh && sh.getLastRow() >= 2) {
    const names = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues().map(r => String(r[0]).trim());
    const i = names.indexOf(name);
    if (i >= 0) { sh.deleteRow(i + 2); PropertiesService.getScriptProperties().setProperty('FACE_VER', String(Date.now())); }
  }
  return { ok: true };
}
