# AskVdio

Ask questions across a YouTube video or playlist and get grounded answers with clickable timestamps.
Runs entirely on free tiers: transcripts are captured in the user's own browser, not on our servers
(YouTube blocks caption requests from cloud IPs).

```
extension/  Manifest V3 browser extension: "Index this video" / "Index playlist" on YouTube
frontend/   React + Vite + TS, Tailwind, shadcn-style UI, TanStack Query, react-youtube
backend/    FastAPI, LangGraph query graph, fastembed (bge-small), MCP server
supabase/   schema.sql: tables, pgvector + full-text hybrid search, daily cleanup (pg_cron)
render.yaml Render blueprint for the backend
```

### Architecture at a glance

| Piece | Runs on | Job |
|---|---|---|
| Browser extension | User's Chrome | Reads the YouTube transcript and sends it to the backend |
| Frontend (React) | Vercel | Library, chat, video player, settings |
| Backend (FastAPI) | Render | Chunk + embed transcripts, answer questions (LangGraph + Groq), MCP server |
| Database | Supabase | Postgres + pgvector (the RAG index), login, nightly cleanup |
| LLM | Groq API | `gpt-oss-120b` writes answers, `gpt-oss-20b` routes and grades |

New to the project? [INTERVIEW.md](INTERVIEW.md) explains every piece in plain words.

## How videos get in

| Method | How |
|---|---|
| Browser extension | On a YouTube video, click **Index this video**. The extension reads the transcript in the browser and sends the timestamped text to `POST /videos/import`. See [extension/README.md](extension/README.md). |
| Paste transcript | Copy YouTube's **Show transcript** text and paste it in the app. `POST /videos/parse-transcript` parses the timestamps. |

## Free limits

Configured in `backend/app/config.py` (env vars override). Days run midnight to midnight IST.

| Limit | Free account |
|---|---|
| Max length per video | 2 hours |
| Videos added per day | 5 |
| Playlist size per import | 10 videos |
| Video kept for | 2 days |
| AI answers per day | 30 |

`GLOBAL_AI_ANSWERS_PER_DAY` stops AI answers for everyone before Groq's free daily quota runs out. When any AI cap
is hit (or Groq returns a rate limit), questions get **search-only** results: matching moments with timestamps and
snippets, no Groq call. A pg_cron job (end of `supabase/schema.sql`) deletes expired videos, old chats and usage
rows every night at 03:30 IST.

## How it works

**Indexing** (inside `POST /videos/import`, `backend/app/services/indexing.py`): limit checks → chapters parsed
from the description → captions cleaned and merged → ~75 s windows with 15 s overlap that never cross a chapter or a
detected topic shift → bge-small embeddings → `chunks` (+ generated `tsvector`). A playlist is imported one video per
request, appended to the user's collection for that playlist.

**Answering** (`backend/app/rag/graph.py`):

```
route ─qa─► retrieve ─► grade ─relevant─► generate ─► verify ─ok─► finalize
  │                       └─nothing─► not_covered          └─bad citations (once)─► rewrite ─► retrieve
  ├─summary─► summary (map-reduce per chapter, cached)
  └─chitchat
```

- Retrieval: one SQL function runs vector top 20 and full-text top 20 and fuses them with Reciprocal Rank Fusion. The top 6 are kept and adjacent chunks are merged.
- The LLM sees every transcript line prefixed with a token like `[v3@754]` and must copy the tokens as citations.
  The verifier checks every token against the retrieved ranges (±30 s), retries once with a rewritten query, then
  drops any sentence whose citations still fail.
- Matching moments are sent as soon as retrieval finishes (`moments` event), then tokens stream over SSE. The
  `final` event carries the verified text (or `search_only: true` with moments only).

## MCP server

`backend/app/mcp_server.py` serves the MCP server at `POST /mcp` on the same FastAPI app. It uses stateless
streamable HTTP and is built with the official `mcp` SDK v2. Clients authenticate with a personal API key
(`Authorization: Bearer sk_askv_…`), created under Settings. Only a SHA-256 hash of each key is stored
(`api_keys` table in `supabase/schema.sql`).

| Tool | What it does | Uses quota |
|---|---|---|
| `list_my_videos` | The user's indexed videos/playlists and when they expire | no |
| `find_moment` | Hybrid search, returns timestamped YouTube links and snippets (no LLM) | no |
| `ask_videos` | Runs the full LangGraph Q&A and returns an answer with timestamp links (search-only past the cap) | 1 AI answer |
| `summarize_video` | Chapter-wise summary as markdown with links (cached) | 1 AI answer if not cached |

Settings → "Use your videos in Claude and Cursor" shows copy-paste config for Claude Desktop (via `mcp-remote`), Cursor
and Claude Code.

## Setup

### 1. Supabase
1. Create a project. Enable the `pg_cron` extension (Database → Extensions), then paste
   `supabase/schema.sql` into the SQL editor and run it once. (`supabase/migrations/_archive/` is history only.)
2. Auth → Providers: enable Email and Google (Google needs an OAuth client from Google Cloud).
3. Auth → URL configuration: add `http://localhost:5173` (and your Vercel URL) to the redirect URLs.

### 2. Backend
```bash
cd backend
python -m venv .venv && .venv/Scripts/activate   # or source .venv/bin/activate
pip install -r requirements-dev.txt
cp .env.example .env    # fill in the values
uvicorn app.main:app --reload
pytest
```

### 3. Frontend
```bash
cd frontend
npm install
cp .env.example .env    # Supabase URL + anon key, API URL
npm run dev
```

### 4. Extension
Load `extension/` unpacked (see [extension/README.md](extension/README.md)), then Settings → Connect extension.

## Evaluation
```bash
cp backend/eval/testset.example.json backend/eval/testset.json   # label your 40 questions
python -m eval.run --experiments all --judge                     # writes eval/results.md
```
Experiments: retrieval mode, adjacent merge, verification node, and chunk size (30/60/90 s vs chapter-bounded).

## Deploy
- Backend: Render blueprint (`render.yaml`), free plan. Point an uptime monitor at `/health`.
- Frontend: Vercel, root `frontend`, with the same `VITE_*` env vars. `vercel.json` handles SPA routing.
- `ALLOWED_ORIGINS` on the backend: the Vercel URL (and optionally `chrome-extension://<id>`).
