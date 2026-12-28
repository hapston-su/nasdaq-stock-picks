// For the AI site-improvement team only: members' new feedback and the status of all proposals.
// GET /.netlify/functions/desk-feedback?token=<DESK_TOKEN>
// Feedback is private, so this needs the DESK_TOKEN environment variable to match. No emails are returned.
// Needs SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and DESK_TOKEN in Netlify.
import { timingSafeEqual, createHash } from 'node:crypto';
const same = (a, b) => timingSafeEqual(createHash('sha256').update(String(a)).digest(), createHash('sha256').update(String(b)).digest());

export default async (request) => {
  const out = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } });
  const url = (process.env.SUPABASE_URL || '').trim().replace(/\/rest\/v1\/?$/, '').replace(/\/+$/, '');
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const token = (process.env.DESK_TOKEN || '').trim();
  if (!url || !key || !token) return out(500, { error: 'Not configured (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, DESK_TOKEN)' });
  const given = new URL(request.url).searchParams.get('token') || '';
  if (!given || !same(given, token)) { await new Promise((r) => setTimeout(r, 1000)); return out(401, { error: 'Wrong token' }); }
  const headers = { apikey: key, ...(key.startsWith('eyJ') ? { Authorization: `Bearer ${key}` } : {}) };
  const get = async (p) => { const r = await fetch(`${url}/rest/v1/${p}`, { headers }); if (!r.ok) throw new Error(`${r.status} ${(await r.text()).slice(0, 200)}`); return r.json(); };
  try {
    const feedback = await get('feedback?select=id,category,body,page,created_at,status,author:profiles(display_name)&status=eq.new&order=created_at.asc&limit=100');
    const proposals = await get('proposals?select=key,title,suggestion,feedback_ids,decision,decision_note,decided_at,work_status,pr_url,agent_note,created_at&order=created_at.desc&limit=200');
    return out(200, {
      generated_at: new Date().toISOString(),
      new_feedback: feedback.map((f) => ({ id: f.id, category: f.category, page: f.page, by: f.author?.display_name || 'member', created_at: f.created_at, body: f.body })),
      proposals,
    });
  } catch (e) {
    return out(502, { error: 'Could not read feedback', detail: String(e.message || e) });
  }
};
