(() => {
  const S = { pw: sessionStorage.getItem('logpw') || '', days: 7, bots: false, hideOwn: true, members: false, rows: [] };
  const $ = (id) => document.getElementById(id);
  const td = (text) => { const c = document.createElement('td'); c.textContent = text == null ? '' : text; return c; };

  function device(ua) {
    if (!ua) return '';
    const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'Other';
    const br = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Other';
    return `${os} · ${br}`;
  }
  const place = (r) => [r.city, r.region, r.country].filter(Boolean).join(', ');

  async function load() {
    $('pw-msg').textContent = 'Checking…';
    const res = await fetch('/.netlify/functions/visits', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: S.pw, days: S.days, includeBots: S.bots, hideOwner: S.hideOwn, membersOnly: S.members }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      sessionStorage.removeItem('logpw');
      $('gate').hidden = false; $('log').hidden = true;
      $('pw-msg').textContent = data.error || 'Could not open the log.'; $('pw-msg').classList.add('err');
      return;
    }
    sessionStorage.setItem('logpw', S.pw);
    // Whoever can open the log is the owner: mark this browser so its visits can be hidden.
    document.cookie = 'nsp_owner=1; Max-Age=31536000; Path=/; SameSite=Lax; Secure';
    $('pw-msg').textContent = '';
    $('gate').hidden = true; $('log').hidden = false;
    S.rows = data.rows || [];
    render(data);
  }

  function stat(label, value) {
    const d = document.createElement('div'); d.className = 'card';
    const l = document.createElement('div'); l.className = 'stat-label'; l.textContent = label;
    const v = document.createElement('div'); v.className = 'stat-value'; v.textContent = value;
    d.append(l, v); return d;
  }

  function render(data) {
    const rows = S.rows;
    const ips = new Set(rows.map((r) => r.ip).filter(Boolean));
    const countries = {};
    rows.forEach((r) => { if (r.country) countries[r.country] = (countries[r.country] || 0) + 1; });
    const top = Object.entries(countries).sort((a, b) => b[1] - a[1])[0];
    const today = new Date().toDateString();
    $('log-stats').replaceChildren(
      stat('Page loads', rows.length.toLocaleString()),
      stat('Unique IP addresses', ips.size.toLocaleString()),
      stat('Today', rows.filter((r) => new Date(r.visited_at).toDateString() === today).length.toLocaleString()),
      stat('Top country', top ? `${top[0]} (${top[1]})` : '—'),
      stat('Signed-in members', new Set(rows.map((r) => r.user_id).filter(Boolean)).size.toLocaleString()));
    const h = data.hidden || { own: 0, bots: 0 };
    const parts = [S.hideOwn ? `${h.own} of your own visits hidden` : 'your own visits shown', S.bots ? 'likely bots shown' : `${h.bots} likely bots hidden`];
    $('log-sub').textContent = `Last ${data.days} day${data.days === 1 ? '' : 's'}: ${parts.join(', ')}. Times are shown in your time zone. Entries older than ${data.retentionDays} days are deleted automatically.` +
      (data.flagsReady === false ? ' (To hide your own visits and spot bots, run supabase/04_visit_flags.sql in Supabase.)' : '') +
      (data.membersReady === false ? ' (To see members’ names, run supabase/08_visit_members.sql in Supabase.)' : '') +
      ' Member names appear for visits from now on, once the visitor is signed in.';
    $('log-rows').replaceChildren(...(rows.length ? rows.map((r) => {
      const tr = document.createElement('tr');
      tr.append(td(new Date(r.visited_at).toLocaleString()), td(r.member_name || r.member_email ? `${r.member_name || '(no display name)'}${r.member_email ? ' · ' + r.member_email : ''}` : '—'), td(r.ip), td(place(r)), td(r.path), td(device(r.user_agent) + (r.likely_bot ? ' · likely bot' : '') + (r.is_owner ? ' · you' : '')), td(r.referrer));
      return tr;
    }) : [(() => { const tr = document.createElement('tr'); const c = td('No visits in this period.'); c.colSpan = 7; tr.append(c); return tr; })()]));
  }

  function csv() {
    const esc = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
    const lines = [['visited_at', 'member_name', 'member_email', 'ip', 'city', 'region', 'country', 'path', 'referrer', 'user_agent', 'likely_bot', 'is_owner'].join(',')]
      .concat(S.rows.map((r) => [r.visited_at, r.member_name, r.member_email, r.ip, r.city, r.region, r.country, r.path, r.referrer, r.user_agent, r.likely_bot, !!r.is_owner].map(esc).join(',')));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' }));
    a.download = `visitor-log-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click(); URL.revokeObjectURL(a.href);
  }

  $('pw-form').addEventListener('submit', (e) => { e.preventDefault(); S.pw = $('pw').value; load(); });
  document.querySelectorAll('[data-days]').forEach((b) => b.addEventListener('click', () => {
    S.days = Number(b.dataset.days);
    document.querySelectorAll('[data-days]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    load();
  }));
  $('own-btn').addEventListener('click', () => { S.hideOwn = !S.hideOwn; $('own-btn').setAttribute('aria-pressed', String(S.hideOwn)); load(); });
  $('bots-btn').addEventListener('click', () => { S.bots = !S.bots; $('bots-btn').setAttribute('aria-pressed', String(S.bots)); load(); });
  $('members-btn').addEventListener('click', () => { S.members = !S.members; $('members-btn').setAttribute('aria-pressed', String(S.members)); load(); });
  $('csv-btn').addEventListener('click', csv);
  $('lock-btn').addEventListener('click', () => { sessionStorage.removeItem('logpw'); S.pw = ''; $('pw').value = ''; $('log').hidden = true; $('gate').hidden = false; });
  if (S.pw) load();
})();
