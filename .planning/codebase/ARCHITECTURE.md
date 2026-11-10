<!-- refreshed: 2026-11-04 -->
# Architecture

**Analysis Date:** 2026-11-04

## System Overview

```text
┌─────────────────────────────────────────────────────────────┐
│                 Frontend (Next.js 16 / React 19)            │
│  `frontend/app/page.tsx`                                    │
│  - Auth UI (Register / Login / Logout)                      │
│  - Document Management (Upload PDF, List, Delete)           │
│  - Conversation Management (List, Rename, Delete)           │
│  - Chat Interface & Citation Badges ([1], [2])              │
└──────────────────────────────┬──────────────────────────────┘
                               │ HTTP REST (JSON / Multipart)
                               ▼
┌─────────────────────────────────────────────────────────────┐
│                 Backend Web Layer (FastAPI)                 │
│  `backend/main.py`                                          │
│  - Session Auth Middleware & Dependency Injection           │
│  - Endpoints: /api/auth/*, /api/documents/*, /api/chat/*    │
│  - Input Validation & Upload Limits (25MB)                  │
└───────────────┬──────────────────────────────┬──────────────┘
                │                              │
                ▼                              ▼
┌───────────────────────────────┐ ┌───────────────────────────┐
│     RAG Ingestion Pipeline    │ │ RAG Retrieval & Generation│
│  `ragchat/ingest.py`          │ │ `ragchat/retrieval.py`    │
│  `ragchat/pdf_loader.py`      │ │ `ragchat/generator.py`    │
│  `ragchat/chunker.py`         │ │                           │
│  - Text extraction (PyPDF)    │ │ - Dense vector search     │
│  - Overlapping chunking       │ │ - BM25 keyword search     │
│  - E5 passage embedding       │ │ - Reciprocal Rank Fusion  │
└───────────────┬───────────────┘ │ - Ollama dual-mode prompt │
                │                 └─────────────┬─────────────┘
                │                               │
                ▼                               ▼
┌─────────────────────────────────────────────────────────────┐
│                Storage & Embedded Database                  │
│  `ragchat/storage.py`                                       │
│  - SQLite 3 (`data/rag_chatbot.sqlite3`)                    │
│  - User isolation (users, sessions, documents, chunks)      │
│  - Embeddings as BLOB vectors (numpy float32)               │
└─────────────────────────────────────────────────────────────┘
```

## Component Responsibilities

| Component | Responsibility | File |
|-----------|----------------|------|
| **API Router** | Exposes REST endpoints, validates inputs, manages cookies and sessions | `backend/main.py` |
| **Config Loader** | Centralizes environment variables, directory paths, and model constants | `ragchat/config.py` |
| **PDF Loader** | Extracts selectable text from raw PDF bytes and preserves page numbers | `ragchat/pdf_loader.py` |
| **Chunker** | Splits page text into token-bounded chunks with sliding overlap | `ragchat/chunker.py` |
| **Embeddings** | Loads SentenceTransformer, applies E5 prefixes, normalizes vectors | `ragchat/embeddings.py` |
| **Ingestion** | Coordinates deduplication, chunking, embedding, and saving | `ragchat/ingest.py` |
| **Retrieval** | Executes hybrid search (dense cosine + sparse BM25) with RRF re-ranking | `ragchat/retrieval.py` |
| **Generator** | Formats dual-section prompts and queries Ollama for grounded + GK answers | `ragchat/generator.py` |
| **Storage Engine** | Manages SQLite connection pooling, migrations, password hashing, and queries | `ragchat/storage.py` |
| **Single-Page UI** | Provides full interactive workspace: document tray, chat sidebar, citation preview | `frontend/app/page.tsx` |

## Pattern Overview

**Overall:** Modular Layered Architecture with Local-First RAG Pipeline.

**Key Characteristics:**
- **Local-First AI Execution**: No reliance on cloud LLM APIs; embeddings run via local SentenceTransformers (`intfloat/multilingual-e5-small`) and generation via local Ollama (`qwen2.5:3b`).
- **Strict Multi-Tenant Isolation**: Every database table (`documents`, `chunks`, `conversations`, `messages`, `sessions`) enforces `user_id` ownership constraints.
- **Hybrid Retrieval Fusion**: Combines dense vector cosine similarity with BM25 keyword matching using Reciprocal Rank Fusion (RRF) to overcome pure semantic or pure lexical limitations.
- **Structured Dual-Section Answer Generation**: System prompt instructs the model to separate verifiable PDF-grounded answers from general knowledge.

## Layers

**Presentation Layer (Frontend):**
- Purpose: Render responsive user interface, manage auth token state, provide realtime feedback on indexing and chat.
- Location: `frontend/app/`
- Contains: Next.js React components, Tailwind styling, fetch client handlers.
- Depends on: Backend REST API (`/api/*`).

**Web API Layer (Backend):**
- Purpose: Expose typed HTTP interfaces, route requests to background workers, handle session security.
- Location: `backend/main.py`
- Contains: FastAPI router, Pydantic schemas, dependency injectors (`get_current_user`).
- Depends on: `ragchat` core library.

**Domain / Service Layer (RAG Engine):**
- Purpose: Core logic for document parsing, vector representation, semantic search, and prompt synthesis.
- Location: `ragchat/`
- Contains: `chunker.py`, `embeddings.py`, `generator.py`, `ingest.py`, `pdf_loader.py`, `retrieval.py`.
- Depends on: `ragchat/storage.py`, `ragchat/config.py`.

**Persistence Layer (Storage):**
- Purpose: Relational data storage, user credentials, vector BLOBs, transaction management.
- Location: `ragchat/storage.py`
- Contains: Schema initialization, migrations, CRUD helpers, password verification.
- Depends on: `sqlite3`, `pwdlib`, `numpy`.

## Data Flow

### Ingestion Flow (PDF Upload)

1. User uploads PDF via `POST /api/documents` (`backend/main.py`).
2. Backend verifies file size against `MAX_UPLOAD_MB` (default: 25MB).
3. `index_pdf` computes SHA256 of file bytes (`ragchat/ingest.py`).
4. Duplicate check against `documents` table for this `user_id` (`ragchat/storage.py`).
5. `extract_pdf_pages` parses pages with `pypdf`, checking for passwords/scans (`ragchat/pdf_loader.py`).
6. `chunk_pages` segments text into token chunks bounded by `CHUNK_TOKEN_LIMIT` (400) and `CHUNK_OVERLAP_TOKENS` (60) (`ragchat/chunker.py`).
7. `encode_passages` applies `passage: ` prefix and runs SentenceTransformer batch inference (`ragchat/embeddings.py`).
8. `save_document` writes metadata to `documents` and chunk vectors as BLOBs to `chunks` in an atomic transaction (`ragchat/storage.py`).

### Query & Generation Flow (Chat)

1. User sends message via `POST /api/conversations/{id}/messages` (`backend/main.py`).
2. User query is saved to `messages` table.
3. `retrieve` executes hybrid search (`ragchat/retrieval.py`):
   - Computes query vector via `encode_query` with `query: ` prefix.
   - Loads user chunks from database.
   - Computes cosine similarity scores (dense).
   - Computes BM25 scores (sparse).
   - Merges scores using Reciprocal Rank Fusion (`RRF_K = 60`, weights `0.5 / 0.5`).
   - Filters by score threshold and takes top candidates within token budget.
4. `generate_answer` constructs system prompt and context excerpts (`ragchat/generator.py`).
5. Ollama generates completion (`qwen2.5:3b`).
6. Response is parsed into `PDF_BASED_ANSWER` and `GENERAL_KNOWLEDGE` sections.
7. Assistant message with source citations is stored in database and returned to user.

## Architectural Constraints

- **Single Embedded SQLite Database**: All relational data and vector BLOBs are stored in a single SQLite database (`data/rag_chatbot.sqlite3`). High concurrency writes rely on `PRAGMA busy_timeout = 30000` and `foreign_keys = ON`.
- **In-Memory Vector Search**: Chunks for the user's documents are loaded into memory and scored using NumPy. While fast for typical personal document sets (< 100,000 chunks), it requires optimization (e.g. vector index extension) for enterprise scale.
- **Ollama Dependency**: LLM generation assumes a running Ollama instance reachable at `OLLAMA_BASE_URL`.

## Anti-Patterns

### Raw PDF Storage
**What happens:** Saving raw PDF files to arbitrary disk directories.
**Why it's wrong:** Causes filesystem drift, orphan files, and disk leaks.
**Do this instead:** Ingestion parses text and embeddings directly into SQLite and discards temporary byte buffers (`ragchat/ingest.py`).

### Client-Side Trust for Multi-Tenancy
**What happens:** Accepting `user_id` from client payloads.
**Why it's wrong:** Allows user impersonation and unauthorized document access.
**Do this instead:** Extract `user_id` exclusively from server-verified session tokens (`backend/main.py:get_current_user`).

## Error Handling

**Strategy:** Layered exception wrapping with user-friendly error messages and clean HTTP status codes.
**Patterns:**
- `pypdf` extraction errors (`PdfReadError`, password protection, zero text) raise descriptive `ValueError` with clear guidance.
- Ollama connectivity errors return fallback responses indicating model unavailability.
- Database access uses context manager `connection()` with automatic rollback on error.

## Cross-Cutting Concerns

**Logging:** Standard `logging.getLogger("rag_chatbot")` across all modules.
**Validation:** Pydantic schemas in FastAPI (`backend/main.py`), explicit bounds checking in `ragchat/config.py`.
**Authentication:** Argon2 password hashing + 32-byte session tokens with SHA256 hashed storage.

---

*Architecture analysis: 2026-11-04*

