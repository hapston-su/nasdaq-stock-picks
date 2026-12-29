// Called by the AI teams right after they push data/desk_replies.json or data/proposals.json to GitHub
// (those commits don't trigger a Netlify deploy, to save credits).
// GET /.netlify/functions/desk-sync?token=<DESK_TOKEN>&ref=<commit sha>
// Reads the files from GitHub at that exact commit and copies replies/proposals into Supabase. Safe to call repeatedly.
import { timingSafeEqual, createHash } from 'node:crypto';
import { syncDeskData } from '../lib/sync.mjs';
const same = (a, b) => timingSafeEqual(createHash('sha256').update(String(a)).digest(), createHash('sha256').update(String(b)).digest());
export default async (request) => {
  const out = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } });
  const token = (process.env.DESK_TOKEN || '').trim();
  const q = new URL(request.url).searchParams;
  if (!token) return out(500, { error: 'DESK_TOKEN not configured' });
  if (!same(q.get('token') || '', token)) { await new Promise((r) => setTimeout(r, 1000)); return out(401, { error: 'Wrong token' }); }
  const ref = /^[0-9a-f]{7,40}$/i.test(q.get('ref') || '') ? q.get('ref') : 'main';
  const log = await syncDeskData(`https://raw.githubusercontent.com/hapston-su/nasdaq-stock-picks/${ref}`);
  return out(200, { ref, result: log });
};
