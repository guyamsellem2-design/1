// Payments of private lessons: which lessons were paid and which not yet.
// The yeshiva pays a salary, so only frames marked "תשלום לכל שיעור" (פרטי) are involved.

import { escapeHtml as e, fmtDay, todayISO } from './util.js';
import * as M from './model.js';
import { el, openSheet, toast, callLinks } from './ui.js';

const MONTHS = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];
const monthName = (ym) => MONTHS[Number(ym.slice(5, 7)) - 1] || ym;

export const money = (n) => `₪${Math.round(n).toLocaleString('he-IL')}`;

// "3 שיעורים · ₪450", or just the count when the student has no price.
export function owedLabel(u) {
  const n = u.count === 1 ? 'שיעור אחד' : `${u.count} שיעורים`;
  return u.amount ? `${n} · ${money(u.amount)}` : n;
}

// The small toggle on a lesson card: "💰 שולם" / "₪ לא שולם".
// Each tap moves on: not paid → paid → no charge (justified, no money asked) → not paid.
export function payButton(l, attrs = 'data-pay') {
  const st = M.payState(l);
  const label = { paid: '💰 שולם', nocharge: '🚫 לא לחייב', unpaid: '₪ לא שולם' }[st];
  return `<button type="button" class="pay-chip ${st === 'paid' ? 'on' : st === 'nocharge' ? 'off' : ''}" ${attrs} aria-label="תשלום: ${label}, לחיצה משנה">${label}</button>`;
}

// A student's unpaid lessons: tick what was paid, or "שילם על הכל".
export function openPayments(app, studentId, { onDone } = {}) {
  const s = app.state;
  const today = todayISO();
  const u = M.unpaidByStudent(s, today).find((x) => x.student.id === studentId);
  const st = M.studentById(s, studentId);
  if (!st) return null;
  const lessons = u ? u.lessons : [];
  const price = Number(st.price) || 0;
  const body = el(`<div>
    <p class="muted" style="margin:-6px 0 10px;display:flex;align-items:center;gap:8px;flex-wrap:wrap">
      <span class="grow">${lessons.length ? `${e(owedLabel(u))} שעוד לא שולמו` : 'הכל שולם ✓'}</span>${callLinks(st)}</p>
    <ul class="list card pay-list">${byMonth(lessons).map(([ym, ls]) => `<li class="day-sep pay-month"><span class="grow">${e(monthName(ym))} <span class="hint" style="font-weight:400">· ${ls.length === 1 ? 'שיעור אחד' : `${ls.length} שיעורים`}${price ? ` · ${money(price * ls.length)}` : ''}</span></span>
      ${lessons.length > 1 ? `<button type="button" class="btn small" data-month="${e(ym)}">💰 שולם על ${e(monthName(ym))}</button>` : ''}</li>
      ${ls.map((l) => `<li><label class="grow" style="display:flex;align-items:center;gap:10px;cursor:pointer">
      <input type="checkbox" data-pay-id="${e(l.id)}" data-date="${e(l.date)}">
      <span class="grow">${e(fmtDay(l.date))} <span class="hint" dir="ltr">${e(l.time)}</span>${l.summary ? `<br><span class="hint">${e(l.summary)}</span>` : ''}</span>
      ${price ? `<span class="hint">${money(price)}</span>` : ''}</label></li>`).join('')}`).join('')}</ul>
    ${lessons.length > 1 ? '<p class="hint" style="margin:8px 2px 0">משלמים על חודש? "שולם על…" ליד החודש. אחרת מסמנים את מה ששולם ולוחצים "שמור". שיעור שבוטל מסיבה מוצדקת: מסמנים ולוחצים "לא לחייב". שיעור שסומן בטעות אפשר להחזיר מהשיעור עצמו.</p>' : ''}
    ${price ? '' : `<p class="hint" style="margin:8px 2px 0">אפשר לכתוב מחיר לשיעור בכרטיס של ${e(st.name)} ברשימת התלמידים, ואז יופיע גם הסכום.</p>`}
  </div>`);
  const mark = (pairs) => {
    for (const { date, id } of pairs) M.setPaid(s, date, id, true, today);
    app.save();
    toast(pairs.length === 1 ? 'סומן ששולם ✓' : `${pairs.length} שיעורים סומנו ששולמו ✓`);
    onDone && onDone();
  };
  // Justified (e.g. cancelled for a good reason): no money is asked for these.
  const noCharge = (pairs) => {
    for (const { date, id } of pairs) { const l = M.updateLesson(s, date, id, {}); if (l) M.setPayState(l, 'nocharge', today); }
    app.save();
    toast(pairs.length === 1 ? 'סומן "לא לחייב" ✓' : `${pairs.length} שיעורים סומנו "לא לחייב" ✓`);
    onDone && onDone();
  };
  let sheet;
  body.querySelectorAll('[data-month]').forEach((b) => b.addEventListener('click', () => {
    const ym = b.dataset.month;
    sheet.close();
    mark(lessons.filter((l) => l.date.startsWith(ym)).map((l) => ({ date: l.date, id: l.id })));
  }));
  const actions = [];
  if (lessons.length === 1) {
    body.querySelector('[data-pay-id]').checked = true;
    actions.push({ label: 'שולם ✓', cls: 'primary', grow: true, onClick: (close) => { close(); mark([{ date: lessons[0].date, id: lessons[0].id }]); } });
    actions.push({ label: '🚫 לא לחייב', cls: '', onClick: (close) => { close(); noCharge([{ date: lessons[0].date, id: lessons[0].id }]); } });
  } else if (lessons.length) {
    actions.push({
      label: 'שמור', cls: 'primary', grow: true, onClick: (close) => {
        const picked = [...body.querySelectorAll('[data-pay-id]:checked')].map((x) => ({ date: x.dataset.date, id: x.dataset.payId }));
        close();
        if (picked.length) mark(picked);
      },
    });
    if (lessons.length > 1) {
      actions.push({ label: 'הכל שולם', cls: '', onClick: (close) => { close(); mark(lessons.map((l) => ({ date: l.date, id: l.id }))); } });
    }
    actions.push({
      label: '🚫 לא לחייב', cls: '', onClick: (close) => {
        const picked = [...body.querySelectorAll('[data-pay-id]:checked')].map((x) => ({ date: x.dataset.date, id: x.dataset.payId }));
        if (!picked.length) { toast('מסמנים קודם את השיעורים שלא מחייבים עליהם'); return; }
        close();
        noCharge(picked);
      },
    });
  }
  actions.push({ label: lessons.length ? 'ביטול' : 'סגור', cls: 'ghost' });
  sheet = openSheet({ title: `💰 תשלומים · ${st.name}`, body, actions });
  return sheet;
}

// Lessons grouped by month (oldest first): [['2026-10', [...]], ...].
function byMonth(lessons) {
  const m = new Map();
  for (const l of lessons) {
    const ym = l.date.slice(0, 7);
    if (!m.has(ym)) m.set(ym, []);
    m.get(ym).push(l);
  }
  return [...m.entries()];
}

// The home page box: who still owes, oldest first. Nothing when everything is paid.
export function unpaidBox(app, render) {
  const list = M.unpaidByStudent(app.state);
  if (!list.length) return null;
  const total = list.reduce((a, u) => a + (u.amount || 0), 0);
  const box = el(`<div><div class="section-title"><span class="grow">💰 עוד לא שולם</span>${total ? `<span class="hint" style="font-weight:400">סה"כ ${money(total)}</span>` : ''}</div><ul class="list card"></ul></div>`);
  for (const u of list.slice(0, 12)) {
    const li = el(`<li class="tap"><span class="grow"><b>${e(u.student.name)}</b><br><span class="hint">מ-${e(fmtDay(u.oldest))}</span></span><span class="tag pay-tag">${e(owedLabel(u))}</span><span>‹</span></li>`);
    li.addEventListener('click', () => openPayments(app, u.student.id, { onDone: render }));
    box.querySelector('ul').appendChild(li);
  }
  return box;
}
