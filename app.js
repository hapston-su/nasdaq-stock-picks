// Nasdaq Pick of the Day — static front end.
// Picks come from data/*.json (committed daily by the research team).
// Accounts, forum posts and comments live in Supabase (see supabase/schema.sql).

const cfg = window.SITE_CONFIG || {};
const view = document.getElementById('view');
const state = { calls: [], briefs: [], sb: null, session: null, profile: null, historyFilter: 'All', showAll: false };

/* ---------------- small helpers ---------------- */
function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) n.append(k instanceof Node ? k : document.createTextNode(String(k)));
  return n;
}
const usd = (v) => (v == null || isNaN(v) ? '—' : '$' + Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const pct = (v, d = 1) => (v == null || isNaN(v) ? '—' : (v > 0 ? '+' : '') + Number(v).toFixed(d) + '%');
const tone = (v) => (v == null ? '' : v > 0 ? 'up' : v < 0 ? 'down' : '');
const fmtDate = (s) => { if (!s) return '—'; const d = new Date(String(s).slice(0, 10) + 'T12:00:00Z'); return isNaN(d) ? s : d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }); };
const fmtTime = (s) => new Date(s).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const pill = (text, kind) => el('span', { class: 'pill pill-' + String(kind || text).toLowerCase(), text });
const CALL_LABEL = { Long: 'Expect up', Short: 'Expect down', Avoid: 'Stay away' };
const CALL_HELP = { Long: 'The team expects the price to rise over the next 5 trading days.', Short: 'The team expects the price to fall over the next 5 trading days.', Avoid: 'The team sees no good reason to buy this week.' };
const OUT_LABEL = { Correct: 'Right', Wrong: 'Wrong', Flat: 'No clear move', Open: 'Waiting' };
const CONF_HELP = { High: 'the price chart, the company numbers and the news all point the same way', Medium: 'most signals agree, but not all', Low: 'the signals disagree, so this is a weak view' };
const callPill = (k) => el('span', { class: 'pill pill-' + String(k).toLowerCase(), title: CALL_HELP[k] || '', text: CALL_LABEL[k] || k });
const outPill = (k) => el('span', { class: 'pill pill-' + String(k || 'Open').toLowerCase(), text: OUT_LABEL[k || 'Open'] || k });
const confPill = (k) => el('span', { class: 'pill', title: CONF_HELP[k] || '', text: 'Confidence: ' + String(k || '').toLowerCase() });
const INDEX_HELP = { 'Nasdaq Composite': 'mostly tech companies', 'Nasdaq-100': '100 biggest Nasdaq companies', 'S&P 500': '500 biggest US companies', 'Dow Jones': '30 well-known US companies' };
function callSentence(c) {
  const n = c.company || c.ticker;
  if (c.call === 'Long') return `In short: the team expects ${n} shares to go up over the next week (5 trading days).`;
  if (c.call === 'Short') return `In short: the team expects ${n} shares to go down over the next week (5 trading days).`;
  return `In short: the team sees no good reason to buy ${n} this week. “Stay away” counts as right if the price does not rise more than 1%.`;
}
const changedPill = (c) => (c.changed_view ? el('span', { class: 'pill pill-changed', title: `Changed view: was “${CALL_LABEL[c.changed_view.previous_call] || c.changed_view.previous_call}” on ${fmtDate(c.changed_view.previous_date)}`, text: 'Changed view' }) : null);
function changedBox(c) {
  const v = c.changed_view;
  if (!v) return null;
  return el('div', { class: 'note changed-box' },
    el('b', { text: `Changed view: ` }), `on ${fmtDate(v.previous_date)} the team said “${CALL_LABEL[v.previous_call] || v.previous_call}” at ${usd(v.previous_entry)}. Now it says “${CALL_LABEL[c.call] || c.call}” at ${usd(c.entry)}. `,
    el('span', { text: v.reason || '' }), ' ',
    v.previous_id ? el('a', { href: '#call/' + v.previous_id }, 'See the earlier call') : null,
    el('div', { class: 'meta', style: 'margin-top:4px', text: 'Both calls are judged separately, each from its own starting price.' }));
}
const plainOf = (c) => c.simple_summary || c.thesis || '';
function levels(c) {
  const tt = toTarget(c), box = (label, v, extra) => el('div', {}, el('span', { class: 'stat-label', text: label }), el('b', { text: usd(v) }), extra || null);
  return [el('div', { class: 'levels' }, box('Price when picked', c.entry), box('Hoped-for price', c.target, el('span', { class: 'stat-sub ' + tone(c.call === 'Short' ? -tt : tt), text: pct(tt) })), box('Give-up price', c.stop)),
    el('p', { class: 'meta', text: 'The give-up price is where the idea is clearly failing. Both prices are only guides: the result is judged on the price after 5 trading days.' })];
}
const safeUrl = (u) => (/^https?:\/\//i.test(u) ? u : null);
const callReturn = (c) => (c.return_pct == null ? null : c.call === 'Long' ? c.return_pct : c.call === 'Short' ? -c.return_pct : null);
const toTarget = (c) => (c.target && c.entry ? ((c.target - c.entry) / c.entry) * 100 : null);

function stats(list) {
  const scored = list.filter((c) => c.outcome);
  const right = scored.filter((c) => c.outcome === 'Correct').length;
  const traded = scored.filter((c) => callReturn(c) != null);
  const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  return {
    scored: scored.length, right, wrong: scored.filter((c) => c.outcome === 'Wrong').length,
    flat: scored.filter((c) => c.outcome === 'Flat').length,
    hit: scored.length ? Math.round((right / scored.length) * 100) : null,
    avgRet: avg(traded.map(callReturn)), avgSpy: avg(traded.filter((c) => c.spy_return_pct != null).map((c) => c.spy_return_pct)),
    open: list.filter((c) => !c.outcome).length,
  };
}
function statCard(label, value, sub, cls) {
  return el('div', { class: 'card' }, el('div', { class: 'stat-label', text: label }), el('div', { class: 'stat-value ' + (cls || ''), text: value }), sub ? el('div', { class: 'stat-sub', text: sub }) : null);
}

/* ---------------- data ---------------- */
async function loadData() {
  // Daily updates are committed to GitHub without a Netlify deploy, so read them from GitHub first
  // (refreshed within ~5 minutes); fall back to the copy deployed with the site.
  const GH = 'https://raw.githubusercontent.com/hapston-su/nasdaq-stock-picks/main/data/';
  const bust = '?t=' + Math.floor(Date.now() / 60000);
  const get = async (name) => {
    try { const r = await fetch(GH + name + bust, { cache: 'no-store' }); if (r.ok) return await r.json(); } catch { /* fall back */ }
    return (await fetch('data/' + name + bust)).json();
  };
  const [c, b] = await Promise.all([get('calls.json'), get('briefs.json')]);
  state.calls = (c.calls || []).map((x) => ({ ...x, sources: Array.isArray(x.sources) ? x.sources : String(x.sources || '').split(/[;\s]+/).filter(Boolean) }));
  state.briefs = (b.briefs || []).slice().sort((a, b2) => String(b2.date).localeCompare(String(a.date)));
  state.realBriefs = state.briefs.filter((x) => !x.missed);
  document.getElementById('data-stamp').textContent = c.updated_at ? 'Research last published ' + fmtTime(c.updated_at) + '.' : '';
}
const picks = () => state.calls.filter((c) => c.is_pick).sort((a, b) => String(b.date).localeCompare(String(a.date)));
const latestDate = () => state.calls.map((c) => c.date).sort().pop();

/* ---------------- Supabase / auth ---------------- */
async function initSupabase() {
  if (!cfg.supabaseUrl || !cfg.supabaseAnonKey) return;
  try {
    const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm');
    state.sb = createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, { auth: { persistSession: true, autoRefreshToken: true } });
    const { data } = await state.sb.auth.getSession();
    await setSession(data.session);
    state.sb.auth.onAuthStateChange((_e, session) => { setSession(session).then(route); });
  } catch (e) { console.error('Supabase failed to load', e); state.sb = null; }
}
async function setSession(session) {
  linkVisit(session);
  state.session = session || null;
  state.profile = null;
  if (session) {
    const { data } = await state.sb.from('profiles').select('id, display_name, is_admin').eq('id', session.user.id).maybeSingle();
    state.profile = data || null;
  }
  renderAccount();
}
function renderAccount() {
  const inBtn = document.getElementById('signin-btn'), outBtn = document.getElementById('signout-btn'), who = document.getElementById('who');
  const signedIn = !!state.session;
  inBtn.hidden = signedIn || !state.sb; outBtn.hidden = !signedIn; who.hidden = !signedIn;
  who.textContent = signedIn ? (state.profile ? state.profile.display_name : state.session.user.email) : '';
  // Only admins see the link; the log itself is still protected by its own password.
  document.getElementById('admin-log-link').hidden = !(signedIn && state.profile?.is_admin);
  document.getElementById('admin-link').hidden = !(signedIn && state.profile?.is_admin);
  // Mark this browser as the owner's, so the visitor log can hide your own visits (kept after sign-out).
  if (signedIn && state.profile?.is_admin) document.cookie = 'nsp_owner=1; Max-Age=31536000; Path=/; SameSite=Lax; Secure';
  if (signedIn && !state.profile) openAuth('name');
}
const canWrite = () => !!(state.session && state.profile);

const dlg = document.getElementById('auth-dialog');
const authMsg = (t, err) => { const m = document.getElementById('auth-msg'); m.textContent = t || ''; m.classList.toggle('err', !!err); };
function openAuth(step = 'email') {
  ['email', 'code', 'name'].forEach((s) => { document.getElementById('auth-step-' + s).hidden = s !== step; });
  document.getElementById('auth-title').textContent = step === 'name' ? 'Choose your display name' : 'Sign in or create an account';
  authMsg('');
  if (!dlg.open) dlg.showModal();
}
document.getElementById('signin-btn').addEventListener('click', () => openAuth('email'));
document.getElementById('signout-btn').addEventListener('click', async () => { await state.sb.auth.signOut(); });
document.getElementById('auth-back').addEventListener('click', () => openAuth('email'));
document.getElementById('email-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = document.getElementById('auth-email').value.trim();
  const btn = e.submitter; btn.disabled = true; authMsg('Sending code…');
  const { error } = await state.sb.auth.signInWithOtp({ email, options: { shouldCreateUser: true } });
  btn.disabled = false;
  if (error) return authMsg(error.message, true);
  document.getElementById('auth-email-shown').textContent = email;
  openAuth('code'); authMsg('Check your inbox (and spam folder).');
  document.getElementById('auth-code').focus();
});
document.getElementById('code-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = document.getElementById('auth-email').value.trim();
  const token = document.getElementById('auth-code').value.trim();
  const btn = e.submitter; btn.disabled = true; authMsg('Checking…');
  const { error } = await state.sb.auth.verifyOtp({ email, token, type: 'email' });
  btn.disabled = false;
  if (error) return authMsg(error.message, true);
  authMsg('');
  if (state.profile) dlg.close();
});
document.getElementById('name-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = document.getElementById('auth-name').value.trim();
  const btn = e.submitter; btn.disabled = true;
  const { error } = await state.sb.from('profiles').insert({ id: state.session.user.id, display_name: name });
  btn.disabled = false;
  if (error) return authMsg(error.code === '23505' ? 'That name is taken — try another.' : error.message, true);
  await setSession(state.session); dlg.close(); route();
});

/* ---------------- comments widget (posts and picks) ---------------- */
function commentsSection({ postId = null, pickId = null }) {
  const box = el('section', { class: 'card', id: 'comments' }, el('h2', { style: 'margin-top:0', text: pickId ? 'Discussion on this pick' : 'Comments' }));
  const list = el('div', {}, el('p', { class: 'muted', text: 'Loading comments…' }));
  box.append(list);
  if (!state.sb) { list.replaceChildren(el('p', { class: 'muted', text: 'Comments switch on once the community database is connected.' })); return box; }
  const load = async () => {
    const run = (cols) => { let q = state.sb.from('comments').select(cols).order('created_at', { ascending: true }); return postId ? q.eq('post_id', postId) : q.eq('pick_id', pickId); };
    let { data, error } = await run('id, body, created_at, author_id, is_desk, reply_to, profiles(display_name)');
    if (error) ({ data, error } = await run('id, body, created_at, author_id, profiles(display_name)')); // before 03_desk_replies.sql is run
    if (error) { list.replaceChildren(el('p', { class: 'form-msg err', text: 'Could not load comments.' })); return; }
    const byId = new Map(data.map((c) => [c.id, c]));
    const who = (c) => (c.is_desk ? 'Research team (AI)' : c.profiles?.display_name || 'member');
    list.replaceChildren(...(data.length ? data.map((c) => el('div', { class: 'comment' + (c.is_desk ? ' comment-desk' : '') },
      el('div', { class: 'meta' }, c.is_desk ? el('span', { class: 'pill', style: 'margin-right:6px', title: 'Written by the site’s AI research team', text: 'AI' }) : null,
        who(c) + ' · ' + fmtTime(c.created_at), c.reply_to && byId.get(c.reply_to) ? ' · replying to ' + who(byId.get(c.reply_to)) : ''),
      el('div', { class: 'body-text', text: c.body }),
      (state.session && ((c.author_id && c.author_id === state.session.user.id) || state.profile?.is_admin))
        ? el('button', { class: 'btn btn-danger btn-small', style: 'margin-top:6px', type: 'button', onclick: async () => {
          if (!window.confirm('Delete this comment?')) return;
          await state.sb.from('comments').delete().eq('id', c.id); load();
        } }, 'Delete') : null,
    )) : [el('p', { class: 'muted', text: 'No comments yet. Start the discussion.' })]));
  };
  load();
  if (canWrite()) {
    const ta = el('textarea', { maxlength: '4000', required: true, placeholder: pickId ? 'Share your view on this pick…' : 'Write a reply…', 'aria-label': 'Your comment' });
    const msg = el('p', { class: 'form-msg' });
    box.append(el('form', { class: 'stack', style: 'margin-top:12px', onsubmit: async (e) => {
      e.preventDefault();
      const body = ta.value.trim(); if (!body) return;
      e.submitter.disabled = true;
      const { error } = await state.sb.from('comments').insert(postId ? { post_id: postId, body } : { pick_id: pickId, body });
      e.submitter.disabled = false;
      if (error) { msg.textContent = error.message; msg.classList.add('err'); return; }
      ta.value = ''; msg.textContent = ''; load();
    } }, ta, el('div', {}, el('button', { class: 'btn', type: 'submit' }, 'Post comment')), msg));
  } else {
    box.append(el('p', { class: 'signin-hint' }, 'You are browsing anonymously. ', el('a', { href: '#', onclick: (e) => { e.preventDefault(); state.sb ? openAuth(state.session ? 'name' : 'email') : null; } }, 'Sign in with your email'), ' to comment and start forum posts.'));
  }
  return box;
}

/* ---------------- TradingView mini chart (live, client-side) ---------------- */
function tvChart(c) {
  const box = el('div', { class: 'tv card', style: 'padding:0' });
  const inner = el('div', { class: 'tradingview-widget-container' }, el('div', { class: 'tradingview-widget-container__widget' }));
  const s = document.createElement('script');
  s.src = 'https://s3.tradingview.com/external-embedding/embed-widget-mini-symbol-overview.js'; s.async = true;
  const dark = !window.matchMedia('(prefers-color-scheme: light)').matches;
  s.textContent = JSON.stringify({ symbol: `${c.exchange || 'NASDAQ'}:${String(c.ticker).replace('-', '.')}`, width: '100%', height: 260, locale: 'en', dateRange: '3M', colorTheme: dark ? 'dark' : 'light', isTransparent: true, autosize: true, largeChartUrl: '' });
  inner.append(s); box.append(inner);
  return box;
}

/* ---------------- views ---------------- */
function callDetails(c) {
  const dl = el('dl', { class: 'kv' });
  [['In plain words', 'simple_summary'], ['Why it could move a lot', 'catalyst_summary'], ['Why the team thinks this', 'thesis'], ['What the price chart shows', 'technical'], ['Is the business healthy?', 'fundamental'], ['What could move it this week', 'catalysts'], ['What could go wrong', 'risks'], ['The devil’s advocate (our sceptical reviewer)', 'reviewer_note']]
    .forEach(([label, k]) => { if (c[k]) dl.append(el('dt', { text: label }), el('dd', { text: c[k] })); });
  const src = (c.sources || []).map(safeUrl).filter(Boolean);
  if (src.length) dl.append(el('dt', { text: 'Sources' }), el('dd', {}, ...src.flatMap((u, i) => [i ? ' · ' : '', el('a', { href: u, target: '_blank', rel: 'noopener noreferrer', text: new URL(u).hostname.replace(/^www\./, '') })])));
  return dl;
}
function resultBlock(c) {
  if (!c.outcome) return el('p', { class: 'note' }, `Waiting for the result. On ${fmtDate(c.horizon_end)} the price is compared with ${usd(c.entry)}, the price when picked.`);
  return el('div', { class: 'card', style: 'margin-top:16px' },
    el('h3', {}, 'Result: ', outPill(c.outcome)),
    el('p', {}, `Price after 5 trading days (${fmtDate(c.scored_on || c.horizon_end)}): ${usd(c.exit_price)}, a change of `, el('b', { class: tone(c.return_pct), text: pct(c.return_pct, 2) }), `. Over the same days the S&P 500 index (the 500 biggest US companies) moved ${pct(c.spy_return_pct, 2)}.`),
    c.post_mortem ? el('div', {}, el('h3', { text: 'What went wrong' + (c.failure_category ? ' — ' + c.failure_category : '') }), el('p', { text: c.post_mortem })) : null);
}

function viewToday() {
  const date = latestDate();
  if (!date) return [el('h1', { text: 'Nasdaq Pick of the Day' }), el('p', { class: 'muted', text: 'The first pick is published after the next US market close.' })];
  const pick = picks().find((p) => p.date === date) || picks()[0];
  const brief = state.realBriefs.find((b) => b.date === date) || state.realBriefs[0];
  const others = state.calls.filter((c) => c.date === date && !c.is_pick && c.kind !== 'Big mover');
  const movers = state.calls.filter((c) => c.date === date && c.kind === 'Big mover');
  const out = [el('p', { class: 'muted', style: 'margin:0', text: `Edition for ${fmtDate(date)} · based on that day’s closing prices` }), el('h1', { text: 'Nasdaq Pick of the Day' }),
    el('p', { class: 'lede' }, 'One stock a day, explained in plain words — and every result shown afterwards, right or wrong. ', el('a', { href: '#method' }, 'New to stocks? Start here.'))];
  if (brief?.snapshot?.length) {
    out.push(el('h2', { text: 'How the US market did that day' }), el('div', { class: 'grid grid-4', style: 'margin:8px 0' }, ...brief.snapshot.map((s) => statCard(s.index, pct(s.change_pct, 2), INDEX_HELP[s.index] || '', tone(s.change_pct)))));
  }
  if (pick) {
    out.push(el('div', { class: 'hero', style: 'margin-top:16px' },
      el('div', { class: 'card' },
        el('div', { class: 'meta' }, `${pick.exchange || 'NASDAQ'} · ${pick.sector || ''}`),
        el('div', { style: 'display:flex;align-items:baseline;gap:12px;flex-wrap:wrap;margin:6px 0' }, el('span', { class: 'ticker-big', text: pick.ticker }), el('span', { style: 'font-size:18px', text: pick.company })),
        el('div', { style: 'display:flex;gap:8px;flex-wrap:wrap' }, callPill(pick.call), confPill(pick.confidence), outPill(pick.outcome)),
        el('p', { class: 'plain', text: callSentence(pick) }),
        changedBox(pick),
        ...levels(pick),
        el('p', { text: plainOf(pick) }),
        pick.pick_note ? el('p', { class: 'note', text: pick.pick_note }) : null,
        el('p', {}, el('a', { href: '#call/' + pick.id }, 'Read the full research and join the discussion →')),
        el('p', { class: 'meta', text: `Result checked on ${fmtDate(pick.horizon_end)}, after 5 trading days.` })),
      tvChart(pick)));
  }
  if (brief) {
    out.push(el('h2', { text: 'What happened in the market' }), el('div', { class: 'card' }, el('h3', { text: brief.headline || '' }),
      brief.plain_summary ? el('p', { class: 'plain', text: brief.plain_summary }) : null,
      el('details', { open: !brief.plain_summary }, el('summary', { style: 'cursor:pointer', text: 'More detail' }), el('p', { text: brief.market_summary || '' }), brief.themes ? el('p', { class: 'muted', text: brief.themes }) : null)));
  }
  if (others.length) {
    out.push(el('h2', { text: 'The other 9 stocks the team looked at' }), el('p', { class: 'muted', style: 'margin-top:-6px', text: 'Only one becomes the pick, but every view below is checked after 5 trading days too. Tap a row for the reasons.' }),
      el('div', { class: 'table-wrap' }, el('table', {}, el('thead', {}, el('tr', {}, ...['Stock', 'Company', 'View', 'Confidence', 'Price', 'Hoped-for', 'In short'].map((h, i) => el('th', { class: i >= 4 && i <= 5 ? 'num' : null, text: h })))),
        el('tbody', {}, ...others.map((c) => el('tr', { class: 'clickable', onclick: () => { location.hash = 'call/' + c.id; } },
          el('td', {}, el('a', { href: '#call/' + c.id, text: c.ticker })), el('td', { text: c.company }), el('td', {}, callPill(c.call), c.changed_view ? ' ' : null, changedPill(c)), el('td', { text: c.confidence, title: CONF_HELP[c.confidence] || '' }),
          el('td', { class: 'num', text: usd(c.entry) }), el('td', { class: 'num', text: usd(c.target) }), el('td', { class: 'call-row-reason', text: c.simple_summary || ((c.thesis || '').split('. ')[0] + '.') })))))));
  }
  if (movers.length) {
    out.push(el('h2', { text: 'Big movers to watch ($10–99)' }),
      el('p', { class: 'muted', style: 'margin-top:-6px', text: 'Stocks priced between $10 and $99 with a clear reason to move a lot this week — results, a court decision, an index change, a big swing. Bigger possible gains also mean bigger possible losses, so these are for watching and learning, not a buy list. Each one is checked after 5 trading days like every other view.' }),
      el('div', { class: 'table-wrap' }, el('table', {}, el('thead', {}, el('tr', {}, ...['Stock', 'Which way', 'Price', 'Hoped-for', 'Give up at', 'Why it could move'].map((h, i) => el('th', { class: i >= 2 && i <= 4 ? 'num' : null, text: h })))),
        el('tbody', {}, ...movers.map((c) => el('tr', { class: 'clickable', onclick: () => { location.hash = 'call/' + c.id; } },
          el('td', {}, el('a', { href: '#call/' + c.id, text: c.ticker }), el('div', { class: 'meta', text: c.company })), el('td', {}, callPill(c.call), ' ', confPill(c.confidence), c.changed_view ? ' ' : null, changedPill(c), outPill(c.outcome)),
          el('td', { class: 'num', text: usd(c.entry) }), el('td', { class: 'num', text: usd(c.target) }), el('td', { class: 'num', text: usd(c.stop) }),
          el('td', { class: 'call-row-reason', text: c.catalyst_summary || c.simple_summary || '' })))))));
  }
  return out;
}

function hitChart(list) {
  const pts = []; let n = 0, r = 0;
  list.filter((c) => c.outcome).sort((a, b) => String(a.scored_on || a.horizon_end).localeCompare(String(b.scored_on || b.horizon_end))).forEach((c) => { n += 1; if (c.outcome === 'Correct') r += 1; pts.push({ d: c.scored_on || c.horizon_end, v: Math.round((r / n) * 100), n }); });
  const box = el('div', { class: 'chart' });
  if (pts.length < 2) { box.append(el('p', { class: 'muted', text: pts.length ? 'The chart appears after a second result.' : 'The chart appears once picks have been judged.' })); return box; }
  const W = 640, H = 220, m = { l: 40, r: 12, t: 10, b: 24 };
  const x = (i) => m.l + (i / (pts.length - 1)) * (W - m.l - m.r), y = (v) => m.t + (1 - v / 100) * (H - m.t - m.b);
  const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', `Hit rate over time, latest ${pts[pts.length - 1].v}%`);
  const mk = (t, a) => { const e = document.createElementNS(ns, t); Object.entries(a).forEach(([k, v]) => e.setAttribute(k, v)); svg.append(e); return e; };
  [0, 50, 100].forEach((v) => { mk('line', { x1: m.l, x2: W - m.r, y1: y(v), y2: y(v), stroke: 'currentColor', 'stroke-opacity': v === 50 ? 0.35 : 0.12, 'stroke-dasharray': v === 50 ? '4 4' : '' }); const t = mk('text', { x: m.l - 6, y: y(v) + 4, 'text-anchor': 'end', 'font-size': 12, fill: 'currentColor', 'fill-opacity': 0.6 }); t.textContent = v + '%'; });
  mk('path', { d: pts.map((p, i) => (i ? 'L' : 'M') + x(i) + ' ' + y(p.v)).join(' '), fill: 'none', stroke: 'var(--accent)', 'stroke-width': 2.5 });
  const tip = el('div', { class: 'tip', hidden: true });
  pts.forEach((p, i) => { const c = mk('circle', { cx: x(i), cy: y(p.v), r: 5, fill: 'var(--accent)' }); c.addEventListener('mouseenter', () => { tip.hidden = false; tip.textContent = `${fmtDate(p.d)}: ${p.v}% of ${p.n}`; tip.style.left = (x(i) / W) * 100 + '%'; tip.style.top = '0px'; }); c.addEventListener('mouseleave', () => { tip.hidden = true; }); });
  box.append(svg, tip);
  return box;
}

function viewHistory() {
  const all = state.calls, pk = picks(), sp = stats(pk), sa = stats(all.filter((c) => c.kind !== 'Big mover')), sb = stats(all.filter((c) => c.kind === 'Big mover'));
  const base = state.showAll ? all.slice().sort((a, b) => String(b.date).localeCompare(String(a.date)) || (b.is_pick - a.is_pick)) : pk;
  const sectors = ['All', ...Array.from(new Set(base.map((c) => c.sector).filter(Boolean))).sort()];
  if (!sectors.includes(state.historyFilter)) state.historyFilter = 'All';
  const rows = base.filter((c) => state.historyFilter === 'All' || c.sector === state.historyFilter);
  const tbody = el('tbody', {}, ...rows.map((c) => el('tr', { class: 'clickable', onclick: () => { location.hash = 'call/' + c.id; } },
    el('td', { text: fmtDate(c.date) }), el('td', {}, el('a', { href: '#call/' + c.id, text: c.ticker }), c.is_pick && state.showAll ? el('span', { class: 'meta', text: ' ★ pick' }) : null, c.kind === 'Big mover' ? el('span', { class: 'meta', text: ' ⚡ big mover' }) : null),
    el('td', { text: c.sector || '' }), el('td', {}, callPill(c.call), c.changed_view ? ' ' : null, changedPill(c)), el('td', { class: 'num', text: usd(c.entry) }), el('td', { class: 'num', text: usd(c.exit_price) }),
    el('td', { class: 'num ' + tone(c.return_pct), text: pct(c.return_pct) }), el('td', { class: 'num', text: pct(c.spy_return_pct) }), el('td', {}, outPill(c.outcome)))));
  return [
    el('h1', { text: 'Track record: every pick and how it did' }),
    el('p', { class: 'muted', text: 'Each pick is checked one week (5 trading days) later: did the price move the way the team said? Wrong picks stay here with an explanation. Nothing is deleted or changed afterwards.' }),
    el('div', { class: 'grid grid-4', style: 'margin:16px 0' },
      statCard('How often the pick was right', sp.hit == null ? 'No results yet' : sp.hit + '%', `${sp.right} right · ${sp.wrong} wrong · ${sp.flat} no clear move`),
      statCard('Average gain per pick', pct(sp.avgRet), 'Just owning the S&P 500 instead: ' + pct(sp.avgSpy), tone(sp.avgRet)),
      statCard('All 10 daily views: right', sa.hit == null ? 'No results yet' : sa.hit + '%', `${sa.scored} views checked so far`),
      statCard('Waiting for a result', String(sp.open), 'checked 5 trading days after the pick'),
      sb.scored || sb.open ? statCard('Big movers ($10–99): right', sb.hit == null ? 'No results yet' : sb.hit + '%', `${sb.scored} checked · ${sb.open} waiting`) : null),
    el('div', { class: 'card' }, el('h3', { text: 'How often the pick was right, over time' }), hitChart(pk)),
    ...(() => { const missed = state.briefs.filter((b) => b.missed).sort((a, b) => String(b.date).localeCompare(String(a.date)));
      return missed.length ? [el('div', { class: 'note changed-box' }, el('b', { text: 'Missed editions: ' }),
        ...missed.flatMap((m, i) => [i ? ' · ' : '', `${fmtDate(m.date)}${m.note ? ' — ' + m.note : ''}`]))] : []; })(),
    el('h2', { text: state.showAll ? 'All 10 daily views' : 'All picks' }),
    el('div', { class: 'filters' },
      ...sectors.map((s) => el('button', { class: 'chip', type: 'button', 'aria-pressed': String(s === state.historyFilter), onclick: () => { state.historyFilter = s; route(); } }, s)),
      el('button', { class: 'chip', type: 'button', 'aria-pressed': String(state.showAll), onclick: () => { state.showAll = !state.showAll; route(); } }, state.showAll ? 'Showing all 10 daily views' : 'Show all 10 daily views')),
    el('div', { class: 'table-wrap' }, el('table', {}, el('thead', {}, el('tr', {}, ...['Date', 'Stock', 'Sector', 'View', 'Price when picked', 'Price 5 days later', 'Change', 'S&P 500 change', 'Result'].map((h, i) => el('th', { class: i >= 4 && i <= 7 ? 'num' : null, text: h })))), tbody)),
  ];
}

function viewCall(id) {
  const c = state.calls.find((x) => x.id === id);
  if (!c) return [el('h1', { text: 'Call not found' }), el('p', {}, el('a', { href: '#history' }, 'Back to history'))];
  return [
    el('p', { class: 'muted', style: 'margin:0' }, el('a', { href: c.is_pick ? '#history' : '#today' }, '← Back'), ` · ${fmtDate(c.date)} edition`),
    el('h1', {}, `${c.ticker} — ${c.company}`),
    el('div', { style: 'display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px' }, c.is_pick ? el('span', { class: 'pill', text: '★ Nasdaq Pick of the Day' }) : el('span', { class: 'pill', text: c.kind === 'Big mover' ? 'Big mover to watch ($10–99)' : c.kind === 'Mover' ? 'Big mover today' : 'Large, well-known company' }), c.requested ? el('span', { class: 'pill', text: 'Requested by readers' }) : null, changedPill(c), callPill(c.call), confPill(c.confidence), outPill(c.outcome)),
    changedBox(c),
    el('div', { class: 'hero' },
      el('div', { class: 'card' },
        el('p', { class: 'plain', text: callSentence(c) }),
        ...levels(c),
        c.pick_note ? el('p', { class: 'note', text: c.pick_note }) : null,
        callDetails(c), resultBlock(c)),
      tvChart(c)),
    el('div', { style: 'margin-top:20px' }, commentsSection({ pickId: c.id })),
  ];
}

async function viewCommunity() {
  const head = [el('h1', { text: 'Community' }), el('p', { class: 'muted', text: 'Discuss the picks, share your research and challenge the team. Be respectful; no promotions or “guaranteed returns”. Once a day the AI research team reads new posts and comments from members and replies — its replies are marked AI.' })];
  if (!state.sb) return [...head, el('div', { class: 'card' }, el('p', { text: 'The forum switches on once the community database is connected (see README).' }))];
  const form = canWrite() ? (() => {
    const title = el('input', { type: 'text', required: true, minlength: '5', maxlength: '140', placeholder: 'Title' });
    const ticker = el('input', { type: 'text', maxlength: '8', placeholder: 'Ticker (optional), e.g. AMZN', pattern: '[A-Za-z.\\-]{1,8}' });
    const body = el('textarea', { required: true, maxlength: '8000', placeholder: 'What do you think? Share your reasoning and sources.' });
    const msg = el('p', { class: 'form-msg' });
    return el('details', { class: 'card' }, el('summary', { style: 'cursor:pointer;font-weight:600' }, 'Start a new post'),
      el('form', { class: 'stack', style: 'margin-top:12px', onsubmit: async (e) => {
        e.preventDefault(); e.submitter.disabled = true;
        const t = ticker.value.trim().toUpperCase() || null;
        const { data, error } = await state.sb.from('posts').insert({ title: title.value.trim(), body: body.value.trim(), ticker: t }).select('id').single();
        e.submitter.disabled = false;
        if (error) { msg.textContent = error.message; msg.classList.add('err'); return; }
        location.hash = 'post/' + data.id;
      } }, el('label', {}, 'Title', title), el('label', {}, 'Ticker', ticker), el('label', {}, 'Post', body), el('div', {}, el('button', { class: 'btn', type: 'submit' }, 'Publish post')), msg));
  })() : el('p', { class: 'signin-hint' }, 'You are browsing anonymously. ', el('a', { href: '#', onclick: (e) => { e.preventDefault(); openAuth(state.session ? 'name' : 'email'); } }, 'Sign in with your email'), ' to start posts and comment.');
  const { data, error } = await state.sb.from('posts').select('id, title, ticker, created_at, profiles(display_name), comments(count)').order('created_at', { ascending: false }).limit(100);
  const list = error ? el('p', { class: 'form-msg err', text: 'Could not load posts.' })
    : el('div', { class: 'post-list' }, ...(data.length ? data.map((p) => el('a', { class: 'post-item', href: '#post/' + p.id }, el('div', { class: 'card' },
      el('h3', {}, p.ticker ? el('span', { class: 'pill', style: 'margin-right:8px', text: p.ticker }) : null, p.title),
      el('div', { class: 'meta', text: `${p.profiles?.display_name || 'member'} · ${fmtTime(p.created_at)} · ${p.comments?.[0]?.count || 0} comments` })))) : [el('p', { class: 'muted', text: 'No posts yet. Be the first.' })]));
  return [...head, form, el('h2', { text: 'Latest posts' }), list];
}

async function viewPost(id) {
  if (!state.sb) return [el('p', { text: 'The forum is not connected yet.' })];
  const { data: p, error } = await state.sb.from('posts').select('id, title, body, ticker, created_at, author_id, profiles(display_name)').eq('id', id).maybeSingle();
  if (error || !p) return [el('h1', { text: 'Post not found' }), el('p', {}, el('a', { href: '#community' }, 'Back to community'))];
  const mine = state.session && (p.author_id === state.session.user.id || state.profile?.is_admin);
  return [
    el('p', { class: 'muted', style: 'margin:0' }, el('a', { href: '#community' }, '← Community')),
    el('h1', {}, p.title),
    el('div', { class: 'meta', style: 'margin-bottom:12px' }, `${p.profiles?.display_name || 'member'} · ${fmtTime(p.created_at)}`, p.ticker ? ' · ' : '', p.ticker ? el('span', { class: 'pill', text: p.ticker }) : null),
    el('div', { class: 'card' }, el('div', { class: 'body-text', text: p.body }),
      mine ? el('button', { class: 'btn btn-danger btn-small', style: 'margin-top:12px', type: 'button', onclick: async () => { if (!window.confirm('Delete this post and its comments?')) return; await state.sb.from('posts').delete().eq('id', p.id); location.hash = 'community'; } }, 'Delete post') : null),
    el('div', { style: 'margin-top:16px' }, commentsSection({ postId: p.id })),
  ];
}

function viewMethod() {
  const li = (t) => el('li', {}, t);
  const term = (w, d) => [el('dt', { text: w }), el('dd', { text: d })];
  const why = (title, text) => el('div', { class: 'card' }, el('h3', { style: 'margin-top:0', text: title }), el('p', { style: 'margin-bottom:0', text: text }));
  return [
    el('h1', { text: 'Start here' }),
    el('p', { class: 'lede', text: 'Lots of websites tell you which stocks to buy. Very few show you afterwards whether they were right. This one does — every day, in plain words.' }),
    el('h2', { text: 'Why use this site' }),
    el('div', { class: 'grid grid-2' },
      why('Every result is public', 'A week after each pick we check the price and mark it right, wrong or no clear move — and it stays on the Track record page. Nothing is deleted or quietly changed.'),
      why('Mistakes are explained', 'When a pick goes wrong, we write down what happened and why the reasoning failed. That is often where you learn the most.'),
      why('Compared with doing nothing', 'Each result is shown next to the S&P 500 index. If the picks can’t beat simply owning the whole market, you will see that clearly.'),
      why('One stock, plain words', 'No wall of tickers and jargon. One pick a day, with a one-line summary, the reasons, and what could go wrong.'),
      why('It learns from its misses', 'Before making new picks, the team reviews recent mistakes and adjusts. You can watch whether that actually improves the record.'),
      why('Free, nothing to sell', 'No courses, no paid tips, no “guaranteed returns”. The goal is to learn how stock research works, together with the community.')),
    el('h2', { text: 'Stock words in plain English' }),
    el('div', { class: 'card' }, el('dl', { class: 'kv' },
      ...term('Stock / share', 'A small piece of ownership in a company. If the company does well, the price usually goes up over time.'),
      ...term('Ticker', 'The short code for a stock, for example AMZN for Amazon.'),
      ...term('Nasdaq', 'A US stock exchange where many tech companies are listed, such as Apple, Microsoft, Nvidia and Amazon.'),
      ...term('Index (S&P 500, Nasdaq Composite, Dow)', 'A basket of many stocks used to measure how the whole market is doing. The S&P 500 holds the 500 biggest US companies.'),
      ...term('Expect up (Long)', 'The team thinks the price will rise over the next 5 trading days.'),
      ...term('Expect down (Short)', 'The team thinks the price will fall over the next 5 trading days.'),
      ...term('Stay away (Avoid)', 'The team sees no good reason to buy this week. It counts as right if the price does not rise more than 1%.'),
      ...term('Price when picked', 'The closing price on the day of the pick. The result is measured from this price.'),
      ...term('Hoped-for price / give-up price', 'Where the team thinks the price could get to if the idea works, and where the idea is clearly failing. They are guides only.'),
      ...term('Confidence', 'High when the price chart, the company’s numbers and the news all agree. Low when they disagree — treat low-confidence picks as weak views.'),
      ...term('Trading day', 'A day the US stock market is open (Monday to Friday, except holidays). Five trading days is about one calendar week.'),
      ...term('P/E (price-to-earnings)', 'The share price divided by the profit per share. A high P/E means investors are paying a lot for each dollar of profit, usually because they expect growth.'),
      ...term('Moving average', 'The average price over the last 20, 50 or 200 days. A price above its averages usually means an upward trend.'),
      ...term('RSI', 'A 0–100 score of how fast the price has moved recently. Above 70 can mean it rose too fast; below 30 that it fell too fast.'),
      ...term('Catalyst', 'An upcoming event that could move the price, such as earnings results, a product launch or a court ruling.'))),
    el('h2', { text: 'How picks are made and checked' }),
    el('div', { class: 'card' },
      el('p', { text: 'An AI research team works every US trading day after the market closes. It looks at what moved the market, then studies 10 stocks: 5 large, well-known companies and 5 that made big moves that day. For each one it checks the price trend, the company’s numbers, the news, and events coming up. A sceptical reviewer then argues against every idea. Finally, one Nasdaq stock with the strongest case becomes the Pick of the Day.' }),
      el('ul', {}, li('Expect up: right if the price is at least 1% higher after 5 trading days, wrong if at least 1% lower, otherwise no clear move.'), li('Expect down: the opposite — right if at least 1% lower, wrong if at least 1% higher.'), li('Stay away: right if the price rises less than 1%, wrong otherwise.'))),
    el('h2', { text: 'If you are just starting' }),
    el('div', { class: 'card' }, el('ul', {},
      li('Use this site to learn, not as a buy button. Try following picks on paper first — write them down and see how they would have done.'),
      li('Look at the Track record over months, not days. One week is short and prices jump around for many reasons.'),
      li('Never invest money you might need soon, and spread it out instead of betting on one stock.'),
      li('For long-term saving, many people simply buy a low-cost index fund. It is a fair benchmark — and the one this site compares itself with.'),
      li('Prices come from public sources and can occasionally be wrong. This is AI research for learning, not investment advice.'))),
  ];
}

/* ---------------- wishlist (readers vote for stocks to research) ---------------- */
const MAX_VOTES = 5;
const etToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
let tickerCache = null;
async function loadTickers() {
  if (tickerCache) return tickerCache;
  try { const rows = await fetch('data/tickers.json').then((r) => r.json()); tickerCache = new Map(rows.map((r) => [r[0], r])); }
  catch { tickerCache = new Map(); }
  return tickerCache;
}
function searchTickers(map, q) {
  q = String(q || '').trim().toLowerCase();
  if (!q) return [];
  const exact = [], tick = [], word = [], any = [];
  for (const r of map.values()) {
    const t = r[0].toLowerCase(), n = r[1].toLowerCase();
    if (t === q) exact.push(r);
    else if (t.startsWith(q)) tick.push(r);
    else if (n.startsWith(q) || n.includes(' ' + q)) word.push(r);
    else if (q.length >= 3 && n.includes(q)) any.push(r);
  }
  return [...exact, ...word, ...tick, ...any].slice(0, 8); // list is sorted biggest company first
}
async function viewWishes() {
  const head = [
    el('h1', { text: 'Readers’ wishlist' }),
    el('p', { class: 'lede', text: 'Which stocks should the team research next? Members vote for up to 5 stocks a day. The 25 most-wished stocks of the last 7 days are shown below, and the team includes the top wishes when it picks the day’s 10 stocks.' }),
  ];
  if (!state.sb) return [...head, el('div', { class: 'card' }, el('p', { text: 'Voting switches on once the community database is connected.' }))];

  const { data: rank, error } = await state.sb.from('wish_ranking').select('ticker, votes_7d, votes_today, voters');
  let mine = [];
  if (canWrite()) {
    const r = await state.sb.from('wishes').select('id, ticker').eq('user_id', state.session.user.id).eq('vote_day', etToday()).order('created_at');
    mine = r.data || [];
  }
  const latestCall = (t) => state.calls.filter((c) => c.ticker === t).sort((a, b) => String(b.date).localeCompare(String(a.date)))[0];

  let voteBox;
  const tickers = await loadTickers();
  if (canWrite()) {
    const left = MAX_VOTES - mine.length;
    const msg = el('p', { class: 'form-msg', role: 'status' });
    const vote = async (ticker) => {
      const t = String(ticker).trim().toUpperCase();
      if (tickers.size && !tickers.has(t)) { msg.textContent = `“${ticker}” is not in our list of US stocks. Type a company name and pick it from the suggestions.`; msg.classList.add('err'); return; }
      const { error: e } = await state.sb.from('wishes').insert({ ticker: t });
      if (e) { msg.textContent = e.code === '23505' ? `You already voted for ${t} today.` : e.message; msg.classList.add('err'); return; }
      route();
    };
    state.voteFor = left > 0 ? vote : null;
    const input = el('input', { type: 'search', maxlength: '60', autocomplete: 'off', placeholder: 'Company name or ticker, e.g. Netflix', 'aria-label': 'Search for a stock', role: 'combobox', 'aria-expanded': 'false', 'aria-controls': 'wish-suggest', 'aria-autocomplete': 'list', style: 'flex:1 1 260px;max-width:420px', disabled: left <= 0 });
    const list = el('ul', { id: 'wish-suggest', class: 'suggest', role: 'listbox', hidden: true });
    let matches = [], active = -1;
    const paint = () => {
      list.replaceChildren(...matches.map(([t, name, ex], i) => el('li', { role: 'option', id: 'sug-' + i, 'aria-selected': String(i === active), class: i === active ? 'on' : '', onmousedown: (e) => { e.preventDefault(); vote(t); } },
        el('b', { text: t }), el('span', { text: ' ' + name }), el('span', { class: 'meta', text: ' · ' + ex }))));
      list.hidden = !matches.length; input.setAttribute('aria-expanded', String(!!matches.length));
      if (active >= 0) input.setAttribute('aria-activedescendant', 'sug-' + active); else input.removeAttribute('aria-activedescendant');
    };
    input.addEventListener('input', () => { matches = searchTickers(tickers, input.value); active = matches.length ? 0 : -1; msg.textContent = ''; paint(); });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' && matches.length) { e.preventDefault(); active = (active + 1) % matches.length; paint(); }
      else if (e.key === 'ArrowUp' && matches.length) { e.preventDefault(); active = (active - 1 + matches.length) % matches.length; paint(); }
      else if (e.key === 'Escape') { matches = []; active = -1; paint(); }
    });
    input.addEventListener('blur', () => setTimeout(() => { matches = []; paint(); }, 150));
    const submit = (e) => {
      e.preventDefault();
      if (active >= 0 && matches[active]) return vote(matches[active][0]);
      const q = input.value.trim();
      if (!q) return;
      if (tickers.has(q.toUpperCase())) return vote(q);
      msg.textContent = 'Pick a stock from the suggestions below the box.'; msg.classList.add('err');
    };
    voteBox = el('div', { class: 'card' },
      el('h3', { style: 'margin-top:0', text: left > 0 ? `You have ${left} of ${MAX_VOTES} votes left today` : 'You have used all 5 votes for today' }),
      el('form', { style: 'display:flex;gap:8px;flex-wrap:wrap;align-items:flex-start', onsubmit: submit },
        el('div', { class: 'suggest-wrap', style: 'flex:1 1 260px;max-width:420px;position:relative' }, input, list),
        el('button', { class: 'btn', type: 'submit', disabled: left <= 0 }, 'Vote')),
      el('p', { class: 'meta', text: 'Type part of a company name or its ticker, then click it in the list (or use the arrow keys and Enter). US-listed stocks worth over $1 billion. Votes reset at midnight US Eastern time (06:00 in Stockholm).' }),
      mine.length ? el('div', { style: 'display:flex;gap:8px;flex-wrap:wrap;margin-top:8px' }, el('span', { class: 'meta', text: 'Your votes today:' }),
        ...mine.map((w) => el('span', { class: 'pill', title: tickers.get(w.ticker)?.[1] || '' }, w.ticker + ' ', el('button', { class: 'btn btn-ghost btn-small', type: 'button', title: 'Take back this vote', 'aria-label': 'Remove vote for ' + w.ticker, style: 'padding:0 6px', onclick: async () => { await state.sb.from('wishes').delete().eq('id', w.id); route(); } }, '×')))) : null,
      msg);
  } else {
    state.voteFor = null;
    voteBox = el('p', { class: 'signin-hint' }, 'You are browsing anonymously. ', el('a', { href: '#', onclick: (e) => { e.preventDefault(); openAuth(state.session ? 'name' : 'email'); } }, 'Sign in with your email'), ' to vote — up to 5 stocks a day.');
  }

  let table;
  if (error) table = el('p', { class: 'form-msg err', text: 'Could not load the wishlist.' });
  else if (!rank.length) table = el('p', { class: 'muted', text: 'No votes yet this week. Be the first to wish for a stock.' });
  else {
    const votedToday = new Set(mine.map((w) => w.ticker));
    table = el('div', { class: 'table-wrap' }, el('table', {},
      el('thead', {}, el('tr', {}, ...['#', 'Stock', 'Votes (7 days)', 'Today', 'Members', 'Team’s latest view', ''].map((h, i) => el('th', { class: i >= 2 && i <= 4 ? 'num' : null, text: h })))),
      el('tbody', {}, ...rank.map((r, i) => {
        const c = latestCall(r.ticker);
        return el('tr', {},
          el('td', { text: String(i + 1) }), el('td', {}, el('b', { text: r.ticker }), tickers.get(r.ticker) ? el('span', { class: 'meta', text: ' ' + tickers.get(r.ticker)[1] }) : null),
          el('td', { class: 'num', text: String(r.votes_7d) }), el('td', { class: 'num', text: String(r.votes_today) }), el('td', { class: 'num', text: String(r.voters) }),
          el('td', {}, c ? el('a', { href: '#call/' + c.id }, callPill(c.call), ' ', fmtDate(c.date)) : el('span', { class: 'muted', text: 'Not researched yet' })),
          el('td', {}, state.voteFor && !votedToday.has(r.ticker) ? el('button', { class: 'btn btn-small btn-ghost', type: 'button', onclick: () => state.voteFor(r.ticker) }, '+1 vote') : null));
      }))));
  }
  return [...head, voteBox, el('h2', { text: 'Top 25 wishes this week' }), table,
    el('p', { class: 'meta', text: 'A wish is a request for research, not a recommendation. The team may still conclude “Stay away”.' })];
}

/* ---------------- feedback (members) and admin approvals ---------------- */
const FB_STATUS = { new: 'Received', reviewed: 'Read by the team', planned: 'Approved — being worked on', done: 'Done', declined: 'Not planned' };
async function viewFeedback() {
  const head = [el('h1', { text: 'Feedback' }),
    el('p', { class: 'lede', text: 'Tell us what would make this site better: ideas, things that don’t work, or research you’d like to see. The AI research team reads all feedback twice a week and turns it into suggestions. The site owner decides which ones go ahead.' })];
  if (!state.sb) return [...head, el('div', { class: 'card' }, el('p', { text: 'Feedback switches on once the community database is connected.' }))];
  if (!canWrite()) return [...head, el('p', { class: 'signin-hint' }, 'Please ', el('a', { href: '#', onclick: (e) => { e.preventDefault(); openAuth(state.session ? 'name' : 'email'); } }, 'sign in with your email'), ' to send feedback, so we can tell you what happened to it.')];
  const cat = el('select', { 'aria-label': 'Type of feedback' }, ...['Idea', 'Problem', 'Content', 'Other'].map((c) => el('option', { value: c, text: { Idea: 'Idea for the site', Problem: 'Something doesn’t work', Content: 'About the research or picks', Other: 'Other' }[c] })));
  const page = el('input', { type: 'text', maxlength: '200', placeholder: 'Which page? (optional)' });
  const body = el('textarea', { required: true, minlength: '5', maxlength: '3000', placeholder: 'What would you like to tell us?' });
  const msg = el('p', { class: 'form-msg', role: 'status' });
  const form = el('form', { class: 'card stack', onsubmit: async (e) => {
    e.preventDefault(); e.submitter.disabled = true;
    const { error } = await state.sb.from('feedback').insert({ category: cat.value, body: body.value.trim(), page: page.value.trim() || null });
    e.submitter.disabled = false;
    if (error) { msg.textContent = error.message; msg.classList.add('err'); return; }
    route();
  } }, el('label', {}, 'Type', cat), el('label', {}, 'Page', page), el('label', {}, 'Your feedback', body), el('div', {}, el('button', { class: 'btn', type: 'submit' }, 'Send feedback')), msg);
  const { data: mine } = await state.sb.from('feedback').select('id, category, body, created_at, status').eq('author_id', state.session.user.id).order('created_at', { ascending: false }).limit(50);
  const list = (mine || []).length ? el('div', { class: 'post-list' }, ...mine.map((f) => el('div', { class: 'card' },
    el('div', { class: 'meta' }, `${f.category} · ${fmtTime(f.created_at)} · `, el('b', { text: FB_STATUS[f.status] || f.status })),
    el('div', { class: 'body-text', text: f.body }))))
    : el('p', { class: 'muted', text: 'You haven’t sent any feedback yet.' });
  return [...head, form, el('h2', { text: 'Your feedback' }), list];
}

/* Run health: the scheduled AI runs report each step to run_events (admin-only). */
async function runHealth() {
  const head = el('h1', { text: 'Admin: run health' });
  const { data, error } = await state.sb.from('run_events').select('at, task, run_id, edition, stage, status, note').order('at', { ascending: false }).limit(200);
  if (error) return [head, el('p', { class: 'form-msg err', text: 'Could not load the run log. Has supabase/07_run_events.sql been run? ' + error.message })];
  const rank = { ok: 0, info: 0, warn: 1, error: 2, needs_human: 3 };
  const runs = new Map();
  for (const e of data || []) { const r = runs.get(e.run_id) || { id: e.run_id, task: e.task, edition: e.edition, events: [] }; r.events.push(e); r.edition = r.edition || e.edition; runs.set(e.run_id, r); }
  const list = [...runs.values()].slice(0, 15);
  const worst = (r) => r.events.reduce((w, e) => (rank[e.status] > rank[w] ? e.status : w), 'ok');
  const finished = (r) => r.events.some((e) => e.stage === 'finished');
  const label = (r) => { const w = worst(r); if (w === 'needs_human') return ['Needs you', 'wrong']; if (w === 'error') return ['Error', 'wrong']; if (!finished(r)) return ['Stopped before the end', 'wrong']; if (w === 'warn') return ['Finished with warnings', 'open']; return ['OK', 'correct']; };
  const TASK = { daily: 'Daily edition', improve: 'Site improvement', watchdog: 'Watchdog', manual: 'Manual' };
  const latest = state.realBriefs[0]?.date;
  const alerts = list.filter((r) => ['Needs you', 'Error', 'Stopped before the end'].includes(label(r)[0]));
  return [head,
    el('p', { class: 'lede', text: `Latest published edition: ${latest || 'none'}. Each scheduled run reports every step here; the watchdog checks after each night’s run, retries a failed one, and sends you a notification when something needs attention.` }),
    alerts.length ? el('p', { class: 'form-msg err', text: `${alerts.length} recent run(s) need a look — see below.` }) : null,
    list.length ? el('div', { class: 'post-list' }, ...list.map((r) => {
      const [txt, cls] = label(r); const last = r.events[0];
      return el('details', { class: 'card' },
        el('summary', {}, el('b', { text: TASK[r.task] || r.task }), ` · ${fmtTime(r.events[r.events.length - 1].at)}${r.edition ? ' · edition ' + r.edition : ''} · `, el('span', { class: 'pill pill-' + cls, text: txt }), ` · last step: ${last.stage}`),
        el('div', { class: 'table-wrap' }, el('table', {}, el('thead', {}, el('tr', {}, ...['When', 'Step', 'Status', 'Note'].map((h) => el('th', { text: h })))),
          el('tbody', {}, ...[...r.events].reverse().map((e) => el('tr', {}, el('td', { text: fmtTime(e.at) }), el('td', { text: e.stage }), el('td', { text: e.status }), el('td', { class: 'call-row-reason', text: e.note || '' })))))));
    })) : el('p', { class: 'muted', text: 'No runs reported yet. Runs start reporting from tonight.' }),
  ];
}

async function viewAdmin() {
  if (!state.profile?.is_admin) return [el('h1', { text: 'Admin' }), el('p', { class: 'muted', text: 'Only the site owner can see this page.' })];
  const [{ data: props, error: pe }, { data: fb }] = await Promise.all([
    state.sb.from('proposals').select('*').order('created_at', { ascending: false }).limit(100),
    state.sb.from('feedback').select('id, category, body, page, created_at, status, proposal_key, profiles(display_name)').order('created_at', { ascending: false }).limit(100),
  ]);
  if (pe) return [el('h1', { text: 'Admin' }), el('p', { class: 'form-msg err', text: 'Could not load proposals. Has supabase/05_feedback.sql been run? ' + pe.message })];
  const fbById = new Map((fb || []).map((f) => [f.id, f]));
  const decide = async (p, decision, noteEl) => {
    const { error } = await state.sb.from('proposals').update({ decision, decision_note: noteEl.value.trim() || null }).eq('key', p.key);
    if (error) window.alert(error.message); else route();
  };
  const WORK = { not_started: 'Not started', pr_open: 'Change prepared — waiting for you to merge', merged: 'Live', closed: 'Closed' };
  const card = (p) => {
    const note = el('input', { type: 'text', maxlength: '500', placeholder: 'Note to the team (optional)', value: p.decision_note || '' });
    return el('div', { class: 'card' },
      el('div', { style: 'display:flex;gap:8px;flex-wrap:wrap;align-items:center' }, el('h3', { style: 'margin:0', text: p.title }),
        el('span', { class: 'pill pill-' + (p.decision === 'approved' ? 'correct' : p.decision === 'rejected' ? 'wrong' : 'open'), text: { pending: 'Waiting for your decision', approved: 'Approved', rejected: 'Rejected' }[p.decision] }),
        p.decision === 'approved' ? el('span', { class: 'pill', text: WORK[p.work_status] || p.work_status }) : null),
      el('dl', { class: 'kv' },
        p.problem ? [el('dt', { text: 'Problem' }), el('dd', { text: p.problem })] : null,
        el('dt', { text: 'Suggestion' }), el('dd', { text: p.suggestion }),
        el('dt', { text: 'Impact · effort · risk' }), el('dd', { text: [p.impact, p.effort, p.risk].map((x) => x || '—').join(' · ') }),
        p.agent_note ? [el('dt', { text: 'Team note' }), el('dd', { text: p.agent_note })] : null,
        p.pr_url && safeUrl(p.pr_url) ? [el('dt', { text: 'Prepared change' }), el('dd', {}, el('a', { href: p.pr_url, target: '_blank', rel: 'noopener noreferrer', text: 'Open on GitHub (preview, then merge to make it live)' }))] : null,
        (p.feedback_ids || []).length ? [el('dt', { text: 'Based on feedback' }), el('dd', {}, ...p.feedback_ids.map((id) => { const f = fbById.get(id); return el('div', { class: 'meta', text: f ? `#${id} ${f.profiles?.display_name || 'member'}: “${f.body.slice(0, 160)}${f.body.length > 160 ? '…' : ''}”` : `#${id}` }); }))] : null),
      p.decision === 'pending' || p.decision === 'rejected'
        ? el('div', { style: 'display:flex;gap:8px;flex-wrap:wrap;margin-top:8px' }, note,
          el('button', { class: 'btn btn-small', type: 'button', onclick: () => decide(p, 'approved', note) }, 'Approve'),
          p.decision === 'pending' ? el('button', { class: 'btn btn-small btn-danger', type: 'button', onclick: () => decide(p, 'rejected', note) }, 'Reject') : null)
        : p.work_status === 'not_started' ? el('div', { style: 'margin-top:8px' }, el('button', { class: 'btn btn-small btn-ghost', type: 'button', onclick: () => decide(p, 'pending', note) }, 'Undo approval')) : null);
  };
  const health = await runHealth();
  const pending = (props || []).filter((p) => p.decision === 'pending');
  const rest = (props || []).filter((p) => p.decision !== 'pending');
  return [
    ...health,
    el('h1', { text: 'Admin: suggestions from the AI team' }),
    el('p', { class: 'lede', text: 'The team turns members’ feedback into suggestions twice a week. Nothing changes on the site unless you approve it here — and even then the team only prepares the change on GitHub with a preview. It goes live when you merge it.' }),
    el('h2', { text: `Waiting for your decision (${pending.length})` }),
    pending.length ? el('div', { class: 'post-list' }, ...pending.map(card)) : el('p', { class: 'muted', text: 'Nothing waiting. New suggestions arrive on Mondays and Thursdays.' }),
    el('h2', { text: 'Decided' }),
    rest.length ? el('div', { class: 'post-list' }, ...rest.map(card)) : el('p', { class: 'muted', text: 'No decisions yet.' }),
    el('h2', { text: 'Latest feedback from members' }),
    (fb || []).length ? el('div', { class: 'table-wrap' }, el('table', {}, el('thead', {}, el('tr', {}, ...['When', 'Member', 'Type', 'Feedback', 'Status', ''].map((h) => el('th', { text: h })))),
      el('tbody', {}, ...fb.map((f) => el('tr', {}, el('td', { text: fmtTime(f.created_at) }), el('td', { text: f.profiles?.display_name || 'member' }), el('td', { text: f.category }),
        el('td', { class: 'call-row-reason', text: f.body + (f.page ? ` (page: ${f.page})` : '') }), el('td', { text: FB_STATUS[f.status] || f.status }),
        el('td', {}, el('button', { class: 'btn btn-small btn-danger', type: 'button', title: 'Delete (e.g. spam)', onclick: async () => { if (window.confirm('Delete this feedback?')) { await state.sb.from('feedback').delete().eq('id', f.id); route(); } } }, '×')))))))
      : el('p', { class: 'muted', text: 'No feedback yet.' }),
  ];
}

/* ---------------- router ---------------- */
async function route() {
  const h = (location.hash || '#today').slice(1);
  const [page, arg] = h.split('/');
  document.querySelectorAll('[data-nav]').forEach((a) => a.toggleAttribute('aria-current', false));
  const nav = document.querySelector(`[data-nav="${['call', 'post'].includes(page) ? (page === 'post' ? 'community' : 'history') : page}"]`);
  if (nav) { nav.setAttribute('aria-current', 'page'); nav.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
  let nodes;
  try {
    if (page === 'history') nodes = viewHistory();
    else if (page === 'call') nodes = viewCall(decodeURIComponent(arg || ''));
    else if (page === 'community') nodes = await viewCommunity();
    else if (page === 'post') nodes = await viewPost(Number(arg));
    else if (page === 'wishes') nodes = await viewWishes();
    else if (page === 'feedback') nodes = await viewFeedback();
    else if (page === 'admin') nodes = await viewAdmin();
    else if (page === 'method') nodes = viewMethod();
    else nodes = viewToday();
  } catch (e) { console.error(e); nodes = [el('p', { class: 'form-msg err', text: 'Something went wrong loading this page.' })]; }
  view.replaceChildren(...nodes);
  if (!['call', 'post'].includes(page)) window.scrollTo({ top: 0 });
}
window.addEventListener('hashchange', route);

/* ---------------- market clock (Nasdaq/NYSE hours, shown in the visitor's own time zone) ---------------- */
const MKT = {
  holidays: new Set(['2026-01-01','2026-01-19','2026-02-16','2026-04-03','2026-05-25','2026-06-19','2026-07-03','2026-09-07','2026-11-26','2026-12-25',
    '2027-01-01','2027-01-18','2027-02-15','2027-03-26','2027-05-31','2027-06-18','2027-07-05','2027-09-06','2027-11-25','2027-12-24']),
  early: new Set(['2026-11-27','2026-12-24','2027-11-26']), // closes 13:00 New York time
};
const nyParts = (d) => Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' }).formatToParts(d).map((p) => [p.type, p.value]));
const nyDate = (d) => { const p = nyParts(d); return `${p.year}-${p.month}-${p.day}`; };
// The real moment when it is `hh:mm` on calendar day `ymd` in New York.
function nyMoment(ymd, hh, mm) {
  const [y, m, d] = ymd.split('-').map(Number);
  let t = Date.UTC(y, m - 1, d, hh, mm);
  for (let i = 0; i < 2; i++) { const p = nyParts(new Date(t)); const shown = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute); t += Date.UTC(y, m - 1, d, hh, mm) - shown; }
  return new Date(t);
}
const addDays = (ymd, n) => { const [y, m, d] = ymd.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
const isTradingDay = (ymd) => { const wd = new Date(ymd + 'T12:00:00Z').getUTCDay(); return wd !== 0 && wd !== 6 && !MKT.holidays.has(ymd); };
const session = (ymd) => ({ open: nyMoment(ymd, 9, 30), close: MKT.early.has(ymd) ? nyMoment(ymd, 13, 0) : nyMoment(ymd, 16, 0) });
function marketStatus(now = new Date()) {
  const today = nyDate(now);
  if (isTradingDay(today)) {
    const s = session(today);
    if (now < s.open) return { state: 'pre', next: s.open, day: today };
    if (now < s.close) return { state: 'open', next: s.close, early: MKT.early.has(today), day: today };
  }
  let d = addDays(today, 1);
  while (!isTradingDay(d)) d = addDays(d, 1);
  const why = !isTradingDay(today) ? (MKT.holidays.has(today) ? 'holiday' : 'weekend') : 'after';
  return { state: 'closed', why, next: session(d).open, day: d };
}
const fmtLocal = (d, withDay) => new Intl.DateTimeFormat(undefined, { ...(withDay ? { weekday: 'short', day: 'numeric', month: 'short' } : {}), hour: '2-digit', minute: '2-digit' }).format(d);
const fmtNY = (d) => new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' }).format(d);
const fmtLeft = (ms) => { const m = Math.max(0, Math.round(ms / 6e4)); const h = Math.floor(m / 60); return h >= 48 ? `${Math.round(h / 24)} days` : h ? `${h} h ${m % 60} min` : `${m} min`; };
function renderMarketClock() {
  const box = document.getElementById('market-clock');
  if (!box) return;
  const now = new Date(), s = marketStatus(now);
  const sameDay = nyDate(s.next) === nyDate(now);
  const when = `${fmtLocal(s.next, !sameDay)} your time (${fmtNY(s.next)} New York)`;
  let dot, text;
  if (s.state === 'open') { dot = 'open'; text = `Nasdaq is open — closes in ${fmtLeft(s.next - now)}, at ${when}${s.early ? ' (early close today)' : ''}.`; }
  else if (s.state === 'pre') { dot = 'pre'; text = `Nasdaq opens in ${fmtLeft(s.next - now)}, at ${when}.`; }
  else { dot = 'closed'; text = `Nasdaq is closed${s.why === 'holiday' ? ' today (US holiday)' : s.why === 'weekend' ? ' (weekend)' : ' for the day'}. Next open: ${when}.`; }
  // When to expect the next edition: about 1-3 hours after the latest close.
  const latest = state.realBriefs?.[0]?.date;
  let lastClose = new Date(now); let d = nyDate(now);
  if (!(isTradingDay(d) && now >= session(d).close)) { d = addDays(d, -1); while (!isTradingDay(d)) d = addDays(d, -1); }
  lastClose = session(d).close;
  const due = new Date(lastClose.getTime() + 3 * 36e5);
  const edition = latest === d ? `Today’s pick is based on the close of ${d}.`
    : now < due ? `The pick for the ${d} close is expected around ${fmtLocal(due, nyDate(due) !== nyDate(now))} your time.`
    : `The pick for the ${d} close is running late. It is always published before the next open, or the day is marked as missed.`;
  box.replaceChildren(el('div', { class: 'wrap market-clock-in' }, el('span', { class: 'mc-dot mc-' + dot, 'aria-hidden': 'true' }), el('span', { text: text + ' ' }), el('span', { class: 'muted', text: edition })));
}
setInterval(renderMarketClock, 30000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) renderMarketClock(); });


// Tell the visitor log that a real browser ran this page (bots and link scanners usually don't),
// and, once a member is signed in, link this visit to their account (shown only in the owner's visitor log).
let visitKey = null, visitLinked = false;
function pingSeen(token) {
  if (!visitKey) return;
  try { fetch('/.netlify/functions/seen', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(token ? { k: visitKey, token } : { k: visitKey }), keepalive: true }); } catch { /* ignore */ }
}
(() => {
  const m = document.cookie.match(/(?:^|;\s*)nsp_v=([0-9a-f-]{36})/i);
  if (!m) return;
  visitKey = m[1];
  document.cookie = 'nsp_v=; Max-Age=0; Path=/; SameSite=Lax; Secure';
  pingSeen();
})();
function linkVisit(session) {
  if (visitLinked || !session?.access_token) return;
  visitLinked = true;
  pingSeen(session.access_token);
}
(async () => {
  renderMarketClock();
  try { await loadData(); } catch (e) { view.replaceChildren(el('p', { class: 'form-msg err', text: 'Could not load the picks data.' })); return; }
  await initSupabase();
  renderAccount();
  renderMarketClock();
  route();
})();
