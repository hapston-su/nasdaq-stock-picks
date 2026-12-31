-- 08: link a visit to the member's account when they are signed in (shown only in the password-protected visitor log).
-- Safe to run twice.
alter table public.visits add column if not exists user_id uuid;
alter table public.visits add column if not exists member_name text;
alter table public.visits add column if not exists member_email text;
create index if not exists visits_user_idx on public.visits (user_id);
grant all on public.visits to service_role;
