import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../js/model.js';
import * as S from '../js/school.js';
import { parseICS } from '../supabase/functions/school-calendar/parse.js';

function setup() {
  const s = M.defaultState();
  const add = (name, grade, time, school = 'sviva') => { const st = M.addStudent(s, { name, grade, frame: 'private', day: 3, time, len: 45, from: '2026-09-01' }); if (school) st.school = school; return st; };
  return { s, a: add('א', "ט'", '14:15'), b: add('ב', 'י', '19:00'), c: add('ג', 'י"א', '16:00'), d: add('ד', 'יא 2', '17:00'), y: add('ישיבה', 'י', '18:00', '') };
}
const on = (s, d) => M.getDay(s, d).lessons.map((l) => M.lessonName(s, l)).sort();

test('grades are read however they are written', () => {
  for (const [raw, g] of [['ט', 'ט'], ["י'", 'י'], ['י׳2', 'י'], ['י"א', 'יא'], ['כיתה יב', 'יב'], ['', ''], ['ח', '']]) assert.equal(S.normGrade(raw), g, raw);
});

test('each grade has its own trips; the yeshiva student and the other grades are not touched', () => {
  const { s, a, b, c, d, y } = setup();
  const kind = (st, date) => M.schoolNote(s, date, st.id)?.kind || null;
  assert.equal(kind(c, '2026-12-16'), 'away', 'grade 11 on the move');
  assert.equal(kind(d, '2026-12-23'), 'away', 'grade 11 seminar');
  assert.equal(kind(b, '2026-12-16'), null);
  assert.equal(kind(a, '2027-01-20'), 'away');
  assert.equal(kind(c, '2027-01-20'), null);
  assert.equal(kind(b, '2027-04-07'), 'away');
  assert.equal(kind(c, '2027-04-07'), null);
  assert.equal(kind(b, '2027-02-24'), 'maybe', 'geology only');
  assert.equal(kind(y, '2027-02-10'), null);
  assert.equal(on(s, '2026-12-23').length, 5, 'a trip does not take the lesson off by itself');
});

test('vacations: the school follows its own calendar, the yeshiva its own list', () => {
  const { s } = setup();
  const kids = ['א', 'ב', 'ג', 'ד'];
  assert.deepEqual(on(s, '2027-03-24'), [], 'Purim: both are off');
  s.holidays = [{ id: 'x', from: '2027-01-13', to: '2027-01-13', name: 'חופש בישיבה בלבד' }];
  assert.deepEqual(on(s, '2027-01-13'), kids, 'a yeshiva holiday leaves the school students');
  assert.deepEqual(on(s, '2027-04-14'), ['ישיבה'], 'a school vacation leaves the yeshiva student');
  M.cancelDay(s, '2027-01-27', 'שלג');
  assert.deepEqual(on(s, '2027-01-27'), [], 'a day marked by hand applies to everyone');
});

test('marking the grade as away: only lessons without a status, never billed, ready for a make-up', () => {
  const { s, c, d } = setup();
  M.updateLesson(s, '2026-12-23', M.getDay(s, '2026-12-23').lessons.find((l) => l.studentId === d.id).id, { status: 'came' }) || M.materialize(s, '2026-12-23');
  const x = M.schoolClashes(s, '2026-12-23', '2026-12-23').find((z) => z.ev.kind === 'away');
  assert.deepEqual(x.people.map((p) => p.st.name), ['ג', 'ד']);
  assert.equal(M.markSchoolAway(s, x.date, x.people.map((p) => p.st.id)), 1);
  const st = (id) => M.getDay(s, '2026-12-23').lessons.find((l) => l.studentId === id).status;
  assert.equal(st(c.id), 'tripNotice');
  assert.equal(st(d.id), 'came');
  const priv = M.frameSummary(s, '2026-12-23', '2026-12-23', '2026-12-24').find((r) => r.frame.id === 'private');
  assert.equal(priv.total, 1);
  assert.equal(M.openMakeups(s).length, 1);
});

test('a correction by hand wins, for that event only', () => {
  const { s, a } = setup();
  const ev = M.schoolNote(s, '2027-01-06', a.id);
  assert.equal(ev.kind, 'maybe');
  s.schoolMarks = { [ev.key]: 'info' };
  assert.equal(M.schoolNote(s, '2027-01-06', a.id), null);
  const v = S.gradeEvents('ט', s.schoolMarks).find((x) => x.src === 'vac' && x.s <= '2027-04-14' && x.e >= '2027-04-14');
  s.schoolMarks = { ...s.schoolMarks, [v.key]: 'info' };
  assert.ok(on(s, '2027-04-14').includes('א'), 'the lesson is back');
});

test('old data loads, and data from the net is checked before use', () => {
  assert.deepEqual(M.migrate({ students: [] }).schoolMarks, {});
  assert.equal(S.setSchoolData(null), false);
  assert.equal(S.setSchoolData({ at: '2020-01-01', cals: {} }), false, 'older than what we have');
  const n = S.gradeEvents('יא').length;
  assert.equal(S.setSchoolData({ at: '2026-12-24T00:00:00Z', cals: { 'יא': [], 'ט': [{ s: 'x' }] } }), false, 'empty or broken calendars change nothing');
  assert.equal(S.gradeEvents('יא').length, n);
});

test('the calendar feed: all-day ends, folded lines, Israel time, cancelled events', () => {
  const ics = ['BEGIN:VCALENDAR',
    'BEGIN:VEVENT', 'DTSTART;VALUE=DATE:20261216', 'DTEND;VALUE=DATE:20261219', 'SUMMARY:נודד\\, י', ' א', 'STATUS:CONFIRMED', 'END:VEVENT',
    'BEGIN:VEVENT', 'DTSTART:20270103T180000Z', 'DTEND:20270103T200000Z', 'SUMMARY:הרצאה', 'END:VEVENT',
    'BEGIN:VEVENT', 'DTSTART;VALUE=DATE:20261220', 'DTEND;VALUE=DATE:20261221', 'SUMMARY:בוטל', 'STATUS:CANCELLED', 'END:VEVENT'].join('\r\n');
  assert.deepEqual(parseICS(ics, '2026-09-01', '2027-08-31'), [{ s: '2026-12-16', e: '2026-12-18', t: 'נודד, יא' }, { s: '2027-01-03', e: '2027-01-03', t: 'הרצאה', st: '20:00' }]);
});
