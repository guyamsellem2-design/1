// A whole day with no studies for a justified reason (elections, a sports day, a school event…): like a
// holiday. The day's lessons come off, the reason shows in the holidays column of the table, and nothing
// of that day counts in the hours. It can be brought back from the table (the holidays column).

import { escapeHtml as e, fmtDay } from './util.js';
import * as M from './model.js';
import { el, openSheet, toast } from './ui.js';

const REASONS = ['בחירות', 'יום ספורט', 'אסיפת הורים', 'מבחנים', 'טיול שנתי', 'אירוע בישיבה'];

// Resolves to true when the day was marked.
export function askDayOff(app, date) {
  const s = app.state;
  const day = M.getDay(s, date);
  const reported = day.lessons.filter((l) => l.status).length;
  return new Promise((resolve) => {
    let done = false;
    const body = el(`<div>
      <p style="margin:-4px 0 10px">כל השיעורים של ${e(fmtDay(date))} יורדו, היום יסומן בטבלה כמו חופשה, <b>ולא ייספר בשעות</b>.</p>
      ${reported ? `<div class="banner" style="margin:0 0 10px;background:var(--warn);color:var(--warn-ink)">⚠︎ ${reported === 1 ? 'שיעור אחד כבר דווח' : `${reported} שיעורים כבר דווחו`} ביום הזה, והדיווח יימחק.</div>` : ''}
      <div class="field"><span>הסיבה</span>
        <div class="seg" data-reasons style="flex-wrap:wrap">${REASONS.map((r) => `<button type="button" data-r="${e(r)}">${e(r)}</button>`).join('')}</div>
        <input class="input" data-reason placeholder="או לכתוב סיבה אחרת" style="margin-top:8px" autocomplete="off"></div>
      <p class="hint" style="margin:0">טעית? אפשר להחזיר את היום מהטבלה, בעמודת החופשות (למחוק את הסיבה).</p>
    </div>`);
    const input = body.querySelector('[data-reason]');
    body.querySelector('[data-reasons]').addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-r]');
      if (!b) return;
      input.value = b.dataset.r;
      body.querySelectorAll('[data-r]').forEach((x) => x.setAttribute('aria-pressed', x === b));
    });
    openSheet({
      title: '🚫 יום בלי לימודים',
      body,
      actions: [
        {
          label: 'סמן יום בלי לימודים', cls: 'primary', grow: true, onClick: (close) => {
            const reason = input.value.trim() || 'אין לימודים';
            M.cancelDay(s, date, reason);
            app.save();
            done = true;
            close();
            toast(`${fmtDay(date)}: ${reason}. לא נספר בשעות ✓`);
            resolve(true);
          },
        },
        { label: 'ביטול', cls: 'ghost' },
      ],
      onClose: () => { if (!done) resolve(false); },
    });
  });
}
