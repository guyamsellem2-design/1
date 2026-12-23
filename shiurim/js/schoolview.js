// The high school's calendar on the screen: its own page (per grade), a box on the home page with the
// lessons it touches in the coming weeks, and the small tags next to a lesson.

import { escapeHtml as e, todayISO, addDays, fmtDate, fmtDay, relDay, weekday, DAY_NAMES } from './util.js';
import * as M from './model.js';
import * as S from './school.js';
import { el, openSheet, toast } from './ui.js';
import { calendarViews } from './calendar.js';
import { fetchSchoolCalendar } from './sync.js';
import { getPref, setPref } from './store.js';

const ICON = { vac: '🌴', away: '🚌', maybe: '❔', info: '' };
const KIND = { vac: 'חופשה', away: 'לא נמצאים', maybe: 'כדאי לבדוק', info: 'יש שיעור כרגיל' };

export const schoolIcon = (ev) => (ev ? ICON[ev.kind] : '');

export function schoolTag(ev, { long = false } = {}) {
  if (!ev) return '';
  const range = long && ev.e > ev.s ? ` (${fmtDate(ev.s)}–${fmtDate(ev.e)})` : '';
  return ` <span class="sch-tag sch-${ev.kind}${long ? ' long' : ''}">${ICON[ev.kind]} ${long && ev.kind === 'maybe' ? 'כדאי לבדוק: ' : ''}${e(S.shortTitle(ev))}${range}</span>`;
}

const MONTHS = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];

// Fills a list with a heading before each month: "ינואר 2027".
function byMonth(ul, items, dateOf, rowOf) {
  let last = '';
  for (const x of items) {
    const ym = dateOf(x).slice(0, 7);
    if (ym !== last) {
      ul.appendChild(el(`<li class="day-sep sch-month"><span class="grow">${MONTHS[Number(ym.slice(5)) - 1]} <span class="hint">${ym.slice(0, 4)}</span></span></li>`));
      last = ym;
    }
    ul.appendChild(rowOf(x));
  }
}

const names = (people) => people.map((p) => p.st.name).join(', ');
const yearEnd = (s) => s.settings.yearEnd;

// "Announced in advance" for the lessons of this entry; the make-up question opens right after the save.
function markAway(app, x, after) {
  const n = M.markSchoolAway(app.state, x.date, x.people.map((p) => p.st.id));
  if (!n) return;
  app.save();
  toast(n === 1 ? 'סומן: הודיעו מראש ✓' : `${n} שיעורים סומנו: הודיעו מראש ✓`);
  after();
}

function clashRow(app, x, after, { who = true } = {}) {
  const s = app.state;
  const today = todayISO();
  const open = x.people.filter((p) => !p.lesson?.status);
  const canMark = x.ev.kind === 'away' && open.length && x.date <= addDays(today, 60);
  const closed = !open.length ? ' ✓ כבר דווח' : '';
  const li = el(`<li class="sch-row tap ${x.date < today ? 'sch-past' : ''}">
    <span class="d">${e(fmtDate(x.date))}<small>${e(relDay(x.date, today) || DAY_NAMES[weekday(x.date)])}</small>${(x.more || []).map((d) => `<div>${e(fmtDate(d))}</div>`).join('')}</span>
    <span class="grow">${schoolTag(x.ev)}${x.ev.e > x.ev.s ? ` <span class="hint">${e(fmtDate(x.ev.s))}–${e(fmtDate(x.ev.e))}</span>` : ''}
      ${who ? `<br>${e(names(x.people))}` : ''}${closed ? `<span class="hint">${closed}</span>` : ''}</span>
    ${canMark ? '<button type="button" class="btn small" data-away>הודיעו מראש</button>' : ''}</li>`);
  li.addEventListener('click', (ev) => {
    if (ev.target.closest('[data-away]')) markAway(app, x, after);
    else openEvent(app, x.ev, after);
  });
  void s;
  return li;
}

// One event: what it is, and "how does it affect my lessons" when the guess is wrong.
function openEvent(app, ev, after) {
  const s = app.state;
  const options = ev.src === 'vac' ? ['vac', 'maybe', 'info'] : ['away', 'maybe', 'info'];
  const when = ev.e > ev.s ? `${fmtDay(ev.s)} עד ${fmtDay(ev.e)}` : `${fmtDay(ev.s)}${ev.st ? ` ב-${ev.st}` : ''}`;
  const body = el(`<div>
    <p style="margin:-4px 0 12px" class="muted">${e(when)} · ${ev.src === 'vac' ? 'חופשות התיכון' : ev.src === 'all' || ev.src === 'open' ? 'אירוע כללי של התיכון' : `לוח שכבה ${e(S.gradeName(ev.src))}`}</p>
    <div class="field"><span>מה זה אומר על השיעור שלי</span><div class="seg">${options.map((k) => `<button type="button" data-k="${k}" aria-pressed="${ev.kind === k}">${ICON[k]} ${KIND[k]}</button>`).join('')}</div></div>
    <p class="hint" style="margin:0">"חופשה" מורידה את השיעור לבד. "לא נמצאים" משאיר אותו עם התראה, כדי שתסמן "הודיעו מראש" ותקבע השלמה.</p>
  </div>`);
  const sheet = openSheet({ title: ev.t, body, actions: [{ label: 'סגור', cls: 'ghost' }] });
  body.addEventListener('click', (x) => {
    const k = x.target.closest('[data-k]')?.dataset.k;
    if (!k) return;
    const marks = { ...(s.schoolMarks || {}) };
    if (k === ev.auto) delete marks[ev.key]; else marks[ev.key] = k;
    s.schoolMarks = marks;
    app.save();
    sheet.close();
    toast('עודכן ✓');
    after();
  });
}

// Home page: the next three weeks. Nothing to show = no box.
export function schoolHomeBox(app, render) {
  const today = todayISO();
  const list = M.schoolClashes(app.state, today, addDays(today, 21)).filter((x) => x.ev.kind === 'vac' || x.people.some((p) => !p.lesson?.status));
  if (!list.length) return null;
  const box = el(`<div><div class="section-title"><span class="grow">🌿 ${e(S.SCHOOL.name)}</span><button class="btn small ghost" data-all>לכל הלוח ←</button></div><ul class="list card"></ul></div>`);
  for (const x of list) box.querySelector('ul').appendChild(clashRow(app, x, render));
  box.querySelector('[data-all]').addEventListener('click', () => app.go('school'));
  return box;
}

export function renderSchool(app, root) {
  const s = app.state;
  const today = todayISO();
  const rerender = () => app.render();
  const students = M.schoolStudents(s);
  const wrap = el(`<div><div data-views></div>
    <p class="hint" style="margin:0 4px 10px">רק היומן של ${e(S.SCHOOL.name)}, לפי שכבה, בלי הלוח של הישיבה. לחיצה על שורה פותחת אותה, ואפשר לתקן מה היא אומרת על השיעור.</p>
    <div data-grades></div>
    <p class="hint" style="margin:18px 4px 0">היומן נלקח מאתר התיכון, עדכון אחרון: ${e(fmtDate(S.schoolUpdatedAt().slice(0, 10)))}.
      <button type="button" class="btn small ghost" data-refresh>רענון</button>
      <a class="btn small ghost" href="${e(S.SCHOOL.url)}" target="_blank" rel="noopener">לאתר היומן ↗</a></p></div>`);
  root.appendChild(wrap);
  wrap.querySelector('[data-views]').replaceWith(calendarViews(app, 'school'));
  const box = wrap.querySelector('[data-grades]');
  if (!students.length) box.appendChild(el('<p class="muted">אף תלמיד עוד לא משויך לתיכון הסביבתי. בוחרים את זה בכרטיס התלמיד, ב"לפי איזה לוח חופשות".</p>'));

  const clashes = M.schoolClashes(s, today, yearEnd(s));
  const inGrade = (g) => students.filter((st) => S.normGrade(st.grade) === g).sort((a, b) => ((M.currentSlot(a)?.time || '') < (M.currentSlot(b)?.time || '') ? -1 : 1));
  const grades = S.GRADES.filter((g) => inGrade(g).length);
  // One grade at a time, the last one looked at first.
  const saved = getPref('schoolGrade', '');
  const current = grades.includes(saved) ? saved : grades[0];
  if (grades.length > 1) {
    const seg = el(`<div class="seg" data-gradeseg style="margin-bottom:4px">${grades.map((g) => `<button type="button" data-g="${g}" aria-pressed="${g === current}">כיתה ${e(S.gradeName(g))}</button>`).join('')}</div>`);
    seg.addEventListener('click', (ev) => { const g = ev.target.closest('[data-g]')?.dataset.g; if (g) { setPref('schoolGrade', g); rerender(); } });
    box.appendChild(seg);
  }
  for (const g of grades.filter((x) => x === current)) {
    const mine = inGrade(g);
    const ids = new Set(mine.map((st) => st.id));
    const rows = [];
    for (const c of clashes) {
      const x = { ...c, people: c.people.filter((p) => ids.has(p.st.id)) };
      if (!x.people.length) continue;
      const same = x.ev.kind === 'vac' && rows.find((r) => r.ev.key === x.ev.key && r.date.slice(0, 7) === x.date.slice(0, 7)); // a long vacation: one row a month, all its dates
      if (same) same.more = [...(same.more || []), x.date]; else rows.push(x);
    }
    const sec = el(`<section data-grade="${g}"><div class="section-title"><span class="grow">כיתה ${e(S.gradeName(g))} · ${e(mine.map((st) => st.name).join(', '))}</span></div>
      <div class="sch-next">${nextLine(s, mine, today)}</div>
      <ul class="list card"></ul>
      <details class="gig-more"><summary>כל הלוח של שכבה ${e(S.gradeName(g))}</summary><ul class="list card" data-all></ul></details></section>`);
    const ul = sec.querySelector('ul');
    if (!rows.length) ul.appendChild(el('<li class="muted">אין ביומן שום דבר שנופל על יום שיעור עד סוף השנה.</li>'));
    byMonth(ul, rows, (x) => x.date, (x) => clashRow(app, x, rerender, { who: x.people.length !== mine.length }));
    sec.querySelector('details').addEventListener('toggle', (ev) => {
      const all = sec.querySelector('[data-all]');
      if (!ev.target.open || all.childElementCount) return;
      byMonth(all, S.gradeEvents(g, s.schoolMarks).filter((x) => x.e >= today), (x) => (x.s < today ? today : x.s), (evn) => {
        const li = el(`<li class="sch-row tap"><span class="d">${e(fmtDate(evn.s))}<small>${evn.e > evn.s ? `עד ${e(fmtDate(evn.e))}` : e(DAY_NAMES[weekday(evn.s)])}</small></span><span class="grow">${ICON[evn.kind]} ${e(evn.t)}</span></li>`);
        li.addEventListener('click', () => openEvent(app, evn, rerender));
        return li;
      });
    });
    box.appendChild(sec);
  }
  const lost = students.filter((st) => !S.normGrade(st.grade));
  if (lost.length) box.appendChild(el(`<div class="banner" style="margin-top:12px">חסרה כיתה (ט עד יב) בכרטיס של ${e(lost.map((st) => st.name).join(', '))}, ולכן רואים להם רק חופשות.</div>`));

  wrap.querySelector('[data-refresh]').addEventListener('click', async (ev) => {
    ev.currentTarget.disabled = true;
    const r = await refreshSchool({ force: true });
    toast(r === null ? 'אין כרגע חיבור ליומן של התיכון. מוצג העותק האחרון.' : r ? 'הלוח עודכן ✓' : 'הלוח כבר מעודכן ✓');
    app.render();
  });
}

// "The next lesson: Wednesday 30/12, as usual" (or what stands in the way).
function nextLine(s, students, today) {
  for (let d = today, i = 0; i < 120; i++, d = addDays(d, 1)) {
    const st = students.find((x) => { const v = M.slotOn(x, d); return v && Number(v.day) === weekday(d); });
    if (!st) continue;
    const ev = M.schoolNote(s, d, st.id);
    return `השיעור הקרוב: <b>${e(relDay(d, today) || fmtDay(d))}${relDay(d, today) ? ` (${e(fmtDate(d))})` : ''}</b> ${ev ? schoolTag(ev) : '· כרגיל ✓'}`;
  }
  return 'אין יום קבוע לתלמידים בשכבה הזו.';
}

// ---------- keeping it up to date ----------

const KEY = 'shiurim.school';
const EVERY = 12 * 3600 * 1000;
let lastTry = 0;

// true = something changed, false = already up to date, null = couldn't reach it.
async function refreshSchool({ force = false } = {}) {
  if (!force && (Date.now() - lastTry < 10 * 60 * 1000 || Date.now() - Date.parse(S.schoolUpdatedAt()) < EVERY)) return false;
  lastTry = Date.now();
  try {
    const next = await fetchSchoolCalendar();
    if (!Object.keys(next?.cals || {}).length) return null;
    const changed = S.setSchoolData(next);
    try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* no room: the built-in copy stays */ }
    return changed;
  } catch { return null; }
}

export function initSchool(app) {
  try { if (S.setSchoolData(JSON.parse(localStorage.getItem(KEY) || 'null'))) app.render(); } catch { /* damaged copy */ }
  const check = async () => {
    if (!M.schoolStudents(app.state).length) return;
    const typing = document.activeElement?.matches?.('input, textarea');
    if (await refreshSchool() && !typing && !document.querySelector('.scrim')) app.render();
  };
  check();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
}
