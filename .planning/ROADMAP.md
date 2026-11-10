# Roadmap: FindexFlow

## Phases

- [ ] **Phase 1: Ingestion & Upload Experience** - Background upload processing and ingestion progress reporting
- [ ] **Phase 2: Token Streaming & LLM Interactivity** - Real-time streaming response tokens from Ollama via SSE
- [ ] **Phase 3: Frontend Component Refactoring** - Decompose monolithic page.tsx into modular components and hooks
- [ ] **Phase 4: Scalable Vector Search & Indexing** - Integrate indexed approximate nearest neighbor vector retrieval
- [ ] **Phase 5: Automated Test Suite & Validation** - End-to-end regression testing and CI verification pipeline

## Phase Details

### Phase 1: Ingestion & Upload Experience
**Goal**: Enable smooth background processing for large PDF uploads with status reporting so the UI does not block during embedding generation.
**Depends on**: Nothing (first phase)
**Requirements**: INGEST-07
**Success Criteria** (what must be TRUE):
  1. User can upload large multi-page PDFs without HTTP connection timeouts.
  2. Upload progress indicates processing stages (extracting, chunking, embedding).
  3. Errors during ingestion provide actionable in-app guidance without losing UI state.
**Plans**: TBD
**UI hint**: yes

### Phase 2: Token Streaming & LLM Interactivity
**Goal**: Stream answer tokens incrementally from Ollama to the frontend interface as they are generated.
**Depends on**: Phase 1
**Requirements**: GEN-05
**Success Criteria** (what must be TRUE):
  1. Time-to-first-token in chat is under 1.5 seconds.
  2. Answer text renders progressively in real time rather than appearing as a single delayed block.
  3. PDF citation badges attach dynamically as passages are referenced.
**Plans**: TBD
**UI hint**: yes

### Phase 3: Frontend Component Refactoring
**Goal**: Break down the 1,360+ line monolithic `page.tsx` into clean, testable React components and state management hooks.
**Depends on**: Phase 2
**Requirements**: UI-04
**Success Criteria** (what must be TRUE):
  1. Codebase contains modular components under `frontend/components/` (`AuthModal`, `DocumentTray`, `ConversationSidebar`, `ChatMessage`, `SourceModal`).
  2. Shared API calls and auth state reside in centralized hooks (`useAuth`, `useChat`).
  3. Existing UI styling and functionality remain 100% backward-compatible.
**Plans**: TBD
**UI hint**: yes

### Phase 4: Scalable Vector Search & Indexing
**Goal**: Upgrade the in-memory vector similarity scan to an indexed vector search solution for scaling to large libraries.
**Depends on**: Phase 3
**Requirements**: RETR-05
**Success Criteria** (what must be TRUE):
  1. Query retrieval latency remains under 50ms for knowledge bases exceeding 50,000 chunks.
  2. Vector persistence remains local and zero-configuration without external SaaS dependencies.
  3. Hybrid reciprocal rank fusion continues to seamlessly combine dense vector scores with BM25 keyword rankings.
**Plans**: TBD

### Phase 5: Automated Test Suite & Validation
**Goal**: Establish a robust automated testing and quality gate across backend endpoints, retrieval logic, and auth isolation.
**Depends on**: Phase 4
**Requirements**: REL-01
**Success Criteria** (what must be TRUE):
  1. Automated test suite executes with a single command (`pytest`).
  2. Multi-tenant document isolation and session security are systematically verified.
  3. Hybrid search scoring formulas and token chunking edge cases have regression tests.
**Plans**: TBD

## Progress

| Phase | Plans Complete | Status | Completed |
|-------|----------------|--------|-----------|
| 1. Ingestion & Upload Experience | 0/2 | Not started | - |
| 2. Token Streaming & LLM Interactivity | 0/2 | Not started | - |
| 3. Frontend Component Refactoring | 0/2 | Not started | - |
| 4. Scalable Vector Search & Indexing | 0/2 | Not started | - |
| 5. Automated Test Suite & Validation | 0/2 | Not started | - |

---

