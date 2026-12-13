/**
 * 책상 대시보드 중계 스크립트
 * - 구글 캘린더 일정, Gmail 안 읽은 메일 수
 * - 원격 메시지, 할 일 동기화, D-day (구글 시트)
 * - 카카오 톡캘린더 일정·할 일 (선택)
 * - 내 근태 현황 (출퇴근 시스템과 연결, 선택)
 * - 택배 배송 조회 (스마트택배 API, 선택)
 * - 버스·지하철 실시간 도착 (서울시 API, 키는 여기에만 저장되고 대시보드에는 노출되지 않음)
 *
 * 설정 방법은 SETUP.md 참고.
 */
const KEY = 'CHANGE-ME-to-a-long-random-string';

// 비워두면 구글 캘린더에서 '표시'로 체크된 캘린더를 모두 가져옵니다.
const CALENDAR_IDS = [];

// 안 읽은 메일 수를 보여줄지 (false면 Gmail 권한을 쓰지 않음)
const SHOW_GMAIL = false;

// 버스: 공공데이터포털 인증키 (Decoding 키). 같은 키로 아래를 모두 활용신청하세요.
//  - 서울특별시_정류소정보조회 서비스 (도착)   - 서울특별시_버스위치정보조회 / 노선정보조회 서비스 (지도)
//  - 경기도_버스도착정보 / 정류소 / 버스위치정보 / 버스노선 조회 (경기·광역버스, 지도)
const BUS_KEY = '';
// 지하철: 서울 열린데이터광장 "서울시 지하철 실시간 도착정보" 인증키
const SUBWAY_KEY = '';

// 카카오 톡캘린더 (선택): Kakao Developers 앱의 REST API 키, 클라이언트 시크릿(켜져 있으면), 이 웹 앱 주소(/exec)
const KAKAO_REST_KEY = '';
const KAKAO_SECRET = '';
const KAKAO_REDIRECT = '';

// 내 근태 현황 (선택): 출퇴근 시스템 웹 앱 주소(/exec)와 그 스크립트의 KEY. 대시보드에는 노출되지 않습니다.
const ATT_URL = '';
const ATT_KEY = '';

// 택배 조회 (선택): 스마트택배 API 키 (tracking.sweettracker.co.kr, FREE 등급: 한 달 송장 100개, 송장당 하루 10회)
const PARCEL_KEY = '';
// 같은 송장을 다시 조회하기까지의 간격(분). 밤(22~7시)엔 3배. 송장당 하루 9회를 넘지 않게 따로 막습니다.
const PARCEL_EVERY_MIN = 120;
const PARCEL_DAILY_MAX = 9;

// (선택) 주유소 최저가: 오피넷 무료 API 키 (www.opinet.co.kr → 유가정보 API 신청)
const OPINET_KEY = '';

function doGet(e) {
  const p = (e && e.parameter) || {};
  if ((p.code || p.error) && p.state) return kakaoCallback_(p); // 카카오 로그인 후 돌아오는 주소 (state로 검증)
  if (p.key !== KEY) return json_({ ok: false, error: 'unauthorized' });
  try {
    if (p.action === 'kakao') return kakaoLoginPage_(p);
    if (p.action === 'transit') return json_(transit_(p));
    if (p.action === 'news') return json_(news_(p));
    if (p.action === 'todo') return json_(todoOp_(p));
    if (p.action === 'att') return json_(att_(p));
    if (p.action === 'parcel') return json_(parcelOp_(p));
    if (p.action === 'busfind') return json_(busFind_(p));
    if (p.action === 'status') return json_(status_(p));
    if (p.action === 'office') return json_(p.op ? officeOp_(p) : office_());
    if (p.action === 'month') return json_(month_(p));
    if (p.action === 'evadd') return json_(evAdd_(p));
    if (p.action === 'evdel') return json_(evDel_(p));
    if (p.action === 'route') return json_(route_(p));
    if (p.action === 'call') return json_(call_(p));
    if (p.action === 'oil') return json_(oil_(p));
    return json_(calendar_());
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  }
}

/* ---------- 일정 + 메일 + 메시지 ---------- */
function calendar_() {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const end = new Date(start.getTime() + 7 * 86400000); // 오늘부터 일주일

  // 일정은 대시보드에서 넣은 것만 (구글·카카오 캘린더는 가져오지 않음)
  const events = dashEvents_(start, end);
  const kakao = null;
  events.sort((a, b) => a.start < b.start ? -1 : 1);

  let unread = null;
  if (SHOW_GMAIL) {
    try { unread = GmailApp.getInboxUnreadCount(); } catch (_) {}
  }
  let todos = null, ddays = [];
  try { todos = allTodos_(); } catch (_) {}
  try { ddays = ddays_(); } catch (_) {}
  return { ok: true, events: events, unread: unread, messages: messages_(), todos: todos, ddays: ddays, kakao: kakao, updated: now.toISOString() };
}

function googleEvents_(start, end) {
  const cals = CALENDAR_IDS.length
    ? CALENDAR_IDS.map(id => id === 'primary' ? CalendarApp.getDefaultCalendar() : CalendarApp.getCalendarById(id)).filter(Boolean)
    : CalendarApp.getAllCalendars().filter(c => c.isSelected() && !c.isHidden());
  const events = [];
  cals.forEach(cal => {
    cal.getEvents(start, end).forEach(ev => {
      try { if (ev.getMyStatus() === CalendarApp.GuestStatus.NO) return; } catch (_) {}
      let ec = ''; try { ec = ev.getColor(); } catch (_) {}
      let rec = false; try { rec = ev.isRecurringEvent(); } catch (_) {}
      events.push({
        id: ev.getId(), rec: rec,
        title: ev.getTitle(),
        start: ev.getStartTime().toISOString(),
        end: ev.getEndTime().toISOString(),
        allDay: ev.isAllDayEvent(),
        location: ev.getLocation() || '',
        desc: String(ev.getDescription() || '').slice(0, 300),
        color: EV_COLORS[ec] || cal.getColor()
      });
    });
  });
  return events;
}

/* ---------- 일정 추가 · 삭제 (대시보드 달력에서) ---------- */
// 구글 캘린더 일정 색 (1~11)
const EV_COLORS = { '1': '#7986cb', '2': '#33b679', '3': '#8e24aa', '4': '#e67c73', '5': '#f6bf26', '6': '#f4511e', '7': '#039be5', '8': '#616161', '9': '#3f51b5', '10': '#0b8043', '11': '#d50000' };
function ymdParts_(s) { const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})$/); return m ? [+m[1], +m[2] - 1, +m[3]] : null; }
function hmParts_(s) { const m = String(s || '').match(/^(\d{1,2}):(\d{2})$/); return m ? [+m[1], +m[2]] : null; }
function clearMonth_(y, mo) { CacheService.getScriptCache().remove('month_' + y + '_' + mo); }
// 대시보드 일정은 시트 '일정' 탭에 저장 (폰 시트 앱에서도 보고 고칠 수 있음)
const EVENT_TAB = '일정';
function eventSheet_() {
  return tab_(EVENT_TAB, ['내용', '시작일', '종료일', '종일', '시작', '끝', '색(1~11)', '장소', '메모', 'ID'], sh => {
    sh.getRange('B2:G1000').setNumberFormat('@');
    sh.getRange('D2:D1000').setDataValidation(SpreadsheetApp.newDataValidation().requireCheckbox().build());
  });
}
function cellYmd_(v) { return v instanceof Date ? Utilities.formatDate(v, Session.getScriptTimeZone(), 'yyyy-MM-dd') : String(v || '').trim(); }
function cellHm_(v) { return v instanceof Date ? Utilities.formatDate(v, Session.getScriptTimeZone(), 'HH:mm') : String(v || '').trim(); }
function dashEvents_(start, end) {
  const sh = eventSheet_();
  if (!sh || sh.getLastRow() < 2) return [];
  const out = [];
  sh.getRange(2, 1, sh.getLastRow() - 1, 10).getValues().forEach(r => {
    const title = String(r[0] || '').trim(), d = ymdParts_(cellYmd_(r[1])), d2 = ymdParts_(cellYmd_(r[2])) || d;
    if (!title || !d) return;
    const allDay = r[3] === true || String(r[3]).toUpperCase() === 'TRUE' || !hmParts_(cellHm_(r[4]));
    let a, b;
    if (allDay) { a = new Date(d[0], d[1], d[2]); b = new Date(d2[0], d2[1], d2[2] + 1); }
    else {
      const t = hmParts_(cellHm_(r[4])), t2 = hmParts_(cellHm_(r[5]));
      a = new Date(d[0], d[1], d[2], t[0], t[1]);
      b = t2 ? new Date(d2[0], d2[1], d2[2], t2[0], t2[1]) : new Date(a.getTime() + 3600000);
      if (b <= a) b = new Date(a.getTime() + 3600000);
    }
    if (b <= start || a >= end) return;
    out.push({ id: String(r[9] || ''), rec: false, title: title, start: a.toISOString(), end: b.toISOString(), allDay: allDay,
      color: EV_COLORS[String(r[6]).trim()] || EV_COLORS['9'], location: String(r[7] || ''), desc: String(r[8] || '').slice(0, 300) });
  });
  return out;
}
function evAdd_(p) {
  const title = String(p.title || '').trim().slice(0, 120);
  const d = ymdParts_(p.date), d2 = ymdParts_(p.endDate || p.date);
  if (!title) return { ok: false, error: '내용을 입력하세요' };
  if (!d || !d2) return { ok: false, error: '날짜가 올바르지 않아요' };
  const allDay = String(p.allDay) === '1';
  if (new Date(d2[0], d2[1], d2[2]) < new Date(d[0], d[1], d[2])) return { ok: false, error: '종료일이 시작일보다 빨라요' };
  if (!allDay) {
    const s = hmParts_(p.start), e = hmParts_(p.end);
    if (!s) return { ok: false, error: '시작 시각이 올바르지 않아요' };
    if (e && String(p.endDate || p.date) === String(p.date) && e[0] * 60 + e[1] <= s[0] * 60 + s[1]) return { ok: false, error: '끝나는 시각이 시작보다 늦어야 해요' };
  }
  const sh = eventSheet_();
  if (!sh) return { ok: false, error: '시트가 연결되지 않았어요 (SHEET_ID)' };
  const id = Utilities.getUuid().slice(0, 8);
  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    sh.appendRow([title, String(p.date), String(p.endDate || p.date), allDay, allDay ? '' : String(p.start || ''), allDay ? '' : String(p.end || ''),
      EV_COLORS[String(p.color || '')] ? String(p.color) : '9', String(p.loc || '').slice(0, 200), String(p.desc || '').slice(0, 1000), id]);
  } finally { lock.releaseLock(); }
  clearMonth_(d[0], d[1]); clearMonth_(d2[0], d2[1]);
  return { ok: true, id: id };
}
function evDel_(p) {
  const id = String(p.id || '').trim(), sh = eventSheet_();
  if (!id || !sh || sh.getLastRow() < 2) return { ok: false, error: '일정을 찾지 못했어요' };
  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    const ids = sh.getRange(2, 10, sh.getLastRow() - 1, 1).getValues().map(r => String(r[0]).trim());
    const i = ids.indexOf(id);
    if (i < 0) return { ok: false, error: '일정을 찾지 못했어요' };
    const row = sh.getRange(i + 2, 1, 1, 3).getValues()[0];
    sh.deleteRow(i + 2);
    const a = ymdParts_(cellYmd_(row[1])), b = ymdParts_(cellYmd_(row[2])) || a;
    if (a) clearMonth_(a[0], a[1]); if (b) clearMonth_(b[0], b[1]);
  } finally { lock.releaseLock(); }
  return { ok: true };
}

/* ---------- 월간 달력: 그 달 일정 + 공휴일 (10분 캐시) ---------- */
function month_(p) {
  const m = String(p.ym || '').match(/^(\d{4})-(\d{1,2})$/);
  const now = new Date();
  const y = m ? +m[1] : now.getFullYear(), mo = m ? +m[2] - 1 : now.getMonth();
  const ck = 'month_' + y + '_' + mo, cache = CacheService.getScriptCache();
  const hit = cache.get(ck);
  if (hit) return JSON.parse(hit);
  const start = new Date(y, mo, 1), end = new Date(y, mo + 1, 1);
  const events = dashEvents_(start, end);
  events.sort((a, b) => a.start < b.start ? -1 : 1);
  const holidays = {};
  try {
    const tz = Session.getScriptTimeZone();
    const hc = CalendarApp.getCalendarById('ko.south_korea#holiday@group.v.calendar.google.com');
    if (hc) hc.getEvents(start, end).forEach(ev => {
      if (!/공휴일|public holiday/i.test(ev.getDescription() || '공휴일')) return;
      const d = ev.getAllDayStartDate ? ev.getAllDayStartDate() : ev.getStartTime();
      holidays[Utilities.formatDate(d, tz, 'yyyy-MM-dd')] = ev.getTitle();
    });
  } catch (_) {}
  const out = { ok: true, ym: y + '-' + ('0' + (mo + 1)).slice(-2), events: events, holidays: holidays };
  const txt = JSON.stringify(out);
  if (txt.length < 95000) cache.put(ck, txt, 600);
  return out;
}

/* ---------- 자리 상태 (상태 탭: A2 = 문구, B2 = 돌아올 시각(선택), C2 = 설정 시각) ----------
 * 폰 시트 앱에서 A2에 "회의 중"이라고 적으면 대시보드에 크게 떠요. 지우면 사라져요. */
const STATUS_TAB = '상태';
function status_(p) {
  const sh = tab_(STATUS_TAB, ['상태 문구 (지우면 해제)', '돌아올 시각(선택, 예: 14:30)', '설정 시각(자동)'], sh => {
    sh.getRange('B2').setNumberFormat('@');
  });
  if (!sh) return { ok: false, error: '시트 없음 (setupMessageSheet 먼저 실행)' };
  if (p.op === 'set') {
    sh.getRange(2, 1, 1, 3).setValues([[String(p.text || '').slice(0, 40), String(p.until || '').slice(0, 10), new Date()]]);
  } else if (p.op === 'clear') {
    sh.getRange(2, 1, 1, 3).clearContent();
  }
  const r = sh.getRange(2, 1, 1, 3).getValues()[0];
  const tz = Session.getScriptTimeZone();
  const until = r[1] instanceof Date ? Utilities.formatDate(r[1], tz, 'HH:mm') : String(r[1] || '').trim();
  return { ok: true, text: String(r[0] || '').trim(), until: until, at: r[2] instanceof Date ? r[2].toISOString() : '' };
}

/* ---------- 사무실 출근 현황 (출퇴근 시스템, 1분 캐시) ---------- */
function office_() {
  if (!ATT_URL || !ATT_KEY) return { ok: false, error: 'not-configured' };
  const cache = CacheService.getScriptCache(), hit = cache.get('office');
  if (hit) return JSON.parse(hit);
  const res = UrlFetchApp.fetch(ATT_URL + '?key=' + encodeURIComponent(ATT_KEY) + '&full=1', { muteHttpExceptions: true, followRedirects: true });
  let j;
  try { j = JSON.parse(res.getContentText()); } catch (_) { return { ok: false, error: '출퇴근 시스템 응답 오류' }; }
  if (!j.ok) return { ok: false, error: j.error || '출퇴근 시스템 오류' };
  const out = { ok: true, company: j.company || '', dayKind: j.dayKind || '', workEnd: j.workEndStr || '',
    missing: j.missing || [], devices: j.devices || [],
    staff: (j.staff || []).map(s => ({ name: s.name, state: s.detail || s.state, since: s.since, firstIn: s.firstIn, exp: s.exp || '', sched: s.sched || '', bday: s.bday || '', leave: s.leave || null })) };
  cache.put('office', JSON.stringify(out), 60);
  return out;
}

// 사무실 카드에서 출근·퇴근·외근·휴가·취소 대신 처리 (출퇴근 시스템 action=admin)
function officeOp_(p) {
  if (!ATT_URL || !ATT_KEY) return { ok: false, error: 'not-configured' };
  if (['in', 'out', 'early', 'field', 'vac', 'half', 'undo', 'fixout'].indexOf(p.op) < 0) return { ok: false, error: '알 수 없는 동작' };
  const url = ATT_URL + '?key=' + encodeURIComponent(ATT_KEY) + '&action=admin&op=' + p.op + '&name=' + encodeURIComponent(String(p.name || '')) +
    '&pin=' + encodeURIComponent(String(p.pin || '')) +
    (p.op === 'fixout' ? '&date=' + encodeURIComponent(String(p.date || '')) + '&time=' + encodeURIComponent(String(p.time || '')) : '');
  let r;
  try { r = JSON.parse(UrlFetchApp.fetch(url, { muteHttpExceptions: true, followRedirects: true }).getContentText()); }
  catch (_) { return { ok: false, error: '출퇴근 시스템 응답 오류 (출퇴근 스크립트 재배포 필요할 수 있어요)' }; }
  CacheService.getScriptCache().remove('office');
  CacheService.getScriptCache().remove('att_' + Utilities.base64EncodeWebSafe(Utilities.newBlob(String(p.name || '').trim()).getBytes()));
  const o = office_();
  o.result = r;
  if (!r.ok) { o.ok = false; o.error = r.error || '처리 실패'; }
  return o;
}

/* ---------- 방문자 호출 벨: 카카오톡 '나에게 보내기' (안 되면 메일) ---------- */
function call_(p) {
  const cache = CacheService.getScriptCache();
  if (cache.get('call_cool')) return { ok: true, cool: true };
  cache.put('call_cool', '1', 60); // 1분에 한 번
  const tz = Session.getScriptTimeZone();
  const st = String(p.status || '').slice(0, 40);
  const text = '🔔 자리에 방문자가 왔어요 (' + Utilities.formatDate(new Date(), tz, 'HH:mm') + ')' + (st ? '\n지금 표시: ' + st : '');
  let via = '', err = '';
  if (kakaoReady_()) {
    try {
      kakaoApi_('post', '/v2/api/talk/memo/default/send', { template_object: JSON.stringify({
        object_type: 'text', text: text, button_title: '대시보드 열기',
        link: { web_url: 'https://parkgh1102.github.io/desk-dashboard/', mobile_web_url: 'https://parkgh1102.github.io/desk-dashboard/' } }) });
      via = 'kakao';
    } catch (e) { err = String(e.message || e); }
  }
  if (!via) {
    try { MailApp.sendEmail(Session.getEffectiveUser().getEmail(), '🔔 방문자 호출', text); via = 'mail'; }
    catch (e) { cache.remove('call_cool'); return { ok: false, error: '알림을 보내지 못했어요 (' + (err || String(e.message || e)) + ')' }; }
  }
  return { ok: true, via: via, kakaoError: err ? err.slice(0, 120) : '' };
}

/* ---------- 주유소 최저가 (오피넷) ---------- */
const OIL_BRAND = { SKE: 'SK', GSC: 'GS', HDO: 'HD현대', SOL: 'S-OIL', RTE: '알뜰', RTX: '알뜰(고속)', NHO: '농협', ETC: '자가', E1G: 'E1', SKG: 'SK가스' };
function opinet_(path, q) {
  const res = UrlFetchApp.fetch('http://www.opinet.co.kr/api/' + path + '?code=' + encodeURIComponent(OPINET_KEY) + '&out=json' + (q || ''), { muteHttpExceptions: true });
  const t = res.getContentText();
  let j; try { j = JSON.parse(t); } catch (_) { throw new Error('오피넷 응답 오류 (키 확인)'); }
  return (j.RESULT && j.RESULT.OIL) || [];
}
// '서울 강남구', '수원', '경기 성남' → 시군구 코드 (30일 캐시)
function oilArea_(q) {
  const cache = CacheService.getScriptCache(), ck = 'oilarea_' + Utilities.base64EncodeWebSafe(Utilities.newBlob(q).getBytes());
  const hit = cache.get(ck); if (hit) return JSON.parse(hit);
  const words = q.replace(/(특별시|광역시|특별자치시|특별자치도|도)\b/g, '').split(/\s+/).filter(Boolean);
  const sidos = opinet_('areaCode.do');
  const short = n => String(n).replace(/(특별시|광역시|특별자치시|특별자치도|도)$/, '');
  let cand = sidos.filter(s => words.some(w => short(s.AREA_NM).indexOf(w) === 0 || w.indexOf(short(s.AREA_NM)) === 0));
  const rest = words.filter(w => !cand.some(s => short(s.AREA_NM).indexOf(w) === 0 || w.indexOf(short(s.AREA_NM)) === 0));
  if (!cand.length) cand = sidos;
  let found = null;
  if (!rest.length && cand.length === 1) found = { code: cand[0].AREA_CD, name: cand[0].AREA_NM, sido: cand[0].AREA_CD };
  for (let i = 0; !found && i < cand.length; i++) {
    const sg = opinet_('areaCode.do', '&area=' + cand[i].AREA_CD);
    const hitSg = sg.filter(x => rest.some(w => String(x.AREA_NM).indexOf(w.replace(/(시|군|구)$/, '')) === 0))[0];
    if (hitSg) found = { code: hitSg.AREA_CD, name: short(cand[i].AREA_NM) + ' ' + hitSg.AREA_NM, sido: cand[i].AREA_CD };
  }
  if (!found) return null;
  cache.put(ck, JSON.stringify(found), 21600);
  return found;
}
function oil_(p) {
  if (!OPINET_KEY) return { ok: false, error: 'not-configured' };
  const q = String(p.area || '').trim(), prod = /^(B027|D047|B034|K015)$/.test(p.prod) ? p.prod : 'B027';
  if (!q) return { ok: false, error: '설정에서 지역을 입력하세요 (예: 서울 강남구)' };
  const cache = CacheService.getScriptCache(), ck = 'oil_' + prod + '_' + Utilities.base64EncodeWebSafe(Utilities.newBlob(q).getBytes());
  const hit = cache.get(ck); if (hit) return JSON.parse(hit);
  const area = oilArea_(q);
  if (!area) return { ok: false, error: '"' + q + '" 지역을 찾지 못했어요 (예: 서울 강남구, 경기 수원시)' };
  const list = opinet_('lowTop10.do', '&prodcd=' + prod + '&area=' + area.code + '&cnt=5').map(x => ({
    name: x.OS_NM, price: +x.PRICE, brand: OIL_BRAND[x.POLL_DIV_CD] || x.POLL_DIV_CD || '', addr: String(x.NEW_ADR || x.VAN_ADR || '').replace(/^\S+\s/, '') }));
  let avg = null;
  try { const a = opinet_('avgSidoPrice.do', '&sido=' + area.sido + '&prodcd=' + prod)[0]; if (a) avg = { name: a.SIDONM, price: +a.PRICE, diff: +a.DIFF }; } catch (_) {}
  const out = { ok: true, area: area.name, prod: prod, list: list, avg: avg, at: new Date().toISOString() };
  cache.put(ck, JSON.stringify(out), 3600);
  return out;
}

// 처음 한 번 편집기에서 실행: 메일 권한 허용 + 호출 알림 시험 발송
function setupExtras() {
  CacheService.getScriptCache().remove('call_cool');
  const r = call_({ status: '시험 발송' });
  Logger.log('호출 알림 시험: ' + JSON.stringify(r));
}

/* ---------- 시트 탭 (메시지 시트 안에 자동 생성) ---------- */
const TODO_TAB = '할 일';
const DDAY_TAB = 'D-day';

function book_() {
  const id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  return id ? SpreadsheetApp.openById(id) : null;
}

function tab_(name, header, setup) {
  const ss = book_();
  if (!ss) return null;
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name, ss.getNumSheets()); // 맨 뒤에 추가 (첫 탭은 메시지 그대로)
    sh.getRange(1, 1, 1, header.length).setValues([header]).setFontWeight('bold');
    sh.setFrozenRows(1);
    sh.setColumnWidth(1, 280);
    if (setup) setup(sh);
  }
  return sh;
}

/**
 * 할 일 탭: A = 할 일, B = 완료(체크박스), C = 만든 시각(자동), D = ID(자동, 건드리지 마세요)
 * 폰 시트 앱에서 추가·체크해도 대시보드와 동기화됩니다.
 */
function todoSheet_() {
  return tab_(TODO_TAB, ['할 일', '완료', '만든 시각', 'ID'], sh => {
    // 값은 비워 두고 체크박스 규칙만 적용 (insertCheckboxes는 FALSE를 채워 마지막 행이 300으로 밀림)
    sh.getRange('B2:B300').setDataValidation(SpreadsheetApp.newDataValidation().requireCheckbox().build());
    sh.hideColumns(4);
  });
}

function todos_() {
  const sh = todoSheet_();
  if (!sh) return null;
  const n = sh.getLastRow();
  if (n < 2) return [];
  const rng = sh.getRange(2, 1, n - 1, 4);
  const rows = rng.getValues();
  let changed = false;
  rows.forEach(r => { if (String(r[0]).trim() && !r[3]) { r[3] = Utilities.getUuid(); changed = true; } });
  if (changed) sh.getRange(2, 4, rows.length, 1).setValues(rows.map(r => [r[3]]));
  return rows.filter(r => String(r[0]).trim()).map(r => ({ id: String(r[3]), text: String(r[0]).trim(), done: r[1] === true }));
}

// 시트 할 일 + 카카오 할 일 (카카오 쪽 오류는 시트 할 일을 막지 않음)
function allTodos_() {
  const list = todos_();
  if (list === null) return null;
  if (kakaoReady_()) { try { return list.concat(kakaoTasks_()); } catch (_) {} }
  return list;
}

function todoOp_(p) {
  const id = String(p.id || '');
  if (id.indexOf('k:') === 0) { // 카카오 할 일
    if (p.op === 'toggle') kakaoApi_('post', '/v1/api/calendar/complete/task', { task_id: id.slice(2), complete: p.done === '1' ? 'true' : 'false' });
    else if (p.op === 'del') kakaoApi_('delete', '/v1/api/calendar/delete/task?task_id=' + encodeURIComponent(id.slice(2)));
    return { ok: true, todos: allTodos_() };
  }
  const res = sheetTodoOp_(p);
  if (res.ok) res.todos = allTodos_();
  return res;
}

function sheetTodoOp_(p) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const sh = todoSheet_();
    if (!sh) return { ok: false, error: '시트가 없어요. 편집기에서 setupMessageSheet를 먼저 실행하세요.' };
    todos_(); // ID 채우기
    const n = sh.getLastRow();
    const ids = n >= 2 ? sh.getRange(2, 4, n - 1, 1).getValues().map(r => String(r[0])) : [];
    const rowOf = id => { const i = ids.indexOf(String(id || '')); return i >= 0 ? i + 2 : -1; };
    if (p.op === 'add') {
      const t = String(p.text || '').trim().slice(0, 200);
      if (t) {
        sh.appendRow([t, false, new Date(), Utilities.getUuid()]);
        sh.getRange(sh.getLastRow(), 2).setDataValidation(SpreadsheetApp.newDataValidation().requireCheckbox().build());
      }
    } else if (p.op === 'toggle') {
      const r = rowOf(p.id);
      if (r > 0) sh.getRange(r, 2).setValue(p.done === '1');
    } else if (p.op === 'del') {
      const r = rowOf(p.id);
      if (r > 0) sh.deleteRow(r);
    } else if (p.op === 'clear' && n >= 2) {
      const done = sh.getRange(2, 2, n - 1, 1).getValues();
      for (let i = done.length - 1; i >= 0; i--) if (done[i][0] === true) sh.deleteRow(i + 2);
    }
    return { ok: true };
  } finally {
    lock.releaseLock();
  }
}

/* ---------- 카카오 톡캘린더 ---------- */
// 카카오가 다른 서비스(카카오톡 포함)에서 만든 일정은 시간만 알려줘서, 제목이 없으면 '카카오 일정'으로 표시합니다.
const KAKAO_COLOR = '#F7D400';

function kakaoReady_() {
  return !!(KAKAO_REST_KEY && PropertiesService.getScriptProperties().getProperty('KAKAO_TOKEN'));
}

function kakaoLoginPage_(p) {
  if (!KAKAO_REST_KEY || !KAKAO_REDIRECT) return html_('KAKAO_REST_KEY와 KAKAO_REDIRECT를 먼저 채우고 재배포하세요.');
  const state = Utilities.getUuid();
  CacheService.getScriptCache().put('kstate_' + state, '1', 600);
  const url = 'https://kauth.kakao.com/oauth/authorize?response_type=code&client_id=' + encodeURIComponent(KAKAO_REST_KEY) +
    '&redirect_uri=' + encodeURIComponent(KAKAO_REDIRECT) + '&scope=talk_calendar,talk_calendar_task' + (p && p.msg ? ',talk_message' : '') + '&state=' + state;
  return html_('<p>대시보드에 톡캘린더 일정·할 일' + (p && p.msg ? '과 <b>방문자 호출 알림(나에게 보내기)</b>' : '') + '을 연결합니다.</p>' +
    '<p><a href="' + url + '" target="_top" style="display:inline-block;padding:14px 22px;background:#FEE500;color:#000;border-radius:10px;text-decoration:none;font-weight:bold">카카오 로그인</a></p>' +
    '<p style="color:#888">10분 안에 눌러 주세요.</p>');
}

function kakaoCallback_(p) {
  const cache = CacheService.getScriptCache();
  if (!cache.get('kstate_' + p.state)) return html_('로그인 요청이 만료됐거나 올바르지 않아요. 다시 시도하세요.');
  cache.remove('kstate_' + p.state);
  if (p.error) return html_('카카오 로그인이 취소됐어요: ' + p.error);
  const form = { grant_type: 'authorization_code', client_id: KAKAO_REST_KEY, redirect_uri: KAKAO_REDIRECT, code: p.code };
  if (KAKAO_SECRET) form.client_secret = KAKAO_SECRET;
  const t = kakaoTokenCall_(form);
  if (!t.access_token) return html_('토큰 발급 실패: ' + (t.error_description || t.error || JSON.stringify(t)).slice(0, 200));
  saveKakaoToken_(t, null);
  return html_('✅ 톡캘린더 연결 완료! 이 창은 닫아도 됩니다. 대시보드에는 5분 안에 반영돼요.');
}

function kakaoTokenCall_(form) {
  const res = UrlFetchApp.fetch('https://kauth.kakao.com/oauth/token', { method: 'post', payload: form, muteHttpExceptions: true });
  try { return JSON.parse(res.getContentText()); } catch (_) { return { error: 'HTTP ' + res.getResponseCode() }; }
}

function saveKakaoToken_(t, oldRefresh) {
  PropertiesService.getScriptProperties().setProperty('KAKAO_TOKEN', JSON.stringify({
    access: t.access_token,
    exp: Date.now() + (t.expires_in || 3600) * 1000,
    refresh: t.refresh_token || oldRefresh // 새 리프레시 토큰은 만료 1개월 미만일 때만 옵니다
  }));
}

function kakaoAccess_() {
  const raw = PropertiesService.getScriptProperties().getProperty('KAKAO_TOKEN');
  if (!raw) throw new Error('카카오 미연결');
  const tok = JSON.parse(raw);
  if (tok.access && tok.exp - 120000 > Date.now()) return tok.access;
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const form = { grant_type: 'refresh_token', client_id: KAKAO_REST_KEY, refresh_token: tok.refresh };
    if (KAKAO_SECRET) form.client_secret = KAKAO_SECRET;
    const t = kakaoTokenCall_(form);
    if (!t.access_token) throw new Error('카카오 다시 로그인 필요 (' + (t.error_description || t.error || '토큰 갱신 실패') + ')');
    saveKakaoToken_(t, tok.refresh);
    return t.access_token;
  } finally {
    lock.releaseLock();
  }
}

function kakaoApi_(method, path, payload) {
  const opt = { method: method, headers: { Authorization: 'Bearer ' + kakaoAccess_() }, muteHttpExceptions: true };
  if (payload) opt.payload = payload;
  const res = UrlFetchApp.fetch('https://kapi.kakao.com' + path, opt);
  let j = {};
  try { j = JSON.parse(res.getContentText()); } catch (_) {}
  if (res.getResponseCode() >= 400) throw new Error('카카오 API ' + res.getResponseCode() + ': ' + (j.msg || j.message || res.getContentText().slice(0, 100)));
  return j;
}

// 카카오 종일 일정의 날짜(yyyy-MM-dd). UTC 자정이면 그 날짜, 아니면 한국 시간 기준.
function kakaoDay_(s) {
  return Utilities.formatDate(new Date(s), /T00:00:00Z$/.test(s) ? 'UTC' : 'Asia/Seoul', 'yyyy-MM-dd');
}

function kakaoEvents_(start, end) {
  const iso = d => Utilities.formatDate(d, 'UTC', "yyyy-MM-dd'T'HH:mm:ss'Z'");
  const j = kakaoApi_('get', '/v2/api/calendar/events?from=' + iso(start) + '&to=' + iso(end) + '&limit=200');
  const tz = Session.getScriptTimeZone();
  return (j.events || []).map(ev => {
    const t = ev.time || {};
    let s = t.start_at, e = t.end_at;
    if (t.all_day) { // 기기 시간대의 자정으로 맞춤
      s = Utilities.parseDate(kakaoDay_(t.start_at), tz, 'yyyy-MM-dd').toISOString();
      e = Utilities.parseDate(kakaoDay_(t.end_at), tz, 'yyyy-MM-dd').toISOString();
      if (e <= s) e = new Date(new Date(s).getTime() + 86400000).toISOString();
    }
    return { title: ev.title || '카카오 일정', start: s, end: e, allDay: !!t.all_day, location: '', color: KAKAO_COLOR, src: 'kakao' };
  });
}

function kakaoTasks_() {
  const tz = 'Asia/Seoul', now = new Date();
  const ymd = d => Utilities.formatDate(d, tz, 'yyyyMMdd');
  // 조회 기간은 최대 31일: 지난 20일(밀린 할 일) ~ 앞으로 10일
  const j = kakaoApi_('get', '/v1/api/calendar/tasks?task_status=TODO&limit=200&time_zone=Asia%2FSeoul&from=' +
    ymd(new Date(now.getTime() - 20 * 86400000)) + '&to=' + ymd(new Date(now.getTime() + 10 * 86400000)));
  return (j.tasks || []).map(t => {
    const due = t.due_info && t.due_info.due_date;
    return { id: 'k:' + t.task_id, text: t.content, done: t.status === 'COMPLETED', src: 'kakao',
      due: due ? (+due.slice(4, 6)) + '/' + (+due.slice(6, 8)) : '', late: t.status === 'DELAYED', locked: t.authorized === false };
  });
}

function html_(body) {
  return HtmlService.createHtmlOutput('<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<div style="font:18px/1.6 sans-serif;padding:24px;max-width:520px">' + body + '</div>').setTitle('대시보드 · 카카오 연결');
}

// 편집기에서 실행: 카카오 연결 상태와 가져온 결과 확인
function testKakao() {
  const s = new Date(); s.setHours(0, 0, 0, 0);
  Logger.log(JSON.stringify({ events: kakaoEvents_(s, new Date(s.getTime() + 2 * 86400000)), tasks: kakaoTasks_() }, null, 1));
}

/**
 * D-day 탭: A = 이름, B = 날짜, C = 반복(선택: 매월 / 매년)
 * 예) 프로젝트 마감 | 2026-12-20 |       → D-9
 *     월급날       | 2026-01-25 | 매월  → 매달 25일 기준
 *     엄마 생신    | 1970-03-02 | 매년
 *     아빠 생신    | 1965-08-15 | 음력   → 음력 8월 15일을 매년 양력으로 바꿔서 계산
 *     재활용       | 2026-01-01 | 매주 화  → 매주 화요일 아침에 알림 (여러 요일: 매주 월목)
 * 매년·음력 항목은 3일 전부터, 매주 항목은 그날(전날 저녁부터) 대시보드 위쪽에 알림이 떠요.
 */
function ddays_() {
  const sh = tab_(DDAY_TAB, ['이름', '날짜', '반복(매월/매년, 선택)'], sh => {
    sh.getRange('B2:B100').setNumberFormat('yyyy-mm-dd');
    sh.getRange('C2:C100').setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(['매월', '매년', '음력', '매주 월', '매주 화', '매주 수', '매주 목', '매주 금'], true).setAllowInvalid(true).build());
  });
  if (!sh) return [];
  const n = sh.getLastRow();
  if (n < 2) return [];
  const tz = Session.getScriptTimeZone();
  return sh.getRange(2, 1, n - 1, 3).getValues()
    .filter(r => String(r[0]).trim() && r[1] instanceof Date)
    .map(r => ({ name: String(r[0]).trim(), date: Utilities.formatDate(r[1], tz, 'yyyy-MM-dd'), repeat: String(r[2] || '').trim() }));
}

/**
 * 메시지 시트: A열 = 메시지, B열 = 표시 기한(선택, 날짜·시간), C열 = 작성 시각(자동)
 * 위에서부터 최대 3개를 보여줍니다. 지우면 대시보드에서도 사라집니다.
 */
function messages_() {
  const id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  if (!id) return [];
  try {
    const sh = SpreadsheetApp.openById(id).getSheets()[0];
    const last = sh.getLastRow();
    if (last < 2) return [];
    const now = new Date();
    return sh.getRange(2, 1, last - 1, 3).getValues()
      .filter(r => String(r[0]).trim() && (!(r[1] instanceof Date) || r[1] > now))
      .slice(0, 3)
      .map(r => ({ text: String(r[0]).trim(), at: r[2] instanceof Date ? r[2].toISOString() : '' }));
  } catch (_) {
    return [];
  }
}

// 편집기에서 한 번 실행: 메시지용 시트를 만들고 연결합니다. 로그에 시트 주소가 나옵니다.
function setupMessageSheet() {
  const props = PropertiesService.getScriptProperties();
  let id = props.getProperty('SHEET_ID');
  if (!id) {
    const ss = SpreadsheetApp.create('대시보드 메시지');
    const sh = ss.getSheets()[0];
    sh.getRange(1, 1, 1, 3).setValues([['메시지', '표시 기한(선택)', '작성 시각(자동)']]).setFontWeight('bold');
    sh.setColumnWidth(1, 320);
    sh.setFrozenRows(1);
    id = ss.getId();
    props.setProperty('SHEET_ID', id);
    ScriptApp.newTrigger('onSheetEdit').forSpreadsheet(ss).onEdit().create();
  }
  todoSheet_();
  ddays_();
  parcelSheet_();
  Logger.log('메시지 시트: https://docs.google.com/spreadsheets/d/' + id);
}

// 메시지·할 일 탭에서 A열을 입력하면 C열에 작성 시각을 자동으로 기록합니다. (D-day 탭은 제외)
function onSheetEdit(e) {
  const r = e.range;
  const sh = r.getSheet();
  if (sh.getName() === DDAY_TAB || sh.getName() === PARCEL_TAB) return;
  if (sh.getName() === STATUS_TAB && r.getRow() !== 2) return;
  if (r.getColumn() !== 1 || r.getRow() < 2) return;
  const t = sh.getRange(r.getRow(), 3);
  if (String(r.getValue()).trim()) { if (!t.getValue()) t.setValue(new Date()); } else t.clearContent();
}

/* ---------- 뉴스 (구글 뉴스 RSS) ---------- */
// q가 비면 주요 뉴스, 쉼표로 여러 키워드를 주면 키워드별로 섞어서. 15분 캐시.
function news_(p) {
  const qs = String(p.q || '').split(',').map(s => s.trim()).filter(Boolean).slice(0, 4);
  const cache = CacheService.getScriptCache();
  const ck = 'news_' + Utilities.base64EncodeWebSafe(Utilities.newBlob(qs.join('|')).getBytes()).slice(0, 200);
  const hit = cache.get(ck);
  if (hit) return JSON.parse(hit);

  const lists = (qs.length ? qs : ['']).map(q => {
    const url = q
      ? 'https://news.google.com/rss/search?q=' + encodeURIComponent(q + ' when:1d') + '&hl=ko&gl=KR&ceid=KR:ko'
      : 'https://news.google.com/rss?hl=ko&gl=KR&ceid=KR:ko';
    try {
      const xml = UrlFetchApp.fetch(url, { muteHttpExceptions: true }).getContentText();
      const items = XmlService.parse(xml).getRootElement().getChild('channel').getChildren('item');
      return items.slice(0, 12).map(it => {
        let title = it.getChildText('title') || '';
        const src = it.getChild('source') ? it.getChild('source').getText() : '';
        if (src && title.endsWith(' - ' + src)) title = title.slice(0, -(src.length + 3));
        return { title: title, source: src, q: q, at: it.getChildText('pubDate') || '' };
      });
    } catch (_) { return []; }
  });
  // 키워드별 목록을 번갈아 섞기
  const items = [];
  for (let i = 0; i < 12; i++) lists.forEach(l => { if (l[i]) items.push(l[i]); });
  const out = { ok: true, items: items.slice(0, 24) };
  if (items.length) cache.put(ck, JSON.stringify(out), 900);
  return out;
}

/* ---------- 내 근태 현황 (출퇴근 시스템에 대신 물어봄, 5분 캐시) ---------- */
function att_(p) {
  if (!ATT_URL || !ATT_KEY) return { ok: false, error: 'not-configured' };
  const name = String(p.name || '').trim();
  if (!name) return { ok: false, error: '이름이 없어요' };
  const cache = CacheService.getScriptCache(), ck = 'att_' + Utilities.base64EncodeWebSafe(Utilities.newBlob(name).getBytes());
  const hit = cache.get(ck);
  if (hit) return JSON.parse(hit);
  const res = UrlFetchApp.fetch(ATT_URL + '?action=me&key=' + encodeURIComponent(ATT_KEY) + '&name=' + encodeURIComponent(name), { muteHttpExceptions: true, followRedirects: true });
  let j;
  try { j = JSON.parse(res.getContentText()); } catch (_) { return { ok: false, error: '출퇴근 시스템 응답 오류 (' + res.getResponseCode() + ')' }; }
  if (j.ok) cache.put(ck, JSON.stringify(j), 300);
  return j;
}

/* ---------- 택배 (스마트택배 API) ----------
 * 택배 탭: A = 송장번호, B = 메모(선택), 나머지는 자동. 택배사는 송장번호로 자동 추정합니다.
 * 배송 완료 후 이틀이 지나면 대시보드에서 사라집니다 (행은 시트에 남음).
 */
const PARCEL_TAB = '택배';
const ST_API = 'https://info.sweettracker.co.kr/api/v1/';

function parcelSheet_() {
  return tab_(PARCEL_TAB, ['송장번호', '메모(선택)', '택배사(자동)', '상태(자동)', '완료 시각(자동)', '코드(자동)'], sh => {
    sh.getRange('A2:A300').setNumberFormat('@'); // 앞자리 0이 지워지지 않게
    sh.setColumnWidth(1, 170); sh.setColumnWidth(2, 200); sh.setColumnWidth(4, 260);
  });
}

function stGet_(path, q) {
  const url = ST_API + path + '?t_key=' + encodeURIComponent(PARCEL_KEY) + Object.keys(q).map(k => '&' + k + '=' + encodeURIComponent(q[k])).join('');
  const res = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
  try { return JSON.parse(res.getContentText()); } catch (_) { return { status: false, msg: '응답 오류 (' + res.getResponseCode() + ')' }; }
}

// 송장 하나 조회. code가 없으면 추천 택배사를 차례로 시도
function track_(inv, code, company) {
  // 시트 C열에 택배사 이름을 적어 두면 그 택배사로만 조회
  if (!code && company) { const c = companyCode_(company); if (c) code = c; }
  const tries = code ? [{ Code: code, Name: company || '' }] : ((stGet_('recommend', { t_invoice: inv }).Recommend) || []).slice(0, 3);
  let lastErr = '택배사를 찾지 못했어요';
  for (let i = 0; i < tries.length; i++) {
    const j = stGet_('trackingInfo', { t_code: tries[i].Code, t_invoice: inv });
    if (j && j.status !== false && (j.lastDetail || (j.trackingDetails && j.trackingDetails.length) || j.result === 'Y')) {
      j._code = tries[i].Code; j._name = tries[i].Name || '';
      return j;
    }
    if (j && j.msg) lastErr = j.msg;
  }
  return { status: false, msg: lastErr };
}

function companies_() {
  const cache = CacheService.getScriptCache();
  let list = cache.get('st_companies');
  if (!list) {
    const j = stGet_('companylist', {});
    list = JSON.stringify((j.Company || []).map(c => [c.Code, c.Name]));
    cache.put('st_companies', list, 21600);
  }
  return JSON.parse(list);
}
function companyCode_(name) {
  const n = String(name).replace(/\s|택배$/g, '');
  const list = companies_();
  const hit = list.filter(c => c[1] === name)[0] || list.filter(c => c[1].replace(/\s|택배$/g, '') === n)[0] || list.filter(c => n && c[1].indexOf(n) === 0)[0];
  return hit ? hit[0] : '';
}

function companyName_(code) {
  const hit = companies_().filter(c => c[0] === code)[0];
  return hit ? hit[1] : '';
}

function parcelOp_(p) {
  if (!PARCEL_KEY) return { ok: false, error: 'not-configured' };
  const sh = parcelSheet_();
  if (!sh) return { ok: false, error: '시트 없음 (setupMessageSheet 먼저 실행)' };
  const inv = String(p.inv || '').replace(/\D/g, '');
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const n = sh.getLastRow();
    const rows = n < 2 ? [] : sh.getRange(2, 1, n - 1, 6).getValues();
    const idx = rows.findIndex(r => String(r[0]).replace(/\D/g, '') === inv);
    if (p.op === 'add') {
      if (inv.length < 9 || inv.length > 15) return { ok: false, error: '송장번호는 숫자 9~15자리예요' };
      if (idx < 0) sh.appendRow([inv, String(p.memo || '').slice(0, 40), String(p.company || '').slice(0, 30), '', '', '']);
    } else if (p.op === 'del') {
      if (idx >= 0) sh.deleteRow(idx + 2);
    }
  } finally { lock.releaseLock(); }
  // 추가·삭제는 바로 응답 (택배사 조회는 느릴 수 있어서 다음 목록 요청 때 함)
  return { ok: true, items: parcels_(sh, p.op === 'add' || p.op === 'del') };
}

function parcels_(sh, noFetch) {
  const n = sh.getLastRow();
  if (n < 2) return [];
  const rows = sh.getRange(2, 1, n - 1, 6).getValues();
  const cache = CacheService.getScriptCache();
  const hour = +Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'H');
  const ttl = PARCEL_EVERY_MIN * 60 * (hour >= 22 || hour < 7 ? 3 : 1);
  const now = Date.now(), out = [];
  rows.forEach((r, i) => {
    const inv = String(r[0]).replace(/\D/g, '');
    if (!inv) return;
    const memo = String(r[1] || '').trim();
    const doneAt = r[4] instanceof Date ? r[4] : null;
    if (doneAt && now - doneAt.getTime() > 2 * 86400000) return;
    if (doneAt) { out.push({ inv: inv, memo: memo, company: String(r[2] || ''), status: '배송완료', done: true, level: 6 }); return; }

    let it = cache.get('pc_' + inv);
    if (it) { out.push(JSON.parse(it)); return; }
    if (noFetch) { out.push({ inv: inv, memo: memo, company: String(r[2] || ''), status: '조회 중', level: 0, pending: true }); return; }
    // 송장당 하루 조회 수 제한 (캐시가 일찍 비워져도 한도를 넘지 않게)
    const nk = 'pcn_' + inv + '_' + Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyyMMdd');
    const cnt = +(cache.get(nk) || 0);
    const prev = cache.get('pcl_' + inv);
    if (cnt >= PARCEL_DAILY_MAX) {
      out.push(prev ? JSON.parse(prev) : { inv: inv, memo: memo, company: String(r[2] || ''), status: String(r[3] || ''), level: 0 });
      return;
    }
    cache.put(nk, String(cnt + 1), 86400);
    const j = track_(inv, String(r[5] || '').trim(), String(r[2] || '').trim());
    const row = i + 2;
    if (j.status === false) {
      let msg = j.msg || '조회 실패';
      if (/유효하지 않은/.test(msg)) msg = '아직 조회 안 됨 (택배사 접수 전이거나 번호·택배사 확인)';
      it = { inv: inv, memo: memo, company: String(r[2] || ''), status: '', error: msg, level: 0 };
      sh.getRange(row, 4).setValue('⚠ ' + it.error);
    } else {
      const last = j.lastDetail || (j.trackingDetails || []).slice(-1)[0] || {};
      const company = String(r[2] || '') || j._name || companyName_(j._code);
      const done = j.complete === true || j.complete === 'true' || +j.level === 6;
      it = { inv: inv, memo: memo || j.itemName || '', company: company, status: last.kind || (done ? '배송완료' : '접수'),
        where: last.where || '', time: last.timeString || '', level: +j.level || +last.level || 1, done: done };
      sh.getRange(row, 3, 1, 4).setValues([[company, (it.status + ' ' + it.where + ' ' + it.time).trim(), done ? new Date() : '', j._code]]);
      if (!memo && j.itemName) sh.getRange(row, 2).setValue(String(j.itemName).slice(0, 40));
    }
    cache.put('pc_' + inv, JSON.stringify(it), it.error ? 1800 : ttl);
    if (!it.error) cache.put('pcl_' + inv, JSON.stringify(it), 21600);
    out.push(it);
  });
  return out;
}

function testParcel() {
  Logger.log(JSON.stringify(parcelOp_({}), null, 1));
}

/* ---------- 교통 ---------- */
function transit_(p) {
  const out = { ok: true };
  if (p.bus) out.bus = bus_(String(p.bus));
  if (p.subway) out.subway = subway_(String(p.subway).trim().replace(/역$/, ''));
  return out;
}

/* 정류장 도착: 서울 API + 경기 API를 합침.
 * - 서울 정류장이면 같은 정류장(같은 ID)의 경기 버스(광역·직행좌석 등)를 덧붙임
 * - 서울에 없는 번호면 경기 정류장으로 조회
 * - 번호가 서울·경기에 겹치면 서울이 우선. 앞에 '경기'를 붙이면 경기 정류장만 (예: 경기 23285) */
function bus_(raw) {
  if (!BUS_KEY) return { error: '버스 인증키(BUS_KEY)가 비어 있어요' };
  const ggOnly = /경기|^g/i.test(raw);
  const num = String(raw).replace(/\D/g, '');
  let station = '', stId = '', items = [], err = '';
  if (!ggOnly) {
    try {
      const list = seoulGet_('stationinfo/getStationByUid', { arsId: num });
      if (list.length) { station = list[0].stNm; stId = String(list[0].stId); }
      items = list.map(it => ({
        src: +it.routeType === 8 ? 'g' : 's', // 서울 API에 나오는 경기 노선은 경기 API로 지도 조회 (노선 ID가 같음)
        rid: String(it.busRouteId), seq: +it.staOrd || 0, type: +it.routeType || 0,
        route: it.rtNm,
        dir: it.adirection ? it.adirection + ' 방면' : (it.nxtStn || ''),
        a1: tidy_(it.arrmsg1),
        a2: tidy_(it.arrmsg2),
        sec: seoulSec_(it.arrmsg1, it.traTime1)
      }));
    } catch (e) { err = String(e.message || e); }
  }
  try {
    const g = ggStation_(num, stId, !ggOnly && items.length > 0);
    if (g) {
      if (!station) station = g.stationName;
      const have = {};
      items.forEach(it => { have[String(it.route)] = 1; });
      arr_(ggGet_('busarrivalservice/v2/getBusArrivalListv2', { stationId: g.stationId }).busArrivalList).forEach(it => {
        if (have[String(it.routeName)]) return;
        items.push({
          src: 'g', rid: String(it.routeId), seq: +it.staOrder || 0, gtype: +it.routeTypeCd || 0,
          route: String(it.routeName),
          dir: it.routeDestName ? it.routeDestName + ' 방면' : '',
          a1: ggMsg_(it.predictTime1, it.locationNo1, it.flag),
          a2: seatTxt_(it.routeTypeCd, it.remainSeatCnt1) + ggMsg_(it.predictTime2, it.locationNo2, ''),
          sec: it.predictTime1 !== '' && it.predictTime1 != null ? (+it.predictTime1) * 60 : 99999
        });
      });
    }
  } catch (e) { if (!items.length) err = err || String(e.message || e); }
  if (!items.length && err) return { error: err };
  if (!items.length && !station) return { error: '정류장 정보를 찾지 못했어요 (번호 확인)' };
  items.sort((a, b) => a.sec - b.sec);
  return { station: station, items: items };
}

function seoulSec_(msg, tra) {
  msg = String(msg || '');
  if (/곧 도착/.test(msg)) return 30;
  if (/운행종료|출발대기|정보 없음/.test(msg)) return 99999;
  const m = msg.match(/(\d+)분/), s2 = msg.match(/(\d+)초/);
  if (m || s2) return (m ? +m[1] * 60 : 0) + (s2 ? +s2[1] : 0);
  return +tra || 99999;
}

// 좌석 수를 보여줄 경기 노선 유형 (직행좌석·좌석·광역급행·시외·공항 등)
const SEAT_TYPES = { 11: 1, 12: 1, 14: 1, 16: 1, 21: 1, 22: 1, 41: 1, 42: 1, 51: 1, 52: 1 };
function ggMsg_(min, loc, flag) {
  if (min === '' || min == null) return flag === 'STOP' ? '운행종료' : '';
  return (+min <= 1 ? '곧 도착' : min + '분 후') + (loc !== '' && loc != null ? ' (' + loc + '정거장 전)' : '');
}
// 첫 버스 남은 좌석 (좌석형 노선만) → 둘째 줄 앞에
function seatTxt_(type, seat) {
  return SEAT_TYPES[type] && seat !== '' && seat != null && +seat >= 0 ? '좌석 ' + seat + ' · ' : '';
}

// 정류장 번호(5자리) → 경기 정류소. 서울 정류장이면 같은 ID만 인정(번호 겹침 방지). 하루 캐시
function ggStation_(num, stId, seoulFound) {
  const cache = CacheService.getScriptCache(), ck = 'ggst_' + num;
  let list = cache.get(ck);
  if (list) list = JSON.parse(list);
  else {
    list = arr_(ggGet_('busstationservice/v2/getBusStationListv2', { keyword: num }).busStationList)
      .filter(s => String(s.mobileNo).trim() === num)
      .map(s => ({ stationId: String(s.stationId), stationName: s.stationName, region: s.regionName }));
    cache.put(ck, JSON.stringify(list), 86400);
  }
  if (stId) return list.filter(s => s.stationId === stId)[0] || null;
  if (seoulFound) return null;
  return list.filter(s => s.region !== '서울')[0] || list[0] || null;
}

/* ---------- 버스 노선 검색 · 지도 ---------- */
function busFind_(p) {
  if (!BUS_KEY) return { ok: false, error: '버스 인증키(BUS_KEY)가 비어 있어요' };
  const kw = String(p.q || '').trim().slice(0, 20);
  if (!kw) return { ok: true, items: [] };
  let items = [];
  const errs = [];
  try {
    items = seoulGet_('busRouteInfo/getBusRouteList', { strSrch: kw }).slice(0, 20).map(r => ({
      src: 's', rid: String(r.busRouteId), name: String(r.busRouteNm), type: +r.routeType || 0,
      from: r.stStationNm, to: r.edStationNm, region: '서울'
    }));
  } catch (e) { errs.push('서울: ' + (e.message || e)); }
  try {
    const sNames = {};
    items.forEach(r => { sNames[r.name] = 1; });
    const gList = arr_(ggGet_('busrouteservice/v2/getBusRouteListv2', { keyword: kw }).busRouteList);
    const gIds = {};
    gList.forEach(r => { gIds[String(r.routeId)] = 1; });
    items = items.filter(r => !(r.type === 8 && gIds[r.rid])); // 서울 목록의 경기 노선은 경기 쪽 한 줄로
    items.forEach(r => { if (r.type === 8) { r.src = 'g'; r.region = '경기'; } });
    gList.slice(0, 20).forEach(r => {
      const name = String(r.routeName);
      if (/^1/.test(String(r.routeId)) && sNames[name]) return; // 서울 등록 노선은 서울 쪽으로
      items.push({ src: 'g', rid: String(r.routeId), name: name, gtype: +r.routeTypeCd || 0, typeName: r.routeTypeName,
        from: r.startStationName, to: r.endStationName, region: r.regionName || '경기' });
    });
  } catch (e) { errs.push('경기: ' + (e.message || e)); }
  const k = kw.toUpperCase();
  const rank = r => (r.name.toUpperCase() === k ? 0 : r.name.toUpperCase().indexOf(k) === 0 ? 1 : 2) * 100 + r.name.length;
  items.sort((a, b) => rank(a) - rank(b));
  return { ok: items.length > 0 || !errs.length, items: items.slice(0, 30), error: errs.join(' / ') };
}

// 노선 정보(정류장·경로, 6시간 캐시) + 실시간 버스 위치. part=live면 위치만
function route_(p) {
  if (!BUS_KEY) return { ok: false, error: '버스 인증키(BUS_KEY)가 비어 있어요' };
  const src = p.src === 'g' ? 'g' : 's', rid = String(p.rid || '').replace(/\D/g, '');
  if (!rid) return { ok: false, error: '노선 ID 없음' };
  const out = { ok: true, at: new Date().toISOString() };
  if (p.part !== 'live') {
    const cache = CacheService.getScriptCache(), ck = 'rt_' + src + rid;
    const hit = cache.get(ck);
    let st;
    if (hit) st = JSON.parse(hit);
    else {
      if (src === 's') {
        const stations = seoulGet_('busRouteInfo/getStaionByRoute', { busRouteId: rid }).map(s => ({
          seq: +s.seq, id: String(s.station), ars: String(s.arsId || '').trim(), name: s.stationNm, x: r6_(s.gpsX), y: r6_(s.gpsY), dir: s.direction || '' }));
        const line = seoulGet_('busRouteInfo/getRoutePath', { busRouteId: rid }).map(i => [r6_(i.gpsX), r6_(i.gpsY)]);
        st = { stations: stations, line: thin_(line, 700) };
      } else {
        const stations = arr_(ggGet_('busrouteservice/v2/getBusRouteStationListv2', { routeId: rid }).busRouteStationList).map(s => ({
          seq: +s.stationSeq, id: String(s.stationId), ars: String(s.mobileNo || '').trim(), name: s.stationName, x: r6_(s.x), y: r6_(s.y), turn: s.turnYn === 'Y' }));
        const line = arr_(ggGet_('busrouteservice/v2/getBusRouteLineListv2', { routeId: rid }).busRouteLineList).map(l => [r6_(l.x), r6_(l.y)]);
        st = { stations: stations, line: thin_(line, 700) };
      }
      const txt = JSON.stringify(st);
      if (st.stations.length && txt.length < 95000) cache.put(ck, txt, 21600);
    }
    out.stations = st.stations; out.line = st.line;
  }
  if (src === 's') {
    out.buses = seoulGet_('buspos/getBusPosByRtid', { busRouteId: rid }).map(b => ({
      seq: +b.sectOrd, x: r6_(b.gpsX), y: r6_(b.gpsY), at: b.stopFlag === '1', plate: b.plainNo || '',
      crowd: +b.congetion || 0, full: b.isFullFlag === '1', last: b.islastyn === '1' }));
  } else {
    out.buses = arr_(ggGet_('buslocationservice/v2/getBusLocationListv2', { routeId: rid }).busLocationList).map(b => ({
      seq: +b.stationSeq, at: b.stateCd === 1, plate: b.plateNo || '', seat: b.remainSeatCnt != null && b.remainSeatCnt !== '' ? +b.remainSeatCnt : -1,
      crowd: +b.crowded || 0 }));
  }
  return out;
}

function r6_(v) { return Math.round(parseFloat(v) * 1e6) / 1e6; }
// 경로 점이 너무 많으면 고르게 줄이기 (기기 부담·캐시 크기)
function thin_(pts, max) {
  pts = pts.filter(p => p[0] && p[1]);
  if (pts.length <= max) return pts;
  const step = pts.length / max, out = [];
  for (let i = 0; i < max; i++) out.push(pts[Math.floor(i * step)]);
  out.push(pts[pts.length - 1]);
  return out;
}
function arr_(x) { return x == null || x === '' ? [] : Array.isArray(x) ? x : [x]; }

function qs_(q) { return Object.keys(q).map(k => '&' + k + '=' + encodeURIComponent(q[k])).join(''); }
function apiText_(url) {
  const res = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
  const code = res.getResponseCode(), text = res.getContentText();
  if (code === 401 || code === 403) throw new Error('API 권한 없음 (' + code + ') — 공공데이터포털 활용신청 확인');
  return text;
}
// 서울 버스 API → itemList 배열
function seoulGet_(path, q) {
  const text = apiText_('http://ws.bus.go.kr/api/rest/' + path + '?serviceKey=' + encodeURIComponent(BUS_KEY) + '&resultType=json' + qs_(q));
  let j;
  try { j = JSON.parse(text); } catch (_) { throw new Error('서울 버스 API 오류: ' + text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80)); }
  const head = j.msgHeader || {};
  if (head.headerCd && head.headerCd !== '0' && head.headerCd !== '4') throw new Error(head.headerMsg || '서울 버스 API 오류');
  return arr_(j.msgBody && j.msgBody.itemList);
}
// 경기 버스 API(v2) → msgBody
function ggGet_(path, q) {
  const text = apiText_('https://apis.data.go.kr/6410000/' + path + '?serviceKey=' + encodeURIComponent(BUS_KEY) + '&format=json' + qs_(q));
  let j;
  try { j = JSON.parse(text); } catch (_) { throw new Error('경기 버스 API 오류: ' + text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80)); }
  const r = j.response || {}, h = r.msgHeader || {};
  if (h.resultCode != null && +h.resultCode !== 0 && +h.resultCode !== 4) throw new Error(h.resultMessage || '경기 버스 API 오류');
  return r.msgBody || {};
}

function subway_(station) {
  if (!SUBWAY_KEY) return { error: '지하철 인증키(SUBWAY_KEY)가 비어 있어요' };
  const url = 'http://swopenapi.seoul.go.kr/api/subway/' + encodeURIComponent(SUBWAY_KEY) +
    '/json/realtimeStationArrival/0/30/' + encodeURIComponent(station);
  const res = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
  let j;
  try { j = JSON.parse(res.getContentText()); } catch (_) { return { error: '지하철 API 응답 오류' }; }
  const list = j.realtimeArrivalList || [];
  if (!list.length) {
    const em = j.errorMessage || j;
    return { station: station, error: (em && em.message) || '도착 정보가 없어요 (역 이름 확인)' };
  }
  // 노선 + 방향별로 두 대씩 묶기
  const groups = {};
  list.forEach(it => {
    const k = it.subwayId + '|' + it.updnLine + '|' + (it.trainLineNm || '').split(' - ')[0];
    (groups[k] = groups[k] || []).push(it);
  });
  const items = Object.keys(groups).map(k => {
    const g = groups[k].sort((a, b) => (+a.barvlDt || 9999) - (+b.barvlDt || 9999));
    return {
      lineId: String(g[0].subwayId),
      dir: (g[0].trainLineNm || g[0].updnLine || '').replace(/\s*-\s*/, ' · '),
      a1: subMsg_(g[0]),
      a2: g[1] ? subMsg_(g[1]) : ''
    };
  }).sort((a, b) => a.lineId < b.lineId ? -1 : 1);
  return { station: station + '역', items: items };
}

function subMsg_(it) {
  const sec = +it.barvlDt;
  if (sec > 0) return Math.floor(sec / 60) + '분 ' + (sec % 60) + '초';
  return it.arvlMsg2 || '';
}

function tidy_(s) {
  return String(s || '').replace(/\[0번째 전\]/, '').replace(/\[(\d+)번째 전\]/, ' ($1정거장 전)');
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// 편집기에서 실행해 권한 승인 + 결과 확인용
function test() {
  Logger.log(doGet({ parameter: { key: KEY } }).getContent());
}
function testTransit() {
  Logger.log(doGet({ parameter: { key: KEY, action: 'transit', bus: '23285', subway: '강남' } }).getContent());
}
