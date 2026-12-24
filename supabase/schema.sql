-- Nasdaq Pick of the Day: community schema for Supabase
-- Run once in Supabase: SQL Editor > New query > paste > Run.
-- Everyone (signed in or not) can READ. Only signed-in users with a profile can WRITE,
-- and only as themselves. Admins (profiles.is_admin = true) can delete anything.

-- ---------- profiles ----------
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null unique
    check (char_length(display_name) between 3 and 30 and display_name ~ '^[A-Za-z0-9_. -]+$'),
  is_admin boolean not null default false,
  created_at timestamptz not null default now()
);

-- ---------- forum posts ----------
create table if not exists public.posts (
  id bigint generated always as identity primary key,
  author_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  title text not null check (char_length(title) between 5 and 140),
  body text not null check (char_length(body) between 1 and 8000),
  ticker text check (ticker is null or ticker ~ '^[A-Z.\-]{1,8}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists posts_created_idx on public.posts (created_at desc);

-- ---------- comments (on a forum post OR on a published pick/call) ----------
create table if not exists public.comments (
  id bigint generated always as identity primary key,
  author_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  post_id bigint references public.posts (id) on delete cascade,
  pick_id text check (pick_id is null or pick_id ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}_[A-Z.\-]{1,8}$'),
  body text not null check (char_length(body) between 1 and 4000),
  created_at timestamptz not null default now(),
  constraint one_target check ((post_id is null) <> (pick_id is null))
);
create index if not exists comments_post_idx on public.comments (post_id, created_at);
create index if not exists comments_pick_idx on public.comments (pick_id, created_at);

-- ---------- helper: is the current user an admin? ----------
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_admin from public.profiles where id = auth.uid()), false)
$$;

-- ---------- keep updated_at fresh ----------
create or replace function public.touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;
drop trigger if exists posts_touch on public.posts;
create trigger posts_touch before update on public.posts for each row execute function public.touch_updated_at();

-- ---------- stop users from making themselves admin ----------
create or replace function public.protect_admin_flag() returns trigger language plpgsql as $$
begin
  if new.is_admin is distinct from old.is_admin
     and not public.is_admin()
     and current_user not in ('postgres', 'supabase_admin', 'service_role') then
    raise exception 'only admins can change admin status';
  end if;
  return new;
end $$;
drop trigger if exists profiles_protect_admin on public.profiles;
create trigger profiles_protect_admin before update on public.profiles for each row execute function public.protect_admin_flag();

-- ---------- row level security ----------
alter table public.profiles enable row level security;
alter table public.posts    enable row level security;
alter table public.comments enable row level security;

-- profiles: public read; create/update only your own (never as admin)
drop policy if exists "profiles read"   on public.profiles;
drop policy if exists "profiles insert" on public.profiles;
drop policy if exists "profiles update" on public.profiles;
create policy "profiles read"   on public.profiles for select using (true);
create policy "profiles insert" on public.profiles for insert to authenticated with check (id = auth.uid() and is_admin = false);
create policy "profiles update" on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

-- posts: public read; signed-in users write their own; author or admin deletes
drop policy if exists "posts read"   on public.posts;
drop policy if exists "posts insert" on public.posts;
drop policy if exists "posts update" on public.posts;
drop policy if exists "posts delete" on public.posts;
create policy "posts read"   on public.posts for select using (true);
create policy "posts insert" on public.posts for insert to authenticated with check (author_id = auth.uid());
create policy "posts update" on public.posts for update to authenticated using (author_id = auth.uid()) with check (author_id = auth.uid());
create policy "posts delete" on public.posts for delete to authenticated using (author_id = auth.uid() or public.is_admin());

-- comments: same pattern
drop policy if exists "comments read"   on public.comments;
drop policy if exists "comments insert" on public.comments;
drop policy if exists "comments update" on public.comments;
drop policy if exists "comments delete" on public.comments;
create policy "comments read"   on public.comments for select using (true);
create policy "comments insert" on public.comments for insert to authenticated with check (author_id = auth.uid());
create policy "comments update" on public.comments for update to authenticated using (author_id = auth.uid()) with check (author_id = auth.uid());
create policy "comments delete" on public.comments for delete to authenticated using (author_id = auth.uid() or public.is_admin());

-- To make yourself admin after you have signed in once on the site, run (with your email):
--   update public.profiles set is_admin = true
--   where id = (select id from auth.users where email = 'you@example.com');
-- (Run it here in the SQL Editor; the trigger allows it because the editor runs as the database owner.)

-- ---------- visitor log (private: no policies, so only the server's service key can read/write) ----------
create table if not exists public.visits (
  id bigint generated always as identity primary key,
  visited_at timestamptz not null default now(),
  ip text,
  country text,
  region text,
  city text,
  path text,
  referrer text,
  user_agent text,
  is_bot boolean not null default false
);
create index if not exists visits_time_idx on public.visits (visited_at desc);
alter table public.visits enable row level security;
-- (No policies on purpose: the browser's anon key cannot read or write this table.)

-- ---------- API access (works whether or not "Grant API access to new tables automatically" is ticked) ----------
-- Row Level Security above still decides which rows each person may read or change.
grant usage on schema public to anon, authenticated, service_role;
grant select on public.profiles, public.posts, public.comments to anon;
grant select, insert, update, delete on public.profiles, public.posts, public.comments to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on function public.is_admin() to anon, authenticated;
-- Visitor log: only the server (service_role key in Netlify) may touch it.
revoke all on public.visits from anon, authenticated;
grant all on public.visits to service_role;
grant usage, select on all sequences in schema public to service_role;
