// Called by the page's own script after it loads: confirms that a real browser ran the page,
// and, when the visitor is signed in, links the visit to their account (name + login email) for the owner's visitor log.
// POST /.netlify/functions/seen  { k: "<visit key from the nsp_v cookie>", token?: "<the member's own Supabase access token>" }
// The token is checked with Supabase Auth, so nobody can attach someone else's name. Reveals nothing.
export default async (request) => {
  const done = () => new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
  if (request.method !== 'POST') return done();
  const url = (process.env.SUPABASE_URL || '').trim().replace(/\/rest\/v1\/?$/, '').replace(/\/+$/, '');
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  let body = {};
  try { body = await request.json(); } catch { /* ignore */ }
  const k = String(body.k || ''), token = String(body.token || '');
  if (!url || !key || !/^[0-9a-f-]{36}$/i.test(k)) return done();
  const headers = { apikey: key, ...(key.startsWith('eyJ') ? { Authorization: `Bearer ${key}` } : {}), 'Content-Type': 'application/json' };
  const patch = { ran_js: true };
  if (token && token.length < 4000) {
    try {
      const u = await fetch(`${url}/auth/v1/user`, { headers: { apikey: key, Authorization: `Bearer ${token}` } });
      if (u.ok) {
        const user = await u.json();
        if (user?.id) {
          patch.user_id = user.id;
          patch.member_email = user.email ? String(user.email).slice(0, 200) : null;
          const p = await fetch(`${url}/rest/v1/profiles?select=display_name&id=eq.${user.id}`, { headers }).then((r) => (r.ok ? r.json() : [])).catch(() => []);
          patch.member_name = p[0]?.display_name || null;
        }
      }
    } catch { /* ignore: the visit is still confirmed */ }
  }
  // A visit can be linked within an hour (members often sign in after the page has loaded).
  const since = encodeURIComponent(new Date(Date.now() - 60 * 60e3).toISOString());
  const send = (b) => fetch(`${url}/rest/v1/visits?visit_key=eq.${k}&visited_at=gte.${since}`, { method: 'PATCH', headers: { ...headers, Prefer: 'return=minimal' }, body: JSON.stringify(b) });
  const r = await send(patch).catch(() => null);
  if (r && !r.ok && patch.user_id) await send({ ran_js: true }).catch(() => {}); // before 08_visit_members.sql is run
  return done();
};
