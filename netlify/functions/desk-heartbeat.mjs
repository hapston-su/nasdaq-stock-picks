// Run log for the scheduled AI runs. Token-protected (DESK_TOKEN), GET so the tasks can call it with WebFetch.
//  Write: /.netlify/functions/desk-heartbeat?token=..&task=daily&run=<id>&stage=<step>&status=ok|info|warn|error|needs_human&edition=YYYY-MM-DD&note=<text>
//  Read:  /.netlify/functions/desk-heartbeat?token=..&list=1[&hours=72]   -> latest events (for the watchdog)
import { timingSafeEqual, createHash } from 'node:crypto';
const same = (a, b) => timingSafeEqual(createHash('sha256').update(String(a)).digest(), createHash('sha256').update(String(b)).digest());
const TASKS = ['daily', 'improve', 'watchdog', 'manual'], STATUSES = ['ok', 'info', 'warn', 'error', 'needs_human'];
export default async (request) => {
  const out = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } });
  const token = (process.env.DESK_TOKEN || '').trim();
  const url = (process.env.SUPABASE_URL || '').trim().replace(/\/rest\/v1\/?$/, '').replace(/\/+$/, '');
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!token || !url || !key) return out(500, { error: 'Not configured' });
  const q = new URL(request.url).searchParams;
  if (!same(q.get('token') || '', token)) { await new Promise((r) => setTimeout(r, 1000)); return out(401, { error: 'Wrong token' }); }
  const headers = { apikey: key, ...(key.startsWith('eyJ') ? { Authorization: `Bearer ${key}` } : {}), 'Content-Type': 'application/json' };
  try {
    if (q.get('list')) {
      const hours = Math.min(Math.max(Number(q.get('hours')) || 72, 1), 24 * 30);
      const since = encodeURIComponent(new Date(Date.now() - hours * 36e5).toISOString());
      const r = await fetch(`${url}/rest/v1/run_events?select=at,task,run_id,edition,stage,status,note&at=gte.${since}&order=at.desc&limit=300`, { headers });
      if (!r.ok) throw new Error(`${r.status} ${await r.text()}`);
      return out(200, { now: new Date().toISOString(), hours, events: await r.json() });
    }
    const task = q.get('task'), status = q.get('status') || 'info';
    if (!TASKS.includes(task) || !STATUSES.includes(status)) return out(400, { error: 'task or status not allowed' });
    const edition = /^\d{4}-\d{2}-\d{2}$/.test(q.get('edition') || '') ? q.get('edition') : null;
    const row = { task, status, edition, run_id: (q.get('run') || 'unknown').slice(0, 40), stage: (q.get('stage') || 'note').slice(0, 40), note: q.get('note') ? q.get('note').slice(0, 1000) : null };
    const r = await fetch(`${url}/rest/v1/run_events`, { method: 'POST', headers: { ...headers, Prefer: 'return=minimal' }, body: JSON.stringify(row) });
    if (!r.ok) throw new Error(`${r.status} ${await r.text()}`);
    return out(200, { saved: true });
  } catch (e) {
    return out(502, { error: 'Could not use the run log', detail: String(e.message || e).slice(0, 300) });
  }
};
