-- Personal API keys for the MCP server (Claude Desktop, Cursor, ...).
-- Only a SHA-256 hash is stored; the key is shown once when created.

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

alter table public.api_keys enable row level security;
create policy "own api keys" on public.api_keys
  for select using (auth.uid() = user_id);
