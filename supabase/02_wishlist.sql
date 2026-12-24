-- Readers' wishlist: signed-in members vote for stocks they want the team to research.
-- Run this once in Supabase > SQL Editor (after schema.sql). Safe to run again.
-- Rules: up to 5 votes per member per day (US Eastern date), one vote per stock per day.
-- The public ranking counts votes from the last 7 days and shows the top 25.

create table if not exists public.wishes (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  ticker text not null check (ticker ~ '^[A-Z][A-Z.\-]{0,7}$'),
  vote_day date not null default ((now() at time zone 'America/New_York')::date),
  created_at timestamptz not null default now(),
  unique (user_id, ticker, vote_day)
);
create index if not exists wishes_day_idx on public.wishes (vote_day, ticker);

-- Server-side enforcement: always today's date, always the signed-in member, max 5 per day.
create or replace function public.wishes_before_insert() returns trigger
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  new.user_id  := auth.uid();
  new.vote_day := (now() at time zone 'America/New_York')::date;
  new.ticker   := upper(trim(new.ticker));
  if new.user_id is null then raise exception 'Sign in to vote'; end if;
  perform pg_advisory_xact_lock(hashtext(new.user_id::text || new.vote_day::text));
  select count(*) into n from public.wishes where user_id = new.user_id and vote_day = new.vote_day;
  if n >= 5 then raise exception 'You have used all 5 votes for today. Votes reset at midnight US Eastern time.'; end if;
  return new;
end $$;
drop trigger if exists wishes_limit on public.wishes;
create trigger wishes_limit before insert on public.wishes for each row execute function public.wishes_before_insert();

alter table public.wishes enable row level security;
drop policy if exists "wishes read own"  on public.wishes;
drop policy if exists "wishes insert own" on public.wishes;
drop policy if exists "wishes delete own today" on public.wishes;
create policy "wishes read own"  on public.wishes for select to authenticated using (user_id = auth.uid() or public.is_admin());
create policy "wishes insert own" on public.wishes for insert to authenticated with check (user_id = auth.uid());
-- Members can take back today's votes; admins can remove any (e.g. joke tickers).
create policy "wishes delete own today" on public.wishes for delete to authenticated
  using ((user_id = auth.uid() and vote_day = (now() at time zone 'America/New_York')::date) or public.is_admin());

-- Public ranking (no user ids exposed). Runs with the owner's rights so it can count everyone's votes.
create or replace view public.wish_ranking as
  select ticker,
         count(*)::int                                                                        as votes_7d,
         (count(*) filter (where vote_day = (now() at time zone 'America/New_York')::date))::int as votes_today,
         count(distinct user_id)::int                                                         as voters,
         max(created_at)                                                                      as last_vote
  from public.wishes
  where vote_day >= (now() at time zone 'America/New_York')::date - 6
  group by ticker
  order by votes_7d desc, voters desc, last_vote desc
  limit 25;

revoke all on public.wishes from anon;
grant select, insert, delete on public.wishes to authenticated;
grant all on public.wishes to service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;
grant select on public.wish_ranking to anon, authenticated, service_role;
