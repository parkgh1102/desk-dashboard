/**
 * 책상 대시보드용 구글 캘린더 + Gmail 연결 스크립트
 * 1) KEY 값을 아무도 추측할 수 없는 긴 문자열로 바꾸세요.
 * 2) 프로젝트 설정 > 시간대를 (GMT+09:00) 서울로 맞추세요.
 * 3) 배포 > 새 배포 > 웹 앱 / 실행: 나 / 액세스 권한: 모든 사용자
 *    → 나온 /exec URL과 KEY를 대시보드 설정에 넣으면 끝.
 */
const KEY = 'CHANGE-ME-to-a-long-random-string';

// 비워두면 구글 캘린더에서 '표시'로 체크된 캘린더를 모두 가져옵니다.
// 특정 캘린더만 쓰려면 ID를 넣으세요. 예: ['primary', 'team@group.calendar.google.com']
const CALENDAR_IDS = [];

// 안 읽은 메일 수를 보여줄지 (false면 Gmail 권한을 쓰지 않음)
const SHOW_GMAIL = true;

function doGet(e) {
  if (!e || !e.parameter || e.parameter.key !== KEY) {
    return json_({ ok: false, error: 'unauthorized' });
  }
  try {
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const end = new Date(start.getTime() + 2 * 86400000); // 오늘 + 내일

    const cals = CALENDAR_IDS.length
      ? CALENDAR_IDS.map(id => id === 'primary' ? CalendarApp.getDefaultCalendar() : CalendarApp.getCalendarById(id)).filter(Boolean)
      : CalendarApp.getAllCalendars().filter(c => c.isSelected() && !c.isHidden());

    const events = [];
    cals.forEach(cal => {
      cal.getEvents(start, end).forEach(ev => {
        try { if (ev.getMyStatus() === CalendarApp.GuestStatus.NO) return; } catch (_) {} // 거절한 일정 제외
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
    return json_({ ok: true, events: events, unread: unread, updated: now.toISOString() });
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// 편집기에서 실행해 권한 승인 + 결과 확인용
function test() {
  Logger.log(doGet({ parameter: { key: KEY } }).getContent());
}
