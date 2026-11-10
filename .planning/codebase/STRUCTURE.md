# Codebase Structure

**Analysis Date:** 2026-11-04

## Directory Layout

```
rag-chatbot/
├── backend/
│   └── main.py                     # FastAPI REST server & endpoint routing
├── data/
│   └── rag_chatbot.sqlite3         # SQLite database storing users, docs, chunks, embeddings
├── frontend/
│   ├── app/
│   │   ├── favicon.ico
│   │   ├── globals.css             # Tailwind/CSS stylesheet
│   │   ├── layout.tsx              # Root HTML layout
│   │   └── page.tsx                # Monolithic client UI (auth, upload, chat, sources)
│   ├── next.config.ts              # Next.js configuration
│   ├── package.json                # Frontend package dependencies & scripts
│   └── tsconfig.json               # TypeScript compiler config
├── ragchat/                        # Core Python RAG engine package
│   ├── __init__.py                 # Package marker
│   ├── chunker.py                  # Token-aware text chunking with sliding overlap
│   ├── config.py                   # Centralized configuration & environment loader
│   ├── embeddings.py               # SentenceTransformer model wrapper & vector encoding
│   ├── generator.py                # Ollama LLM integration & dual-section response parser
│   ├── ingest.py                   # End-to-end PDF indexing pipeline
│   ├── pdf_loader.py               # PyPDF text extraction & page parsing
│   ├── retrieval.py                # Hybrid RRF search (dense cosine + sparse BM25)
│   └── storage.py                  # SQLite database connection, schema, migrations, CRUD
├── check_database.py               # Diagnostic script for schema and data inspection
├── requirements.txt                # Python backend dependencies
├── test_auth_isolation.py          # Multi-tenant security & session test suite
├── .env.example                    # Sample environment variable template
└── README.md                       # High-level project documentation
```

## Directory Purposes

**`ragchat/`:**
- Purpose: Self-contained core RAG business logic and data layer.
- Contains: Pure Python modules with no web framework bindings; can be imported by CLI tools, background workers, or API servers.
- Key files: `config.py`, `storage.py`, `ingest.py`, `retrieval.py`, `generator.py`.

**`backend/`:**
- Purpose: Exposes HTTP REST API endpoints using FastAPI.
- Contains: Routing, session cookie handling, multipart file uploads, dependency injection.
- Key files: `backend/main.py`.

**`frontend/`:**
- Purpose: Single-page Next.js web application for end-user interaction.
- Contains: React components, state hooks, CSS styles, API client logic.
- Key files: `frontend/app/page.tsx`, `frontend/package.json`.

**`data/`:**
- Purpose: Persistent storage directory for runtime database.
- Contains: `rag_chatbot.sqlite3` and WAL journal files.
- Key files: `rag_chatbot.sqlite3`.

## Key File Locations

**Entry Points:**
- `backend/main.py`: Main FastAPI ASGI entry point. Run with `uvicorn backend.main:app`.
- `frontend/app/page.tsx`: Next.js web application entry point. Run with `npm run dev`.

**Configuration:**
- `ragchat/config.py`: Environment variable definitions, default model names, chunk size parameters.
- `.env`: Local runtime environment file (root level).

**Core Logic:**
- `ragchat/ingest.py`: PDF document processing orchestrator.
- `ragchat/retrieval.py`: Hybrid search algorithm implementation.
- `ragchat/generator.py`: Prompt engineering and Ollama integration.

**Testing:**
- `test_auth_isolation.py`: Regression and isolation test script.
- `check_database.py`: CLI database inspection tool.

## Naming Conventions

**Files:**
- Python modules: `snake_case.py` (e.g. `pdf_loader.py`, `storage.py`).
- Frontend components / pages: `kebab-case` or Next.js App Router conventions (`page.tsx`, `layout.tsx`).

**Directories:**
- Python packages: lowercase without underscores (`ragchat`, `backend`, `data`).
- Frontend directories: Next.js conventions (`app/`, `public/`).

## Where to Add New Code

**New Feature (Backend / RAG):**
- Domain logic: Add helper functions or modules under `ragchat/` (e.g. `ragchat/reranker.py` or `ragchat/evaluator.py`).
- API endpoint: Add route handlers in `backend/main.py` or split into `backend/routers/*.py`.
- Schema / DB change: Add table creation and migration functions in `ragchat/storage.py`.

**New Component (Frontend):**
- Split monolithic `frontend/app/page.tsx` into modular components under `frontend/components/` (e.g. `AuthModal.tsx`, `Sidebar.tsx`, `ChatWindow.tsx`, `SourceViewer.tsx`).
- API client functions: Place in `frontend/lib/api.ts`.

**Tests:**
- Unit & integration tests: Place under `tests/` directory following `test_*.py` convention.

## Special Directories

**`data/`:**
- Purpose: Stores SQLite runtime data.
- Generated: Yes (created automatically on startup by `ragchat/storage.py`).
- Committed: No (ignored by `.gitignore` except directory structure).

**`frontend/.next/`:**
- Purpose: Next.js build cache and compiled artifacts.
- Generated: Yes.
- Committed: No.

---

*Structure analysis: 2026-11-04*

