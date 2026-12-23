// Reads a public Google Calendar feed (ICS) into short rows: { s, e, t, st? }
// (first day, last day, title, start time in Israel when it isn't an all-day event).

const pad = (n) => String(n).padStart(2, '0');
const israel = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

function readDate(value) {
  const m = String(value || '').match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z?))?/);
  if (!m) return null;
  if (!m[4]) return { d: `${m[1]}-${m[2]}-${m[3]}` };
  if (!m[7]) return { d: `${m[1]}-${m[2]}-${m[3]}`, t: `${m[4]}:${m[5]}` };
  const p = Object.fromEntries(israel.formatToParts(new Date(Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5]))).map((x) => [x.type, x.value]));
  return { d: `${p.year}-${p.month}-${p.day}`, t: `${p.hour}:${p.minute}` };
}

function dayBefore(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  const x = new Date(Date.UTC(y, m - 1, d - 1));
  return `${x.getUTCFullYear()}-${pad(x.getUTCMonth() + 1)}-${pad(x.getUTCDate())}`;
}

const unescape = (s) => s.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').replace(/\s+/g, ' ').trim();

export function parseICS(text, from, to) {
  const body = String(text || '').replace(/\r/g, '').replace(/\n[ \t]/g, '');
  const out = [];
  for (const block of body.split('BEGIN:VEVENT').slice(1)) {
    const get = (k) => (block.match(new RegExp(`^${k}(?:;[^:\\n]*)?:(.*)$`, 'm')) || [])[1] || '';
    if (/CANCELLED/.test(get('STATUS'))) continue;
    const s = readDate(get('DTSTART'));
    const e = readDate(get('DTEND')) || s;
    const t = unescape(get('SUMMARY'));
    if (!s || !t) continue;
    let last = e.d;
    if (last > s.d && (!e.t || e.t === '00:00')) last = dayBefore(last); // the end is the day after
    if (last < s.d) last = s.d;
    if (last < from || s.d > to) continue;
    out.push({ s: s.d, e: last, t, ...(s.t ? { st: s.t } : {}) });
  }
  return out.sort((a, b) => (a.s < b.s ? -1 : a.s > b.s ? 1 : a.t < b.t ? -1 : 1));
}
