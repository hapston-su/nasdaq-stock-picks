// Password-protected read access to the visitor log.
// POST /.netlify/functions/visits  { password, days?, includeBots?, hideOwner? }
// Needs Netlify environment variables: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, LOG_PASSWORD.
// Also deletes log entries older than 90 days (data minimisation for GDPR).
import { timingSafeEqual, createHash } from 'node:crypto';

const RETENTION_DAYS = 90;
const json = (status, body) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' },
});
const same = (a, b) => {
  const ha = createHash('sha256').update(String(a)).digest(), hb = createHash('sha256').update(String(b)).digest();
  return timingSafeEqual(ha, hb);
};

export default async (request) => {
  if (request.method !== 'POST') return json(405, { error: 'Use POST' });
  const url = (process.env.SUPABASE_URL || '').trim().replace(/\/rest\/v1\/?$/, '').replace(/\/+$/, ''), key = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim(), pw = process.env.LOG_PASSWORD;
  if (!url || !key || !pw) return json(500, { error: 'The log is not configured yet (missing environment variables).' });
  let body = {};
  try { body = await request.json(); } catch { /* empty */ }
  if (!body.password || !same(body.password, pw)) {
    await new Promise((r) => setTimeout(r, 1200)); // slow down guessing
    return json(401, { error: 'Wrong password' });
  }
  // New-style secret keys (sb_secret_...) go in the apikey header only; legacy service_role JWTs also as Bearer.
  const headers = { apikey: key, ...(key.startsWith('eyJ') ? { Authorization: `Bearer ${key}` } : {}) };
  const cutoff = new Date(Date.now() - RETENTION_DAYS * 864e5).toISOString();
  await fetch(`${url}/rest/v1/visits?visited_at=lt.${encodeURIComponent(cutoff)}`, { method: 'DELETE', headers }).catch(() => {});

  const days = Math.min(Math.max(parseInt(body.days, 10) || 7, 1), RETENTION_DAYS);
  const since = new Date(Date.now() - days * 864e5).toISOString();
  const cols = 'visited_at,ip,country,region,city,path,referrer,user_agent,is_bot';
  const q = (c) => `${url}/rest/v1/visits?select=${c}&visited_at=gte.${encodeURIComponent(since)}&order=visited_at.desc&limit=5000`;
  let r = await fetch(q(cols + ',is_owner,ran_js,user_id,member_name,member_email'), { headers });
  if (!r.ok) r = await fetch(q(cols + ',is_owner,ran_js'), { headers }); // before 08_visit_members.sql is run
  if (!r.ok) r = await fetch(q(cols), { headers }); // before 04_visit_flags.sql is run
  if (!r.ok) {
    // Only shown after the correct password, so it is safe to explain what went wrong.
    const detail = (await r.text().catch(() => '')).slice(0, 300);
    let hint = '';
    if (r.status === 401 || r.status === 403) hint = 'Supabase rejected the key: check SUPABASE_SERVICE_ROLE_KEY in Netlify is the current secret key (sb_secret_...).';
    else if (r.status === 404 || /visits/.test(detail)) hint = 'The visits table was not found: run supabase/schema.sql in the Supabase SQL Editor.';
    return json(502, { error: `Could not read the log from the database (Supabase said ${r.status}). ${hint}`.trim(), detail });
  }
  // A visit counts as a likely bot if its browser name says so, or if a real browser never ran the page
  // (checked only for visits older than 2 minutes, so a fresh visit isn't flagged too early).
  const fresh = Date.now() - 2 * 60e3;
  const all = (await r.json()).map((v) => ({ ...v, likely_bot: !!v.is_bot || (v.ran_js === false && Date.parse(v.visited_at) < fresh) }));
  const hideOwner = body.hideOwner !== false, includeBots = !!body.includeBots;
  const membersOnly = !!body.membersOnly;
  const rows = all.filter((v) => (!hideOwner || !v.is_owner) && (includeBots || !v.likely_bot) && (!membersOnly || v.user_id));
  return json(200, { days, retentionDays: RETENTION_DAYS, rows: rows.slice(0, 2000),
    hidden: { own: all.filter((v) => v.is_owner).length, bots: all.filter((v) => v.likely_bot && !v.is_owner).length },
    flagsReady: all.some((v) => 'is_owner' in v) || !all.length,
    membersReady: all.some((v) => 'user_id' in v) || !all.length });
};
