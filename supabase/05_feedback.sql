-- Members' feedback + the AI team's improvement proposals, which only an admin can approve.
-- Run once in Supabase > SQL Editor (after schema.sql). Safe to run again.

-- ---------- feedback (private: the author and admins see it) ----------
create table if not exists public.feedback (
  id bigint generated always as identity primary key,
  author_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  category text not null check (category in ('Idea', 'Problem', 'Content', 'Other')),
  body text not null check (char_length(body) between 5 and 3000),
  page text check (page is null or char_length(page) <= 200),
  created_at timestamptz not null default now(),
  status text not null default 'new' check (status in ('new', 'reviewed', 'planned', 'done', 'declined')),
  proposal_key text
);
create index if not exists feedback_created_idx on public.feedback (created_at desc);

-- Members: max 5 feedback messages per day; always 'new' when created.
create or replace function public.feedback_before_insert() returns trigger
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  new.author_id := auth.uid(); new.status := 'new'; new.proposal_key := null;
  if new.author_id is null then raise exception 'Sign in to send feedback'; end if;
  select count(*) into n from public.feedback where author_id = new.author_id and created_at > now() - interval '1 day';
  if n >= 5 then raise exception 'Thanks! You can send up to 5 messages a day.'; end if;
  return new;
end $$;
drop trigger if exists feedback_limit on public.feedback;
create trigger feedback_limit before insert on public.feedback for each row execute function public.feedback_before_insert();

alter table public.feedback enable row level security;
drop policy if exists "feedback read"   on public.feedback;
drop policy if exists "feedback insert" on public.feedback;
drop policy if exists "feedback update" on public.feedback;
drop policy if exists "feedback delete" on public.feedback;
create policy "feedback read"   on public.feedback for select to authenticated using (author_id = auth.uid() or public.is_admin());
create policy "feedback insert" on public.feedback for insert to authenticated with check (author_id = auth.uid());
create policy "feedback update" on public.feedback for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "feedback delete" on public.feedback for delete to authenticated using (author_id = auth.uid() or public.is_admin());

-- ---------- proposals (admins only) ----------
-- Agent fields are written by the server from data/proposals.json; decision fields only by an admin on the site.
create table if not exists public.proposals (
  key text primary key check (key ~ '^[a-z0-9-]{3,60}$'),
  title text not null,
  problem text,
  suggestion text not null,
  impact text, effort text, risk text,
  feedback_ids bigint[] not null default '{}',
  created_at timestamptz not null default now(),
  decision text not null default 'pending' check (decision in ('pending', 'approved', 'rejected')),
  decision_note text,
  decided_at timestamptz,
  work_status text not null default 'not_started' check (work_status in ('not_started', 'pr_open', 'merged', 'closed')),
  pr_url text,
  agent_note text,
  updated_at timestamptz not null default now()
);
alter table public.proposals enable row level security;
drop policy if exists "proposals read"   on public.proposals;
drop policy if exists "proposals decide" on public.proposals;
create policy "proposals read"   on public.proposals for select to authenticated using (public.is_admin());
create policy "proposals decide" on public.proposals for update to authenticated using (public.is_admin()) with check (public.is_admin());

-- Admins may change only the decision; members' feedback follows the proposal's progress.
create or replace function public.proposals_before_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- (security definer changes current_user, so ask who is signed in: 'authenticated' = an admin on the site)
  if coalesce(auth.role(), '') = 'authenticated' then
    -- an admin on the site: keep every agent field as it was
    new.key := old.key; new.title := old.title; new.problem := old.problem; new.suggestion := old.suggestion;
    new.impact := old.impact; new.effort := old.effort; new.risk := old.risk; new.feedback_ids := old.feedback_ids;
    new.work_status := old.work_status; new.pr_url := old.pr_url; new.agent_note := old.agent_note; new.created_at := old.created_at;
    if new.decision is distinct from old.decision then new.decided_at := now(); end if;
  else
    -- the server syncing agent fields: never touch the admin's decision
    new.decision := old.decision; new.decision_note := old.decision_note; new.decided_at := old.decided_at;
  end if;
  new.updated_at := now();
  update public.feedback set status = case
      when new.work_status = 'merged' then 'done'
      when new.decision = 'approved' then 'planned'
      when new.decision = 'rejected' then 'declined'
      else 'reviewed' end,
    proposal_key = new.key
  where id = any (new.feedback_ids);
  return new;
end $$;
-- New proposals: mark the feedback they are based on as reviewed.
create or replace function public.proposals_after_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.feedback set status = 'reviewed', proposal_key = new.key where id = any (new.feedback_ids) and status = 'new';
  return new;
end $$;
drop trigger if exists proposals_link on public.proposals;
create trigger proposals_link after insert on public.proposals for each row execute function public.proposals_after_insert();
drop trigger if exists proposals_guard on public.proposals;
create trigger proposals_guard before update on public.proposals for each row execute function public.proposals_before_update();

grant select, insert, delete on public.feedback to authenticated;
grant update (status) on public.feedback to authenticated;
grant select, update (decision, decision_note) on public.proposals to authenticated;
grant all on public.feedback, public.proposals to service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;
