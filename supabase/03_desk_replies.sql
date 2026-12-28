-- Lets the AI research team ("Research team (AI)") reply to members' posts and comments.
-- Run once in Supabase > SQL Editor, after schema.sql. Safe to run again.
-- Replies are inserted only by the server (Netlify function with the secret key);
-- members can never post as the research team.

alter table public.comments add column if not exists is_desk  boolean not null default false;
alter table public.comments add column if not exists desk_key text;
alter table public.comments add column if not exists reply_to bigint references public.comments (id) on delete set null;
create unique index if not exists comments_desk_key_uniq on public.comments (desk_key);
create index if not exists comments_created_idx on public.comments (created_at desc);

-- Research-team comments have no member as author.
alter table public.comments alter column author_id drop not null;
alter table public.comments drop constraint if exists desk_or_author;
alter table public.comments add constraint desk_or_author check (is_desk or author_id is not null);

-- Members may only write their own, ordinary comments (never is_desk / desk_key).
drop policy if exists "comments insert" on public.comments;
drop policy if exists "comments update" on public.comments;
create policy "comments insert" on public.comments for insert to authenticated
  with check (author_id = auth.uid() and is_desk = false and desk_key is null);
create policy "comments update" on public.comments for update to authenticated
  using (author_id = auth.uid()) with check (author_id = auth.uid() and is_desk = false and desk_key is null);
-- (The existing delete policy already lets admins remove any comment, including the team's.)

grant all on public.comments to service_role;
