-- AskVdio database schema (Supabase Postgres + pgvector).
-- For a fresh project: paste this whole file into the Supabase SQL editor and run it once.
-- Enable pg_cron first: Dashboard -> Database -> Extensions -> pg_cron.
--
-- Tables
--   profiles     one row per signed-up user
--   collections  one playlist, or one single video, that a user indexed
--   videos       videos inside a collection
--   chunks       ~75 s transcript windows + their 384-dim embedding (the RAG index)
--   chats        a conversation about one collection
--   messages     questions and answers in a chat
--   summaries    cached chapter-wise summary per video
--   api_keys     personal keys for the browser extension and MCP clients (hash only)
--   usage        daily counters for the free limits
--
-- Old step-by-step migrations are kept in migrations/_archive for history only.

create extension if not exists vector;
create extension if not exists pg_cron;

-- ---------------------------------------------------------------------------
-- profiles (created automatically when someone signs up)
-- ---------------------------------------------------------------------------
create table public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  name        text,
  created_at  timestamptz not null default now()
);

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  insert into public.profiles (id, name)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', split_part(new.email, '@', 1))
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- collections: one playlist or one single video
-- ---------------------------------------------------------------------------
create table public.collections (
  id                   uuid primary key default gen_random_uuid(),
  user_id              uuid references auth.users (id) on delete cascade,  -- null only for eval copies
  youtube_playlist_id  text,                 -- null for a single video
  source_url           text,
  title                text not null,
  thumbnail_url        text,
  video_count          int  not null default 0,
  total_seconds        int  not null default 0,
  status               text not null default 'ready' check (status in ('ready', 'failed')),
  expires_at           timestamptz,          -- deleted by the nightly cleanup after this
  created_at           timestamptz not null default now()
);
create index collections_user_idx on public.collections (user_id, created_at desc);
create index collections_expiry_idx on public.collections (expires_at);
-- One collection per user and playlist, so a playlist can be imported one video at a time.
create unique index collections_user_playlist_idx
  on public.collections (user_id, youtube_playlist_id) where youtube_playlist_id is not null;

-- ---------------------------------------------------------------------------
-- videos
-- ---------------------------------------------------------------------------
create table public.videos (
  id                uuid primary key default gen_random_uuid(),
  collection_id     uuid not null references public.collections (id) on delete cascade,
  youtube_video_id  text not null,
  title             text not null,
  thumbnail_url     text,
  position          int  not null,         -- 1-based, used in citation tokens like [v3@754]
  duration_s        int  not null default 0,
  chapters          jsonb not null default '[]'::jsonb,  -- [{title, start_s}]
  status            text not null default 'ready' check (status in ('processing', 'ready', 'failed')),
  source            text not null default 'extension' check (source in ('extension', 'paste')),
  expires_at        timestamptz,
  created_at        timestamptz not null default now(),
  unique (collection_id, position)
);
create index videos_collection_idx on public.videos (collection_id, position);

-- ---------------------------------------------------------------------------
-- chunks: the searchable transcript windows (vector + full-text)
-- ---------------------------------------------------------------------------
create table public.chunks (
  id             bigint generated always as identity primary key,
  video_id       uuid not null references public.videos (id) on delete cascade,
  collection_id  uuid not null references public.collections (id) on delete cascade,
  start_s        real not null,
  end_s          real not null,
  chapter        text,
  text           text not null,
  segments       jsonb not null default '[]'::jsonb,   -- [[start_s, text], ...] for precise citations
  embedding      vector(384) not null,                  -- BAAI/bge-small-en-v1.5
  fts            tsvector generated always as (         -- keyword search, filled in by Postgres
                   to_tsvector('english', coalesce(chapter, '') || ' ' || text)
                 ) stored
);
create index chunks_embedding_idx on public.chunks using hnsw (embedding vector_cosine_ops);
create index chunks_fts_idx on public.chunks using gin (fts);
create index chunks_collection_idx on public.chunks (collection_id);
create index chunks_video_idx on public.chunks (video_id, start_s);

-- ---------------------------------------------------------------------------
-- chats + messages
-- ---------------------------------------------------------------------------
create table public.chats (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references auth.users (id) on delete cascade,
  collection_id  uuid not null references public.collections (id) on delete cascade,
  title          text not null default 'New chat',
  created_at     timestamptz not null default now()
);
create index chats_collection_idx on public.chats (user_id, collection_id, created_at desc);

create table public.messages (
  id          uuid primary key default gen_random_uuid(),
  chat_id     uuid not null references public.chats (id) on delete cascade,
  role        text not null check (role in ('user', 'assistant')),
  content     text not null,
  citations   jsonb not null default '[]'::jsonb,
  sources     jsonb not null default '[]'::jsonb,
  not_covered boolean not null default false,
  feedback    smallint check (feedback in (-1, 1)),   -- thumbs up / down
  latency_ms  int,
  tokens      int,
  created_at  timestamptz not null default now()
);
create index messages_chat_idx on public.messages (chat_id, created_at);

-- ---------------------------------------------------------------------------
-- summaries (cached per video)
-- ---------------------------------------------------------------------------
create table public.summaries (
  video_id    uuid primary key references public.videos (id) on delete cascade,
  content     jsonb not null,
  model       text not null,
  created_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- api_keys: personal keys (sk_askv_...). Only a SHA-256 hash is stored.
-- ---------------------------------------------------------------------------
create table public.api_keys (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users (id) on delete cascade,
  name          text not null default 'MCP key',
  prefix        text not null,                 -- first characters, to recognise a key in the UI
  key_hash      text not null unique,
  created_at    timestamptz not null default now(),
  last_used_at  timestamptz,
  revoked_at    timestamptz
);
create index api_keys_user_idx on public.api_keys (user_id, created_at desc);

-- ---------------------------------------------------------------------------
-- usage: daily counters, keyed by user id or "global" (the shared AI cap).
-- Days run midnight to midnight IST.
-- ---------------------------------------------------------------------------
create table public.usage (
  user_or_ip    text not null,
  day           date not null,
  videos_added  int  not null default 0,
  ai_answers    int  not null default 0,
  primary key (user_or_ip, day)
);

-- ---------------------------------------------------------------------------
-- Row Level Security: on for every table, with no policies.
-- The browser only uses Supabase for login; all data goes through the FastAPI
-- backend, which connects as the postgres role (bypasses RLS). So the public
-- anon key in the frontend can't read or write any of these tables directly.
-- ---------------------------------------------------------------------------
alter table public.profiles    enable row level security;
alter table public.collections enable row level security;
alter table public.videos      enable row level security;
alter table public.chunks      enable row level security;
alter table public.chats       enable row level security;
alter table public.messages    enable row level security;
alter table public.summaries   enable row level security;
alter table public.api_keys    enable row level security;
alter table public.usage       enable row level security;

-- ---------------------------------------------------------------------------
-- Hybrid search: vector top-N + full-text top-N, fused with Reciprocal Rank Fusion.
-- p_query_text should already be an OR-joined websearch string ("a or b or c").
-- ---------------------------------------------------------------------------
create or replace function public.hybrid_search(
  p_collection_id    uuid,
  p_query_embedding  vector(384),
  p_query_text       text,
  p_match_count      int   default 20,
  p_mode             text  default 'hybrid',   -- hybrid | vector | keyword
  p_rrf_k            int   default 60
)
returns table (
  id            bigint,
  video_id      uuid,
  start_s       real,
  end_s         real,
  chapter       text,
  text          text,
  segments      jsonb,
  similarity    float,
  vector_rank   bigint,
  keyword_rank  bigint,
  score         float
)
language sql
stable
as $$
  with vec as (
    select c.id, row_number() over (order by c.embedding <=> p_query_embedding) as rank_ix
    from public.chunks c
    where c.collection_id = p_collection_id and p_mode in ('hybrid', 'vector')
    order by c.embedding <=> p_query_embedding
    limit p_match_count
  ),
  kw as (
    select c.id, row_number() over (order by ts_rank_cd(c.fts, q) desc) as rank_ix
    from public.chunks c, websearch_to_tsquery('english', p_query_text) q
    where c.collection_id = p_collection_id and c.fts @@ q and p_mode in ('hybrid', 'keyword')
    order by ts_rank_cd(c.fts, q) desc
    limit p_match_count
  )
  select
    c.id, c.video_id, c.start_s, c.end_s, c.chapter, c.text, c.segments,
    1 - (c.embedding <=> p_query_embedding) as similarity,
    vec.rank_ix as vector_rank,
    kw.rank_ix  as keyword_rank,
    coalesce(1.0 / (p_rrf_k + vec.rank_ix), 0.0) + coalesce(1.0 / (p_rrf_k + kw.rank_ix), 0.0) as score
  from vec
  full outer join kw on vec.id = kw.id
  join public.chunks c on c.id = coalesce(vec.id, kw.id)
  order by score desc
  limit p_match_count;
$$;

-- ---------------------------------------------------------------------------
-- Database size, for the /health storage warning (above 400 MB of the free 500 MB).
-- ---------------------------------------------------------------------------
create or replace function public.database_size_mb()
returns int
language sql
stable
security definer set search_path = public
as $$
  select (pg_database_size(current_database()) / 1024 / 1024)::int;
$$;
revoke execute on function public.database_size_mb() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Nightly cleanup at 03:30 IST (22:00 UTC). Deleting a collection cascades to its
-- videos, chunks, summaries, chats and messages.
-- ---------------------------------------------------------------------------
select cron.schedule('daily-cleanup', '0 22 * * *', $$
  delete from public.collections where expires_at < now();
  delete from public.messages where created_at < now() - interval '2 days';
  delete from public.chats ch where ch.created_at < now() - interval '2 days'
    and not exists (select 1 from public.messages m where m.chat_id = ch.id);
  delete from public.usage where day < current_date - 2;
$$);
