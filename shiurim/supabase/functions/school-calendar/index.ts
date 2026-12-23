// The high school's public calendar, one Google Calendar per grade. A browser may not read those feeds
// directly (no CORS), so this reads the fixed list below and returns it in short form.
// Public data only: it takes no input and touches no table.
import { parseICS } from './parse.js';

const G = 'group.calendar.google.com';
const FEEDS: Record<string, string> = {
  vac: `2fu743290v4ud607m690blv9eo@${G}`,
  all: `0kn3f319uvd8s58velafstfhok@${G}`,
  open: `5ic6f7llkt3b4qjcrn156e65mg@${G}`,
  'ט': `hfr6lc2qp4pb8ud21aum17tjog@${G}`,
  'י': `021504kfl4u6mmrik1295ouk6o@${G}`,
  'יא': `qhmcoipd3gguup4f5jvg099qhc@${G}`,
  'יב': `bkaip7e57dq4o1q1hst4cuo1ks@${G}`,
};
const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'apikey, authorization, content-type',
  'Content-Type': 'application/json; charset=utf-8',
};
let cache: { at: number; body: string } | null = null;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers });
  if (cache && Date.now() - cache.at < 3 * 3600e3) return new Response(cache.body, { headers });
  const now = new Date();
  const y = now.getUTCMonth() >= 6 ? now.getUTCFullYear() : now.getUTCFullYear() - 1; // the school year
  const cals: Record<string, unknown> = {};
  await Promise.all(Object.entries(FEEDS).map(async ([k, id]) => {
    try {
      const r = await fetch(`https://calendar.google.com/calendar/ical/${encodeURIComponent(id)}/public/basic.ics`);
      const text = r.ok ? await r.text() : '';
      if (text.includes('BEGIN:VCALENDAR')) cals[k] = parseICS(text, `${y}-08-15`, `${y + 1}-08-31`);
    } catch { /* that one stays as the app has it */ }
  }));
  const body = JSON.stringify({ at: now.toISOString(), cals });
  if (Object.keys(cals).length === Object.keys(FEEDS).length) cache = { at: Date.now(), body };
  return new Response(body, { headers });
});
