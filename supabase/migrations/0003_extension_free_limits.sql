-- Transcripts now arrive from the browser extension or a pasted transcript, so the
-- server-side indexing queue goes away. Paid plans are replaced by daily free limits,
-- and videos users add expire after 2 days (demo collections never expire).
-- Run after 0001 and 0002 in the Supabase SQL editor.

-- ---------------------------------------------------------------------------
-- No more background jobs: imports are indexed inside the request.
-- ---------------------------------------------------------------------------
alter publication supabase_realtime drop table public.jobs, public.videos, public.collections;
drop table if exists public.jobs;

-- ---------------------------------------------------------------------------
-- No paid plans
-- ---------------------------------------------------------------------------
alter table public.profiles drop column if exists plan;
alter table public.profiles drop column if exists waitlist_plan;

-- ---------------------------------------------------------------------------
-- Expiry + where each video came from
-- ---------------------------------------------------------------------------
alter table public.collections
  add column if not exists expires_at timestamptz,             -- null = never (demo library)
  add column if not exists example_questions jsonb not null default '[]'::jsonb;  -- demo chips
alter table public.collections alter column status set default 'ready';
alter table public.collections alter column source_url drop not null;
create index if not exists collections_expiry_idx on public.collections (expires_at) where not is_demo;
-- One collection per user and playlist, so a playlist import can add videos one request at a time.
create unique index if not exists collections_user_playlist_idx
  on public.collections (user_id, youtube_playlist_id) where youtube_playlist_id is not null;

alter table public.videos
  add column if not exists source text not null default 'extension'
    check (source in ('extension', 'paste', 'demo')),
  add column if not exists expires_at timestamptz;
alter table public.videos alter column status set default 'ready';

-- Existing rows from the old plan-based version: keep them for 2 more days.
update public.collections set expires_at = now() + interval '2 days' where not is_demo and expires_at is null;
update public.videos v set expires_at = c.expires_at, source = case when c.is_demo then 'demo' else v.source end
  from public.collections c where c.id = v.collection_id;

-- ---------------------------------------------------------------------------
-- Daily usage, keyed by user id, "ip:<address>" for guests, or "global" for the
-- shared AI safety cap. Days run midnight to midnight IST.
-- ---------------------------------------------------------------------------
drop table if exists public.usage;
create table public.usage (
  user_or_ip    text not null,
  day           date not null,
  videos_added  int  not null default 0,
  ai_answers    int  not null default 0,
  primary key (user_or_ip, day)
);
alter table public.usage enable row level security;
create policy "own usage" on public.usage
  for select using (auth.uid()::text = user_or_ip);

-- ---------------------------------------------------------------------------
-- Daily cleanup at 03:30 IST (22:00 UTC). Deleting a collection cascades to its
-- videos, chunks, summaries, chats and messages. Demo collections are never deleted.
-- Enable pg_cron first: Dashboard -> Database -> Extensions -> pg_cron.
-- ---------------------------------------------------------------------------
create extension if not exists pg_cron;

select cron.schedule('daily-cleanup', '0 22 * * *', $$
  delete from public.collections where is_demo = false and expires_at < now();
  delete from public.messages where created_at < now() - interval '2 days';
  delete from public.chats ch where ch.created_at < now() - interval '2 days'
    and not exists (select 1 from public.messages m where m.chat_id = ch.id);
  delete from public.usage where day < current_date - 2;
$$);

-- Database size, for the admin storage check (warn above 400 MB).
create or replace function public.database_size_mb()
returns int
language sql
stable
security definer set search_path = public
as $$
  select (pg_database_size(current_database()) / 1024 / 1024)::int;
$$;
revoke execute on function public.database_size_mb() from public, anon, authenticated;
