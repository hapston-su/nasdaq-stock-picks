// Password-protected read access to the visitor log.
// POST /.netlify/functions/visits  { password, days?, includeBots? }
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
  let q = `${url}/rest/v1/visits?select=visited_at,ip,country,region,city,path,referrer,user_agent,is_bot&visited_at=gte.${encodeURIComponent(since)}&order=visited_at.desc&limit=2000`;
  if (!body.includeBots) q += '&is_bot=eq.false';
  const r = await fetch(q, { headers });
  if (!r.ok) {
    // Only shown after the correct password, so it is safe to explain what went wrong.
    const detail = (await r.text().catch(() => '')).slice(0, 300);
    let hint = '';
    if (r.status === 401 || r.status === 403) hint = 'Supabase rejected the key: check SUPABASE_SERVICE_ROLE_KEY in Netlify is the current secret key (sb_secret_...).';
    else if (r.status === 404 || /visits/.test(detail)) hint = 'The visits table was not found: run supabase/schema.sql in the Supabase SQL Editor.';
    return json(502, { error: `Could not read the log from the database (Supabase said ${r.status}). ${hint}`.trim(), detail });
  }
  return json(200, { days, retentionDays: RETENTION_DAYS, rows: await r.json() });
};
