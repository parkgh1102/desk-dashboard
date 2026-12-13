/**
 * 출퇴근 기록 시스템 (구글 시트 + Apps Script)
 *
 * 탭 구성 (setup 실행 시 자동 생성)
 *  - 직원 : 이름 | PIN(4자리) | 시급(원) | 사용(체크)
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
  ['연장 인정 단위(분)', 30, '하루 연장시간을 이 단위로 내림 (예: 30 → 47분은 30분)'],
  ['연장 가산율', 1.5, '연장 1시간 수당 = 시급 × 이 값'],
  ['야간 가산율', 0.5, '22:00~06:00 근무에 추가 (5인 미만 사업장이면 0으로)'],
  ['휴일 가산율(8시간 이내)', 1.5, '주말·휴일 근무'],
  ['휴일 가산율(8시간 초과)', 2.0, ''],
  ['중복 기록 무시(분)', 2, '같은 사람이 이 시간 안에 다시 찍으면 무시'],
  ['요약 메일 받을 주소', '', '매달 1일 아침 지난달 근태 요약을 보낼 주소. 비우면 이 스크립트 주인 메일, 여러 명은 쉼표로, "끔"이면 안 보냄']
];

function doGet(e) {
  const p = (e && e.parameter) || {};
  if (p.key !== KEY) return json_({ ok: false, error: 'unauthorized' });
  try {
    if (p.action === 'punch') return json_(punch_(p));
    if (p.action === 'me') return json_(me_(p));
    if (p.action === 'admin') return json_(admin_(p));
    return json_(init_());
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
    unit: Math.max(1, num('연장 인정 단위(분)', 30)),
    otRate: num('연장 가산율', 1.5),
    nightRate: num('야간 가산율', 0.5),
    hol8: num('휴일 가산율(8시간 이내)', 1.5),
    holOver: num('휴일 가산율(8시간 초과)', 2.0),
    dup: num('중복 기록 무시(분)', 2),
    mailTo: String(s['요약 메일 받을 주소'] || '').trim()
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
  return sh.getRange(2, 1, n - 1, 4).getValues()
    .filter(r => String(r[0]).trim() && r[3] !== false)
    .map(r => ({ name: String(r[0]).trim(), pin: pin_(r[1]), wage: +r[2] || 0 }));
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
    .map(x => ({ t: x.r[0], name: String(x.r[1]).trim(), type: String(x.r[2]).trim(), note: String(x.r[4] || '').trim(), row: x.row }));
}

// 오늘 기록 → 상태: in(근무) | field(외근) | out(퇴근) | vac(휴가) | none
function stateOf_(mine) {
  const last = mine[mine.length - 1];
  if (!last) return 'none';
  if (last.type === '휴가') return 'vac';
  if (last.type === '출근') return last.note === '외근' ? 'field' : 'in';
  return 'out';
}

function day_(d) { return Utilities.formatDate(d, TZ, 'yyyy-MM-dd'); }
function clock_(d) { return Utilities.formatDate(d, TZ, 'HH:mm'); }

/* ---------- 단말기 API ---------- */
function init_() {
  const today = day_(new Date());
  const recs = recent_(800).filter(r => day_(r.t) === today);
  const st = settings_();
  return {
    ok: true,
    company: st.company,
    workStart: st.start, workEnd: st.end,
    now: new Date().toISOString(),
    staff: staff_().map(s => {
      const mine = recs.filter(r => r.name === s.name);
      const last = mine[mine.length - 1];
      const firstIn = mine.filter(r => r.type === '출근')[0];
      const state = stateOf_(mine);
      return {
        name: s.name,
        state: state === 'field' ? 'in' : state, // 단말기 화면용 (외근도 근무 중)
        detail: state,
        since: last ? clock_(last.t) : '',
        firstIn: firstIn ? clock_(firstIn.t) : ''
      };
    })
  };
}

function punch_(p) {
  const name = String(p.name || '').trim();
  const cache = CacheService.getScriptCache();
  const failKey = 'fail_' + name;
  const fails = +(cache.get(failKey) || 0);
  if (fails >= 5) return { ok: false, error: 'PIN을 5번 틀려서 5분간 잠겼어요' };

  const person = staff_().filter(s => s.name === name)[0];
  if (!person) return { ok: false, error: '등록되지 않은 이름이에요' };
  if (!person.pin || pin_(p.pin) !== person.pin) {
    cache.put(failKey, String(fails + 1), 300);
    return { ok: false, error: 'PIN이 맞지 않아요', left: 4 - fails };
  }
  cache.remove(failKey);

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const now = new Date();
    const st = settings_();
    const mine = recent_(800).filter(r => r.name === name && day_(r.t) === day_(now));
    const last = mine[mine.length - 1];
    if (last && now - last.t < st.dup * 60000) {
      return { ok: true, dup: true, name: name, type: last.type, time: clock_(last.t) };
    }
    const type = last && last.type === '출근' ? '퇴근' : '출근';
    const device = String(p.device || '').slice(0, 30);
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
    }
    return res;
  } finally {
    lock.releaseLock();
  }
}

/* ---------- 대시보드에서 대신 처리 (PIN 없이 KEY로만 — 기록 비고에 '대시보드'로 남음) ----------
 * op: in(출근) | out(퇴근) | field(외근 출근) | vac(오늘 휴가) | undo(오늘 마지막 기록 삭제) */
function admin_(p) {
  const name = String(p.name || '').trim(), op = String(p.op || '');
  if (!staff_().some(s => s.name === name)) return { ok: false, error: '직원 탭에 없는 이름이에요' };
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const now = new Date(), sh = sheet_('기록');
    const mine = recent_(800).filter(r => r.name === name && day_(r.t) === day_(now));
    const last = mine[mine.length - 1];
    if (op === 'undo') {
      if (!last) return { ok: false, error: '오늘 지울 기록이 없어요' };
      sh.deleteRow(last.row);
      return { ok: true, name: name, undone: last.type + ' ' + clock_(last.t) };
    }
    const map = { in: ['출근', '대시보드'], out: ['퇴근', '대시보드'], field: ['출근', '외근'], vac: ['휴가', '대시보드'] };
    const m = map[op];
    if (!m) return { ok: false, error: '알 수 없는 동작' };
    if (op === 'out' && (!last || last.type !== '출근')) return { ok: false, error: '출근 기록이 없어서 퇴근 처리할 수 없어요' };
    if ((op === 'in' || op === 'field') && last && last.type === '출근' && (last.note === '외근') === (op === 'field')) return { ok: false, error: '이미 ' + (op === 'field' ? '외근' : '근무') + ' 중이에요' };
    if (op === 'vac' && mine.some(r => r.type === '휴가')) return { ok: false, error: '이미 휴가로 처리돼 있어요' };
    // 근무 중에 외근↔출근 전환은 퇴근 없이 바로 바꾸면 근무시간이 끊기므로, 기존 출근 행의 비고만 바꿈
    if ((op === 'in' || op === 'field') && last && last.type === '출근') {
      sh.getRange(last.row, 5).setValue(op === 'field' ? '외근' : '대시보드');
      return { ok: true, name: name, type: op === 'field' ? '외근' : '출근', time: clock_(last.t) };
    }
    sh.appendRow([now, name, m[0], '대시보드', m[1]]);
    return { ok: true, name: name, type: op === 'field' ? '외근' : m[0], time: clock_(now) };
  } finally {
    lock.releaseLock();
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
  const out = { ok: true, name: name, month: rep.month, state: st0 === 'field' ? 'in' : st0, detail: st0,
    firstIn: firstIn ? clock_(firstIn.t) : '', lastOut: last && last.type === '퇴근' ? clock_(last.t) : '',
    days: sum.days || 0, otMin: sum.ot || 0, nightMin: sum.night || 0, holMin: sum.hol || 0, pay: sum.pay || 0,
    hasWage: person.wage > 0, late: sum.late || 0, miss: sum.miss || 0, unit: st.unit };
  // 주간 리포트용 일별 근무·연장 (월초면 지난달도)
  let det = rep.detail;
  if (+Utilities.formatDate(now, TZ, 'd') < 8) {
    const prev = new Date(now.getFullYear(), now.getMonth() - 1, 15);
    det = buildReport_(Utilities.formatDate(prev, TZ, 'yyyy-MM')).detail.concat(det);
  }
  out.daily = det.filter(x => x.name === name).map(x => ({ d: x.date, work: x.work, ot: x.ot }));
  // 근무 중이면 지금 퇴근했을 때 기준 오늘 연장 (집계에는 아직 '퇴근 누락'으로 빠져 있음)
  if (out.state === 'in' && last && last.type === '출근') {
    const kind = kindOf_(now, st);
    const x = overtimeOf_(minOfDay_(last.t), minOfDay_(now), st, kind);
    out.todayOtMin = Math.floor(x.ot / st.unit) * st.unit;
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

// 한 구간(s~e, 하루 중 분)의 근무·연장·야간. 토요일은 점심 공제 없이 토요일 정규 퇴근 이후가 연장
function overtimeOf_(s, e, st, kind) {
  if (e < s) e = s;
  const holiday = kind === 'holiday', sat = kind === 'sat';
  const work = (e - s) - (sat ? 0 : overlap_(s, e, st.lunchS, st.lunchE));
  const night = overlap_(s, e, 22 * 60, 24 * 60) + overlap_(s, e, 0, 6 * 60);
  const ot = holiday ? 0 : overlap_(s, e, sat ? st.satEnd : st.end, 24 * 60);
  return { work: work, night: night, ot: ot, holiday: holiday };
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
  const recs = rows.filter(r => r[0] instanceof Date && String(r[1]).trim() && Utilities.formatDate(r[0], TZ, 'yyyy-MM') === month)
    .map(r => ({ t: r[0], name: String(r[1]).trim(), type: String(r[2]).trim(), note: String(r[4] || '').trim() }))
    .sort((a, b) => a.t - b.t);

  const groups = {};
  recs.forEach(r => { const k = r.name + '|' + day_(r.t); (groups[k] = groups[k] || []).push(r); });

  const detail = [];
  Object.keys(groups).sort((a, b) => {
    const [na, da] = a.split('|'), [nb, db] = b.split('|');
    return da < db ? -1 : da > db ? 1 : (na < nb ? -1 : 1);
  }).forEach(k => {
    const list = groups[k];
    const name = list[0].name, d = list[0].t;
    const kind = kindOf_(d, st), holiday = kind === 'holiday';
    let open = null, work = 0, ot = 0, night = 0;
    const notes = [];
    const vac = list.some(r => r.type === '휴가');
    list.forEach(r => {
      if (r.note && r.note !== '대시보드') notes.push(r.note);
      if (r.type === '출근') { if (open) notes.push('퇴근 누락(' + clock_(open.t) + ')'); open = r; }
      else if (r.type === '퇴근') {
        if (!open) { notes.push('출근 누락(' + clock_(r.t) + ')'); return; }
        const x = overtimeOf_(minOfDay_(open.t), minOfDay_(r.t), st, kind);
        work += x.work; ot += x.ot; night += x.night; open = null;
      }
    });
    if (open) notes.push('퇴근 누락');
    ot = Math.floor(ot / st.unit) * st.unit;
    const hol8 = holiday ? Math.min(work, 480) : 0;
    const holOver = holiday ? Math.max(0, work - 480) : 0;
    const w = wage[name] || 0;
    const pay = Math.round(w / 60 * (ot * st.otRate + night * st.nightRate + hol8 * st.hol8 + holOver * st.holOver));
    const ins = list.filter(r => r.type === '출근'), outs = list.filter(r => r.type === '퇴근');
    detail.push({
      date: day_(d), wd: '일월화수목금토'.charAt(+Utilities.formatDate(d, TZ, 'u') % 7), name: name,
      in: ins.length ? clock_(ins[0].t) : '', out: outs.length ? clock_(outs[outs.length - 1].t) : '',
      work: work, ot: ot, night: night, hol: hol8 + holOver, pay: pay, late: !holiday && ins.length && minOfDay_(ins[0].t) > st.start,
      note: ((vac ? '휴가 ' : '') + (holiday ? '휴일 ' : '') + notes.join(', ')).trim(), vac: vac
    });
  });

  const sum = {};
  staff.map(s => s.name).concat(detail.map(x => x.name)).forEach(nm => {
    if (!sum[nm]) sum[nm] = { name: nm, days: 0, work: 0, ot: 0, night: 0, hol: 0, pay: 0, late: 0, miss: 0, vac: 0 };
  });
  detail.forEach(x => {
    const s = sum[x.name];
    if (x.vac && !x.work) { s.vac = (s.vac || 0) + 1; return; }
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

  const head1 = [['이름', '근무일', '총 근무(시간)', '연장(시간)', '야간(시간)', '휴일(시간)', '시급(원)', '추가수당(원)', '지각', '기록 누락']];
  const body1 = rep.summary.map(s => [s.name, s.days, h_(s.work), h_(s.ot), h_(s.night), h_(s.hol), rep.wage[s.name] || 0, s.pay, s.late, s.miss]);
  sh.getRange(1, 1).setValue(month + ' 근태 집계 (만든 시각 ' + Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm') + ')').setFontWeight('bold').setFontSize(13);
  sh.getRange(2, 1).setValue('기록 탭을 고친 뒤 메뉴 [근태 → 집계]를 다시 실행하면 새로 계산됩니다. 수당 = 시급 × (연장×' + rep.settings.otRate + ' + 야간×' + rep.settings.nightRate + ' + 휴일×' + rep.settings.hol8 + '/' + rep.settings.holOver + ')').setFontColor('#666');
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
  const body2 = rep.detail.map(x => [x.date, x.wd, x.name, x.in, x.out, h_(x.work), h_(x.ot), h_(x.night), h_(x.hol), x.pay, (x.late ? '지각 ' : '') + x.note]);
  if (body2.length) {
    sh.getRange(top + 1, 1, body2.length, 1).setNumberFormat('@');
    sh.getRange(top + 1, 4, body2.length, 2).setNumberFormat('@');
    sh.getRange(top + 1, 1, body2.length, head2[0].length).setValues(body2);
    sh.getRange(top + 1, 10, body2.length, 1).setNumberFormat('#,##0');
    body2.forEach((r, i) => { if (/누락/.test(r[10])) sh.getRange(top + 1 + i, 1, 1, head2[0].length).setBackground('#fff3cd'); });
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
  const head = ['이름', '근무일', '총 근무', '연장', '야간', '휴일', '휴가', '지각', '누락', '추가수당'];
  let html = '<div style="font-family:sans-serif;color:#111;font-size:14px">' +
    '<h2 style="margin:0 0 4px">' + esc_(title) + '</h2>' +
    '<div style="color:#666;margin-bottom:14px">합계: 근무 ' + hr(sum_(rep.summary, 'work')) + ' · 연장 ' + hr(sum_(rep.summary, 'ot')) +
    ' · 추가수당 <b>' + won(sum_(rep.summary, 'pay')) + '</b></div>' +
    '<table style="border-collapse:collapse;font-size:13px"><tr>' + head.map((h, i) => '<th style="' + (i ? th : th.replace('text-align:right', 'text-align:left')) + '">' + h + '</th>').join('') + '</tr>' +
    rows.map(x => '<tr><td style="' + td.replace('text-align:right', 'text-align:left') + '"><b>' + esc_(x.name) + '</b></td>' +
      [x.days + '일', hr(x.work), hr(x.ot), hr(x.night), hr(x.hol), x.vac ? x.vac + '일' : '–', x.late ? x.late + '회' : '–',
       x.miss ? '<span style="color:#c2410c;font-weight:600">' + x.miss + '건</span>' : '–', won(x.pay)].map(v => '<td style="' + td + '">' + v + '</td>').join('') + '</tr>').join('') +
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
  MailApp.sendEmail({ to: to, subject: title, htmlBody: html, name: (st.company || '출퇴근') + ' 근태' });
  return to;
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
