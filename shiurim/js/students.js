// Students: list, add/edit (with "from date" for schedule changes), quick bulk add, history.

import { escapeHtml as e, DAY_NAMES, todayISO, fmtDate, fmtDay, norm, toMin, telHref } from './util.js';
import * as M from './model.js';
import { el, toast, openSheet, confirmDialog, chip, lenLabel, callLinks } from './ui.js';
import { openPayments, owedLabel } from './payments.js';

export function renderStudents(app, root) {
  const s = app.state;
  const today = todayISO();
  const list = M.activeStudents(s, today);
  const wrap = el(`<div>
    <div class="row-actions" style="margin:0 0 6px">
      <button class="btn primary" data-add>+ תלמיד</button>
      <button class="btn" data-bulk>הוספה מהירה של כמה</button>
      <button class="btn" data-sharelist>📋 רשימה לשליחה</button>
    </div>
    <div data-groups></div>
  </div>`);
  root.appendChild(wrap);
  const groups = wrap.querySelector('[data-groups]');
  if (!list.length) {
    groups.appendChild(el(`<div class="empty-state"><div class="big">👥</div><p>עוד אין תלמידים.<br>הכי מהיר: "הוספה מהירה" והדבקה של הרשימה שכבר יש לך.</p></div>`));
  }
  const owed = new Map(M.unpaidByStudent(s, today).map((u) => [u.student.id, u]));
  for (const fr of s.frames) {
    const items = list.filter((st) => (st.frame || 'yeshiva') === fr.id).sort(sortBySlot(today));
    if (!items.length) continue;
    const box = el(`<div><div class="section-title"><span class="grow">${e(fr.name)}</span><span class="hint">${items.length}</span></div><ul class="list card"></ul></div>`);
    const ul = box.querySelector('ul');
    // A divider before each day: the students of one day, then a line, then the next day's.
    const dayOf = (st) => { const v = M.currentSlot(st, today); return v ? Number(v.day) : null; };
    const perDay = new Map();
    for (const st of items) perDay.set(dayOf(st), (perDay.get(dayOf(st)) || 0) + 1);
    let lastDay;
    for (const st of items) {
      const v = M.currentSlot(st, today);
      const d = dayOf(st);
      if (d !== lastDay) {
        ul.appendChild(el(`<li class="day-sep"><span class="grow">${d == null ? 'מזדמנים (בלי יום קבוע)' : `יום ${e(DAY_NAMES[d])}`}</span><span class="hint">${perDay.get(d)}</span></li>`));
        lastDay = d;
      }
      const li = el(`<li class="tap st-row"><span class="grow"><b>${e(st.name)}</b>${st.grade ? ` <span class="tag">${e(st.grade)}</span>` : ''}${st.aliases?.length ? ` <span class="hint">(${e(st.aliases.join(', '))})</span>` : ''}</span>
        <span class="muted" style="font-size:14px">${v ? `${e(DAY_NAMES[v.day])} ${e(v.time)} · ${e(lenLabel(v.len))}` : 'מזדמן'}</span>
        ${owed.has(st.id) ? `<span class="tag pay-tag" title="עוד לא שולם">₪ ${e(owedLabel(owed.get(st.id)))}</span>` : ''}
        <span class="calls">${callLinks(st, { short: true })}</span><span class="chev">‹</span></li>`);
      li.addEventListener('click', (ev) => { if (!ev.target.closest('a.call')) editStudent(app, st); });
      ul.appendChild(li);
    }
    groups.appendChild(box);
  }
  wrap.querySelector('[data-add]').addEventListener('click', () => editStudent(app, null));
  wrap.querySelector('[data-bulk]').addEventListener('click', () => bulkAdd(app));
  wrap.querySelector('[data-sharelist]').addEventListener('click', () => shareList(app));
  if (app.params.bulk) { app.params.bulk = false; setTimeout(() => bulkAdd(app), 30); }
}

function phoneField(name, label, value) {
  const href = telHref(value);
  return `<label class="field"><span>${e(label)}</span><span style="display:flex;gap:6px;align-items:center;margin:0">
    <input class="input" type="tel" inputmode="tel" name="${name}" value="${e(value)}" placeholder="050-0000000" dir="ltr" autocomplete="off" style="min-width:0">
    <a class="btn call" data-call="${name}" href="${e(href || '#')}" ${href ? '' : 'hidden'} aria-label="${e(label)}: חיוג" style="padding:9px 12px">📞</a></span></label>`;
}

const sortBySlot = (date) => (a, b) => {
  const va = M.currentSlot(a, date);
  const vb = M.currentSlot(b, date);
  if (!va || !vb) return va ? -1 : vb ? 1 : a.name.localeCompare(b.name, 'he');
  return va.day - vb.day || toMin(va.time) - toMin(vb.time);
};

function defaultFrom(s) {
  // A student belongs to the whole school year; days already reported are not changed after the fact.
  return s.settings.yearStart;
}

/**
 * Add (student = null) or edit a student.
 * opts: { name, day, time, len, from, onSaved(student, oneTimeOnly), oneTimeOption }
 */
export function editStudent(app, student, opts = {}) {
  const s = app.state;
  const today = todayISO();
  const isNew = !student;
  const v = student ? M.currentSlot(student, today) : null;
  const f = {
    name: student?.name || opts.name || '',
    aliases: (student?.aliases || []).join(', '),
    frame: student?.frame || 'yeshiva',
    day: v ? v.day : opts.day ?? s.settings.workDays[0],
    time: v ? v.time : opts.time || s.settings.dayStart,
    len: v ? Number(v.len) : Number(student?.len) || Number(opts.len) || 30,
    notes: student?.notes || '',
    phone: student?.phone || '',
    parentPhone: student?.parentPhone || '',
    parentName: student?.parentName || '',
    parentPhone2: student?.parentPhone2 || '',
    parentName2: student?.parentName2 || '',
    grade: student?.grade || '',
    noSlot: student ? !v : !!opts.oneTimeOption,
    price: student?.price || '',
  };
  const days = [...new Set([...s.settings.workDays.map(Number), Number(f.day)])].sort();
  const allDays = [0, 1, 2, 3, 4, 5].filter((d) => !days.includes(d));
  const body = el(`<div>
    <label class="field"><span>שם</span><input class="input" name="name" value="${e(f.name)}" autocomplete="off"></label>
    ${phoneField('phone', 'טלפון התלמיד', f.phone)}
    <div class="two">
      <label class="field"><span>שם הורה (לא חובה)</span><input class="input" name="parentName" value="${e(f.parentName)}" placeholder="למשל: רונית (אמא)" autocomplete="off"></label>
      ${phoneField('parentPhone', 'טלפון הורה', f.parentPhone)}
    </div>
    <div class="two" data-parent2 ${f.parentPhone2 || f.parentName2 ? '' : 'hidden'}>
      <label class="field"><span>שם הורה נוסף</span><input class="input" name="parentName2" value="${e(f.parentName2)}" placeholder="למשל: דני (אבא)" autocomplete="off"></label>
      ${phoneField('parentPhone2', 'טלפון הורה נוסף', f.parentPhone2)}
    </div>
    <button type="button" class="btn small ghost" data-addparent ${f.parentPhone2 || f.parentName2 ? 'hidden' : ''} style="margin:-4px 0 12px">+ הורה נוסף</button>
    <label class="field"><span>כיתה</span><input class="input" name="grade" value="${e(f.grade)}" placeholder="למשל: י׳2" autocomplete="off"></label>
    <label class="field"><span>כינויים (איך שאני כותב אותו לפעמים, מופרד בפסיקים)</span><input class="input" name="aliases" value="${e(f.aliases)}" placeholder="למשל: בני, בנימין כ."></label>
    <div class="field"><span>מסגרת</span><div class="seg" data-frame>${s.frames.map((fr) => `<button type="button" data-v="${e(fr.id)}" aria-pressed="${f.frame === fr.id}">${e(fr.name)}</button>`).join('')}</div></div>
    <label class="field" data-pricewrap ${M.perLessonFrame(s, f.frame) ? '' : 'hidden'}><span>מחיר לשיעור ₪ (לא חובה, כדי לראות סכומים)</span><input class="input" type="number" inputmode="numeric" min="0" step="5" name="price" value="${e(f.price)}" placeholder="למשל 150" dir="ltr"></label>
    <div class="field"><span>מתי לומד</span><div class="seg" data-kind>
      <button type="button" data-v="regular" aria-pressed="${!f.noSlot}">יום ושעה קבועים</button>
      <button type="button" data-v="occasional" aria-pressed="${f.noSlot}">מזדמן (כל פעם שעה אחרת)</button></div></div>
    <p class="hint" data-occhint ${f.noSlot ? '' : 'hidden'} style="margin-top:-6px">תלמיד מזדמן לא נכנס לבד לאף יום. כשיש שיעור מוסיפים אותו לאותו יום (בדיווח, בסידור יום, ביומן או בכתיבה: "${e(f.name || 'יוסי')} הגיע ב-17:30") ובוחרים שעה. השם מזוהה בכתיבה כמו של כל תלמיד.</p>
    <div class="field" data-regular><span>יום קבוע</span><div class="seg" data-day>${days.map((d) => `<button type="button" data-v="${d}" aria-pressed="${!f.noSlot && Number(f.day) === d}">${e(DAY_NAMES[d])}</button>`).join('')}
      ${allDays.length ? `<select class="input" data-otherday style="width:auto;min-height:38px;padding:4px 8px"><option value="">יום אחר…</option>${allDays.map((d) => `<option value="${d}">${e(DAY_NAMES[d])}</option>`).join('')}</select>` : ''}</div></div>
    <div class="two">
      <label class="field" data-regular><span>שעה קבועה</span><input class="input" type="time" step="300" name="time" value="${e(f.time)}" dir="ltr"></label>
      <div class="field"><span>אורך שיעור</span><div class="seg" data-len>${[30, 45, 60].map((n) => `<button type="button" data-v="${n}" aria-pressed="${f.len === n}">${n}</button>`).join('')}</div></div>
    </div>
    <div data-warn></div>
    ${!isNew ? `<label class="field" data-fromwrap hidden><span>השינוי ביום/שעה/אורך חל מתאריך (שיעורים שכבר עברו לא משתנים)</span><input class="input" type="date" name="from" value="${e(today)}"></label>` : ''}
    <label class="field"><span>הערות</span><textarea class="input" name="notes" rows="2">${e(f.notes)}</textarea></label>
    ${!isNew ? '<div data-history></div>' : ''}
  </div>`);
  const $ = (q) => body.querySelector(q);
  body.querySelectorAll('input[type=tel]').forEach((inp) => inp.addEventListener('input', () => {
    const href = telHref(inp.value);
    const a = $(`[data-call="${inp.name}"]`);
    a.hidden = !href;
    if (href) a.href = href;
  }));
  $('[data-addparent]').addEventListener('click', (ev) => {
    $('[data-parent2]').hidden = false;
    ev.currentTarget.hidden = true;
    $('[name=parentName2]').focus();
  });
  const press = (group, val) => body.querySelectorAll(`[data-${group}] button`).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v) === String(val)));
  const slotChanged = () => !isNew && v && (f.noSlot || Number(f.day) !== Number(v.day) || f.time !== v.time || Number(f.len) !== Number(v.len));
  const paintKind = () => {
    press('kind', f.noSlot ? 'occasional' : 'regular');
    body.querySelectorAll('[data-regular]').forEach((x) => { x.hidden = f.noSlot; });
    $('[data-occhint]').hidden = !f.noSlot;
  };
  const check = () => {
    const w = f.noSlot ? [] : M.overlaps(s, { day: f.day, time: f.time, len: f.len }, student?.id);
    $('[data-warn]').innerHTML = w.length ? `<div class="banner" style="background:var(--warn);color:var(--warn-ink)">⚠︎ חופף ל${e(w.map((x) => x.name).join(', '))} ב${e(DAY_NAMES[f.day])}</div>` : '';
    if ($('[data-fromwrap]')) $('[data-fromwrap]').hidden = !slotChanged();
  };
  body.addEventListener('click', (ev) => {
    const b = ev.target.closest('button[data-v]');
    if (!b) return;
    const g = b.parentElement.dataset;
    if ('frame' in g) { f.frame = b.dataset.v; press('frame', f.frame); $('[data-pricewrap]').hidden = !M.perLessonFrame(s, f.frame); }
    if ('kind' in g) {
      f.noSlot = b.dataset.v === 'occasional';
      paintKind();
      if (!f.noSlot) press('day', f.day);
    }
    if ('day' in g) {
      f.noSlot = false;
      f.day = Number(b.dataset.v);
      press('day', f.day);
      paintKind();
    }
    if ('len' in g) { f.len = Number(b.dataset.v); press('len', f.len); }
    check();
  });
  body.addEventListener('change', (ev) => {
    if (ev.target.name === 'time') { f.time = ev.target.value; check(); }
    if (ev.target.dataset.otherday != null && ev.target.value !== '') {
      f.day = Number(ev.target.value); f.noSlot = false;
      const seg = $('[data-day]');
      if (!seg.querySelector(`[data-v="${f.day}"]`)) seg.insertBefore(el(`<button type="button" data-v="${f.day}">${e(DAY_NAMES[f.day])}</button>`), ev.target);
      press('day', f.day); paintKind(); check();
    }
  });
  paintKind();
  check();

  if (!isNew) renderHistory(s, student, $('[data-history]'));

  const actions = [{
    label: isNew ? 'הוסף' : 'שמור', cls: 'primary', grow: true, onClick: (close) => {
      const name = $('[name=name]').value.trim();
      if (!name) { toast('צריך שם'); return; }
      const aliases = $('[name=aliases]').value.split(',').map((x) => x.trim()).filter(Boolean);
      const notes = $('[name=notes]').value.trim();
      const phone = $('[name=phone]').value.trim();
      const parentPhone = $('[name=parentPhone]').value.trim();
      const parentName = $('[name=parentName]').value.trim();
      const parentPhone2 = $('[name=parentPhone2]').value.trim();
      const parentName2 = $('[name=parentName2]').value.trim();
      const grade = $('[name=grade]').value.trim();
      const price = Number($('[name=price]').value) > 0 ? Number($('[name=price]').value) : null;
      const dupe = s.students.find((x) => x !== student && !x.deleted && norm(x.name) === norm(name));
      if (dupe && isNew && !confirm(`כבר יש תלמיד בשם ${dupe.name}. להוסיף עוד אחד?`)) return;
      let st = student;
      if (isNew) {
        st = M.addStudent(s, { name, aliases, frame: f.frame, notes, phone, parentPhone, grade, day: f.noSlot ? null : f.day, time: f.time, len: f.len, from: opts.from && opts.from < defaultFrom(s) ? opts.from : defaultFrom(s) });
        if (parentName) st.parentName = parentName;
        if (parentPhone2) st.parentPhone2 = parentPhone2;
        if (parentName2) st.parentName2 = parentName2;
        if (price) st.price = price;
        if (f.noSlot) st.len = f.len;
      } else {
        Object.assign(st, { name, aliases, frame: f.frame, notes, phone, parentPhone, parentName, parentPhone2, parentName2, grade, price });
        if (f.noSlot) {
          // Occasional from now on: no regular slot from the chosen date; lessons before it stay as they were.
          if (v) M.endSlot(st, $('[name=from]')?.value || today);
          st.len = f.len;
        } else if (slotChanged() || !v) M.setSlot(st, { day: f.day, time: f.time, len: f.len }, $('[name=from]')?.value || today);
      }
      app.save();
      close();
      toast(isNew ? `${name} נוסף ✓` : 'נשמר ✓');
      if (opts.onSaved) opts.onSaved(st, false);
      else app.render();
    },
  }];
  if (!isNew) {
    actions.push({
      label: 'הסר', cls: 'ghost danger', onClick: async (close) => {
        if (!await confirmDialog(`להסיר את ${student.name} מהרשימה מהיום והלאה? השיעורים שכבר דווחו נשארים בטבלה ובהיסטוריה.`, 'הסר', true)) return;
        student.deleted = true;
        student.deletedFrom = today;
        app.save();
        close();
        app.render();
      },
    });
  }
  actions.push({ label: 'ביטול', cls: 'ghost' });
  const sheet = openSheet({ title: isNew ? 'תלמיד חדש' : student.name, body, actions });
  if (!isNew) {
    const nb = el(`<button type="button" class="btn" style="margin-bottom:12px">📓 המחברת של ${e(student.name)}</button>`);
    nb.addEventListener('click', () => { sheet.close(); app.go('notebook', { who: student.id }); });
    body.insertBefore(nb, body.firstChild);
    if (M.perLessonFrame(s, student.frame || 'yeshiva')) {
      const u = M.unpaidByStudent(s, today).find((x) => x.student.id === student.id);
      const pb = el(`<button type="button" class="btn" style="margin:0 0 12px 8px">${u ? `💰 עוד לא שולם: ${e(owedLabel(u))}` : '💰 תשלומים: הכל שולם ✓'}</button>`);
      pb.addEventListener('click', () => { sheet.close(); openPayments(app, student.id, { onDone: () => app.render() }); });
      nb.after(pb);
    }
  }
  if (isNew && !f.name) setTimeout(() => $('[name=name]').focus(), 50);
}

function renderHistory(s, student, box) {
  const hist = M.studentHistory(s, student.id).filter((l) => l.status || l.summary || l.note);
  if (!hist.length) { box.innerHTML = '<p class="hint">עוד אין שיעורים מדווחים לתלמיד הזה.</p>'; return; }
  const reported = hist.filter((l) => l.status);
  const came = reported.filter((l) => M.countsAsCame(s, l.status)).length;
  const pct = reported.length ? Math.round((came / reported.length) * 100) : 0;
  box.innerHTML = `<div class="section-title" style="margin-top:6px">היסטוריה · הגיע ל-${came} מתוך ${reported.length} (${pct}%)</div>
    <ul class="list card">${hist.slice(0, 40).map((l) => `<li style="align-items:flex-start;flex-direction:column;gap:2px">
      <div style="display:flex;gap:8px;align-items:center;width:100%"><b style="font-size:14px">${e(fmtDay(l.date))}</b><span class="grow"></span>${chip(s, l.status)}</div>
      ${l.summary ? `<div>${e(l.summary)}</div>` : ''}
      ${l.note ? `<div class="muted" style="font-size:14px">${e(l.note)}</div>` : ''}
      ${(l.tasks || []).map((t) => `<div class="hint">${t.done ? '☑' : '☐'} ${e(t.text)}</div>`).join('')}
    </li>`).join('')}</ul>`;
}

// "שלמה שלישי 14:00 30" per line → students. The list one already has, pasted once.
export function parseBulk(text, s) {
  const out = [];
  for (const raw of text.split('\n')) {
    let line = raw.trim().replace(/^[-•*\d.)\s]+(?=[א-ת])/, '');
    if (!line) continue;
    // Phone and class first, so their digits are not taken for a time.
    // First number is the student's, a second one (or one after "הורים"/"אבא"/"אמא") is the parents'.
    const PHONE = /(?:\+972[-\s]?|0)[2-9]\d?[-\s]?\d{3}[-\s]?\d{4}/g;
    let phone = '';
    let parentPhone = '';
    for (const m of [...line.matchAll(PHONE)]) {
      const before = line.slice(0, m.index);
      if (/(?:הורים|אבא|אמא|הורה)\s*:?\s*$/.test(before) || phone) parentPhone = parentPhone || m[0].trim();
      else phone = m[0].trim();
    }
    line = line.replace(PHONE, ' ').replace(/(?:טלפון\s+)?(?:הורים|אבא|אמא|הורה)\s*:?(?=\s|$)/g, ' ').replace(/טלפון\s*:?/g, ' ');
    const gm = line.match(/(?:^|\s)כיתה\s+(\S+)/) || line.match(/(?:^|\s)(י["״][אב]\d?|(?:ט|י|יא|יב)['׳]\d?|(?:ט|י|יא|יב)\d)(?=\s|$|,)/);
    const grade = gm ? gm[1].replace(/,$/, '') : '';
    if (gm) line = line.replace(gm[0], ' ');
    line = line.replace(/\s+/g, ' ').trim();
    const dm = line.match(new RegExp(`(?:^|\\s)(?:יום\\s+)?(?:ב)?(${DAY_NAMES.join('|')})(?![\\u05D0-\\u05EA])`));
    const tm = line.match(/(\d{1,2}):(\d{2})|(?:^|\s)(\d{1,2})(?=\s|$)(?!\s*דק)/);
    const lm = line.match(/(\d{2,3})\s*(?:דק(?:ות|['׳])?|ד['׳])/) || line.match(/(?:^|\s)(30|45|60|90)(?=\s|$)/);
    const frame = /פרטי/.test(line) ? 'private' : /ישיבה/.test(line) ? 'yeshiva' : null;
    let name = line;
    const cut = [dm, tm].filter(Boolean).map((m) => m.index).sort((a, b) => a - b)[0];
    if (cut != null) name = line.slice(0, cut);
    name = name.replace(/[-–—:,]+\s*$/, '').replace(/\s*-\s*$/, '').trim();
    if (!name) continue;
    let time = null;
    if (tm) {
      let h = Number(tm[1] ?? tm[3]);
      const m = Number(tm[2] || 0);
      if (h <= 12 && h * 60 + m < toMin(s.settings.dayStart) - 90) h += 12;
      if (h <= 23) time = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    }
    let len = lm ? Number(lm[1]) : 30;
    if (tm && lm && lm.index === tm.index) len = 30;
    out.push({ name, day: dm ? DAY_NAMES.indexOf(dm[1]) : null, time, len, frame: frame || 'yeshiva', phone, parentPhone, grade });
  }
  return out;
}

function bulkAdd(app) {
  const s = app.state;
  const body = el(`<div>
    <p class="muted" style="margin-top:0">שורה לכל תלמיד: שם, יום, שעה, ואם רוצים גם אורך, כיתה, טלפון, טלפון הורים ו"פרטי". אפשר להדביק מהפתקים או מהאקסל.</p>
    <textarea class="input" rows="7" data-t placeholder="שלמה שלישי 14:00 30
בנימין שלישי 14:30 45
יוסף שלישי 15:15 כיתה י׳2
דוד שלישי 15:45 60 פרטי 050-1234567 הורים 052-7654321"></textarea>
    <div data-prev style="margin-top:10px"></div>
  </div>`);
  const ta = body.querySelector('[data-t]');
  const prev = body.querySelector('[data-prev]');
  let rows = [];
  const update = () => {
    rows = parseBulk(ta.value, s);
    prev.innerHTML = rows.length ? `<ul class="list card">${rows.map((r) => `<li><b class="grow">${e(r.name)}</b><span class="muted" style="font-size:14px">${r.day != null ? e(DAY_NAMES[r.day]) : '<span style="color:var(--danger)">בלי יום</span>'} ${e(r.time || '')} · ${r.len} דק׳${r.frame === 'private' ? ' · פרטי' : ''}${r.grade ? ` · ${e(r.grade)}` : ''}${r.phone ? ` · <span dir="ltr">${e(r.phone)}</span>` : ''}${r.parentPhone ? ` · הורים <span dir="ltr">${e(r.parentPhone)}</span>` : ''}</span></li>`).join('')}</ul>` : '';
  };
  ta.addEventListener('input', update);
  openSheet({
    title: 'הוספה מהירה',
    body,
    actions: [
      {
        label: 'הוסף את כולם', cls: 'primary', grow: true, onClick: (close) => {
          if (!rows.length) { toast('לא זיהיתי שמות'); return; }
          const from = defaultFrom(s);
          for (const r of rows) M.addStudent(s, { name: r.name, frame: r.frame, phone: r.phone, parentPhone: r.parentPhone, grade: r.grade, day: r.day, time: r.time || (r.day != null ? s.settings.dayStart : null), len: r.len, from });
          const days = new Set(rows.map((r) => r.day).filter((d) => d != null));
          for (const d of days) if (!s.settings.workDays.includes(d)) s.settings.workDays.push(d);
          s.settings.workDays.sort();
          app.save();
          close();
          toast(`${rows.length} תלמידים נוספו ✓`);
          app.render();
        },
      },
      { label: 'ביטול', cls: 'ghost' },
    ],
  });
  setTimeout(() => ta.focus(), 50);
}

export { fmtDate };

// A list of one day's students (name, class, time, phone) as text for WhatsApp: e.g. so students can call
// each other to swap a lesson once. The text can be edited before sending.
const fmtPhone = (p) => {
  const d = String(p || '').replace(/\D/g, '');
  return d.length === 10 ? `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}` : String(p || '').trim();
};

function toB64Url(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function shareList(app) {
  const s = app.state;
  const today = todayISO();
  const students = M.activeStudents(s, today).map((st) => ({ st, v: M.currentSlot(st, today) })).filter((x) => x.v);
  const days = [...new Set(students.map((x) => Number(x.v.day)))].sort();
  if (!days.length) { toast('אין תלמידים עם יום קבוע'); return; }
  const opt = {
    day: days.includes(new Date().getDay()) ? new Date().getDay() : days[0],
    frame: s.frames.some((f) => f.id === 'yeshiva') ? 'yeshiva' : '',
    grade: true, time: true, phone: true, swap: true, how: 'link',
  };
  const body = el(`<div>
    <div class="field"><span>איך לשלוח</span><div class="seg" data-o="how">
      <button type="button" data-v="link">קישור לדף עם כפתורי חיוג</button><button type="button" data-v="text">טקסט</button></div></div>
    <div class="field"><span>יום</span><div class="seg" data-o="day">${days.map((d) => `<button type="button" data-v="${d}">${e(DAY_NAMES[d])}</button>`).join('')}</div></div>
    <div class="field"><span>מסגרת</span><div class="seg" data-o="frame"><button type="button" data-v="">כולן</button>${s.frames.map((f) => `<button type="button" data-v="${e(f.id)}">${e(f.name)}</button>`).join('')}</div></div>
    <div class="field"><span>מה לכלול</span><div style="display:flex;flex-wrap:wrap;gap:6px 14px">
      <label><input type="checkbox" data-c="grade" checked> כיתה</label>
      <label><input type="checkbox" data-c="time" checked> שעה</label>
      <label data-phonewrap><input type="checkbox" data-c="phone" checked> טלפון</label>
      <label><input type="checkbox" data-c="swap" checked> שורה על החלפת שעות</label></div></div>
    <label class="field"><span>הטקסט (אפשר לערוך לפני השליחה)</span><textarea class="input" data-text rows="10" dir="rtl"></textarea></label>
    <p class="hint" data-count style="margin:-6px 2px 0"></p>
  </div>`);
  const $ = (q) => body.querySelector(q);
  const build = () => {
    body.querySelectorAll('[data-o] button').forEach((b) => b.setAttribute('aria-pressed', String(opt[b.parentElement.dataset.o]) === b.dataset.v));
    const rows = students
      .filter((x) => Number(x.v.day) === opt.day && (!opt.frame || (x.st.frame || 'yeshiva') === opt.frame))
      .sort((a, b) => toMin(a.v.time) - toMin(b.v.time));
    const frameName = opt.frame ? s.frames.find((f) => f.id === opt.frame)?.name : '';
    const lines = rows.map(({ st, v }) => [
      `${st.name}${opt.grade && st.grade ? ` (${st.grade})` : ''}`,
      opt.time ? v.time : '',
      opt.phone ? fmtPhone(st.phone) : '',
    ].filter(Boolean).join(' – '));
    const plainTitle = `שיעורי ${s.teacher.subject || 'נגינה'} – יום ${DAY_NAMES[opt.day]}${frameName ? ` · ${frameName}` : ''}`;
    const swapLine = 'רוצים להחליף שעה חד-פעמית? מתקשרים למישהו מהרשימה, מסכמים ביניכם, ומעדכנים אותי 🙏';
    $('[data-phonewrap]').hidden = opt.how === 'link'; // the link page is all about calling
    $('[data-c=phone]').checked = opt.phone;
    if (opt.how === 'link') {
      // The list travels inside the link (after #): the page shows it with a call button per student,
      // and nothing is stored on any server.
      const data = { t: plainTitle, r: rows.map(({ st, v }) => [st.name, opt.grade ? st.grade || '' : '', opt.time ? v.time : '', fmtPhone(st.phone)]) };
      if (opt.swap) data.n = swapLine;
      const url = `${new URL('list.html', location.href).href.split('#')[0]}#${toB64Url(JSON.stringify(data))}`;
      $('[data-text]').value = `*${plainTitle}* 🎸\nבקישור יש את כל התלמידים, ולחיצה על תלמיד מתקשרת אליו:\n${url}`;
    } else {
      $('[data-text]').value = `*${plainTitle}* 🎸\n\n${lines.join('\n')}${opt.swap ? `\n\n${swapLine}` : ''}`;
    }
    $('[data-count]').textContent = rows.length ? `${rows.length} תלמידים` : 'אין תלמידים ביום הזה במסגרת הזו';
  };
  body.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-o] button');
    if (!b) return;
    const k = b.parentElement.dataset.o;
    opt[k] = k === 'day' ? Number(b.dataset.v) : b.dataset.v;
    if (k === 'how' && b.dataset.v === 'link') opt.phone = true;
    build();
  });
  body.addEventListener('change', (ev) => {
    const k = ev.target.dataset.c;
    if (k) { opt[k] = ev.target.checked; build(); }
  });
  build();
  const text = () => $('[data-text]').value;
  const actions = [
    { label: '💬 וואטסאפ', cls: 'primary', grow: true, onClick: () => { window.open(`https://wa.me/?text=${encodeURIComponent(text())}`, '_blank', 'noopener'); } },
    { label: 'העתק', cls: '', onClick: async () => {
      try { await navigator.clipboard.writeText(text()); toast('הועתק ✓ אפשר להדביק בוואטסאפ'); } catch { $('[data-text]').select(); toast('סמנו והעתיקו את הטקסט'); }
    } },
  ];
  if (navigator.share) actions.push({ label: 'שיתוף…', cls: '', onClick: () => navigator.share({ text: text() }).catch(() => {}) });
  actions.push({ label: 'סגור', cls: 'ghost' });
  openSheet({ title: '📋 רשימה לשליחה', body, actions });
}
