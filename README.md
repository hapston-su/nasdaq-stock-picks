# Nasdaq Pick of the Day — site setup

A static site for https://nasdaq-stock-picks.netlify.app

- **Today** – the Nasdaq Pick of the Day, levels, full research, live chart, the other 9 calls, discussion
- **History** – every pick with its 5-day result, hit rate vs the S&P 500, filters, "all desk calls" view
- **Community** – forum posts and comments for signed-in members; everyone else reads anonymously
- **Sign in** – email + one-time code (no passwords), then a display name
- **/log.html** – password-protected visitor log (date/time, IP, city/region/country, page, browser)

How updates flow: the daily research task commits new `data/calls.json` and `data/briefs.json`
to GitHub → Netlify sees the commit and redeploys in about a minute.

```
index.html, styles.css, app.js   public site
config.js                        Supabase URL + anon (public) key
log.html, log.js                 visitor log page
netlify/edge-functions/track.js  records each visit
netlify/functions/visits.mjs     password check + reads the log
data/*.json                      picks and briefs (written by the research task)
supabase/schema.sql              database tables and security rules
scripts/validate_data.py         checks the data files before each commit
```

## 1. Put the site on GitHub
1. Create a repository on github.com, e.g. `nasdaq-stock-picks` (private is fine).
2. Upload all of these files to it (GitHub web: *Add file → Upload files*, drag the folder contents in).

## 2. Connect Netlify to the repository
Netlify → your site **nasdaq-stock-picks** → *Site configuration → Build & deploy → Continuous deployment → Link repository* → choose the repo.
Build command: leave empty. Publish directory: `.`
(If the current site was a manual drag-and-drop deploy, linking replaces it.)

## 3. Create the Supabase database (free tier is enough)
1. supabase.com → *New project* (region: Stockholm `eu-north-1` if offered, otherwise Frankfurt).
2. *SQL Editor* → paste all of `supabase/schema.sql` → *Run*.
3. *Authentication → Sign In / Providers → Email*: enabled; *Confirm email* on.
4. *Authentication → Emails → Templates → Magic Link*: make the body show the code, for example
   `Your sign-in code is {{ .Token }}`. (Without `{{ .Token }}` users get a link instead of a code.)
5. *Authentication → URL Configuration*: Site URL `https://nasdaq-stock-picks.netlify.app`.
6. Recommended before launch: *Authentication → SMTP* — connect your own email sender
   (Resend, Brevo, SendGrid…). Supabase's built-in sender is limited to a few emails per hour.
   Optionally turn on *Attack Protection → CAPTCHA*.
7. Copy three values: the **Project URL** (click **Connect** at the top of the project, or *Project Settings → Data API*), the **Publishable key** `sb_publishable_…` and a **Secret key** `sb_secret_…` (both under *Project Settings → API Keys*). Older projects show *anon* and *service_role* under the "Legacy API keys" tab instead — those work too.

## 4. Fill in the keys
- In `config.js` (public, safe to commit): `supabaseUrl` and `supabaseAnonKey` (the **publishable** key only).
- In Netlify → *Site configuration → Environment variables* (secret, never in a file):
  - `SUPABASE_URL` = the Project URL
  - `SUPABASE_SERVICE_ROLE_KEY` = the secret key (sb_secret_…)
  - `LOG_PASSWORD` = a long password for the visitor log (at least 16 characters)

  Then *Deploys → Trigger deploy* so the functions pick them up.

## 4b. Readers' wishlist
In Supabase SQL Editor, also run `supabase/02_wishlist.sql` (once). Members can then vote for up to 5 stocks a day
on the Wishlist page; the top 25 of the last 7 days are shown, and the daily research task reads them from
`/.netlify/functions/wishes`. Admins can remove joke tickers in Supabase (*Table editor → wishes*).

## 4c. More database extras (run once each, in Supabase SQL Editor)
- `supabase/03_desk_replies.sql` — lets the AI research team reply to members (replies marked "AI").
- `supabase/04_visit_flags.sql` — lets the visitor log hide your own visits and flag likely bots.
- `supabase/05_feedback.sql` — Feedback page, plus the AI team's improvement suggestions that only an admin can approve (Admin page).
  Also add `DESK_TOKEN` in Netlify (the AI team uses it to read feedback, which is private).

## 5. Make yourself admin (can delete any post or comment)
Sign in on the site once, choose a display name, then in Supabase SQL Editor:
```sql
update public.profiles set is_admin = true where display_name = 'YourName';
```

## 6. Visitor log
Open `https://nasdaq-stock-picks.netlify.app/log.html` and enter `LOG_PASSWORD`.
Shows last 24 h / 7 / 30 / 90 days, unique IPs, top country, bots hidden by default, CSV download.
- The page isn't linked anywhere and is excluded from search engines, but the password is the real protection.
- Location is approximate (from the IP, via Netlify) — usually right on country, often off on city; VPN users show the VPN's location.
- One row per page load of the site (not per click inside it).
- **GDPR:** IP addresses are personal data. The site footer tells visitors what is logged, and entries
  older than 90 days are deleted automatically whenever you open the log. Change `RETENTION_DAYS` in
  `netlify/functions/visits.mjs` if you want a shorter period. Not legal advice — if the site grows,
  consider a proper privacy policy page.

## Daily updates
The research task writes the data files, runs `python3 scripts/validate_data.py`, and commits.
You can also edit `data/*.json` by hand on GitHub; Netlify redeploys on every commit.
