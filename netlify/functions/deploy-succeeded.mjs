// Runs automatically after every successful Netlify deploy (code changes only; data-only commits skip the build).
// Data-only updates are synced by /.netlify/functions/desk-sync instead.
import { syncDeskData } from '../lib/sync.mjs';
export const handler = async (event) => {
  let site = process.env.URL || 'https://nasdaq-stock-picks.netlify.app';
  try { const p = JSON.parse(event.body || '{}').payload || {}; site = p.deploy_ssl_url || p.ssl_url || site; } catch { /* keep default */ }
  return { statusCode: 200, body: (await syncDeskData(site)).join('; ') };
};
