-- Visitor log extras: mark the owner's own visits, and whether a real browser ran the page.
-- Run once in Supabase > SQL Editor. Safe to run again.
alter table public.visits add column if not exists is_owner boolean not null default false;
alter table public.visits add column if not exists visit_key uuid;
alter table public.visits add column if not exists ran_js boolean;   -- null = recorded before this change
create unique index if not exists visits_key_uniq on public.visits (visit_key);
