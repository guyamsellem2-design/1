// The data and the rules: regular schedule, one-time changes per day, holidays.
// Pure functions over a plain state object, so the same logic serves the notebook, the table,
// the calendar and the export - one source of truth, several views.

import { uid, weekday, toMin, fromMin, addDays, norm, clone, todayISO } from './util.js';
import { normGrade, schoolEventOn, schoolVacation } from './school.js';

export const DEFAULT_STATUSES = [
  { id: 'came', name: 'הגיע', bg: '#11734B', fg: '#D4EDBC', counts: true },
  { id: 'notified', name: 'לא הגיע והודיע', bg: '#FFE5A0', fg: '#473821' },
  { id: 'noshow', name: 'לא הגיע לא הודיע', bg: '#B10202', fg: '#FFCFC9' },
  // Trip / school constraint: not announced in advance = the hour was the teacher's and counts;
  // announced in advance = no lesson, made up later, left out of the hours.
  { id: 'trip', name: 'טיול / אילוץ מערכת – לא הודיעו מראש', bg: '#753800', fg: '#FFC8AA' },
  { id: 'tripNotice', name: 'טיול / אילוץ מערכת – הודיעו מראש', bg: '#F1E4D6', fg: '#6B3A10' },
];

// תשפ"ז, from the Ministry of Education calendar (high schools). Editable in settings.
export const HOLIDAYS_5787 = [
  { from: '2026-09-11', to: '2026-09-13', name: 'ראש השנה' },
  { from: '2026-09-20', to: '2026-09-24', name: 'יום כיפור' },
  { from: '2026-09-25', to: '2026-10-04', name: 'סוכות' },
  { from: '2026-12-06', to: '2026-12-12', name: 'חנוכה' },
  { from: '2027-03-23', to: '2027-03-24', name: 'פורים' },
  { from: '2027-04-13', to: '2027-04-28', name: 'פסח' },
  { from: '2027-05-12', to: '2027-05-12', name: 'יום העצמאות' },
  { from: '2027-06-10', to: '2027-06-11', name: 'שבועות' },
];

export function defaultState() {
  return {
    version: 1,
    teacher: { name: '', subject: 'גיטרה' },
    settings: {
      workDays: [1, 2, 3], // שני, שלישי, רביעי
      dayStart: '14:00',
      dayEnd: '21:30',
      yearStart: '2026-09-01',
      yearEnd: '2027-06-20',
      exportNames: false,
    },
    frames: [
      { id: 'yeshiva', name: 'ישיבה' },
      { id: 'private', name: 'פרטי', perLesson: true },
    ],
    statuses: clone(DEFAULT_STATUSES),
    students: [],
    days: {},
    holidays: HOLIDAYS_5787.map((h) => ({ id: uid(), ...h })),
    holidayOverride: {},
    schoolMarks: {},
    notes: [],
    gigs: [],
    updatedAt: 0,
  };
}

export function migrate(s) {
  const d = defaultState();
  if (!s || typeof s !== 'object') return d;
  const out = { ...d, ...s };
  out.teacher = { ...d.teacher, ...(s.teacher || {}) };
  out.settings = { ...d.settings, ...(s.settings || {}) };
  out.frames = s.frames?.length ? s.frames : d.frames;
  // Private lessons are paid one by one (the yeshiva pays a salary): ask about payment only there.
  if (!out.paymentsSetUp) {
    out.frames = out.frames.map((f) => (f.id === 'private' && f.perLesson === undefined ? { ...f, perLesson: true } : f));
    out.paymentsSetUp = true;
  }
  out.statuses = s.statuses?.length ? s.statuses : d.statuses;
  // Once: the trip status splits into "not announced in advance" (counts) and "announced in advance" (doesn't).
  if (!out.tripSplit) {
    out.statuses = out.statuses.map((x) => (x.id === 'trip' && x.name === 'טיול ישיבתי / אילוצי מערכת' ? { ...x, name: DEFAULT_STATUSES[3].name } : x));
    if (!out.statuses.some((x) => x.id === 'tripNotice')) {
      const at = out.statuses.findIndex((x) => x.id === 'trip');
      out.statuses = [...out.statuses];
      out.statuses.splice(at >= 0 ? at + 1 : out.statuses.length, 0, clone(DEFAULT_STATUSES[4]));
    }
    out.tripSplit = true;
  }
  out.students = s.students || [];
  out.days = s.days || {};
  // Once: a student's regular slot starts with the school year, so every day that should have him shows him.
  if (!out.slotsFromYearStart) {
    for (const st of out.students) {
      const first = (st.schedule || []).slice().sort((a, b) => (a.from < b.from ? -1 : 1))[0];
      if (first && first.from > out.settings.yearStart) first.from = out.settings.yearStart;
    }
    out.slotsFromYearStart = true;
  }
  out.holidays = s.holidays || d.holidays;
  out.holidayOverride = s.holidayOverride || {};
  out.schoolMarks = s.schoolMarks || {}; // corrections to the high school's calendar, by event
  out.notes = Array.isArray(s.notes) ? s.notes : [];
  out.gigs = Array.isArray(s.gigs) ? s.gigs : [];
  return out;
}

// ---------- notebook: notes per student, and general notes ----------

export const NOTE_KINDS = [
  { id: 'note', name: 'הערה' },
  { id: 'plan', name: 'תכנון' },
  { id: 'summary', name: 'סיכום' },
];

export function addNote(state, { studentId = null, kind = 'note', text, date = todayISO(), links = [] }) {
  const now = Date.now();
  const n = { id: uid(), studentId: studentId || null, kind, text: String(text || '').trim(), date, createdAt: now, updatedAt: now };
  if (links.length) n.links = links;
  state.notes = state.notes || [];
  state.notes.push(n);
  return n;
}

export function updateNote(state, id, patch) {
  const n = (state.notes || []).find((x) => x.id === id);
  if (n) Object.assign(n, patch, { updatedAt: Date.now() });
  return n;
}

export function deleteNote(state, id) {
  state.notes = (state.notes || []).filter((x) => x.id !== id);
}

// Notes of one student (or the general ones, with null), newest first.
export function notesFor(state, studentId) {
  return (state.notes || [])
    .filter((n) => (n.studentId || null) === (studentId || null))
    .sort((a, b) => (a.date === b.date ? b.createdAt - a.createdAt : a.date < b.date ? 1 : -1));
}

// ---------- students & regular schedule ----------

export const studentById = (state, id) => state.students.find((s) => s.id === id);

// The regular slot of a student on a given date. Changes apply from a date onwards, never backwards.
export function slotOn(student, date) {
  if (!student) return null;
  if (student.deleted && (!student.deletedFrom || date >= student.deletedFrom)) return null;
  const versions = (student.schedule || []).filter((v) => v.from <= date).sort((a, b) => (a.from < b.from ? -1 : 1));
  const v = versions.length ? versions[versions.length - 1] : null;
  return v && !v.off ? v : null; // "off" = from this date on, an occasional student (no regular slot)
}

export function currentSlot(student, date = todayISO()) {
  const v = slotOn(student, date);
  if (v) return v;
  if ((student.schedule || []).some((x) => x.from <= date)) return null; // turned occasional
  const sorted = (student.schedule || []).slice().sort((a, b) => (a.from < b.from ? -1 : 1));
  return sorted[0] && !sorted[0].off ? sorted[0] : null;
}

// An occasional student: lessons now and then, at a different time each time, never planned by itself.
export const isOccasional = (student, date = todayISO()) => !!student && !currentSlot(student, date);

// From `from` on, no regular slot (lessons before that date keep theirs).
export function endSlot(student, from) {
  student.schedule = (student.schedule || []).filter((v) => v.from < from);
  if (student.schedule.length) student.schedule.push({ from, off: true });
}

export function activeStudents(state, date = todayISO()) {
  return state.students.filter((s) => !(s.deleted && (!s.deletedFrom || s.deletedFrom <= date)));
}

export function addStudent(state, { name, aliases = [], frame = 'yeshiva', day, time, len = 30, notes = '', phone = '', parentPhone = '', grade = '', from }) {
  const st = {
    id: uid(),
    name: name.trim(),
    aliases,
    frame,
    notes,
    phone,
    parentPhone,
    grade,
    createdOn: todayISO(),
    startDate: null,
    schedule: day != null && time ? [{ from: from || '2000-01-01', day: Number(day), time, len: Number(len) }] : [],
  };
  state.students.push(st);
  return st;
}

// Change the regular slot from `from` onwards. Days already reported keep what happened.
export function setSlot(student, { day, time, len }, from) {
  student.schedule = (student.schedule || []).filter((v) => v.from < from);
  student.schedule.push({ from, day: Number(day), time, len: Number(len) });
}

export function overlaps(state, { day, time, len }, exceptId, date = todayISO()) {
  const a = toMin(time);
  const b = a + Number(len);
  return activeStudents(state, date).filter((s) => {
    if (s.id === exceptId) return false;
    const v = currentSlot(s, date);
    if (!v || Number(v.day) !== Number(day)) return false;
    const c = toMin(v.time);
    const d = c + Number(v.len);
    return a < d && c < b;
  });
}

// ---------- holidays ----------

export function holidayOn(state, date) {
  if (Object.prototype.hasOwnProperty.call(state.holidayOverride || {}, date)) return state.holidayOverride[date] || '';
  const h = (state.holidays || []).find((x) => x.from <= date && date <= (x.to || x.from));
  return h ? h.name : '';
}

// ---------- students of the high school ("התיכון הסביבתי") ----------
// They follow their own school's calendar, by grade, and not the yeshiva's list of holidays.
// A day marked by hand as "no studies" still applies to everyone.

function offFor(state, date, st, holiday) {
  if (!st.school) return holiday;
  return (state.holidayOverride || {})[date] || schoolVacation(normGrade(st.grade), date, state.schoolMarks);
}

// What the school's calendar says about this student on this date (vacation, away, worth asking), or null.
export function schoolNote(state, date, studentId) {
  const st = studentId && studentById(state, studentId);
  return st && st.school ? schoolEventOn(normGrade(st.grade), date, state.schoolMarks) : null;
}

export const schoolStudents = (state, date = todayISO()) => activeStudents(state, date).filter((st) => st.school);

// Lesson dates of the school's students that meet something in its calendar, one entry per date and event:
// { date, ev, people: [{ st, lesson }] } (lesson is null when a vacation already took it off).
export function schoolClashes(state, from, to) {
  const students = schoolStudents(state, from);
  const out = [];
  if (!students.length) return out;
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const wd = weekday(d);
    const lessons = state.days[d]?.lessons ? getDay(state, d).lessons : null;
    const today = new Map();
    for (const st of students) {
      const v = slotOn(st, d);
      const planned = v && Number(v.day) === wd;
      if (!planned && !lessons) continue;
      const lesson = (lessons || []).find((l) => l.studentId === st.id) || null;
      const ev = schoolNote(state, d, st.id);
      if (!ev || (!planned && !lesson)) continue;
      if (ev.kind !== 'vac' && lessons && !lesson) continue; // already taken off that day
      if (!today.has(ev.key)) today.set(ev.key, { date: d, ev, people: [] });
      today.get(ev.key).people.push({ st, lesson, time: lesson?.time || v?.time || '' });
    }
    for (const x of today.values()) x.people.sort((a, b) => (a.time < b.time ? -1 : 1));
    out.push(...today.values());
  }
  return out;
}

// "Announced in advance" for everyone in an entry whose lesson has no status yet. Returns how many.
export function markSchoolAway(state, date, studentIds) {
  let n = 0;
  for (const l of materialize(state, date).lessons) {
    if (studentIds.includes(l.studentId) && !l.status) { l.status = 'tripNotice'; n++; }
  }
  return n;
}

// ---------- days ----------

function plannedLessons(state, date) {
  const holiday = holidayOn(state, date);
  const wd = weekday(date);
  const out = [];
  for (const st of state.students) {
    if (holiday && !st.school) continue;
    const v = slotOn(st, date);
    if (v && Number(v.day) === wd && !offFor(state, date, st, holiday)) {
      out.push({ id: 'p-' + st.id, studentId: st.id, time: v.time, len: Number(v.len), status: null, summary: '', note: '', tasks: [] });
    }
  }
  return out.sort(byTime);
}

export const byTime = (a, b) => toMin(a.time) - toMin(b.time);

// The students whose regular day this is, even on a holiday (to report lessons that happened anyway).
export function regularOn(state, date) {
  const wd = weekday(date);
  return state.students
    .filter((st) => { const v = slotOn(st, date); return v && Number(v.day) === wd; })
    .sort((a, b) => toMin(slotOn(a, date).time) - toMin(slotOn(b, date).time))
    .map((st) => st.id);
}

// "Cancel this day": no lessons, and the day shows as "בוטל" (or the reason) in the holidays column.
// A make-up already set for a lesson of this day isn't needed any more, so it comes off too.
export function cancelDay(state, date, label = 'בוטל') {
  for (const l of state.days[date]?.lessons || []) if (l.status === 'tripNotice') cancelMakeup(state, date, l.id);
  setDayLessons(state, date, []);
  state.holidayOverride = state.holidayOverride || {};
  state.holidayOverride[date] = label;
}

// Hours per frame for a range: who came, who didn't, and the total of what was REPORTED.
// Lessons not reported yet are never part of the total (a day with no school that nobody marked would
// otherwise look like paid hours); they are counted apart: days that passed, and days still ahead.
// A lesson marked "טיול ישיבתי / אילוצי מערכת" counts as work hours, on a line of its own: the teacher only marks it
// when the school didn't say in advance (he came and the hour was his); when told in advance, the lesson is taken
// off the day and made up later. Holidays are left out; a lesson reported on a holiday counts.
export function frameSummary(state, from, to, today = todayISO()) {
  const blank = () => ({ came: 0, cameMin: 0, absent: 0, absentMin: 0, act: 0, actMin: 0, sys: 0, sysMin: 0, pre: 0, preMin: 0, preDone: 0, preWaived: 0, free: 0, freeMin: 0, open: 0, openMin: 0, openPast: 0, openPastMin: 0, openAhead: 0, openAheadMin: 0 });
  const out = new Map(state.frames.map((f) => [f.id, { frame: f, ...blank() }]));
  const other = { frame: { id: '', name: 'בלי מסגרת' }, ...blank() };
  for (const d of yearDates(state, from, to)) {
    for (const l of getDay(state, d).lessons) {
      const fr = lessonFrame(state, l);
      const bucket = (fr && out.get(fr)) || other;
      const len = Number(l.len) || 0;
      if (l.status === 'trip') { bucket.sys++; bucket.sysMin += len; continue; }
      // A private lesson marked "no charge" (justified): no money is asked for it, so it is left out.
      if (l.noCharge && !l.paid && l.status) { bucket.free++; bucket.freeMin += len; continue; }
      if (l.status === 'tripNotice') {
        bucket.pre++; bucket.preMin += len;
        const mk = makeupInfo(state, d, l)?.state;
        if (mk === 'done') bucket.preDone++;
        if (mk === 'waived') bucket.preWaived++;
        continue;
      }
      if (l.activity) {
        if (d <= today) { bucket.act++; bucket.actMin += len; } else { bucket.open++; bucket.openMin += len; bucket.openAhead++; bucket.openAheadMin += len; }
        continue;
      }
      if (!l.status) {
        bucket.open++; bucket.openMin += len;
        if (d < today) { bucket.openPast++; bucket.openPastMin += len; } else { bucket.openAhead++; bucket.openAheadMin += len; }
      } else if (countsAsCame(state, l.status)) { bucket.came++; bucket.cameMin += len; } else { bucket.absent++; bucket.absentMin += len; }
    }
  }
  const rows = [...out.values()];
  if (other.came + other.absent + other.act + other.sys + other.pre + other.free + other.open) rows.push(other);
  return rows.map((r) => ({ ...r, total: r.came + r.absent + r.act + r.sys, totalMin: r.cameMin + r.absentMin + r.actMin + r.sysMin }));
}

// Students who belong to this day by the regular schedule but are not on a day that was already edited:
// added to the list later, so they show up without having to add them one by one.
// Someone taken off this specific day stays off; a day already reported is not changed after the fact.
function missingPlanned(state, date, rec) {
  const have = new Set(rec.lessons.map((l) => l.studentId).filter(Boolean));
  const removed = new Set(rec.removed || []);
  return plannedLessons(state, date).filter((p) => {
    if (have.has(p.studentId) || removed.has(p.studentId)) return false;
    const st = studentById(state, p.studentId);
    return !st?.createdOn || st.createdOn <= date;
  });
}

// A student's lesson sits at the time and length set for him in the students list, unless that time
// (or length) was changed by hand for this day (timeSet / lenSet).
function regularSlot(state, l, date) {
  const st = l.studentId && studentById(state, l.studentId);
  return st ? slotOn(st, date) || currentSlot(st, date) : null;
}

export function followSchedule(state, date, l) {
  const slot = regularSlot(state, l, date);
  if (!slot) return l;
  const time = l.timeSet ? l.time : slot.time;
  const len = l.lenSet ? Number(l.len) : Number(slot.len);
  return time === l.time && len === Number(l.len) ? l : { ...l, time, len };
}

export function getDay(state, date) {
  const rec = state.days[date];
  const lessons = rec && rec.lessons
    ? [...rec.lessons, ...missingPlanned(state, date, rec)].map((l) => followSchedule(state, date, l))
    : plannedLessons(state, date);
  return {
    date,
    lessons: lessons.slice().sort(byTime),
    custom: !!(rec && rec.lessons),
    remark: rec?.remark || '',
    holiday: holidayOn(state, date),
  };
}

export function scheduledIds(state, date) {
  return new Set(getDay(state, date).lessons.map((l) => l.studentId).filter(Boolean));
}

// From here on, the day is its own record: changes to it never touch the regular schedule.
export function materialize(state, date) {
  if (!state.days[date]) state.days[date] = {};
  const rec = state.days[date];
  if (!rec.lessons) rec.lessons = clone(plannedLessons(state, date));
  else rec.lessons.push(...clone(missingPlanned(state, date, rec)));
  rec.lessons = rec.lessons.map((l) => followSchedule(state, date, l));
  return rec;
}

// Remember who was taken off this day on purpose, so the regular schedule doesn't put them back.
function markRemoved(state, date, rec, keptLessons) {
  const kept = new Set(keptLessons.map((l) => l.studentId).filter(Boolean));
  const planned = plannedLessons(state, date).map((p) => p.studentId).filter((id) => !kept.has(id));
  const removed = new Set([...(rec.removed || []).filter((id) => !kept.has(id)), ...planned]);
  if (removed.size) rec.removed = [...removed]; else delete rec.removed;
}

export function setDayLessons(state, date, lessons) {
  const rec = materialize(state, date);
  rec.lessons = lessons.map((l) => ({ ...l })).sort(byTime);
  markRemoved(state, date, rec, rec.lessons);
}

export function updateLesson(state, date, id, patch) {
  const rec = materialize(state, date);
  const l = rec.lessons.find((x) => x.id === id);
  if (!l) return null;
  Object.assign(l, patch);
  rec.lessons.sort(byTime);
  return l;
}

export function removeLessons(state, date, ids) {
  const rec = materialize(state, date);
  rec.lessons = rec.lessons.filter((l) => !ids.includes(l.id));
  markRemoved(state, date, rec, rec.lessons);
}

export function addLesson(state, date, lesson) {
  const rec = materialize(state, date);
  const l = { id: uid(), studentId: null, name: '', time: '14:00', len: 30, status: null, summary: '', note: '', tasks: [], ...lesson };
  rec.lessons.push(l);
  rec.lessons.sort(byTime);
  return l;
}

export function nextFreeTime(state, date, lessons) {
  const ls = lessons || getDay(state, date).lessons;
  if (!ls.length) return state.settings.dayStart;
  return fromMin(Math.max(...ls.map((l) => toMin(l.time) + Number(l.len))));
}

// Several students added at once: one after the other from the first free time (or `startTime`),
// each with their usual length, and no status yet.
// Several students added at once. Each goes to his own regular time from the students list; a student
// without a regular time goes after the last lesson. With `startTime` (a spot tapped in the calendar)
// they are placed one after the other from there, as a choice made by hand.
export function newLessonsFor(state, date, studentIds, existing, startTime) {
  const slotOf = (sid) => {
    const st = studentById(state, sid);
    return st && (slotOn(st, date) || currentSlot(st, date));
  };
  const out = new Map();
  // Students with a regular time go there first...
  if (!startTime) {
    for (const sid of studentIds) {
      const slot = slotOf(sid);
      if (slot) out.set(sid, { id: uid(), studentId: sid, name: '', time: slot.time, len: Number(slot.len), status: null, summary: '', note: '', tasks: [] });
    }
  }
  // ...the rest go one after the other, after everything else on the day.
  let t = toMin(startTime || nextFreeTime(state, date, [...(existing || []), ...out.values()]));
  for (const sid of studentIds) {
    if (out.has(sid)) continue;
    const slot = slotOf(sid);
    const len = slot ? Number(slot.len) : Number(studentById(state, sid)?.len) || 30;
    out.set(sid, { id: uid(), studentId: sid, name: '', time: fromMin(t), len, timeSet: true, status: null, summary: '', note: '', tasks: [] });
    t += len;
  }
  return studentIds.map((sid) => out.get(sid));
}

// One student added to a day: his regular time, or after the last lesson if he has none.
export function newLessonFor(state, date, studentId, existing) {
  return newLessonsFor(state, date, [studentId], existing)[0];
}

// Drag-to-reorder: lessons follow each other from the day's first start time, each with its own length.
export function repack(lessons, startTime) {
  let t = toMin(startTime ?? (lessons[0] && lessons[0].time) ?? '14:00');
  return lessons.map((l) => {
    const out = { ...l, time: fromMin(t), timeSet: true };
    t += Number(l.len);
    return out;
  });
}

export function lessonName(state, l) {
  if (l.studentId) {
    const st = studentById(state, l.studentId);
    if (st) return st.name;
  }
  return l.name || '—';
}

export function defaultLen(state, l, date) {
  const st = l.studentId && studentById(state, l.studentId);
  const v = st && (slotOn(st, date) || currentSlot(st, date));
  return v ? Number(v.len) : 30;
}

// ---------- from parsed text to a review of the day ----------

/**
 * Merge what was written with what the schedule already knows.
 * Returns rows for the confirmation screen; nothing is saved here.
 */
export function buildReview(state, parsedDay) {
  const date = parsedDay.date;
  const day = getDay(state, date);
  let rows = day.lessons.map((l) => ({ ...clone(l), mentioned: false, flags: {} }));

  if (parsedDay.plan) {
    // "היום: בנימין 14:00, צביקה 14:45" replaces the whole day.
    rows = parsedDay.items.map((it) => {
      const prev = rows.find((r) => it.studentId && r.studentId === it.studentId);
      const st = it.studentId && studentById(state, it.studentId);
      const slot = st && (slotOn(st, date) || currentSlot(st, date));
      return {
        id: prev ? prev.id : uid(),
        studentId: it.studentId,
        name: it.studentId ? '' : it.name,
        time: it.time || (slot && slot.time) || state.settings.dayStart,
        len: it.len || (slot && Number(slot.len)) || 30,
        ...(it.time ? { timeSet: true } : {}),
        ...(it.len ? { lenSet: true } : {}),
        status: prev ? prev.status : null,
        summary: prev ? prev.summary : '',
        note: prev ? prev.note : '',
        tasks: prev ? prev.tasks : [],
        mentioned: true,
        flags: { isNew: !it.studentId, planned: true },
      };
    });
    return { date, rows: rows.sort(byTime), remark: [day.remark, ...parsedDay.remarks].filter(Boolean).join(' · '), plan: true };
  }

  const payments = [];
  for (const it of parsedDay.items) {
    if (it.paidMonth && it.studentId) payments.push({ studentId: it.studentId, ym: paidMonthKey(date, it.paidMonth) });
    if (it.paymentOnly) continue; // "שילמה על אוקטובר" says nothing about a lesson today
    let row = it.studentId ? rows.find((r) => r.studentId === it.studentId && !r.mentioned) || rows.find((r) => r.studentId === it.studentId) : null;
    if (!row && !it.studentId) row = rows.find((r) => !r.studentId && r.name && norm(r.name) === norm(it.name));
    if (!row) {
      const st = it.studentId && studentById(state, it.studentId);
      const slot = st && (slotOn(st, date) || currentSlot(st, date));
      row = {
        id: uid(),
        studentId: it.studentId,
        name: it.studentId ? '' : it.name,
        time: it.time || (slot && slot.time) || nextFreeTime(state, date, rows),
        len: it.len || (slot && Number(slot.len)) || 30,
        status: null,
        summary: '',
        note: '',
        tasks: [],
        mentioned: false,
        flags: { extra: !!it.studentId, isNew: !it.studentId },
      };
      rows.push(row);
    }
    const prevTime = row.time;
    if (it.time && it.time !== row.time) {
      row.flags.timeChangedFrom = prevTime;
      row.time = it.time;
    }
    if (it.time) row.timeSet = true;
    if (it.len) { row.len = it.len; row.lenSet = true; }
    row.status = it.status === 'absent' ? null : it.status || row.status;
    if (it.status === 'absent') row.flags.askNotified = true;
    if (it.summary) row.summary = row.summary && row.mentioned ? `${row.summary}, ${it.summary}` : it.summary;
    if (it.tasks.length) row.tasks = [...(row.mentioned ? row.tasks : []), ...it.tasks.map((t) => ({ text: t, done: false }))];
    if (it.paid !== undefined && paysPerLesson(state, row)) setPaidFields(row, it.paid);
    if (it.ambiguous) row.flags.ambiguous = it.alternatives;
    if (it.fuzzy) row.flags.fuzzy = it.name;
    row.mentioned = true;
  }

  for (const r of rows) {
    if (!r.mentioned && !r.status) {
      if (parsedDay.everyoneElseCame) r.status = 'came';
      else r.flags.unreported = true;
    }
  }
  return {
    date,
    rows: rows.sort(byTime),
    remark: [day.remark, ...parsedDay.remarks].filter(Boolean).join(' · '),
    plan: false,
    payments,
  };
}

export function needsAttention(row) {
  return !!(row.flags && (row.flags.unreported || row.flags.askNotified || row.flags.isNew)) && !row.status;
}

// Save a confirmed review. Unknown names that the user approved become students.
export function applyReview(state, review) {
  const lessons = review.rows.map((r) => {
    const { mentioned, flags, ...l } = r;
    return { ...l, len: Number(l.len) };
  });
  setDayLessons(state, review.date, lessons);
  if (review.remark != null) state.days[review.date].remark = review.remark;
  for (const p of review.payments || []) markMonthPaid(state, p.studentId, p.ym);
}

// ---------- tasks ----------

export function openTasks(state) {
  const out = [];
  for (const [date, rec] of Object.entries(state.days)) {
    for (const l of rec.lessons || []) {
      (l.tasks || []).forEach((t, i) => {
        if (!t.done) out.push({ date, lessonId: l.id, index: i, text: t.text, studentId: l.studentId, name: lessonName(state, l) });
      });
    }
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : 1));
}

// ---------- history & stats ----------

export function studentHistory(state, studentId) {
  const out = [];
  for (const [date, rec] of Object.entries(state.days)) {
    for (const l of rec.lessons || []) if (l.studentId === studentId) out.push({ date, ...l });
  }
  return out.sort((a, b) => (a.date < b.date ? 1 : -1));
}

// Work without a student (cleaning up, an ensemble, strings and setups…): an "activity".
// It is reported the moment it is written down, so it carries this fixed status and counts as work hours.
export const ACTIVITY_STATUS = { id: 'activity', name: 'פעילות', bg: '#E9E3F5', fg: '#4B3B7A' };
export const ACTIVITY_IDEAS = ['ניקיון החדר', 'הנחיית הרכב', 'חזרות לאירוע', 'החלפת מיתרים', 'סטאפ לגיטרות', 'סידור ציוד'];

export function newActivity({ name, time, len = 30, frame = 'yeshiva', note = '' }) {
  return { id: uid(), activity: true, studentId: null, name: String(name || '').trim(), time, len: Number(len), timeSet: true, frame, status: 'activity', summary: '', note, tasks: [] };
}

export function lessonFrame(state, l) {
  if (l.activity) return l.frame || 'yeshiva';
  const st = l.studentId && studentById(state, l.studentId);
  return st ? st.frame || 'yeshiva' : null;
}

// ---------- make-up lessons (a trip / constraint announced in advance) ----------
// The make-up is a real lesson on another day, linked both ways (orig.makeup → {date, lessonId},
// makeupLesson.makeupFor → {date, lessonId}). It counts as an ordinary lesson on its own day; once it is
// reported as "came", the original counts as made up. "Already made up" can also be marked by hand.

const findLesson = (state, date, id) => (state.days[date]?.lessons || []).find((x) => x.id === id) || null;

// The make-up lesson of a cancelled one: by its link, or (if an editor dropped the link) by the back-link.
function findMakeup(state, date, l) {
  if (l.makeup) {
    const m = findLesson(state, l.makeup.date, l.makeup.lessonId);
    if (m) return { date: l.makeup.date, m };
  }
  for (const [d, rec] of Object.entries(state.days)) {
    const m = (rec.lessons || []).find((x) => x.makeupFor && x.makeupFor.date === date && x.makeupFor.lessonId === l.id);
    if (m) return { date: d, m };
  }
  return null;
}

export function makeupInfo(state, date, l) {
  if (!l || l.status !== 'tripNotice') return null;
  if (l.makeupWaived) return { state: 'waived' }; // decided: no make-up for this one
  if (l.makeupDone) return { state: 'done', manual: true };
  {
    const found = findMakeup(state, date, l);
    if (found) {
      const m = found.m;
      const when = { date: found.date, time: m.time, len: m.len };
      if (countsAsCame(state, m.status)) return { state: 'done', when };
      return { state: 'scheduled', when, missed: !!m.status };
    }
  }
  return { state: 'open' };
}

// Lessons waiting to be made up (not done yet), oldest first.
export function openMakeups(state) {
  const out = [];
  for (const [date, rec] of Object.entries(state.days)) {
    for (const l of rec.lessons || []) {
      const info = makeupInfo(state, date, l);
      if (info && (info.state === 'open' || info.state === 'scheduled')) out.push({ date, l, info });
    }
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : byTime(a.l, b.l)));
}

function dropMakeupLesson(state, date, orig) {
  const found = findMakeup(state, date, orig);
  if (found) {
    const rec = state.days[found.date];
    rec.lessons = rec.lessons.filter((x) => x !== found.m);
  }
  delete orig.makeup;
}

export function scheduleMakeup(state, date, lessonId, { date: newDate, time, len }) {
  const orig = updateLesson(state, date, lessonId, {});
  if (!orig) return null;
  dropMakeupLesson(state, date, orig);
  const m = addLesson(state, newDate, {
    studentId: orig.studentId, name: orig.studentId ? '' : orig.name, time, len: Number(len) || Number(orig.len) || 30,
    timeSet: true, lenSet: true, makeupFor: { date, lessonId },
  });
  orig.makeup = { date: newDate, lessonId: m.id };
  delete orig.makeupDone;
  return m;
}

export function cancelMakeup(state, date, lessonId) {
  const orig = updateLesson(state, date, lessonId, {});
  if (orig) dropMakeupLesson(state, date, orig);
  return orig;
}

// "No make-up for this one": off the list for good (a make-up date already set comes off too).
export function setMakeupWaived(state, date, lessonId, waived) {
  const orig = updateLesson(state, date, lessonId, {});
  if (!orig) return null;
  if (waived) { dropMakeupLesson(state, date, orig); orig.makeupWaived = true; delete orig.makeupDone; } else delete orig.makeupWaived;
  return orig;
}

export function setMakeupDone(state, date, lessonId, done) {
  const orig = updateLesson(state, date, lessonId, {});
  if (!orig) return null;
  if (done) orig.makeupDone = true; else delete orig.makeupDone;
  return orig;
}

// ---------- payments (private lessons) ----------
// A frame can be "paid per lesson" (private students). The yeshiva pays a monthly salary, so its lessons
// never ask about payment. A lesson is owed when it happened and isn't marked paid; a lesson the student
// missed is not owed, but can still be marked paid (paid in advance, or a no-show the teacher charges for).

export function perLessonFrame(state, frameId) {
  const f = (state.frames || []).find((x) => x.id === frameId);
  return !!(f && f.perLesson);
}

export function paysPerLesson(state, l) {
  if (!l || l.activity || !l.studentId) return false;
  return perLessonFrame(state, lessonFrame(state, l));
}

export function owes(state, l) {
  return paysPerLesson(state, l) && countsAsCame(state, l.status) && !l.paid && !l.noCharge;
}

// A private lesson's payment: 'paid', 'unpaid', or 'nocharge' (justified, no money asked for it).
export const payState = (l) => (l.paid ? 'paid' : l.noCharge ? 'nocharge' : 'unpaid');
export function setPayState(l, st, today = todayISO()) {
  setPaidFields(l, st === 'paid', today);
  l.noCharge = st === 'nocharge';
  return l;
}
// The chip on a lesson card: not paid → paid → no charge → not paid.
export const nextPayState = (l) => ({ unpaid: 'paid', paid: 'nocharge', nocharge: 'unpaid' })[payState(l)];

export function setPaidFields(l, paid, today = todayISO()) {
  // "false" rather than removing the field, so editors that copy fields over (Object.assign) carry it.
  if (paid) { l.paid = true; l.paidOn = l.paidOn || today; } else { l.paid = false; l.paidOn = null; }
  if (l.noCharge) l.noCharge = false;
  return l;
}

export function setPaid(state, date, id, paid, today = todayISO()) {
  const l = updateLesson(state, date, id, {});
  if (l) setPaidFields(l, paid, today);
  return l;
}

// Lessons not paid yet, per student: oldest first; the amount when the student has a price per lesson.
export function unpaidByStudent(state, today = todayISO()) {
  const by = new Map();
  for (const [date, rec] of Object.entries(state.days)) {
    if (date > today) continue;
    for (const l of rec.lessons || []) {
      if (!owes(state, l)) continue;
      if (!by.has(l.studentId)) by.set(l.studentId, []);
      by.get(l.studentId).push({ date, ...l });
    }
  }
  const out = [];
  for (const [studentId, lessons] of by) {
    const st = studentById(state, studentId);
    if (!st) continue;
    lessons.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : byTime(a, b)));
    const price = Number(st.price) || 0;
    out.push({ student: st, lessons, count: lessons.length, amount: price ? price * lessons.length : null, oldest: lessons[0].date });
  }
  return out.sort((a, b) => (a.oldest < b.oldest ? -1 : a.oldest > b.oldest ? 1 : a.student.name.localeCompare(b.student.name, 'he')));
}

// The month meant by "שילם על <month>", written on `date`: the latest such month, or next month
// (paid in advance).
export function paidMonthKey(date, month) {
  let y = Number(date.slice(0, 4));
  const cur = Number(date.slice(5, 7));
  if (cur === 12 && month === 1) y += 1;
  else if (month > cur + 1) y -= 1;
  return `${y}-${String(month).padStart(2, '0')}`;
}

// Lessons of a student in a month ("2026-10") that happened and are not paid yet.
export function owedInMonth(state, studentId, ym) {
  const out = [];
  for (const [date, rec] of Object.entries(state.days)) {
    if (!date.startsWith(ym)) continue;
    for (const l of rec.lessons || []) if (l.studentId === studentId && owes(state, l)) out.push({ date, l });
  }
  return out;
}

export function markMonthPaid(state, studentId, ym, today = todayISO()) {
  const owed = owedInMonth(state, studentId, ym);
  for (const { l } of owed) setPaidFields(l, true, today);
  return owed.length;
}

// Paid / not paid in a range, for the month summary of a per-lesson frame.
export function paymentSummary(state, frameId, from, to, today = todayISO()) {
  const r = { paid: 0, unpaid: 0, noCharge: 0, amountPaid: 0, amountUnpaid: 0, priced: true };
  for (const [date, rec] of Object.entries(state.days)) {
    if (date < from || date > to || date > today) continue;
    for (const l of rec.lessons || []) {
      if (!paysPerLesson(state, l) || lessonFrame(state, l) !== frameId) continue;
      if (!countsAsCame(state, l.status) && !l.paid) continue;
      if (l.noCharge && !l.paid) { r.noCharge++; continue; }
      const price = Number(studentById(state, l.studentId)?.price) || 0;
      if (!price) r.priced = false;
      if (l.paid) { r.paid++; r.amountPaid += price; } else { r.unpaid++; r.amountUnpaid += price; }
    }
  }
  return r;
}

export function statusById(state, id) {
  if (id === 'activity') return ACTIVITY_STATUS;
  return state.statuses.find((s) => s.id === id);
}

export function countsAsCame(state, statusId) {
  if (!statusId) return false;
  if (statusId === 'came') return true;
  const s = statusById(state, statusId);
  return !!(s && s.counts);
}

// Work days of the school year (plus any other day that has lessons).
export function yearDates(state, from, to) {
  const start = from || state.settings.yearStart;
  const end = to || state.settings.yearEnd;
  const wds = new Set(state.settings.workDays.map(Number));
  const out = new Set();
  for (let d = start; d <= end; d = addDays(d, 1)) if (wds.has(weekday(d))) out.add(d);
  for (const [d, rec] of Object.entries(state.days)) if (d >= start && d <= end && (rec.lessons?.length || rec.remark)) out.add(d);
  return [...out].sort();
}

export function hoursSummary(state, from, to) {
  const per = new Map();
  let total = 0;
  for (const d of yearDates(state, from, to)) {
    for (const l of getDay(state, d).lessons) {
      if (!countsAsCame(state, l.status) || (l.noCharge && !l.paid)) continue;
      total += Number(l.len);
      const k = l.studentId || 'name:' + (l.name || '');
      const cur = per.get(k) || { name: lessonName(state, l), minutes: 0, lessons: 0 };
      cur.minutes += Number(l.len);
      cur.lessons += 1;
      per.set(k, cur);
    }
  }
  return { totalMinutes: total, perStudent: [...per.values()].sort((a, b) => b.minutes - a.minutes) };
}

// ---------- gigs (an optional tab, turned on in settings) ----------
// A gig goes offer → quote sent → agreed → done (or "didn't happen"). The money side is tracked apart:
// an invoice / payment request (when needed), the payment, and a receipt (when needed).

export const GIG_STAGES = [
  { id: 'offer', name: 'הצעה' },
  { id: 'quoted', name: 'נשלחה הצעת מחיר' },
  { id: 'booked', name: 'סוכם' },
  { id: 'done', name: 'בוצע' },
  { id: 'lost', name: 'לא יצא' },
];
// invoice / receipt: 'no' = not needed, 'need' = needed and not issued yet, 'sent' = issued.

export function newGig(fields = {}) {
  const now = Date.now();
  return {
    id: uid(), title: '', date: '', time: '', place: '', contact: '', phone: '', fee: null,
    stage: 'offer', invoice: 'no', paid: false, paidOn: null, receipt: 'no', tasks: [], notes: '',
    createdAt: now, updatedAt: now, ...fields,
  };
}

export function addGig(state, fields) {
  state.gigs = state.gigs || [];
  const g = newGig(fields);
  state.gigs.push(g);
  return g;
}

export function updateGig(state, id, patch) {
  const g = (state.gigs || []).find((x) => x.id === id);
  if (g) Object.assign(g, patch, { updatedAt: Date.now() });
  return g;
}

export function deleteGig(state, id) {
  state.gigs = (state.gigs || []).filter((x) => x.id !== id);
}

// Done, but the money isn't closed yet: not paid, or an invoice / receipt still to issue.
export function gigMoneyOpen(g) {
  return g.stage === 'done' && (!g.paid || g.invoice === 'need' || g.receipt === 'need');
}

// What is left to do about the money, in words.
export function gigMoneyTodo(g) {
  const out = [];
  if (g.invoice === 'need') out.push('להוציא חשבון עסקה');
  if (!g.paid) out.push('לקבל תשלום');
  if (g.receipt === 'need') out.push('להוציא קבלה');
  return out;
}

const byGigDate = (a, b) => (a.date || '9999') < (b.date || '9999') ? -1 : (a.date || '9999') > (b.date || '9999') ? 1 : (a.time || '') < (b.time || '') ? -1 : 1;

// The gigs tab, in the order things need attention.
export function gigGroups(state, today = todayISO()) {
  const gigs = state.gigs || [];
  const booked = gigs.filter((g) => g.stage === 'booked');
  return {
    past: booked.filter((g) => g.date && g.date < today).sort(byGigDate), // happened? mark done
    upcoming: booked.filter((g) => !g.date || g.date >= today).sort(byGigDate),
    offers: gigs.filter((g) => g.stage === 'offer' || g.stage === 'quoted').sort(byGigDate),
    money: gigs.filter((g) => gigMoneyOpen(g)).sort(byGigDate),
    closed: gigs.filter((g) => g.stage === 'done' && !gigMoneyOpen(g)).sort((a, b) => -byGigDate(a, b)),
    lost: gigs.filter((g) => g.stage === 'lost').sort((a, b) => -byGigDate(a, b)),
  };
}

export const gigOpenTasks = (g) => (g.tasks || []).filter((t) => !t.done && t.text.trim()).length;
