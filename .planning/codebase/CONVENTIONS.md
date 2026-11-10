# Coding Conventions

**Analysis Date:** 2026-11-04

## Naming Patterns

**Files:**
- Python: `snake_case.py` (e.g. `chunker.py`, `pdf_loader.py`, `storage.py`).
- Frontend: Next.js file conventions (`page.tsx`, `layout.tsx`, `globals.css`).

**Functions:**
- Public functions: `snake_case` with verb-noun phrasing (e.g. `index_pdf()`, `retrieve()`, `generate_answer()`, `initialize_database()`).
- Private helpers: Leading underscore `_snake_case` (e.g. `_tokenize()`, `_bm25_scores()`, `_call_ollama()`, `_hash_token()`).

**Variables & Constants:**
- Variables: descriptive `snake_case` (e.g. `pdf_bytes`, `page_number`, `document_count`).
- Module-level constants: `UPPER_SNAKE_CASE` (e.g. `CHUNK_TOKEN_LIMIT`, `OLLAMA_BASE_URL`, `RRF_K`, `BM25_K1`).

**Types & Classes:**
- Pydantic models: `PascalCase` (e.g. `UserResponse`, `MessageRequest`, `DocumentResponse`).
- TypeScript interfaces/types: `PascalCase` (e.g. `User`, `Doc`, `Source`, `Message`, `Conversation`).

## Code Style

**Formatting:**
- Modern Python 3.10+ standard with strict 4-space indentation.
- PEP 8 compliant, line length wrapped around 70-80 columns for readability.
- Every Python file starts with `from __future__ import annotations` to support PEP 563 / PEP 604 union syntax (`int | None`).

**Linting & Type Annotations:**
- Full static typing using Python standard type hints (`list[dict]`, `np.ndarray`, `Iterator[sqlite3.Connection]`).
- TypeScript strict mode enabled (`"strict": true` in `tsconfig.json`).

## Import Organization

**Order:**
1. Future imports (`from __future__ import annotations`).
2. Standard library modules (`os`, `re`, `time`, `pathlib`, `hashlib`, `secrets`, `sqlite3`).
3. Third-party dependencies (`fastapi`, `pydantic`, `numpy`, `sentence_transformers`, `pwdlib`, `requests`).
4. Internal project modules (`from ragchat.config import ...`, `from .storage import ...`).

**Path Aliases:**
- Backend: Absolute package imports `from ragchat.*` when imported from `backend` or CLI tools; relative imports `from .config import ...` inside `ragchat` package.
- Frontend: Root-relative and relative imports.

## Error Handling

**Patterns:**
- Proactive validation: Function inputs are validated immediately with early returns or informative `ValueError`.
- Clear, user-friendly exception messages (frequently with bilingual English / Romanized Hindi support matching user prompt styles, e.g. `"PDF password-protected hai. Pehle password hatao."`).
- Clean cleanup: Database transactions use `@contextmanager` with automatic rollback and closing (`try...yield...conn.commit() except: conn.rollback() finally: conn.close()`).
- HTTP status mapping: FastAPI handlers translate internal domain errors into HTTP 400 (Bad Request), 401 (Unauthorized), 404 (Not Found), or 503 (Service Unavailable).

## Logging

**Framework:**
- Standard library `logging.getLogger("rag_chatbot")`.

**Patterns:**
- `logger.warning(...)` for recoverable issues (e.g. skipped unparseable pages, invalid page numbers).
- `logger.error(...)` or `logger.exception(...)` for external service communication failures (e.g. Ollama unreachable).
- Never log raw passwords, session tokens, or sensitive user PII.

## Comments

**When to Comment:**
- Clear docstrings on all public functions explaining arguments, return values, and failure modes.
- High-level block comments explaining non-trivial algorithms (e.g. Reciprocal Rank Fusion formulas, BM25 parameter weights, password hashing upgrade paths).

## Function Design

**Size:**
- Single responsibility; functions typically range between 15-50 lines.
- Complex workflows (such as PDF ingestion) are decomposed into specialized pipeline steps: extract -> chunk -> embed -> store.

**Parameters:**
- Keyword-only arguments (`*`) enforced on complex signatures to prevent argument transposition (e.g. `index_pdf(*, filename, pdf_bytes, model, user_id)`).

## Module Design

**Exports:**
- `ragchat/__init__.py` marks the directory as a package.
- Direct module imports (`from ragchat.retrieval import retrieve`) preferred over blanket wildcard imports.

---

*Convention analysis: 2026-11-04*

