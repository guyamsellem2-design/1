// Shared UI pieces: bottom sheets, toasts, status chips and the lesson editor.

import { escapeHtml as e, toMin, endTime, fmtDay, telHref } from './util.js';
import { statusById, activeStudents, lessonName, studentById, newActivity, ACTIVITY_IDEAS, paysPerLesson, setPayState, payState } from './model.js';

export function el(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

export function toast(msg, ms = 2400) {
  document.querySelectorAll('.toast').forEach((t) => t.remove());
  const t = el(`<div class="toast" role="status">${e(msg)}</div>`);
  document.body.appendChild(t);
  setTimeout(() => t.remove(), ms);
}

let sheetDepth = 0;
export function openSheet({ title, body, actions = [], onClose, wide = false }) {
  const scrim = el(`<div class="scrim"><div class="sheet" role="dialog" aria-modal="true" aria-label="${e(title || '')}"${wide ? ' style="max-width:900px"' : ''}><div class="grab"></div>${title ? `<h3>${e(title)}</h3>` : ''}<div class="body"></div><div class="foot"></div></div></div>`);
  const sheet = scrim.querySelector('.sheet');
  const bodyEl = sheet.querySelector('.body');
  if (typeof body === 'string') bodyEl.innerHTML = body;
  else if (body) bodyEl.appendChild(body);
  const foot = sheet.querySelector('.foot');
  if (!actions.length) foot.remove();
  let closed = false;
  const close = (result) => {
    if (closed) return;
    closed = true;
    sheetDepth--;
    scrim.remove();
    document.removeEventListener('keydown', onKey);
    onClose && onClose(result);
  };
  const onKey = (ev) => {
    if (ev.key === 'Escape' && scrim === [...document.querySelectorAll('.scrim')].pop()) close();
  };
  for (const a of actions) {
    const b = el(`<button class="btn ${a.cls || ''}">${e(a.label)}</button>`);
    if (a.grow) b.classList.add('grow');
    b.addEventListener('click', () => a.onClick ? a.onClick(close, sheet) : close());
    foot.appendChild(b);
  }
  scrim.addEventListener('pointerdown', (ev) => { scrim._downOnScrim = ev.target === scrim; });
  scrim.addEventListener('click', (ev) => { if (ev.target === scrim && scrim._downOnScrim) close(); });
  document.addEventListener('keydown', onKey);
  document.body.appendChild(scrim);
  sheetDepth++;
  return { close, sheet, body: bodyEl };
}

export function confirmDialog(text, okLabel = 'אישור', danger = false) {
  return new Promise((resolve) => {
    let answered = false;
    openSheet({
      title: '',
      body: `<p style="font-size:17px;margin:4px 0 6px">${e(text)}</p>`,
      actions: [
        { label: okLabel, cls: danger ? 'primary danger-bg' : 'primary', grow: true, onClick: (close) => { answered = true; resolve(true); close(); } },
        { label: 'ביטול', cls: 'ghost', onClick: (close) => { answered = true; resolve(false); close(); } },
      ],
      onClose: () => { if (!answered) resolve(false); },
    });
  });
}

export function chip(state, statusId, attrs = '') {
  const st = statusId && statusById(state, statusId);
  if (!st) return `<span class="chip empty" ${attrs}>לא דווח</span>`;
  return `<span class="chip" style="background:${e(st.bg)};color:${e(st.fg)}" ${attrs}>${e(st.name)}</span>`;
}

export function chipButton(state, statusId, label, attrs = '') {
  const st = statusById(state, statusId);
  const style = st ? `background:${e(st.bg)};color:${e(st.fg)}` : '';
  return `<button type="button" class="chip" style="${style}" ${attrs}>${e(label || (st && st.name) || '')}</button>`;
}

// Dial buttons for a student and their parents (only the numbers that exist).
export function callLinks(st, { cls = 'btn small call', short = false } = {}) {
  if (!st) return '';
  const out = [];
  const me = telHref(st.phone);
  const parents = telHref(st.parentPhone);
  if (me) out.push(`<a class="${cls}" href="${e(me)}" aria-label="להתקשר ל${e(st.name)}" title="${e(st.phone)}">📞${short ? '' : ' להתקשר'}</a>`);
  // With the parent's name: "📞 רונית" (on short buttons, the first word only, so the row stays narrow).
  const parentLink = (href, phone, name, fallback) => {
    if (!href) return;
    const pn = (name || '').trim();
    const label = pn ? (short ? pn.split(/\s+/)[0] : pn) : fallback;
    out.push(`<a class="${cls}" href="${e(href)}" aria-label="להתקשר ל${pn ? e(pn) : `${fallback} של ${e(st.name)}`}" title="${e(pn ? `${pn} · ${phone}` : phone)}">📞 ${e(label)}</a>`);
  };
  parentLink(parents, st.parentPhone, st.parentName, 'הורים');
  parentLink(telHref(st.parentPhone2), st.parentPhone2, st.parentName2, 'הורה נוסף');
  return out.join('');
}

export const timeRange = (l) => `${l.time}–${endTime(l.time, l.len)}`;

export function lenLabel(n) {
  return `${n} דק׳`;
}

// ---------- lesson editor ----------

/**
 * Edit one lesson in simple Hebrew fields. Works on a copy; onSave gets the edited lesson.
 */
// ---------- activity: work without a student ----------

/**
 * New (lesson = null, give `time`) or existing activity. onSave gets the activity.
 */
export function editActivity(state, { date, lesson, time, onSave, onDelete }) {
  const l = lesson ? JSON.parse(JSON.stringify(lesson)) : newActivity({ name: '', time: time || '14:00', len: 30, frame: state.frames[0]?.id || 'yeshiva' });
  const lens = [15, 30, 45, 60, 90];
  const body = el(`<div>
    <p class="muted" style="margin:-6px 0 12px">${e(fmtDay(date))} · נספר כשעות עבודה</p>
    <label class="field"><span>מה עשית</span><input class="input" name="name" value="${e(l.name)}" placeholder="למשל: הנחיית הרכב לטקס" autocomplete="off"></label>
    <div class="seg" data-ideas style="margin:-6px 0 14px">${ACTIVITY_IDEAS.map((x) => `<button type="button" data-idea="${e(x)}" style="font-size:13px;min-height:32px;padding:3px 10px">${e(x)}</button>`).join('')}</div>
    <div class="two">
      <label class="field"><span>משעה</span><input class="input" type="time" step="300" name="time" value="${e(l.time)}" dir="ltr"></label>
      <label class="field"><span>עד</span><input class="input" type="time" step="300" name="end" value="${e(endTime(l.time, l.len))}" dir="ltr"></label>
    </div>
    <div class="field"><span>כמה זמן</span><div class="seg" data-len>${lens.map((n) => `<button type="button" data-len="${n}" aria-pressed="${Number(l.len) === n}">${n === 90 ? 'שעה וחצי' : n === 60 ? 'שעה' : n + ' דק׳'}</button>`).join('')}</div></div>
    ${state.frames.length > 1 ? `<div class="field"><span>במסגרת</span><div class="seg" data-frame>${state.frames.map((f) => `<button type="button" data-fr="${e(f.id)}" aria-pressed="${(l.frame || 'yeshiva') === f.id}">${e(f.name)}</button>`).join('')}</div></div>` : ''}
    <label class="field"><span>הערה</span><textarea class="input" name="note" rows="2">${e(l.note || '')}</textarea></label>
  </div>`);
  const $ = (q) => body.querySelector(q);
  const syncLen = () => {
    body.querySelectorAll('[data-len] button').forEach((b) => b.setAttribute('aria-pressed', Number(b.dataset.len) === Number(l.len)));
    $('[name=end]').value = endTime(l.time, l.len);
  };
  body.addEventListener('click', (ev) => {
    const b = ev.target.closest('button');
    if (!b) return;
    if (b.dataset.idea) { $('[name=name]').value = b.dataset.idea; }
    if (b.dataset.len) { l.len = Number(b.dataset.len); syncLen(); }
    if (b.dataset.fr) { l.frame = b.dataset.fr; body.querySelectorAll('[data-frame] button').forEach((x) => x.setAttribute('aria-pressed', x.dataset.fr === l.frame)); }
  });
  body.addEventListener('change', (ev) => {
    if (ev.target.name === 'time') { l.time = ev.target.value || l.time; $('[name=end]').value = endTime(l.time, l.len); }
    if (ev.target.name === 'end') { const len = toMin(ev.target.value) - toMin(l.time); if (len > 0) { l.len = len; syncLen(); } }
  });
  const actions = [{
    label: 'שמור', cls: 'primary', grow: true, onClick: (close) => {
      l.name = $('[name=name]').value.trim();
      l.note = $('[name=note]').value.trim();
      if (!l.name) { toast('צריך לכתוב מה עשית'); $('[name=name]').focus(); return; }
      close();
      onSave(l);
    },
  }];
  if (onDelete) actions.push({ label: 'הסר', cls: 'ghost danger', onClick: (close) => { close(); onDelete(l); } });
  actions.push({ label: 'ביטול', cls: 'ghost' });
  const sh = openSheet({ title: lesson ? 'פעילות' : '🛠️ פעילות בלי תלמיד', body, actions });
  if (!lesson) setTimeout(() => $('[name=name]').focus(), 50);
  return sh;
}

export function editLesson(state, { date, lesson, title, onSave, onDelete, allowStudentChange = true }) {
  if (lesson && lesson.activity) return editActivity(state, { date, lesson, onSave, onDelete });
  const l = JSON.parse(JSON.stringify(lesson));
  l.tasks = l.tasks || [];
  const students = activeStudents(state, date);
  const opts = students
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name, 'he'))
    .map((s) => `<option value="${e(s.id)}" ${s.id === l.studentId ? 'selected' : ''}>${e(s.name)}</option>`)
    .join('');
  const lens = [30, 45, 60];
  const isCustomLen = !lens.includes(Number(l.len));
  const body = el(`<div>
    <p class="muted" style="margin:-6px 0 12px;display:flex;align-items:center;gap:8px">${e(fmtDay(date))}${(() => {
      const st = l.studentId && studentById(state, l.studentId);
      return callLinks(st);
    })()}</p>
    ${allowStudentChange ? `<label class="field"><span>תלמיד</span>
      <select class="input" name="student"><option value="">— שם חופשי —</option>${opts}</select></label>
      <label class="field" data-free ${l.studentId ? 'hidden' : ''}><span>שם</span><input class="input" name="name" value="${e(l.name || '')}" placeholder="שם התלמיד"></label>` : ''}
    <div class="two">
      <label class="field"><span>שעה</span><input class="input" type="time" step="300" name="time" value="${e(l.time)}" dir="ltr"></label>
      <label class="field"><span>עד</span><input class="input" type="time" step="300" name="end" value="${e(endTime(l.time, l.len))}" dir="ltr"></label>
    </div>
    <div class="field"><span>אורך השיעור (רק בשיעור הזה)</span>
      <div class="seg" data-len>${lens.map((n) => `<button type="button" data-len="${n}" aria-pressed="${Number(l.len) === n}">${n}</button>`).join('')}
      <button type="button" data-len="other" aria-pressed="${isCustomLen}">${isCustomLen ? l.len + ' דק׳' : 'אחר'}</button></div></div>
    <div class="field"><span>נוכחות</span>
      <div class="seg" data-status>${state.statuses.map((s) => `<button type="button" data-status="${e(s.id)}" aria-pressed="${l.status === s.id}" style="${l.status === s.id ? `background:${e(s.bg)};color:${e(s.fg)};border-color:${e(s.bg)}` : ''}">${e(s.name)}</button>`).join('')}
      <button type="button" data-status="" aria-pressed="${!l.status}">בלי סטטוס</button></div>
      ${l.makeupFor ? `<p class="hint" style="margin:6px 2px 0">📅 שיעור השלמה לשיעור של ${e(fmtDay(l.makeupFor.date))}</p>` : ''}
      ${lesson.status === 'tripNotice' ? '<p class="hint" style="margin:6px 2px 0">📅 שיעור להשלמה: את המועד קובעים (או מסמנים שכבר הושלם) בדף הבית, ב"שיעורים להשלמה".</p>' : ''}</div>
    ${paysPerLesson(state, l) ? `<div class="field"><span>תשלום</span><div class="seg" data-paidseg>
      <button type="button" data-paid="paid" aria-pressed="${payState(l) === 'paid'}">💰 שולם</button><button type="button" data-paid="unpaid" aria-pressed="${payState(l) === 'unpaid'}">עוד לא</button><button type="button" data-paid="nocharge" aria-pressed="${payState(l) === 'nocharge'}">🚫 לא לחייב (מוצדק)</button></div></div>` : ''}
    <label class="field"><span>מה עשינו (סיכום)</span><textarea class="input" name="summary" rows="2">${e(l.summary || '')}</textarea></label>
    <div class="field"><span>משימות לי</span><div data-tasks></div>
      <button type="button" class="btn small ghost" data-addtask>+ משימה</button></div>
    <label class="field"><span>הערה</span><textarea class="input" name="note" rows="2">${e(l.note || '')}</textarea></label>
  </div>`);

  const $ = (s) => body.querySelector(s);
  const renderTasks = () => {
    const box = $('[data-tasks]');
    box.innerHTML = l.tasks.map((t, i) => `<div style="display:flex;gap:8px;align-items:center;margin-bottom:6px">
      <input type="checkbox" data-done="${i}" ${t.done ? 'checked' : ''} aria-label="בוצע">
      <input class="input" data-task="${i}" value="${e(t.text)}" style="min-height:38px;padding:6px 10px">
      <button type="button" class="icon-btn" data-deltask="${i}" aria-label="מחק">✕</button></div>`).join('');
  };
  renderTasks();
  body.addEventListener('input', (ev) => {
    const t = ev.target;
    if (t.dataset.task != null) l.tasks[t.dataset.task].text = t.value;
  });
  body.addEventListener('change', (ev) => {
    const t = ev.target;
    if (t.dataset.done != null) l.tasks[t.dataset.done].done = t.checked;
    if (t.name === 'student') {
      l.studentId = t.value || null;
      $('[data-free]').hidden = !!l.studentId;
    }
    if (t.name === 'time') {
      const oldLen = Number(l.len);
      l.time = t.value || l.time;
      $('[name=end]').value = endTime(l.time, oldLen);
    }
    if (t.name === 'end') {
      const len = toMin(t.value) - toMin(l.time);
      if (len > 0) { l.len = len; syncLen(); }
    }
  });
  const syncLen = () => {
    body.querySelectorAll('[data-len] button').forEach((b) => {
      const v = b.dataset.len;
      const on = v === 'other' ? !lens.includes(Number(l.len)) : Number(v) === Number(l.len);
      b.setAttribute('aria-pressed', on);
      if (v === 'other') b.textContent = on ? `${l.len} דק׳` : 'אחר';
    });
    $('[name=end]').value = endTime(l.time, l.len);
  };
  body.addEventListener('click', (ev) => {
    const b = ev.target.closest('button');
    if (!b) return;
    if (b.dataset.len) {
      if (b.dataset.len === 'other') {
        const v = prompt('כמה דקות?', l.len);
        if (v && Number(v) > 0) l.len = Number(v);
      } else l.len = Number(b.dataset.len);
      syncLen();
    }
    if (b.dataset.status != null) {
      l.status = b.dataset.status || null;
      body.querySelectorAll('[data-status] button').forEach((x) => {
        const on = (x.dataset.status || null) === l.status;
        x.setAttribute('aria-pressed', on);
        const st = statusById(state, x.dataset.status);
        x.style.cssText = on && st ? `background:${st.bg};color:${st.fg};border-color:${st.bg}` : '';
      });
    }
    if (b.dataset.paid != null) {
      setPayState(l, b.dataset.paid);
      body.querySelectorAll('[data-paidseg] button').forEach((x) => x.setAttribute('aria-pressed', x.dataset.paid === payState(l)));
    }
    if (b.dataset.addtask != null) {
      l.tasks.push({ text: '', done: false });
      renderTasks();
      body.querySelector(`[data-task="${l.tasks.length - 1}"]`).focus();
    }
    if (b.dataset.deltask != null) {
      l.tasks.splice(Number(b.dataset.deltask), 1);
      renderTasks();
    }
  });

  const actions = [
    {
      label: 'שמור', cls: 'primary', grow: true, onClick: (close) => {
        // A time or length changed here is a choice for this day: it no longer follows the students list.
        if (l.time !== lesson.time) l.timeSet = true;
        if (Number(l.len) !== Number(lesson.len)) l.lenSet = true;
        l.summary = $('[name=summary]').value.trim();
        l.note = $('[name=note]').value.trim();
        if ($('[name=name]')) l.name = $('[name=name]').value.trim();
        l.tasks = l.tasks.filter((t) => t.text.trim());
        if (!l.studentId && !l.name) { toast('צריך לבחור תלמיד או לכתוב שם'); return; }
        close();
        onSave(l);
      },
    },
  ];
  if (onDelete) actions.push({ label: 'הסר מהיום', cls: 'ghost danger', onClick: (close) => { close(); onDelete(l); } });
  actions.push({ label: 'ביטול', cls: 'ghost' });
  const name = l.studentId ? (studentById(state, l.studentId)?.name || '') : l.name;
  return openSheet({ title: title || name || 'שיעור', body, actions });
}

/**
 * Pick a student to add. With onPickMany, a long press on a name starts choosing several at once.
 */
export function pickStudent(state, { date, title = 'הוספת תלמיד ליום', exclude = [], onPick, onPickMany, onActivity, allowNew = true, preselect = null }) {
  const body = el(`<div>
    ${onActivity ? '<button type="button" class="btn block" data-activity style="margin-bottom:10px;justify-content:flex-start">🛠️ פעילות בלי תלמיד <span class="hint" style="font-weight:400">(ניקיון, הרכב, מיתרים, סטאפ…)</span></button>' : ''}
    <input class="input" type="search" placeholder="חיפוש לפי שם" autocomplete="off" data-q>
    ${onPickMany ? '<p class="hint" data-tip style="margin:8px 2px 0">לחיצה ארוכה על שם = בחירה של כמה תלמידים בבת אחת</p>' : ''}
    <ul class="list card pick-list" data-list style="margin-top:10px;max-height:50vh;overflow:auto"></ul>
    <div data-multibar hidden style="position:sticky;bottom:0;background:var(--paper);padding:10px 0 2px;display:flex;gap:8px">
      <button type="button" class="btn primary grow" data-addmany style="justify-content:center"></button>
      <button type="button" class="btn ghost" data-cancelmany>ביטול בחירה</button>
    </div>
  </div>`);
  const q = body.querySelector('[data-q]');
  const list = body.querySelector('[data-list]');
  const bar = body.querySelector('[data-multibar]');
  const selected = new Set(preselect || []);
  let multi = !!(preselect && onPickMany);
  let sheet;
  const visible = () => {
    const term = q.value.trim();
    return activeStudents(state, date)
      .filter((s) => !exclude.includes(s.id))
      .filter((s) => !term || s.name.includes(term) || (s.aliases || []).some((a) => a.includes(term)))
      .sort((a, b) => a.name.localeCompare(b.name, 'he'));
  };
  const render = () => {
    const term = q.value.trim();
    const items = visible();
    list.innerHTML = items.map((s) => `<li class="tap${selected.has(s.id) ? ' picked' : ''}" data-id="${e(s.id)}">
        ${multi ? `<span class="pick-box" aria-hidden="true">${selected.has(s.id) ? '✓' : ''}</span>` : ''}<span class="grow">${e(s.name)}</span></li>`).join('')
      + (allowNew && term && !multi ? `<li class="tap" data-new="${e(term)}"><b>+ תלמיד חדש: ${e(term)}</b></li>` : '')
      + (!items.length && !term ? '<li class="muted">אין תלמידים ברשימה עדיין. כתבו שם כדי להוסיף.</li>' : '');
    bar.hidden = !multi;
    const tip = body.querySelector('[data-tip]');
    if (tip) tip.innerHTML = multi ? `בוחרים בלחיצה. <a href="#" data-all>סמן את כולם</a>` : 'לחיצה ארוכה על שם = בחירה של כמה תלמידים בבת אחת';
    body.querySelector('[data-addmany]').textContent = selected.size ? `הוסף ${selected.size} (בלי סטטוס)` : 'בוחרים תלמידים…';
    body.querySelector('[data-addmany]').disabled = !selected.size;
  };
  const startMulti = (id) => {
    multi = true;
    if (id) selected.add(id);
    render();
    if (navigator.vibrate) try { navigator.vibrate(15); } catch { /* ignore */ }
  };
  q.addEventListener('input', render);

  // Long press (touch or mouse) on a name starts multi-select.
  let pressTimer = null;
  let pressStart = null;
  // The click that ends a long press must not toggle that same name back off.
  let longId = null;
  let longAt = 0;
  list.addEventListener('pointerdown', (ev) => {
    if (!onPickMany || multi) return;
    const li = ev.target.closest('li[data-id]');
    if (!li) return;
    pressStart = { x: ev.clientX, y: ev.clientY };
    clearTimeout(pressTimer);
    pressTimer = setTimeout(() => { longId = li.dataset.id; longAt = Date.now(); startMulti(li.dataset.id); }, 450);
  });
  const cancelPress = () => { clearTimeout(pressTimer); pressTimer = null; };
  list.addEventListener('pointermove', (ev) => {
    if (pressStart && Math.hypot(ev.clientX - pressStart.x, ev.clientY - pressStart.y) > 10) cancelPress();
  });
  list.addEventListener('pointerup', () => { cancelPress(); if (longId) longAt = Date.now(); });
  list.addEventListener('pointercancel', cancelPress);
  list.addEventListener('contextmenu', (ev) => {
    if (!onPickMany) return;
    const li = ev.target.closest('li[data-id]');
    if (!li) return;
    ev.preventDefault();
    if (!multi) { cancelPress(); longId = li.dataset.id; longAt = Date.now(); startMulti(li.dataset.id); }
  });

  list.addEventListener('click', (ev) => {
    const li = ev.target.closest('li');
    if (!li) return;
    if (longId && li.dataset.id === longId && Date.now() - longAt < 800) { longId = null; return; }
    longId = null;
    if (multi && li.dataset.id) {
      selected.has(li.dataset.id) ? selected.delete(li.dataset.id) : selected.add(li.dataset.id);
      render();
      return;
    }
    if (li.dataset.id) { sheet.close(); onPick({ studentId: li.dataset.id }); }
    if (li.dataset.new) { sheet.close(); onPick({ newName: li.dataset.new }); }
  });
  body.addEventListener('click', (ev) => {
    if (ev.target.closest('[data-all]')) { ev.preventDefault(); visible().forEach((s) => selected.add(s.id)); render(); }
  });
  body.querySelector('[data-addmany]').addEventListener('click', () => {
    if (!selected.size) return;
    const ids = activeStudents(state, date).filter((s) => selected.has(s.id)).map((s) => s.id);
    sheet.close();
    onPickMany(ids);
  });
  body.querySelector('[data-cancelmany]').addEventListener('click', () => { multi = false; selected.clear(); render(); });
  body.querySelector('[data-activity]')?.addEventListener('click', () => { sheet.close(); onActivity(); });
  render();
  sheet = openSheet({ title, body, actions: [{ label: 'סגור', cls: 'ghost' }] });
  if (matchMedia('(pointer: fine)').matches) setTimeout(() => q.focus(), 50);
  return sheet;
}

export { lessonName };
