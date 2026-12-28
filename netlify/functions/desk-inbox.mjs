// Read-only list of members' posts and comments that the research team has not answered yet.
// GET /.netlify/functions/desk-inbox  -> { items: [...] } (oldest first, max 30, last 7 days)
// Everything here is already public on the site (posts, comments, display names); no emails or ids of users.
// Needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Netlify.
const DAYS = 7, MAX = 30;
export default async () => {
  const url = (process.env.SUPABASE_URL || '').trim().replace(/\/rest\/v1\/?$/, '').replace(/\/+$/, '');
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const out = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  if (!url || !key) return out(500, { error: 'Not configured' });
  const headers = { apikey: key, ...(key.startsWith('eyJ') ? { Authorization: `Bearer ${key}` } : {}) };
  const get = async (path) => { const r = await fetch(`${url}/rest/v1/${path}`, { headers }); if (!r.ok) throw new Error(`${r.status} ${await r.text()}`); return r.json(); };
  const since = encodeURIComponent(new Date(Date.now() - DAYS * 864e5).toISOString());
  try {
    const posts = await get(`posts?select=id,title,body,ticker,created_at,author:profiles(display_name)&created_at=gte.${since}&order=created_at.asc&limit=200`);
    const comments = await get(`comments?select=id,body,created_at,post_id,pick_id,reply_to,is_desk,desk_key,author:profiles(display_name)&created_at=gte.${since}&order=created_at.asc&limit=1000`);
    const answered = new Set(comments.filter((c) => c.is_desk && c.desk_key).map((c) => c.desk_key));
    const thread = (c) => comments.filter((x) => (c.post_id ? x.post_id === c.post_id : x.pick_id === c.pick_id) && x.id < c.id).slice(-5)
      .map((x) => ({ id: x.id, by: x.is_desk ? 'Research team (AI)' : x.author?.display_name || 'member', body: x.body.slice(0, 600) }));
    const postById = new Map(posts.map((p) => [p.id, p]));
    const items = [];
    for (const p of posts) if (!answered.has(`post-${p.id}`)) items.push({ key: `post-${p.id}`, kind: 'post', post_id: p.id, created_at: p.created_at, by: p.author?.display_name || 'member', title: p.title, ticker: p.ticker, body: p.body.slice(0, 3000) });
    for (const c of comments) {
      if (c.is_desk || answered.has(`c-${c.id}`)) continue; // only members' comments
      const post = c.post_id ? postById.get(c.post_id) : null;
      items.push({ key: `c-${c.id}`, kind: 'comment', comment_id: c.id, post_id: c.post_id, pick_id: c.pick_id, created_at: c.created_at, by: c.author?.display_name || 'member',
        on: c.post_id ? `forum post #${c.post_id}${post ? ': ' + post.title : ''}` : `pick ${c.pick_id}`, body: c.body.slice(0, 2000), earlier_in_thread: thread(c) });
    }
    items.sort((a, b) => a.created_at.localeCompare(b.created_at));
    return out(200, { generated_at: new Date().toISOString(), window_days: DAYS, total_unanswered: items.length, items: items.slice(0, MAX) });
  } catch (e) {
    return out(502, { error: 'Could not read posts and comments', detail: String(e.message || e).slice(0, 300) });
  }
};
