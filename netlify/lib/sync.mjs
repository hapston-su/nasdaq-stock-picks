// Shared by deploy-succeeded.mjs and desk-sync.mjs: copies the AI team's committed files into Supabase.
//  - data/desk_replies.json -> research-team replies as comments marked "AI" (each key once only)
//  - data/proposals.json    -> improvement proposals (agent fields only; the admin's decision is never overwritten)
// `base` is where the data files are read from: a GitHub raw URL (optionally pinned to a commit) or the deployed site.
export async function syncDeskData(base) {
  const url = (process.env.SUPABASE_URL || '').trim().replace(/\/rest\/v1\/?$/, '').replace(/\/+$/, '');
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || !key) return ['Supabase not configured; skipped'];
  const headers = { apikey: key, ...(key.startsWith('eyJ') ? { Authorization: `Bearer ${key}` } : {}), 'Content-Type': 'application/json' };
  const load = async (path) => { try { const r = await fetch(`${base}/${path}?t=${Date.now()}`, { cache: 'no-store' }); return r.ok ? await r.json() : null; } catch { return null; } };
  const log = [];

  const repliesFile = await load('data/desk_replies.json');
  const cutoff = Date.now() - 120 * 864e5; // long window so replies saved during an outage are still posted afterwards
  const fresh = (repliesFile?.replies || []).filter((r) => r && r.key && r.body && Date.parse(r.created_at || 0) > cutoff);
  if (fresh.length) {
    const keys = fresh.map((r) => `"${String(r.key).replace(/"/g, '')}"`).join(',');
    const existing = await fetch(`${url}/rest/v1/comments?select=desk_key&desk_key=in.(${encodeURIComponent(keys)})`, { headers }).then((r) => (r.ok ? r.json() : [])).catch(() => []);
    const done = new Set(existing.map((x) => x.desk_key));
    let posted = 0, skipped = 0;
    for (const r of fresh) {
      if (done.has(r.key)) continue;
      const row = { is_desk: true, desk_key: String(r.key).slice(0, 40), body: String(r.body).slice(0, 4000), author_id: null, post_id: r.post_id ?? null, pick_id: r.pick_id ?? null, reply_to: r.reply_to ?? null };
      if ((row.post_id == null) === (row.pick_id == null)) { skipped++; continue; }
      const res = await fetch(`${url}/rest/v1/comments?on_conflict=desk_key`, { method: 'POST', headers: { ...headers, Prefer: 'resolution=ignore-duplicates,return=minimal' }, body: JSON.stringify(row) });
      if (res.ok) posted++; else skipped++;
    }
    log.push(`replies: posted ${posted}, skipped ${skipped}`);
  }

  const propFile = await load('data/proposals.json');
  const props = (propFile?.proposals || []).filter((p) => p && /^[a-z0-9-]{3,60}$/.test(p.key || '') && p.title && p.suggestion);
  if (props.length) {
    const rows = props.map((p) => ({
      key: p.key, title: String(p.title).slice(0, 200), problem: p.problem ?? null, suggestion: String(p.suggestion).slice(0, 4000),
      impact: p.impact ?? null, effort: p.effort ?? null, risk: p.risk ?? null,
      feedback_ids: Array.isArray(p.feedback_ids) ? p.feedback_ids.filter(Number.isInteger) : [],
      work_status: ['not_started', 'pr_open', 'merged', 'closed'].includes(p.work_status) ? p.work_status : 'not_started',
      pr_url: p.pr_url ?? null, agent_note: p.agent_note ?? null, ...(p.created_at ? { created_at: p.created_at } : {}),
    }));
    const res = await fetch(`${url}/rest/v1/proposals?on_conflict=key`, { method: 'POST', headers: { ...headers, Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(rows) });
    log.push(`proposals: ${res.ok ? 'synced ' + rows.length : 'failed ' + res.status}`);
  }
  const reviewed = (propFile?.reviewed_only || []).map((r) => r && r.feedback_id).filter(Number.isInteger);
  if (reviewed.length) {
    const res = await fetch(`${url}/rest/v1/feedback?id=in.(${reviewed.join(',')})&status=eq.new`, { method: 'PATCH', headers: { ...headers, Prefer: 'return=minimal' }, body: JSON.stringify({ status: 'reviewed' }) });
    log.push(`feedback marked reviewed: ${res.ok ? reviewed.length : 'failed ' + res.status}`);
  }
  return log.length ? log : ['Nothing new'];
}
