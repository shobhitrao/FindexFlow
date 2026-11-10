# State: FindexFlow

**Last Updated:** 2026-11-04

## Project Reference

- **Core Value**: Local-first, privacy-focused RAG knowledge workspace with hybrid search and strict dual-section grounded answering.
- **Current Focus**: Brownfield onboarding completed; ready for Phase 1 planning.

## Current Position

- **Phase**: None (Ready to plan Phase 1)
- **Status**: Ready
- **Progress**: [----------] 0% (0/5 phases complete)

## Accumulated Context

### Architectural Decisions

1. **Local AI Stack**: `sentence-transformers` (`intfloat/multilingual-e5-small`) for local embeddings and Ollama (`qwen2.5:3b`) for inference; zero cloud vendor dependencies.
2. **Hybrid RRF Search**: Dense cosine similarity combined with sparse BM25 scoring at equal 0.5 weights and `RRF_K = 60`.
3. **Multi-Tenant SQLite**: Foreign keys, WAL journal mode, and `user_id` scoped tables ensuring strict data isolation between accounts.
4. **Argon2 Password Hashing**: Modern cryptographic password security via `pwdlib`.

### Technical Debt / Open Items

- `frontend/app/page.tsx` is a monolithic 1,360+ line file needing decomposition.
- Ollama generation is currently non-streaming in the HTTP layer; needs SSE streaming support.
- In-memory vector similarity scan in Python should be upgraded to indexed search for massive scale.

## Session Continuity

- **2026-11-04**: Completed full codebase mapping and brownfield onboarding via `/gsd-onboard`. Created 7 codebase documentation files, project specifications, scoped requirements, and sequential 5-phase roadmap.

---

