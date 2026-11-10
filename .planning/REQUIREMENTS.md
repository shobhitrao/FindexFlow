# Requirements: FindexFlow

**Last Updated:** 2026-11-04

## Overview

Requirements governing the FindexFlow local-first RAG Knowledge Workspace, categorized across core RAG pipelines, authentication, frontend experience, and system scalability.

## Functional Requirements

### Ingestion & Document Processing (INGEST)

- **INGEST-01**: User can upload text-based PDF documents up to the configured size limit (25MB default).
  - Status: Implemented
- **INGEST-02**: System automatically extracts selectable text, preserving original page numbers for citations.
  - Status: Implemented
- **INGEST-03**: System segments text into token-bounded chunks (400 tokens) with overlap (60 tokens) using the model tokenizer.
  - Status: Implemented
- **INGEST-04**: System generates dense normalized embeddings using SentenceTransformers (`intfloat/multilingual-e5-small`) with the `passage: ` prefix.
  - Status: Implemented
- **INGEST-05**: System detects and prevents duplicate document uploads per user using SHA-256 content hashing.
  - Status: Implemented
- **INGEST-06**: System gracefully handles password-protected or scanned PDFs with informative error messages.
  - Status: Implemented
- **INGEST-07**: Provide asynchronous background task processing and progress reporting for large PDF uploads.
  - Status: Pending

### Retrieval & Search (RETR)

- **RETR-01**: System executes dense vector cosine similarity search over user-scoped chunks.
  - Status: Implemented
- **RETR-02**: System executes sparse BM25 keyword search over user-scoped chunks.
  - Status: Implemented
- **RETR-03**: System fuses dense and sparse results using Reciprocal Rank Fusion (RRF) with balanced weights.
  - Status: Implemented
- **RETR-04**: Retrieval filters out low-scoring irrelevant chunks based on similarity thresholds.
  - Status: Implemented
- **RETR-05**: System integrates an indexed approximate nearest neighbor (ANN) vector store (e.g. `sqlite-vss` or `faiss`) for scaling beyond 50,000 chunks.
  - Status: Pending

### LLM Generation & Citations (GEN)

- **GEN-01**: System invokes local Ollama LLM (`qwen2.5:3b`) using structured system prompts.
  - Status: Implemented
- **GEN-02**: Answers strictly distinguish between PDF-grounded claims (with citations) and general knowledge.
  - Status: Implemented
- **GEN-03**: Citations map directly to source documents with page numbers and snippet verification.
  - Status: Implemented
- **GEN-04**: System protects against prompt injection by isolating untrusted PDF content.
  - Status: Implemented
- **GEN-05**: Support real-time streaming tokens from Ollama to frontend via Server-Sent Events (SSE).
  - Status: Pending

### Authentication & Multi-Tenancy (AUTH)

- **AUTH-01**: Users can register and authenticate with email and password hashed using Argon2.
  - Status: Implemented
- **AUTH-02**: Session tokens are cryptographically generated and securely hashed in the database.
  - Status: Implemented
- **AUTH-03**: All documents, conversations, and retrieval queries are isolated strictly per user.
  - Status: Implemented

### User Interface & Frontend (UI)

- **UI-01**: Web interface provides document drag-and-drop upload and document list management.
  - Status: Implemented
- **UI-02**: Conversation sidebar allows creating, renaming, and deleting chat sessions.
  - Status: Implemented
- **UI-03**: Chat view displays source citation badges that reveal excerpt snippets and page numbers.
  - Status: Implemented
- **UI-04**: Refactor monolithic `frontend/app/page.tsx` into modular reusable React components and hooks.
  - Status: Pending

## Non-Functional Requirements

- **PERF-01**: Local retrieval latency under 100ms for typical document sets (< 10,000 chunks).
- **SEC-01**: Zero transmission of document data or user queries to external cloud APIs.
- **REL-01**: Automated regression test coverage for API endpoints, retrieval algorithms, and auth isolation.

## Traceability

| Requirement | Phase | Status |
|-------------|-------|--------|
| INGEST-07 | Phase 1: Ingestion & Upload UX | Pending |
| GEN-05 | Phase 2: Token Streaming & LLM Interactivity | Pending |
| UI-04 | Phase 3: Frontend Component Refactoring | Pending |
| RETR-05 | Phase 4: Vector Indexing & Performance | Pending |
| REL-01 | Phase 5: Automated Test Suite & CI | Pending |

---

