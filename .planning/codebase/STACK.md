# Technology Stack

**Analysis Date:** 2026-11-04

## Languages

**Primary:**
- Python 3.10+ - Backend API (`backend/main.py`), RAG engine (`ragchat/`), database migration (`ragchat/storage.py`)
- TypeScript 5.9+ - Frontend web application (`frontend/app/page.tsx`, `frontend/next.config.ts`)

**Secondary:**
- SQL (SQLite dialect) - Relational schema, indices, PRAGMAs (`ragchat/storage.py`)

## Runtime

**Environment:**
- Python 3.10+ (tested with virtual environment `.venv`)
- Node.js 20+ / Next.js 16

**Package Manager:**
- pip - Python dependencies (`requirements.txt`)
- npm - Frontend package management (`frontend/package.json`, `frontend/package-lock.json`)
- Lockfile: present (`frontend/package-lock.json`), absent for Python (`requirements.txt` only)

## Frameworks

**Core:**
- FastAPI (>=0.115,<1) - REST API server (`backend/main.py`)
- Next.js (16.2.0) - React 19 frontend framework with App Router (`frontend/`)
- PyPDF (>=5,<7) - PDF page and metadata extraction (`ragchat/pdf_loader.py`)
- Sentence-Transformers (>=3.3,<6) - Local dense neural vector embeddings (`ragchat/embeddings.py`)
- Pwdlib[argon2] (>=0.2,<1) - Modern Argon2 password hashing (`ragchat/storage.py`)

**Testing:**
- Pytest / unittest - Python test suite (`test_auth_isolation.py`)

**Build/Dev:**
- Uvicorn (>=0.30,<1) - ASGI web server
- TypeScript (5.9.0) - Static type checking for frontend

## Key Dependencies

**Critical:**
- `sentence-transformers`: Local inference for multilingual E5 embeddings (`intfloat/multilingual-e5-small`) without external vendor latency.
- `pypdf`: Text extraction engine for user PDF uploads.
- `pwdlib` with Argon2: Cryptographic hashing for user password storage.
- `sqlite3` (Python standard library): Embedded relational and vector BLOB storage.
- `requests`: Client for local Ollama LLM REST API calls.

**Infrastructure:**
- Ollama: Local LLM runtime hosting `qwen2.5:3b`.
- SQLite: Embedded database engine (`data/rag_chatbot.sqlite3`).

## Configuration

**Environment:**
- Managed via `python-dotenv` reading `.env` at project root.
- Required configurations:
  - `EMBEDDING_MODEL` (default: `intfloat/multilingual-e5-small`)
  - `OLLAMA_BASE_URL` (default: `http://localhost:11434`)
  - `OLLAMA_MODEL` (default: `qwen2.5:3b`)
  - `MAX_UPLOAD_MB` (default: `25`)
  - `NEXT_PUBLIC_API_URL` (frontend, default: `http://localhost:8000`)

**Build:**
- `frontend/next.config.ts`
- `frontend/tsconfig.json`

## Platform Requirements

**Development:**
- OS: Windows, Linux, macOS
- Local Ollama daemon running with `qwen2.5:3b` pulled
- Python virtualenv with dependencies from `requirements.txt`
- Node.js 18+ for Next.js dev server

**Production:**
- Containerized or single-node VM with local GPU/CPU for Ollama and SentenceTransformers
- Persistent volume mount for `data/rag_chatbot.sqlite3`

---

*Stack analysis: 2026-11-04*

