// The high school's own calendar ("התיכון הסביבתי"), apart from the yeshiva's holidays: one calendar per
// grade, plus the school's vacations and general events. Pure functions, no screen here.
//
// Every event gets one of four kinds, for a private lesson in the afternoon or evening:
//   vac    the school's vacation: no lesson, it comes off by itself
//   away   the grade is away (trip, workshop, seminar): the lesson stays, with a warning
//   maybe  worth asking (only some students go, or it runs into the afternoon)
//   info   an exam, a talk in the morning…: the lesson isn't affected
// The kind is read from the title, and can be corrected by hand (state.schoolMarks[key]).

import { SCHOOL_SNAPSHOT } from './schooldata.js';

export const SCHOOL = { id: 'sviva', name: 'התיכון הסביבתי', url: 'https://sites.google.com/boker.org.il/calendar/%D7%91%D7%99%D7%AA' };
export const GRADES = ['ט', 'י', 'יא', 'יב'];
export const gradeName = (g) => (g.length === 1 ? `${g}׳` : `${g[0]}״${g[1]}`);

// "ט", "ט'", "י׳2", "י\"א", "כיתה יא 1" → ט / י / יא / יב, or '' when it isn't one of them.
export function normGrade(raw) {
  const t = String(raw || '').replace(/כיתה|שכבה/g, '').replace(/[^א-ת]/g, '');
  return GRADES.includes(t) ? t : '';
}

let data = { at: SCHOOL_SNAPSHOT.at, cals: { ...SCHOOL_SNAPSHOT.cals } };
let version = 0;
export const schoolUpdatedAt = () => data.at;

const goodRow = (x) => x && /^\d{4}-\d\d-\d\d$/.test(x.s) && /^\d{4}-\d\d-\d\d$/.test(x.e) && typeof x.t === 'string' && x.t;

// A newer copy from the net. A calendar that didn't arrive (or came back empty) keeps what we have.
// Returns true when something is different now.
export function setSchoolData(next) {
  if (!next || !next.cals || typeof next.at !== 'string' || next.at < data.at) return false;
  const cals = { ...data.cals };
  for (const k of Object.keys(SCHOOL_SNAPSHOT.cals)) {
    const rows = Array.isArray(next.cals[k]) ? next.cals[k].filter(goodRow) : [];
    if (rows.length) cals[k] = rows;
  }
  const changed = JSON.stringify(cals) !== JSON.stringify(data.cals);
  data = { at: next.at, cals };
  version++;
  return changed;
}

// Which grades a general event is about: "י-יב", "ט-י", "שכבה י", "יא ויב"; none written = everyone.
function gradesIn(title) {
  const t = title.replace(/['׳"״]/g, '');
  const G = '(יא|יב|ט|י)';
  const range = t.match(new RegExp(`(?:^|[\\s,])${G}\\s*-\\s*${G}(?=$|[\\s,:])`));
  if (range) {
    const [a, b] = [GRADES.indexOf(range[1]), GRADES.indexOf(range[2])];
    if (a < b) return GRADES.slice(a, b + 1);
  }
  const named = [...t.matchAll(new RegExp(`(?:שכבה|שכבת|כיתה|כיתת|,)\\s*ו?${G}(?=$|[\\s,\\d])`, 'g'))].map((m) => m[1]);
  return named.length ? [...new Set(named)] : GRADES;
}

// The latest school hour written in the title ("7-12", "1-2"), 0 when there is none.
function lastHour(title) {
  let max = 0;
  for (const m of title.matchAll(/(?:^|[\s,(])(\d{1,2})\s*-\s*(\d{1,2})(?=$|[\s,).])/g)) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (a < b && b <= 14) max = Math.max(max, b);
  }
  return max;
}
const lateClock = (title) => [...title.matchAll(/(\d{1,2}):\d\d/g)].some((m) => Number(m[1]) >= 14);

const PART = /גאולוגיה|ביולוגיה|תיאטרון|תאטרון|מדמ"ח|מתמטיקה|יחל|הגבר|מגמ|חיל אוי?ר/; // only some students
const AWAY = /טיול|נודד|סדנת |סמינר|מסע ל|קמפוס|חפירות|חלוץ|סיור/;

export function kindOf(ev, src) {
  const t = ev.t;
  if (src === 'vac') return 'vac';
  const many = ev.e > ev.s;
  if (/^הכנ/.test(t)) return lastHour(t) >= 9 ? 'maybe' : many && src === 'all' ? 'maybe' : 'info';
  if (AWAY.test(t) && !lateClock(t) && !(lastHour(t) && !many)) {
    if (src === 'all' && !/טיול שכב/.test(t)) return 'maybe';
    if (/\?/.test(t) || PART.test(t)) return 'maybe';
    if (many || /טיול|נודד/.test(t)) return 'away';
    return 'maybe';
  }
  if (/בגרות|למידה מרחוק|יציאה הביתה|סיום לימודים|אחה"צ/.test(t)) return 'maybe';
  if (lastHour(t) >= 9 || lateClock(t) || (ev.st && ev.st >= '14:00')) return 'maybe';
  if (many && !/^שבת |משוטטים/.test(t)) return 'maybe';
  return 'info';
}

export const eventKey = (src, ev) => `${src}|${ev.s}|${ev.t}`;
const RANK = { vac: 3, away: 2, maybe: 1, info: 0 };

const cache = new Map();
// All the events of a grade this year, by date: { s, e, t, st?, src, key, kind, auto }.
export function gradeEvents(grade, marks) {
  const hit = cache.get(grade);
  if (hit && hit.version === version && hit.marks === marks) return hit.list;
  const list = [];
  for (const src of ['vac', 'all', 'open', grade]) {
    for (const ev of data.cals[src] || []) {
      if ((src === 'all' || src === 'open') && grade && !gradesIn(ev.t).includes(grade)) continue;
      const key = eventKey(src, ev);
      const auto = kindOf(ev, src);
      list.push({ ...ev, src, key, auto, kind: (marks && marks[key]) || auto });
    }
  }
  list.sort((a, b) => (a.s < b.s ? -1 : a.s > b.s ? 1 : RANK[b.kind] - RANK[a.kind]));
  cache.set(grade, { version, marks, list });
  return list;
}

// What matters most to a grade on a date (vacation, then away, then maybe), or null.
export function schoolEventOn(grade, date, marks) {
  let best = null;
  for (const ev of gradeEvents(grade, marks)) {
    if (ev.s > date) break;
    if (ev.e >= date && RANK[ev.kind] > (best ? RANK[best.kind] : 0)) best = ev;
  }
  return best;
}

// "חופשת חנוכה- יציאה ב8:30…" → "חופשת חנוכה"
export const shortTitle = (ev) => (ev.src === 'vac' ? ev.t.split(/\s*[-(]/)[0].trim() || ev.t : ev.t);

export function schoolVacation(grade, date, marks) {
  const ev = schoolEventOn(grade, date, marks);
  return ev && ev.kind === 'vac' ? shortTitle(ev) : '';
}
