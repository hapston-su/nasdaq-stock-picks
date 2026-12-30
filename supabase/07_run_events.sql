-- 07: run log for the AI teams' scheduled runs (heartbeats), shown on the Admin page.
-- Written only by the server function desk-heartbeat (service_role). Only the admin can read it. Safe to run twice.
create table if not exists public.run_events (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  task text not null check (task in ('daily', 'improve', 'watchdog', 'manual')),
  run_id text not null check (char_length(run_id) between 1 and 40),
  edition date,
  stage text not null check (char_length(stage) between 1 and 40),
  status text not null check (status in ('ok', 'info', 'warn', 'error', 'needs_human')),
  note text check (note is null or char_length(note) <= 1000)
);
create index if not exists run_events_at_idx on public.run_events (at desc);
alter table public.run_events enable row level security;
drop policy if exists "run events admin read" on public.run_events;
create policy "run events admin read" on public.run_events for select to authenticated using (public.is_admin());
grant select on public.run_events to authenticated;
grant all on public.run_events to service_role;
grant all on all sequences in schema public to service_role;
