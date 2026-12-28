// Records each page load (date/time, IP, location, page, browser) into the private
// Supabase `visits` table. Runs on Netlify's edge, so the IP and location come from
// Netlify itself and never pass through the visitor's browser code.
// Extras (after supabase/04_visit_flags.sql):
//  - is_owner: the browser carries the nsp_owner cookie (set when the admin signs in or opens the log)
//  - visit_key + ran_js: a short-lived cookie lets the page confirm a real browser ran it
//    (/.netlify/functions/seen); link scanners and most bots never do.
// Needs Netlify environment variables: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY.

const BOT = /bot|crawl|spider|slurp|preview|facebookexternalhit|embedly|monitor|curl|wget|python-requests|headless|lighthouse|pingdom|uptime/i;

export default async (request, context) => {
  const url = (Netlify.env.get('SUPABASE_URL') || '').trim().replace(/\/rest\/v1\/?$/, '').replace(/\/+$/, '');
  const key = (Netlify.env.get('SUPABASE_SERVICE_ROLE_KEY') || '').trim();
  if (!url || !key || request.method !== 'GET') return context.next();

  const ua = request.headers.get('user-agent') || '';
  const cookies = request.headers.get('cookie') || '';
  const geo = context.geo || {};
  const visitKey = crypto.randomUUID();
  const base = {
    ip: context.ip || null,
    country: geo.country?.name || geo.country?.code || null,
    region: geo.subdivision?.name || null,
    city: geo.city || null,
    path: new URL(request.url).pathname,
    referrer: (request.headers.get('referer') || '').slice(0, 500) || null,
    user_agent: ua.slice(0, 500),
    is_bot: BOT.test(ua),
  };
  const extra = { is_owner: /(?:^|;\s*)nsp_owner=1(?:;|$)/.test(cookies), visit_key: visitKey, ran_js: false };
  const headers = { apikey: key, ...(key.startsWith('eyJ') ? { Authorization: `Bearer ${key}` } : {}), 'Content-Type': 'application/json', Prefer: 'return=minimal' };
  const post = (row) => fetch(`${url}/rest/v1/visits`, { method: 'POST', headers, body: JSON.stringify(row) });
  // If 04_visit_flags.sql hasn't been run yet, the extra columns are rejected: save the basic row instead.
  const save = post({ ...base, ...extra }).then((r) => (r.ok ? r : post(base))).catch(() => {});
  if (typeof context.waitUntil === 'function') context.waitUntil(save); else await save;

  const res = await context.next();
  res.headers.append('set-cookie', `nsp_v=${visitKey}; Max-Age=600; Path=/; SameSite=Lax; Secure`);
  return res;
};

export const config = { path: ['/', '/index.html'] };
