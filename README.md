# AskVdio

Ask questions across a YouTube video or playlist and get grounded answers with clickable timestamps.

```
frontend/   React + Vite + TS, Tailwind, shadcn-style UI, TanStack Query, react-youtube
backend/    FastAPI, LangGraph query graph, fastembed (bge-small), youtube-transcript-api
supabase/   SQL migration: 9 tables, RLS, pgvector + full-text hybrid search function
render.yaml Render blueprint for the backend
```

## How it works

**Indexing** (background worker inside FastAPI, claims rows from `jobs`): YouTube Data API metadata → chapters parsed
from descriptions → captions (manual > auto > translated) → cleaned and merged → ~75 s windows with 15 s overlap that
never cross a chapter or a detected topic shift → bge-small embeddings → `chunks` (+ generated `tsvector`). Progress is
written per video, so jobs resume after a restart, and the browser sees it through Supabase Realtime (with polling as backup).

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
- Tokens stream over SSE as they are generated. The `final` event carries the verified text.

## MCP server

`backend/app/mcp_server.py` serves the MCP server at `POST /mcp` on the same FastAPI app. It uses stateless
streamable HTTP and is built with the official `mcp` SDK v2. Clients authenticate with a personal API key
(`Authorization: Bearer sk_askv_…`), created under Settings. Only a SHA-256 hash of each key is stored
(`supabase/migrations/0002_api_keys.sql`).

| Tool | What it does | Uses quota |
|---|---|---|
| `list_collections` | The user's indexed playlists/videos | no |
| `find_moment` | Hybrid search, returns timestamped YouTube links and snippets (no LLM) | no |
| `ask_videos` | Runs the full LangGraph Q&A and returns an answer with timestamp links | 1 question |
| `summarize_video` | Chapter-wise summary as markdown with links (cached) | 1 summary if not cached |

Settings → "Use your videos in Claude and Cursor" shows copy-paste config for Claude Desktop (via `mcp-remote`), Cursor
and Claude Code.

## Setup

### 1. Supabase
1. Create a project and run `supabase/migrations/0001_init.sql` in the SQL editor.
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

### 4. Demo playlist (no-login "try it" strip)
```bash
cd backend
python -m scripts.seed_demo "https://www.youtube.com/playlist?list=..." --summaries
```
This runs from your machine. If YouTube blocks caption requests from Render, you can also run
`python -m scripts.run_worker` locally (with `RUN_WORKER=false` on the server) or set `TRANSCRIPT_PROXY_URL`.

## Evaluation
```bash
cp backend/eval/testset.example.json backend/eval/testset.json   # label your 40 questions
python -m eval.run --experiments all --judge                     # writes eval/results.md
```
Experiments: retrieval mode, adjacent merge, verification node, and chunk size (30/60/90 s vs chapter-bounded).

## Deploy
- Backend: Render blueprint (`render.yaml`), free plan. Point an uptime monitor at `/health`.
- Frontend: Vercel, root `frontend`, with the same `VITE_*` env vars. `vercel.json` handles SPA routing.
