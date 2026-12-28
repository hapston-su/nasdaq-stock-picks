// Called by the page's own script right after it loads: confirms that a real browser ran the page.
// POST /.netlify/functions/seen  { k: "<visit key from the nsp_v cookie>" }
// Only flips ran_js to true for a visit recorded in the last 10 minutes; reveals nothing.
export default async (request) => {
  const done = () => new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
  if (request.method !== 'POST') return done();
  const url = (process.env.SUPABASE_URL || '').trim().replace(/\/rest\/v1\/?$/, '').replace(/\/+$/, '');
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  let k = '';
  try { k = String((await request.json()).k || ''); } catch { /* ignore */ }
  if (!url || !key || !/^[0-9a-f-]{36}$/i.test(k)) return done();
  const since = encodeURIComponent(new Date(Date.now() - 10 * 60e3).toISOString());
  await fetch(`${url}/rest/v1/visits?visit_key=eq.${k}&visited_at=gte.${since}`, {
    method: 'PATCH',
    headers: { apikey: key, ...(key.startsWith('eyJ') ? { Authorization: `Bearer ${key}` } : {}), 'Content-Type': 'application/json', Prefer: 'return=minimal' },
    body: JSON.stringify({ ran_js: true }),
  }).catch(() => {});
  return done();
};
