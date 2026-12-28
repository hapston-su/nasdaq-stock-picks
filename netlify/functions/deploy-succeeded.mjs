// Runs automatically after every successful Netlify deploy.
// Posts the research team's new replies from data/desk_replies.json as comments in Supabase.
// Each reply has a unique key (post-<id> or c-<commentId>), so nothing is ever posted twice.
// Needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Netlify.
export const handler = async (event) => {
  const url = (process.env.SUPABASE_URL || '').trim().replace(/\/rest\/v1\/?$/, '').replace(/\/+$/, '');
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || !key) return { statusCode: 200, body: 'Supabase not configured; skipped' };
  let site = process.env.URL || 'https://nasdaq-stock-picks.netlify.app';
  try { const p = JSON.parse(event.body || '{}').payload || {}; site = p.deploy_ssl_url || p.ssl_url || site; } catch { /* keep default */ }
  const headers = { apikey: key, ...(key.startsWith('eyJ') ? { Authorization: `Bearer ${key}` } : {}), 'Content-Type': 'application/json' };

  let replies = [];
  try { replies = (await (await fetch(`${site}/data/desk_replies.json?t=${Date.now()}`)).json()).replies || []; } catch { return { statusCode: 200, body: 'No replies file' }; }
  const cutoff = Date.now() - 14 * 864e5;
  const fresh = replies.filter((r) => r && r.key && r.body && Date.parse(r.created_at || 0) > cutoff);
  if (!fresh.length) return { statusCode: 200, body: 'Nothing new' };

  const keys = fresh.map((r) => `"${String(r.key).replace(/"/g, '')}"`).join(',');
  const done = new Set((await (await fetch(`${url}/rest/v1/comments?select=desk_key&desk_key=in.(${encodeURIComponent(keys)})`, { headers })).json().catch(() => [])).map((x) => x.desk_key));
  let posted = 0, skipped = 0;
  for (const r of fresh) {
    if (done.has(r.key)) continue;
    const row = { is_desk: true, desk_key: String(r.key).slice(0, 40), body: String(r.body).slice(0, 4000), author_id: null,
      post_id: r.post_id ?? null, pick_id: r.pick_id ?? null, reply_to: r.reply_to ?? null };
    if ((row.post_id == null) === (row.pick_id == null)) { skipped++; continue; }
    const res = await fetch(`${url}/rest/v1/comments?on_conflict=desk_key`, { method: 'POST', headers: { ...headers, Prefer: 'resolution=ignore-duplicates,return=minimal' }, body: JSON.stringify(row) });
    if (res.ok) posted++; else skipped++; // e.g. the post or comment was deleted meanwhile
  }
  return { statusCode: 200, body: `Posted ${posted}, skipped ${skipped}` };
};
