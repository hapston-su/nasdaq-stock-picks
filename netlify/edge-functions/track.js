// Records each page load (date/time, IP, location, page, browser) into the private
// Supabase `visits` table. Runs on Netlify's edge, so the IP and location come from
// Netlify itself and never pass through the visitor's browser code.
// Needs Netlify environment variables: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY.

const BOT = /bot|crawl|spider|slurp|preview|facebookexternalhit|embedly|monitor|curl|wget|python-requests|headless/i;

export default async (request, context) => {
  const url = (Netlify.env.get('SUPABASE_URL') || '').trim().replace(/\/rest\/v1\/?$/, '').replace(/\/+$/, '');
  const key = (Netlify.env.get('SUPABASE_SERVICE_ROLE_KEY') || '').trim();
  if (url && key && request.method === 'GET') {
    const ua = request.headers.get('user-agent') || '';
    const geo = context.geo || {};
    const row = {
      ip: context.ip || null,
      country: geo.country?.name || geo.country?.code || null,
      region: geo.subdivision?.name || null,
      city: geo.city || null,
      path: new URL(request.url).pathname,
      referrer: (request.headers.get('referer') || '').slice(0, 500) || null,
      user_agent: ua.slice(0, 500),
      is_bot: BOT.test(ua),
    };
    const save = fetch(`${url}/rest/v1/visits`, {
      method: 'POST',
      headers: { apikey: key, ...(key.startsWith('eyJ') ? { Authorization: `Bearer ${key}` } : {}), 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify(row),
    }).catch(() => {});
    // Don't make the visitor wait for the log write.
    if (typeof context.waitUntil === 'function') context.waitUntil(save); else await save;
  }
  return context.next();
};

export const config = { path: ['/', '/index.html'] };
