-- AskVdio V1 schema: 9 tables, RLS per user, hybrid search function.
-- Run in the Supabase SQL editor (or `supabase db push`).

create extension if not exists vector;

-- ---------------------------------------------------------------------------
-- profiles
-- ---------------------------------------------------------------------------
create table public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  name        text,
  plan        text not null default 'free' check (plan in ('free', 'pro', 'creator')),
  waitlist_plan text check (waitlist_plan in ('pro', 'creator')),  -- "upgrade" until payments exist
  created_at  timestamptz not null default now()
);

-- Create a profile row for every new auth user.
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
  user_id              uuid references auth.users (id) on delete cascade, -- null only for the demo collection
  youtube_playlist_id  text,            -- null for a single video
  source_url           text not null,
  title                text not null,
  thumbnail_url        text,
  video_count          int  not null default 0,
  total_seconds        int  not null default 0,
  status               text not null default 'queued'
                         check (status in ('queued', 'indexing', 'ready', 'partial', 'failed')),
  is_demo              boolean not null default false,
  created_at           timestamptz not null default now()
);
create index collections_user_idx on public.collections (user_id, created_at desc);

-- ---------------------------------------------------------------------------
-- videos
-- ---------------------------------------------------------------------------
create table public.videos (
  id                uuid primary key default gen_random_uuid(),
  collection_id     uuid not null references public.collections (id) on delete cascade,
  youtube_video_id  text not null,
  title             text not null,
  thumbnail_url     text,
  position          int  not null,       -- 1-based, used in citation tokens [v3@754]
  duration_s        int  not null default 0,
  chapters          jsonb not null default '[]'::jsonb,  -- [{title, start_s}]
  status            text not null default 'pending'
                      check (status in ('pending', 'processing', 'ready', 'skipped', 'failed')),
  skip_reason       text,
  created_at        timestamptz not null default now(),
  unique (collection_id, position)
);
create index videos_collection_idx on public.videos (collection_id, position);

-- ---------------------------------------------------------------------------
-- chunks: searchable transcript windows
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
  embedding      vector(384) not null,
  fts            tsvector generated always as (
                   to_tsvector('english', coalesce(chapter, '') || ' ' || text)
                 ) stored
);
create index chunks_embedding_idx on public.chunks using hnsw (embedding vector_cosine_ops);
create index chunks_fts_idx on public.chunks using gin (fts);
create index chunks_collection_idx on public.chunks (collection_id);
create index chunks_video_idx on public.chunks (video_id, start_s);

-- ---------------------------------------------------------------------------
-- jobs: indexing progress (pushed to the browser via Realtime)
-- ---------------------------------------------------------------------------
create table public.jobs (
  id             uuid primary key default gen_random_uuid(),
  collection_id  uuid not null references public.collections (id) on delete cascade,
  status         text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed')),
  stage          text not null default 'queued',   -- queued | fetching | chunking | embedding | ready | failed
  progress       int  not null default 0 check (progress between 0 and 100),
  detail         text,
  error          text,
  attempts       int  not null default 0,
  locked_at      timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index jobs_queue_idx on public.jobs (status, created_at);
create index jobs_collection_idx on public.jobs (collection_id);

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
  feedback    smallint check (feedback in (-1, 1)),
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
-- usage (plan limit checks)
-- ---------------------------------------------------------------------------
create table public.usage (
  user_id        uuid not null references auth.users (id) on delete cascade,
  month          date not null,   -- first day of the month
  questions      int  not null default 0,
  summaries      int  not null default 0,
  video_seconds  int  not null default 0,
  primary key (user_id, month)
);

-- ---------------------------------------------------------------------------
-- Row Level Security. The FastAPI backend connects as the postgres role
-- (bypasses RLS); these policies govern what the browser can read directly
-- (Realtime subscriptions and the profile).
-- ---------------------------------------------------------------------------
alter table public.profiles    enable row level security;
alter table public.collections enable row level security;
alter table public.videos      enable row level security;
alter table public.chunks      enable row level security;
alter table public.jobs        enable row level security;
alter table public.chats       enable row level security;
alter table public.messages    enable row level security;
alter table public.summaries   enable row level security;
alter table public.usage       enable row level security;

create policy "own profile" on public.profiles
  for select using (auth.uid() = id);
create policy "update own profile" on public.profiles
  for update using (auth.uid() = id) with check (auth.uid() = id);

create policy "own collections" on public.collections
  for select using (auth.uid() = user_id or is_demo);

create policy "own videos" on public.videos
  for select using (exists (
    select 1 from public.collections c
    where c.id = videos.collection_id and (c.user_id = auth.uid() or c.is_demo)));

create policy "own chunks" on public.chunks
  for select using (exists (
    select 1 from public.collections c
    where c.id = chunks.collection_id and c.user_id = auth.uid()));

create policy "own jobs" on public.jobs
  for select using (exists (
    select 1 from public.collections c
    where c.id = jobs.collection_id and c.user_id = auth.uid()));

create policy "own chats" on public.chats
  for select using (auth.uid() = user_id);

create policy "own messages" on public.messages
  for select using (exists (
    select 1 from public.chats ch where ch.id = messages.chat_id and ch.user_id = auth.uid()));

create policy "own summaries" on public.summaries
  for select using (exists (
    select 1 from public.videos v join public.collections c on c.id = v.collection_id
    where v.id = summaries.video_id and (c.user_id = auth.uid() or c.is_demo)));

create policy "own usage" on public.usage
  for select using (auth.uid() = user_id);

-- Live indexing progress
alter publication supabase_realtime add table public.jobs, public.videos, public.collections;

-- ---------------------------------------------------------------------------
-- Hybrid search: vector top-N + full-text top-N fused with Reciprocal Rank Fusion.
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
