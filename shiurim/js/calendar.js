// Calendar: week (lessons as blocks by time and length) and month (a quick look).
// Dragging a block changes its time for that day only.

import { escapeHtml as e, toMin, fromMin, todayISO, addDays, weekday, fmtDate, fromISO, toISO, DAY_NAMES } from './util.js';
import * as M from './model.js';
import { el, editLesson, editActivity, toast, pickStudent } from './ui.js';
import { reportDay } from './report.js';
import { getPref, setPref } from './store.js';
import { schoolIcon } from './schoolview.js';

const PPM = 1.15; // pixels per minute
const MONTHS = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];

// The calendar tab has three views: week, month and the table (the yeshiva's sheet), and a separate page
// for the high school's own calendar when some students belong to it. The last one used
// is remembered, so the tab opens where you left it.
export function calendarViews(app, current, { date } = {}) {
  const box = el(`<div class="seg cal-views" style="justify-content:center;margin-bottom:10px">
    <button data-mode="week" aria-pressed="${current === 'week'}">שבוע</button>
    <button data-mode="month" aria-pressed="${current === 'month'}">חודש</button>
    <button data-mode="table" aria-pressed="${current === 'table'}">▦ טבלה</button>
    ${current === 'school' || M.schoolStudents(app.state).length ? `<button data-mode="school" aria-pressed="${current === 'school'}">🌿 סביבתי</button>` : ''}
  </div>`);
  box.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => {
    const m = b.dataset.mode;
    if (m === current) return;
    setPref('calMode', m);
    if (m === 'table' || m === 'school') app.go(m);
    else app.go('calendar', { mode: m, ...(date ? { date } : {}) });
  }));
  return box;
}

export function renderCalendar(app, root) {
  const s = app.state;
  const saved = getPref('calMode', 'week');
  const mode = app.params.mode || (saved === 'table' || saved === 'school' ? 'week' : saved);
  const anchor = app.params.date || todayISO();
  const head = el(`<div>
    <div data-views></div>
    <div class="cal-head">
      <button class="icon-btn" data-step="-1" aria-label="הקודם">›</button>
      <div class="title"></div>
      <button class="btn small ghost" data-today>היום</button>
      <button class="icon-btn" data-step="1" aria-label="הבא">‹</button>
    </div>
    <div data-body></div>
  </div>`);
  root.appendChild(head);
  head.querySelector('[data-views]').replaceWith(calendarViews(app, mode, { date: anchor }));
  head.querySelector('[data-today]').addEventListener('click', () => app.go('calendar', { mode, date: todayISO() }));
  head.querySelectorAll('[data-step]').forEach((b) => b.addEventListener('click', () => {
    const dir = Number(b.dataset.step);
    let d;
    if (mode === 'week') d = addDays(anchor, 7 * dir);
    else { const x = fromISO(anchor); d = toISO(new Date(x.getFullYear(), x.getMonth() + dir, 1)); }
    app.go('calendar', { mode, date: d });
  }));
  const bodyEl = head.querySelector('[data-body]');
  if (mode === 'month') renderMonth(app, bodyEl, anchor, head.querySelector('.title'));
  else renderWeek(app, bodyEl, anchor, head.querySelector('.title'));
}

function renderWeek(app, root, anchor, titleEl) {
  const s = app.state;
  const sunday = addDays(anchor, -weekday(anchor));
  const wds = s.settings.workDays.map(Number).sort();
  const dates = [0, 1, 2, 3, 4, 5, 6].map((i) => addDays(sunday, i)).filter((d) => wds.includes(weekday(d)) || s.days[d]?.lessons?.length);
  titleEl.textContent = `${fmtDate(dates[0] || sunday)} – ${fmtDate(dates[dates.length - 1] || addDays(sunday, 6))}`;
  let start = toMin(s.settings.dayStart);
  let end = toMin(s.settings.dayEnd);
  for (const d of dates) for (const l of M.getDay(s, d).lessons) { start = Math.min(start, toMin(l.time)); end = Math.max(end, toMin(l.time) + Number(l.len)); }
  start = Math.floor(start / 30) * 30;
  end = Math.ceil(end / 30) * 30;
  const height = (end - start) * PPM;
  const today = todayISO();
  const grid = el(`<div class="week" style="grid-template-columns:repeat(${dates.length || 1}, minmax(0,1fr))"></div>`);
  for (const d of dates) {
    const day = M.getDay(s, d);
    const col = el(`<div class="col"><h4 class="${d === today ? 'today' : ''}" role="button" title="דיווח על כל היום">${e(DAY_NAMES[weekday(d)])} ${e(fmtDate(d))}<span class="pen">✎</span></h4><div class="lane" style="height:${height}px"></div></div>`);
    const lane = col.querySelector('.lane');
    col.querySelector('h4').addEventListener('click', () => reportDay(app, d, { onSaved: () => app.render() }));
    // Tap an empty spot: a lesson at that time, this day only.
    lane.addEventListener('click', (ev) => {
      if (ev.target.closest('.blk')) return;
      const y = ev.clientY - lane.getBoundingClientRect().top;
      const t = fromMin(start + Math.floor(y / PPM / 15) * 15);
      pickStudent(s, {
        date: d, title: `שיעור ב-${t}`, exclude: day.lessons.map((l) => l.studentId).filter(Boolean),
        onPick: ({ studentId, newName }) => {
          const st = studentId && M.studentById(s, studentId);
          const slot = st && (M.slotOn(st, d) || M.currentSlot(st, d));
          const l = M.addLesson(s, d, { studentId: studentId || null, name: newName || '', time: t, timeSet: true, len: slot ? Number(slot.len) : 30 });
          app.save();
          app.render();
          editLesson(s, { date: d, lesson: l, title: 'שיעור נוסף ליום הזה', onSave: (nl) => { M.updateLesson(s, d, l.id, nl); app.save(); app.render(); }, onDelete: () => { M.removeLessons(s, d, [l.id]); app.save(); app.render(); } });
        },
        onPickMany: (ids) => {
          const current = M.getDay(s, d).lessons;
          M.setDayLessons(s, d, [...current, ...M.newLessonsFor(s, d, ids, current, t)]);
          app.save();
          app.render();
          toast(`${ids.length} נוספו מ-${t}`);
        },
        onActivity: () => editActivity(s, {
          date: d, time: t,
          onSave: (l) => { M.setDayLessons(s, d, [...M.getDay(s, d).lessons, l]); app.save(); app.render(); },
        }),
      });
    });
    for (let t = start; t < end; t += 30) lane.insertAdjacentHTML('beforeend', `<div class="hr" style="top:${(t - start) * PPM}px">${t % 60 === 0 ? fromMin(t) : ''}</div>`);
    if (day.holiday && !day.lessons.length) lane.insertAdjacentHTML('beforeend', `<div class="hol">${e(day.holiday)}</div>`);
    for (const l of day.lessons) {
      const st = l.status && M.statusById(s, l.status);
      const blk = el(`<div class="blk ${st ? '' : 'plain'}" data-id="${e(l.id)}" style="top:${(toMin(l.time) - start) * PPM}px;height:${Math.max(18, Number(l.len) * PPM - 2)}px;${st ? `background:${e(st.bg)};color:${e(st.fg)}` : ''}">
        <b>${schoolIcon(M.schoolNote(s, d, l.studentId))}${e(M.lessonName(s, l))}</b><span dir="ltr">${e(l.time)}</span>${st && Number(l.len) >= 40 ? `<div>${e(st.name)}</div>` : ''}</div>`);
      lane.appendChild(blk);
      enableBlockDrag(blk, {
        onTap: () => editLesson(s, { date: d, lesson: l, onSave: (nl) => { M.updateLesson(s, d, l.id, nl); app.save(); app.render(); }, onDelete: () => { M.removeLessons(s, d, [l.id]); app.save(); app.render(); } }),
        onDrop: (dyPx) => {
          const delta = Math.round(dyPx / PPM / 15) * 15;
          if (!delta) { app.render(); return; }
          const nt = fromMin(Math.max(0, toMin(l.time) + delta));
          M.updateLesson(s, d, l.id, { time: nt, timeSet: true });
          app.save();
          toast(`${M.lessonName(s, l)}: ${nt} (רק ביום הזה)`);
          app.render();
        },
        snap: (dyPx) => Math.round(dyPx / PPM / 15) * 15 * PPM,
      });
    }
    grid.appendChild(col);
  }
  if (!dates.length) grid.appendChild(el('<p class="muted">אין ימי עבודה בשבוע הזה.</p>'));
  root.appendChild(grid);
  root.appendChild(el(`<p class="hint" style="margin:10px 4px">לדיווח: לוחצים על <b>שם היום</b> כדי לסמן את כל היום, או על <b>שיעור</b> כדי לפתוח אותו. מקום ריק = הוספת שיעור. גרירה למעלה/למטה משנה שעה ליום הזה בלבד.</p>`));
}

function enableBlockDrag(blk, { onTap, onDrop, snap }) {
  blk.addEventListener('pointerdown', (ev) => {
    if (ev.button > 0) return;
    const y0 = ev.clientY;
    const x0 = ev.clientX;
    let dragging = false;
    let dy = 0;
    blk.setPointerCapture(ev.pointerId);
    const move = (mv) => {
      dy = mv.clientY - y0;
      if (!dragging && Math.abs(dy) > 8 && Math.abs(dy) > Math.abs(mv.clientX - x0)) { dragging = true; blk.classList.add('dragging'); }
      if (dragging) blk.style.transform = `translateY(${snap(dy)}px)`;
    };
    const up = () => {
      blk.removeEventListener('pointermove', move);
      blk.removeEventListener('pointerup', up);
      blk.removeEventListener('pointercancel', cancel);
      if (dragging) onDrop(dy); else onTap();
    };
    const cancel = () => {
      blk.removeEventListener('pointermove', move);
      blk.removeEventListener('pointerup', up);
      blk.removeEventListener('pointercancel', cancel);
      blk.style.transform = '';
      blk.classList.remove('dragging');
    };
    blk.addEventListener('pointermove', move);
    blk.addEventListener('pointerup', up);
    blk.addEventListener('pointercancel', cancel);
  });
}

function renderMonth(app, root, anchor, titleEl) {
  const s = app.state;
  const a = fromISO(anchor);
  const first = toISO(new Date(a.getFullYear(), a.getMonth(), 1));
  titleEl.textContent = `${MONTHS[a.getMonth()]} ${a.getFullYear()}`;
  const start = addDays(first, -weekday(first));
  const today = todayISO();
  const grid = el(`<div class="month">${['א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ש'].map((x) => `<div class="dn">${x}</div>`).join('')}</div>`);
  for (let i = 0; i < 42; i++) {
    const d = addDays(start, i);
    if (i >= 35 && fromISO(d).getMonth() !== a.getMonth()) break;
    const day = M.getDay(s, d);
    const out = fromISO(d).getMonth() !== a.getMonth();
    const dots = day.lessons.map((l) => {
      const st = l.status && M.statusById(s, l.status);
      return `<span class="dot" title="${e(M.lessonName(s, l))}" style="background:${st ? e(st.bg) : '#fff'}"></span>`;
    }).join('');
    const cell = el(`<div class="d ${out ? 'out' : ''} ${d === today ? 'today' : ''}" data-d="${d}">
      <div class="num">${fromISO(d).getDate()}</div>
      ${day.holiday ? `<div class="hl">${e(day.holiday)}</div>` : ''}
      <div class="dots">${dots}</div></div>`);
    cell.addEventListener('click', () => reportDay(app, d, {
      onSaved: () => app.render(),
      extraAction: { label: 'לתצוגת שבוע', onClick: () => app.go('calendar', { mode: 'week', date: d }) },
    }));
    grid.appendChild(cell);
  }
  root.appendChild(grid);
  const legend = s.statuses.map((x) => `<span class="chip" style="background:${e(x.bg)};color:${e(x.fg)}">${e(x.name)}</span>`).join(' ');
  root.appendChild(el(`<div style="margin-top:10px;display:flex;gap:6px;flex-wrap:wrap">${legend}<span class="chip empty">לא דווח</span></div>`));
  root.appendChild(el(`<p class="hint" style="margin:10px 4px">לחיצה על יום פותחת דיווח על כל השיעורים שלו.</p>`));

  // The month in numbers, per frame.
  const last = addDays(toISO(new Date(a.getFullYear(), a.getMonth() + 1, 1)), -1);
  const hrs = (m) => {
    const h = m / 60;
    return (Math.round(h * 100) / 100).toString();
  };
  const rows = M.frameSummary(s, first, last).filter((r) => r.total || r.open || r.pre || r.free);
  // Private lessons: how many of the lessons that happened were paid.
  const money = (n) => `₪${Math.round(n).toLocaleString('he-IL')}`;
  const payLine = (frameId) => {
    if (!frameId || !M.perLessonFrame(s, frameId)) return '';
    const p = M.paymentSummary(s, frameId, first, last);
    if (!p.paid && !p.unpaid && !p.noCharge) return '';
    const amt = (n) => (p.priced && n ? ` · ${money(n)}` : '');
    return `<div class="ms-pay"><span>💰 שולם: <b>${p.paid}</b>${amt(p.amountPaid)}</span><span class="${p.unpaid ? 'ms-pay-due' : ''}">עוד לא שולם: <b>${p.unpaid}</b>${amt(p.amountUnpaid)}</span>${p.noCharge ? `<span>🚫 לא לחייב: <b>${p.noCharge}</b></span>` : ''}</div>`;
  };
  const cameSt = M.statusById(s, 'came');
  const sysSt = M.statusById(s, 'trip');
  const preSt = M.statusById(s, 'tripNotice');
  const box = el(`<div class="month-summary"><div class="section-title" style="margin:6px 4px 0">סיכום ${e(MONTHS[a.getMonth()])}</div></div>`);
  if (!rows.length) box.appendChild(el('<p class="muted" style="margin:4px">אין שיעורים בחודש הזה.</p>'));
  const line = (label, n, min, extra = '', one = 'שיעור אחד', many = 'שיעורים') => `<div class="ms-row ${extra}"><span class="lbl">${label}</span><b>${hrs(min)} שעות</b><span class="hint">(${n === 1 ? one : `${n} ${many}`})</span></div>`;
  for (const r of rows) {
    box.appendChild(el(`<div class="ms-card">
      <h4>${e(r.frame.name)}</h4>
      ${line(`<span class="dot-c" style="background:${e(cameSt?.bg || '#11734B')}"></span> הגיעו`, r.came, r.cameMin)}
      ${line('<span class="dot-c" style="background:#B10202"></span> לא הגיעו', r.absent, r.absentMin)}
      ${r.act ? line(`<span class="dot-c" style="background:${e(M.ACTIVITY_STATUS.bg)};border:1px solid ${e(M.ACTIVITY_STATUS.fg)}"></span> פעילויות בלי תלמיד`, r.act, r.actMin, '', 'פעילות אחת', 'פעילויות') : ''}
      ${r.sys ? line(`<span class="dot-c" style="background:${e(sysSt?.bg || '#753800')}"></span> אילוצי מערכת בלי הודעה מראש`, r.sys, r.sysMin) : ''}
      ${line('<b style="color:var(--ink)">סה״כ שדווח</b>', r.total, r.totalMin, 'ms-total', 'רשומה אחת', 'רשומות')}
      ${(() => {
        const n = r.came + r.absent + r.sys;
        return n || r.act ? `<div class="ms-bill">📄 לדרישת התשלום: <b>${n === 1 ? 'שיעור אחד' : `${n} שיעורים`}</b>${r.act ? ` + ${r.act === 1 ? 'פעילות אחת' : `${r.act} פעילויות`}` : ''} · ${hrs(r.totalMin)} שעות</div>` : '';
      })()}
      ${payLine(r.frame.id)}
      ${r.open || r.pre || r.free ? `<div class="ms-open">
        <div class="ms-open-title">לא נכלל בסה״כ</div>
        ${r.free ? line('<span class="dot-c" style="background:#F3F4F6;border:1px solid #9CA3AF"></span> 🚫 לא לחייב (מוצדק)', r.free, r.freeMin) : ''}
        ${r.pre ? line(`<span class="dot-c" style="background:${e(preSt?.bg || '#F1E4D6')};border:1px solid ${e(preSt?.fg || '#6B3A10')}"></span> אילוצי מערכת שהודיעו מראש${(() => { const left = r.pre - r.preDone - r.preWaived; const bits = []; if (r.preDone) bits.push(`${r.preDone} הושלמו`); if (r.preWaived) bits.push(`${r.preWaived} בלי השלמה`); if (left) bits.push(`${left} להשלמה`); return bits.length ? ` (${bits.join(' · ')})` : ''; })()}`, r.pre, r.preMin) : ''}
        ${r.openPast ? line('<span class="dot-c" style="border:1px dashed #B7791F"></span> ימים שעברו ולא דווחו', r.openPast, r.openPastMin) : ''}
        ${r.openAhead ? line('<span class="dot-c" style="border:1px dashed var(--ink-3)"></span> מתוכנן עד סוף החודש', r.openAhead, r.openAheadMin) : ''}
      </div>` : ''}
    </div>`));
  }
  if (rows.length > 1) {
    const sum = rows.reduce((acc, r) => ({ came: acc.came + r.came, cameMin: acc.cameMin + r.cameMin, absent: acc.absent + r.absent, absentMin: acc.absentMin + r.absentMin, act: acc.act + r.act, actMin: acc.actMin + r.actMin, sys: acc.sys + r.sys, sysMin: acc.sysMin + r.sysMin, total: acc.total + r.total, totalMin: acc.totalMin + r.totalMin }), { came: 0, cameMin: 0, absent: 0, absentMin: 0, act: 0, actMin: 0, sys: 0, sysMin: 0, total: 0, totalMin: 0 });
    box.appendChild(el(`<div class="ms-card"><h4>כל המסגרות</h4>${line('הגיעו', sum.came, sum.cameMin)}${line('לא הגיעו', sum.absent, sum.absentMin)}${sum.act ? line('פעילויות בלי תלמיד', sum.act, sum.actMin, '', 'פעילות אחת', 'פעילויות') : ''}${sum.sys ? line('אילוצי מערכת בלי הודעה מראש', sum.sys, sum.sysMin) : ''}${line('<b style="color:var(--ink)">סה״כ שדווח</b>', sum.total, sum.totalMin, 'ms-total', 'רשומה אחת', 'רשומות')}</div>`));
  }
  // Days marked "no studies" this month (elections, a sports day…): listed, never counted.
  const off = Object.entries(s.holidayOverride || {}).filter(([d, why]) => why && d >= first && d <= last).sort();
  if (off.length) box.appendChild(el(`<div class="ms-off">🚫 ימים בלי לימודים (לא נספרים): ${off.map(([d, why]) => `${e(fmtDate(d))} ${e(why)}`).join(' · ')}</div>`));
  box.appendChild(el('<p class="hint" style="margin:0 4px">הסה״כ כולל רק מה שדווח: שיעורים (הגיע / לא הגיע), פעילויות בלי תלמיד, וטיול / אילוץ מערכת שלא הודיעו עליו מראש. טיול / אילוץ שהודיעו עליו מראש מופיע בנפרד, להשלמה, ולא נספר. שיעורים שעוד לא דווחו וימי חג לא נכללים. יום שלא היו בו לימודים (למשל בחירות) כדאי לבטל מדף הבית, בהחלקה ימינה, כדי שלא יישאר ברשימה.</p>'));
  root.appendChild(box);
}
