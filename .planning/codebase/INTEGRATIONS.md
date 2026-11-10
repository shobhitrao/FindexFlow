# External Integrations

**Analysis Date:** 2026-11-04

## APIs & External Services

**Local LLM Runtime:**
- Ollama - Used for answering user questions grounded on retrieved PDF chunks and general knowledge
  - Client: `requests` HTTP calls in `ragchat/generator.py`
  - Auth: None (local HTTP daemon)
  - Endpoint: `http://localhost:11434/api/chat`

**Hugging Face Hub / Model Repository:**
- Hugging Face Model Hub - Auto-downloads pretrained weights for `intfloat/multilingual-e5-small` on first run
  - SDK/Client: `sentence-transformers` / `transformers`
  - Auth: None (public open-weights model)

## Data Storage

**Databases:**
- SQLite 3 (embedded)
  - Connection: Local file path `data/rag_chatbot.sqlite3` (`DATABASE_PATH` in `ragchat/config.py`)
  - Client: Python standard library `sqlite3` with row factories and PRAGMAs (`foreign_keys = ON`, `busy_timeout = 30000`)

**File Storage:**
- In-memory / temporary buffer processing; uploaded PDFs are processed directly into SQLite as extracted text and vector embeddings; raw PDF bytes are not permanently kept on disk, preventing storage bloat.

**Caching:**
- In-memory LRU cache: `@lru_cache(maxsize=2)` on `load_embedding_model` in `ragchat/embeddings.py` to keep the neural network loaded in memory across requests.

## Authentication & Identity

**Auth Provider:**
- Custom session-based authentication
  - Implementation: Argon2 password hashing via `pwdlib`, cryptographically secure 32-byte tokens via `secrets.token_urlsafe(32)` hashed with SHA-256 for database storage in `sessions` table.
  - Multi-tenant isolation: All documents, conversations, and retrieval queries are scoped strictly to authenticated `user_id`.

## Monitoring & Observability

**Error Tracking:**
- None external; structured exceptions in FastAPI.

**Logs:**
- Python standard library `logging.getLogger("rag_chatbot")` with informational and warning logs during ingestion, retrieval, and LLM generation.

## CI/CD & Deployment

**Hosting:**
- Self-hosted / local execution.

**CI Pipeline:**
- None configured in repo.

## Environment Configuration

**Required env vars:**
- `EMBEDDING_MODEL`: Hugging Face model identifier for SentenceTransformers.
- `OLLAMA_BASE_URL`: Base URL where Ollama daemon listens.
- `OLLAMA_MODEL`: Target Ollama model name.
- `MAX_UPLOAD_MB`: Upper limit for uploaded PDF documents.
- `NEXT_PUBLIC_API_URL`: Backend URL for Next.js frontend calls.

**Secrets location:**
- `.env` file at repository root (ignored by `.gitignore`).

## Webhooks & Callbacks

**Incoming:**
- None.

**Outgoing:**
- None.

---

*Integration audit: 2026-11-04*

