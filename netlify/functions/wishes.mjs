// Public, read-only JSON of the readers' top 25 wishes (last 7 days).
// Used by the daily research task: GET /.netlify/functions/wishes
// Needs Netlify environment variables SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.
export default async () => {
  const url = (process.env.SUPABASE_URL || '').trim().replace(/\/rest\/v1\/?$/, '').replace(/\/+$/, ''), key = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const out = (status, body) => new Response(JSON.stringify(body), {
    status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300' },
  });
  if (!url || !key) return out(500, { error: 'Not configured' });
  const headers = { apikey: key, ...(key.startsWith('eyJ') ? { Authorization: `Bearer ${key}` } : {}) };
  const r = await fetch(`${url}/rest/v1/wish_ranking?select=ticker,votes_7d,votes_today,voters`, { headers });
  if (!r.ok) return out(502, { error: 'Could not read the wishlist' });
  const rows = await r.json();
  return out(200, { window_days: 7, generated_at: new Date().toISOString(), top: rows.map((x, i) => ({ rank: i + 1, ...x })) });
};
