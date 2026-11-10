# Project: FindexFlow (RAG Chatbot)

**Last Updated:** 2026-11-04

## Overview

FindexFlow is a local-first, AI-powered Knowledge Workspace that allows users to securely upload PDF documents, index their contents via hybrid semantic and lexical retrieval, and ask questions through an intuitive chat interface. The system returns answers strictly grounded in document excerpts with precise source citations, accompanied by general knowledge explanations when documents do not fully answer the prompt.

## Core Value

- **Local-First Privacy & Security**: Operates completely with local AI inference (SentenceTransformers for embeddings and Ollama for generation) ensuring sensitive documents never leave the host environment.
- **Strict Multi-Tenant Isolation**: Complete user authentication and per-user scoping across all data stores (documents, vector chunks, conversations, and sessions).
- **Hybrid Search Accuracy**: Dual-rank fusion combining dense E5 vector embeddings with BM25 keyword matching to deliver precise retrieval for both thematic concepts and exact keyword lookups.
- **Dual-Section Grounded Answers**: Distinguishes between verifiable, cited PDF claims (`PDF_BASED_ANSWER`) and general LLM knowledge (`GENERAL_KNOWLEDGE`), avoiding hallucinations.

## Architecture & Tech Stack

- **Frontend**: Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS
- **Backend API**: FastAPI, Uvicorn, Pydantic v2
- **Core Engine (`ragchat`)**:
  - Ingestion: `pypdf`, token-bounded overlapping chunking
  - Embeddings: `sentence-transformers` (`intfloat/multilingual-e5-small`)
  - Retrieval: Dense Cosine Similarity + BM25 with Reciprocal Rank Fusion (RRF)
  - LLM Generation: Ollama (`qwen2.5:3b`) with structured system prompts
- **Storage**: SQLite 3 with WAL mode, foreign keys, and vector BLOB storage; Argon2 password hashing via `pwdlib`

## Key Constraints & Assumptions

- **Local Ollama Daemon**: Assumes Ollama is installed and running at `http://localhost:11434` with the specified model pulled.
- **Embedded Storage**: Current vector search scans user chunks in Python memory via NumPy; suitable for personal document collections (< 50,000 chunks).
- **PDF Format**: Focuses on text-searchable PDFs; scanned/image PDFs require future OCR integration.

---

