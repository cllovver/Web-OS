import test from 'node:test';
import assert from 'node:assert/strict';
import { occurrences, parseICS, toICS } from '../public/js/apps/calendar.js';

const ev = (o) => ({ id: 'x', title: 'T', start: new Date(2026, 0, 5, 10).toISOString(), end: new Date(2026, 0, 5, 11).toISOString(), repeat: 'none', ...o });

test('single event inside / outside range', () => {
  assert.equal(occurrences(ev(), new Date(2026, 0, 1), new Date(2026, 0, 31)).length, 1);
  assert.equal(occurrences(ev(), new Date(2026, 1, 1), new Date(2026, 1, 28)).length, 0);
});
test('weekly, weekdays, exdates, until', () => {
  assert.equal(occurrences(ev({ repeat: 'weekly' }), new Date(2026, 1, 1), new Date(2026, 2, 1)).length, 4);
  assert.equal(occurrences(ev({ repeat: 'weekdays' }), new Date(2026, 0, 5), new Date(2026, 0, 12)).length, 5);
  assert.equal(occurrences(ev({ repeat: 'daily', exdates: ['2026-01-06'] }), new Date(2026, 0, 5), new Date(2026, 0, 8)).length, 2);
  assert.equal(occurrences(ev({ repeat: 'daily', until: '2026-01-07' }), new Date(2026, 0, 1), new Date(2026, 1, 1)).length, 3);
  // a daily event from long ago still yields exactly the days in the window
  assert.equal(occurrences(ev({ repeat: 'daily', start: new Date(2000, 0, 1, 9).toISOString(), end: new Date(2000, 0, 1, 10).toISOString() }), new Date(2026, 5, 1), new Date(2026, 5, 8)).length, 7);
});
test('monthly skips months without that day', () => {
  const e = ev({ repeat: 'monthly', start: new Date(2026, 0, 31, 9).toISOString(), end: new Date(2026, 0, 31, 10).toISOString() });
  const o = occurrences(e, new Date(2026, 0, 1), new Date(2026, 5, 1));
  assert.deepEqual(o.map((x) => x.start.getMonth()), [0, 2, 4]);
});
test('ics round trip', () => {
  const src = [ev({ title: 'Встреча; важно', location: 'Офис, 3 этаж', notes: 'строка 1\nстрока 2', repeat: 'weekly', alert: '15', exdates: ['2026-01-12'] }),
    ev({ id: 'y', title: 'Отпуск', allDay: true, start: new Date(2026, 6, 1).toISOString(), end: new Date(2026, 6, 15).toISOString() })];
  const back = parseICS(toICS(src));
  assert.equal(back.length, 2);
  assert.equal(back[0].title, 'Встреча; важно');
  assert.equal(back[0].location, 'Офис, 3 этаж');
  assert.equal(back[0].notes, 'строка 1\nстрока 2');
  assert.equal(back[0].repeat, 'weekly');
  assert.equal(back[0].alert, '15');
  assert.deepEqual(back[0].exdates, ['2026-01-12']);
  assert.equal(back[0].start, src[0].start);
  assert.equal(back[1].allDay, true);
  assert.equal(new Date(back[1].end).getDate(), 15);
});
test('ics folded lines and TRIGGER in hours', () => {
  const t = 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nSUMMARY:Длинное\r\n  название\r\nDTSTART:20261201T090000\r\nBEGIN:VALARM\r\nTRIGGER:-PT1H\r\nEND:VALARM\r\nEND:VEVENT\r\nEND:VCALENDAR';
  const [e] = parseICS(t);
  assert.equal(e.title, 'Длинное название');
  assert.equal(e.alert, '60');
  assert.equal(new Date(e.end) - new Date(e.start), 3600e3);
});
