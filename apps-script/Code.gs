/**
 * 책상 대시보드 중계 스크립트
 * - 구글 캘린더 일정, Gmail 안 읽은 메일 수
 * - 원격 메시지, 할 일 동기화, D-day (구글 시트)
 * - 카카오 톡캘린더 일정·할 일 (선택)
 * - 버스·지하철 실시간 도착 (서울시 API, 키는 여기에만 저장되고 대시보드에는 노출되지 않음)
 *
 * 설정 방법은 SETUP.md 참고.
 */
const KEY = 'CHANGE-ME-to-a-long-random-string';

// 비워두면 구글 캘린더에서 '표시'로 체크된 캘린더를 모두 가져옵니다.
const CALENDAR_IDS = [];

// 안 읽은 메일 수를 보여줄지 (false면 Gmail 권한을 쓰지 않음)
const SHOW_GMAIL = false;

// 버스: 공공데이터포털 "서울특별시_정류소정보조회 서비스" 인증키 (Decoding 키)
const BUS_KEY = '';
// 지하철: 서울 열린데이터광장 "서울시 지하철 실시간 도착정보" 인증키
const SUBWAY_KEY = '';

// 카카오 톡캘린더 (선택): Kakao Developers 앱의 REST API 키, 클라이언트 시크릿(켜져 있으면), 이 웹 앱 주소(/exec)
const KAKAO_REST_KEY = '';
const KAKAO_SECRET = '';
const KAKAO_REDIRECT = '';

function doGet(e) {
  const p = (e && e.parameter) || {};
  if ((p.code || p.error) && p.state) return kakaoCallback_(p); // 카카오 로그인 후 돌아오는 주소 (state로 검증)
  if (p.key !== KEY) return json_({ ok: false, error: 'unauthorized' });
  try {
    if (p.action === 'kakao') return kakaoLoginPage_();
    if (p.action === 'transit') return json_(transit_(p));
    if (p.action === 'news') return json_(news_(p));
    if (p.action === 'todo') return json_(todoOp_(p));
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

  const cals = CALENDAR_IDS.length
    ? CALENDAR_IDS.map(id => id === 'primary' ? CalendarApp.getDefaultCalendar() : CalendarApp.getCalendarById(id)).filter(Boolean)
    : CalendarApp.getAllCalendars().filter(c => c.isSelected() && !c.isHidden());

  const events = [];
  cals.forEach(cal => {
    cal.getEvents(start, end).forEach(ev => {
      try { if (ev.getMyStatus() === CalendarApp.GuestStatus.NO) return; } catch (_) {}
      events.push({
        title: ev.getTitle(),
        start: ev.getStartTime().toISOString(),
        end: ev.getEndTime().toISOString(),
        allDay: ev.isAllDayEvent(),
        location: ev.getLocation() || '',
        color: cal.getColor()
      });
    });
  });
  let kakao = null;
  if (kakaoReady_()) {
    kakao = { ok: true };
    try { kakaoEvents_(start, end).forEach(ev => events.push(ev)); } catch (err) { kakao = { ok: false, error: String(err.message || err) }; }
  }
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

function kakaoLoginPage_() {
  if (!KAKAO_REST_KEY || !KAKAO_REDIRECT) return html_('KAKAO_REST_KEY와 KAKAO_REDIRECT를 먼저 채우고 재배포하세요.');
  const state = Utilities.getUuid();
  CacheService.getScriptCache().put('kstate_' + state, '1', 600);
  const url = 'https://kauth.kakao.com/oauth/authorize?response_type=code&client_id=' + encodeURIComponent(KAKAO_REST_KEY) +
    '&redirect_uri=' + encodeURIComponent(KAKAO_REDIRECT) + '&scope=talk_calendar,talk_calendar_task&state=' + state;
  return html_('<p>대시보드에 톡캘린더 일정·할 일을 연결합니다.</p>' +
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
 */
function ddays_() {
  const sh = tab_(DDAY_TAB, ['이름', '날짜', '반복(매월/매년, 선택)'], sh => {
    sh.getRange('B2:B100').setNumberFormat('yyyy-mm-dd');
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
  Logger.log('메시지 시트: https://docs.google.com/spreadsheets/d/' + id);
}

// 메시지·할 일 탭에서 A열을 입력하면 C열에 작성 시각을 자동으로 기록합니다. (D-day 탭은 제외)
function onSheetEdit(e) {
  const r = e.range;
  const sh = r.getSheet();
  if (sh.getName() === DDAY_TAB) return;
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

/* ---------- 교통 ---------- */
function transit_(p) {
  const out = { ok: true };
  if (p.bus) out.bus = bus_(String(p.bus).replace(/\D/g, ''));
  if (p.subway) out.subway = subway_(String(p.subway).trim().replace(/역$/, ''));
  return out;
}

function bus_(arsId) {
  if (!BUS_KEY) return { error: '버스 인증키(BUS_KEY)가 비어 있어요' };
  const url = 'http://ws.bus.go.kr/api/rest/stationinfo/getStationByUid?serviceKey=' + encodeURIComponent(BUS_KEY) +
    '&arsId=' + arsId + '&resultType=json';
  const res = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
  const text = res.getContentText();
  let j;
  try { j = JSON.parse(text); } catch (_) { return { error: '버스 API 오류: ' + text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) }; }
  const head = j.msgHeader || {};
  const items = (j.msgBody && j.msgBody.itemList) || [];
  if (!items.length && head.headerCd && head.headerCd !== '0') return { error: head.headerMsg || '정류장 정보를 찾지 못했어요' };
  return {
    station: items.length ? items[0].stNm : '',
    items: items.map(it => ({
      route: it.rtNm,
      dir: it.adirection ? it.adirection + ' 방면' : (it.nxtStn || ''),
      a1: tidy_(it.arrmsg1),
      a2: tidy_(it.arrmsg2)
    }))
  };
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
