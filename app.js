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
  const bust = '?t=' + Math.floor(Date.now() / 60000);
  const [c, b] = await Promise.all([fetch('data/calls.json' + bust).then((r) => r.json()), fetch('data/briefs.json' + bust).then((r) => r.json())]);
  state.calls = (c.calls || []).map((x) => ({ ...x, sources: Array.isArray(x.sources) ? x.sources : String(x.sources || '').split(/[;\s]+/).filter(Boolean) }));
  state.briefs = (b.briefs || []).slice().sort((a, b2) => String(b2.date).localeCompare(String(a.date)));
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
    let q = state.sb.from('comments').select('id, body, created_at, author_id, profiles(display_name)').order('created_at', { ascending: true });
    q = postId ? q.eq('post_id', postId) : q.eq('pick_id', pickId);
    const { data, error } = await q;
    if (error) { list.replaceChildren(el('p', { class: 'form-msg err', text: 'Could not load comments.' })); return; }
    list.replaceChildren(...(data.length ? data.map((c) => el('div', { class: 'comment' },
      el('div', { class: 'meta' }, (c.profiles?.display_name || 'member') + ' · ' + fmtTime(c.created_at)),
      el('div', { class: 'body-text', text: c.body }),
      (state.session && (c.author_id === state.session.user.id || state.profile?.is_admin))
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
  [['Thesis', 'thesis'], ['Technical picture', 'technical'], ['Fundamentals', 'fundamental'], ['Catalysts to watch', 'catalysts'], ['Risks', 'risks'], ['Reviewer’s challenge', 'reviewer_note']]
    .forEach(([label, k]) => { if (c[k]) dl.append(el('dt', { text: label }), el('dd', { text: c[k] })); });
  const src = (c.sources || []).map(safeUrl).filter(Boolean);
  if (src.length) dl.append(el('dt', { text: 'Sources' }), el('dd', {}, ...src.flatMap((u, i) => [i ? ' · ' : '', el('a', { href: u, target: '_blank', rel: 'noopener noreferrer', text: new URL(u).hostname.replace(/^www\./, '') })])));
  return dl;
}
function resultBlock(c) {
  if (!c.outcome) return el('p', { class: 'note' }, `Open — judged on ${fmtDate(c.horizon_end)} against the ${usd(c.entry)} entry.`);
  return el('div', { class: 'card', style: 'margin-top:16px' },
    el('h3', {}, 'Result: ', pill(c.outcome)),
    el('p', {}, `Closed ${usd(c.exit_price)} on ${fmtDate(c.scored_on || c.horizon_end)}: stock `, el('b', { class: tone(c.return_pct), text: pct(c.return_pct, 2) }), ` vs S&P 500 ${pct(c.spy_return_pct, 2)}.`),
    c.post_mortem ? el('div', {}, el('h3', { text: 'Post-mortem' + (c.failure_category ? ' — ' + c.failure_category : '') }), el('p', { text: c.post_mortem })) : null);
}

function viewToday() {
  const date = latestDate();
  if (!date) return [el('h1', { text: 'Nasdaq Pick of the Day' }), el('p', { class: 'muted', text: 'The first pick is published after the next US market close.' })];
  const pick = picks().find((p) => p.date === date) || picks()[0];
  const brief = state.briefs.find((b) => b.date === date) || state.briefs[0];
  const others = state.calls.filter((c) => c.date === date && !c.is_pick);
  const out = [el('p', { class: 'muted', style: 'margin:0', text: `Edition for ${fmtDate(date)} · based on that day’s close` }), el('h1', { text: 'Nasdaq Pick of the Day' })];
  if (brief?.snapshot?.length) {
    out.push(el('div', { class: 'grid grid-4', style: 'margin:16px 0 8px' }, ...brief.snapshot.map((s) => statCard(s.index, pct(s.change_pct, 2), s.close ? s.close.toLocaleString('en-US') : '', tone(s.change_pct)))));
  }
  if (pick) {
    const tt = toTarget(pick);
    out.push(el('div', { class: 'hero', style: 'margin-top:16px' },
      el('div', { class: 'card' },
        el('div', { class: 'meta' }, `${pick.exchange || 'NASDAQ'} · ${pick.sector || ''}`),
        el('div', { style: 'display:flex;align-items:baseline;gap:12px;flex-wrap:wrap;margin:6px 0' }, el('span', { class: 'ticker-big', text: pick.ticker }), el('span', { style: 'font-size:18px', text: pick.company })),
        el('div', { style: 'display:flex;gap:8px;flex-wrap:wrap' }, pill(pick.call), el('span', { class: 'pill', text: pick.confidence + ' confidence' }), pick.outcome ? pill(pick.outcome) : pill('Open')),
        el('div', { class: 'levels' }, el('div', {}, el('span', { class: 'stat-label', text: 'Entry' }), el('b', { text: usd(pick.entry) })), el('div', {}, el('span', { class: 'stat-label', text: 'Target' }), el('b', { text: usd(pick.target) }), el('span', { class: 'stat-sub ' + tone(tt), text: pct(tt) })), el('div', {}, el('span', { class: 'stat-label', text: 'Stop' }), el('b', { text: usd(pick.stop) }))),
        el('p', { text: pick.thesis }),
        pick.pick_note ? el('p', { class: 'note', text: pick.pick_note }) : null,
        el('p', {}, el('a', { href: '#call/' + pick.id }, 'Full research and discussion →')),
        el('p', { class: 'meta', text: `Judged after 5 trading days, on ${fmtDate(pick.horizon_end)}.` })),
      tvChart(pick)));
  }
  if (brief) {
    out.push(el('h2', { text: 'Market brief' }), el('div', { class: 'card' }, el('h3', { text: brief.headline || '' }), el('p', { text: brief.market_summary || '' }), brief.themes ? el('p', { class: 'muted', text: brief.themes }) : null));
  }
  if (others.length) {
    out.push(el('h2', { text: 'Also researched today' }), el('p', { class: 'muted', style: 'margin-top:-6px', text: 'The other calls the team made in this edition. Every call is scored, not just the pick.' }),
      el('div', { class: 'table-wrap' }, el('table', {}, el('thead', {}, el('tr', {}, ...['Ticker', 'Company', 'Call', 'Confidence', 'Entry', 'Target', 'Why'].map((h, i) => el('th', { class: i >= 4 && i <= 5 ? 'num' : null, text: h })))),
        el('tbody', {}, ...others.map((c) => el('tr', { class: 'clickable', onclick: () => { location.hash = 'call/' + c.id; } },
          el('td', {}, el('a', { href: '#call/' + c.id, text: c.ticker })), el('td', { text: c.company }), el('td', {}, pill(c.call)), el('td', { text: c.confidence }),
          el('td', { class: 'num', text: usd(c.entry) }), el('td', { class: 'num', text: usd(c.target) }), el('td', { class: 'call-row-reason', text: (c.thesis || '').split('. ')[0] + '.' })))))));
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
  const all = state.calls, pk = picks(), sp = stats(pk), sa = stats(all);
  const base = state.showAll ? all.slice().sort((a, b) => String(b.date).localeCompare(String(a.date)) || (b.is_pick - a.is_pick)) : pk;
  const sectors = ['All', ...Array.from(new Set(base.map((c) => c.sector).filter(Boolean))).sort()];
  if (!sectors.includes(state.historyFilter)) state.historyFilter = 'All';
  const rows = base.filter((c) => state.historyFilter === 'All' || c.sector === state.historyFilter);
  const tbody = el('tbody', {}, ...rows.map((c) => el('tr', { class: 'clickable', onclick: () => { location.hash = 'call/' + c.id; } },
    el('td', { text: fmtDate(c.date) }), el('td', {}, el('a', { href: '#call/' + c.id, text: c.ticker }), c.is_pick && state.showAll ? el('span', { class: 'meta', text: ' ★ pick' }) : null),
    el('td', { text: c.sector || '' }), el('td', {}, pill(c.call)), el('td', { class: 'num', text: usd(c.entry) }), el('td', { class: 'num', text: usd(c.exit_price) }),
    el('td', { class: 'num ' + tone(c.return_pct), text: pct(c.return_pct) }), el('td', { class: 'num', text: pct(c.spy_return_pct) }), el('td', {}, c.outcome ? pill(c.outcome) : pill('Open')))));
  return [
    el('h1', { text: 'Pick history and track record' }),
    el('p', { class: 'muted', text: 'Every pick is judged 5 trading days after publication against its entry price. Nothing is deleted or edited after the fact.' }),
    el('div', { class: 'grid grid-4', style: 'margin:16px 0' },
      statCard('Pick hit rate', sp.hit == null ? '—' : sp.hit + '%', `${sp.right} right · ${sp.wrong} wrong · ${sp.flat} flat`),
      statCard('Avg pick return (5 days)', pct(sp.avgRet), 'S&P 500 same days: ' + pct(sp.avgSpy), tone(sp.avgRet)),
      statCard('All desk calls hit rate', sa.hit == null ? '—' : sa.hit + '%', `${sa.scored} calls scored`),
      statCard('Open picks', String(sp.open), 'awaiting their 5-day result')),
    el('div', { class: 'card' }, el('h3', { text: 'Pick hit rate over time' }), hitChart(pk)),
    el('h2', { text: state.showAll ? 'All desk calls' : 'All picks' }),
    el('div', { class: 'filters' },
      ...sectors.map((s) => el('button', { class: 'chip', type: 'button', 'aria-pressed': String(s === state.historyFilter), onclick: () => { state.historyFilter = s; route(); } }, s)),
      el('button', { class: 'chip', type: 'button', 'aria-pressed': String(state.showAll), onclick: () => { state.showAll = !state.showAll; route(); } }, state.showAll ? 'Showing all desk calls' : 'Show all desk calls')),
    el('div', { class: 'table-wrap' }, el('table', {}, el('thead', {}, el('tr', {}, ...['Date', 'Ticker', 'Sector', 'Call', 'Entry', 'Exit', 'Stock', 'S&P 500', 'Result'].map((h, i) => el('th', { class: i >= 4 && i <= 7 ? 'num' : null, text: h })))), tbody)),
  ];
}

function viewCall(id) {
  const c = state.calls.find((x) => x.id === id);
  if (!c) return [el('h1', { text: 'Call not found' }), el('p', {}, el('a', { href: '#history' }, 'Back to history'))];
  const tt = toTarget(c);
  return [
    el('p', { class: 'muted', style: 'margin:0' }, el('a', { href: c.is_pick ? '#history' : '#today' }, '← Back'), ` · ${fmtDate(c.date)} edition`),
    el('h1', {}, `${c.ticker} — ${c.company}`),
    el('div', { style: 'display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px' }, c.is_pick ? el('span', { class: 'pill', text: '★ Nasdaq Pick of the Day' }) : el('span', { class: 'pill', text: c.kind || 'Desk call' }), pill(c.call), el('span', { class: 'pill', text: c.confidence + ' confidence' }), c.outcome ? pill(c.outcome) : pill('Open')),
    el('div', { class: 'hero' },
      el('div', { class: 'card' },
        el('div', { class: 'levels' }, el('div', {}, el('span', { class: 'stat-label', text: 'Entry' }), el('b', { text: usd(c.entry) })), el('div', {}, el('span', { class: 'stat-label', text: 'Target' }), el('b', { text: usd(c.target) }), el('span', { class: 'stat-sub ' + tone(tt), text: pct(tt) })), el('div', {}, el('span', { class: 'stat-label', text: 'Stop' }), el('b', { text: usd(c.stop) }))),
        c.pick_note ? el('p', { class: 'note', text: c.pick_note }) : null,
        callDetails(c), resultBlock(c)),
      tvChart(c)),
    el('div', { style: 'margin-top:20px' }, commentsSection({ pickId: c.id })),
  ];
}

async function viewCommunity() {
  const head = [el('h1', { text: 'Community' }), el('p', { class: 'muted', text: 'Discuss the picks, share your research and challenge the team. Be respectful; no promotions or “guaranteed returns”.' })];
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
  const li = (t) => el('li', { text: t });
  return [
    el('h1', { text: 'How picks are chosen' }),
    el('div', { class: 'card' },
      el('p', { text: 'An AI research team runs every US trading day after the close. A market scout reviews index moves, news and the biggest movers. Analysts research 10 stocks each day — 5 large blue chips and 5 of the day’s biggest movers — covering price trend and indicators, valuation and growth, news, catalysts and analyst views. A sceptical reviewer challenges every call. The editor then names one Nasdaq-listed stock as the Pick of the Day: the call with the strongest, best-supported case.' }),
      el('h3', { text: 'How results are judged' }),
      el('ul', {}, li('Long: right if the stock is up at least 1% after 5 trading days, wrong if down at least 1%, otherwise flat.'), li('Short: right if down at least 1%, wrong if up at least 1%, otherwise flat.'), li('Avoid: right if the stock gains less than 1%, wrong otherwise.'), li('Entry is the closing price on the publication day; exit is the close on the judging day. Target and stop are guides only.'), li('Every miss gets a written post-mortem with its main cause, and the team reviews recent misses before making new calls.')),
      el('h3', { text: 'Limits' }),
      el('p', { text: 'Prices are collected from public sources and can occasionally be wrong. Five-day moves are noisy, so judge the record over months, not days. This is not investment advice.' })),
  ];
}

/* ---------------- router ---------------- */
async function route() {
  const h = (location.hash || '#today').slice(1);
  const [page, arg] = h.split('/');
  document.querySelectorAll('[data-nav]').forEach((a) => a.toggleAttribute('aria-current', false));
  const nav = document.querySelector(`[data-nav="${['call', 'post'].includes(page) ? (page === 'post' ? 'community' : 'history') : page}"]`);
  if (nav) nav.setAttribute('aria-current', 'page');
  let nodes;
  try {
    if (page === 'history') nodes = viewHistory();
    else if (page === 'call') nodes = viewCall(decodeURIComponent(arg || ''));
    else if (page === 'community') nodes = await viewCommunity();
    else if (page === 'post') nodes = await viewPost(Number(arg));
    else if (page === 'method') nodes = viewMethod();
    else nodes = viewToday();
  } catch (e) { console.error(e); nodes = [el('p', { class: 'form-msg err', text: 'Something went wrong loading this page.' })]; }
  view.replaceChildren(...nodes);
  if (!['call', 'post'].includes(page)) window.scrollTo({ top: 0 });
}
window.addEventListener('hashchange', route);

(async () => {
  try { await loadData(); } catch (e) { view.replaceChildren(el('p', { class: 'form-msg err', text: 'Could not load the picks data.' })); return; }
  await initSupabase();
  renderAccount();
  route();
})();
