/**
 * 책상 대시보드 중계 스크립트
 * - 구글 캘린더 일정, Gmail 안 읽은 메일 수
 * - 원격 메시지, 할 일 동기화, D-day (구글 시트)
 * - 버스·지하철 실시간 도착 (서울시 API, 키는 여기에만 저장되고 대시보드에는 노출되지 않음)
 *
 * 설정 방법은 SETUP.md 참고.
 */
const KEY = 'CHANGE-ME-to-a-long-random-string';

// 비워두면 구글 캘린더에서 '표시'로 체크된 캘린더를 모두 가져옵니다.
const CALENDAR_IDS = [];

// 안 읽은 메일 수를 보여줄지 (false면 Gmail 권한을 쓰지 않음)
const SHOW_GMAIL = true;

// 버스: 공공데이터포털 "서울특별시_정류소정보조회 서비스" 인증키 (Decoding 키)
const BUS_KEY = '';
// 지하철: 서울 열린데이터광장 "서울시 지하철 실시간 도착정보" 인증키
const SUBWAY_KEY = '';

function doGet(e) {
  const p = (e && e.parameter) || {};
  if (p.key !== KEY) return json_({ ok: false, error: 'unauthorized' });
  try {
    if (p.action === 'transit') return json_(transit_(p));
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
  const end = new Date(start.getTime() + 2 * 86400000); // 오늘 + 내일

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
  events.sort((a, b) => a.start < b.start ? -1 : 1);

  let unread = null;
  if (SHOW_GMAIL) {
    try { unread = GmailApp.getInboxUnreadCount(); } catch (_) {}
  }
  let todos = null, ddays = [];
  try { todos = todos_(); } catch (_) {}
  try { ddays = ddays_(); } catch (_) {}
  return { ok: true, events: events, unread: unread, messages: messages_(), todos: todos, ddays: ddays, updated: now.toISOString() };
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

function todoOp_(p) {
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
    return { ok: true, todos: todos_() };
  } finally {
    lock.releaseLock();
  }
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
