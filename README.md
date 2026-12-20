<div align="center">

# ✦ FindexFlow

### Your documents. Your questions. Answers with evidence.

**AI-powered Document Intelligence Workspace · Hybrid RAG · Local & Cloud AI**

[![Live Demo](https://img.shields.io/badge/Live%20Demo-Explore%20FindexFlow-6366F1?style=for-the-badge&logo=vercel&logoColor=white)](https://findex-flow.vercel.app/)
[![API](https://img.shields.io/badge/API-Health%20Check-059669?style=for-the-badge&logo=fastapi&logoColor=white)](https://findexflow.onrender.com/api/health)

![Next.js](https://img.shields.io/badge/Next.js-000000?style=flat-square&logo=nextdotjs)
![React](https://img.shields.io/badge/React-20232A?style=flat-square&logo=react)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-009688?style=flat-square&logo=fastapi&logoColor=white)
![Python](https://img.shields.io/badge/Python-3776AB?style=flat-square&logo=python&logoColor=white)
![Ollama](https://img.shields.io/badge/Ollama-Local%20AI-black?style=flat-square)

[Overview](#-overview) · [Features](#-features) · [Architecture](#-architecture) · [Quick Start](#-quick-start) · [Deployment](#-deployment)

</div>

---

## ✨ Overview

**FindexFlow** turns static documents into an interactive AI knowledge workspace. Upload PDFs, Word documents, text files or Markdown notes, ask questions in natural language, and receive streamed answers with traceable source citations.

Unlike a basic chatbot, FindexFlow uses **Retrieval-Augmented Generation (RAG)** to retrieve relevant evidence before generating an answer. It combines semantic search and keyword ranking, supports local AI through Ollama, and offers a cloud deployment option through Groq.

## ⚡ Features

| Capability | What it offers |
| :--- | :--- |
| 📂 Multi-format ingestion | PDF, DOCX, TXT, MD and Markdown support with token-aware chunking. |
| 🔎 Source-grounded answers | Document names, page references where available, and source excerpts. |
| 🧠 Hybrid RAG | Dense semantic search + BM25 keyword ranking + Reciprocal Rank Fusion (RRF). |
| ⚡ Real-time streaming | Token-by-token responses through Server-Sent Events (SSE). |
| 🔐 User isolation | User-scoped documents, indexes, sessions and conversation history. |
| 🎙️ Voice interaction | Microphone dictation and text-to-speech through Web Speech API. |
| 🎯 Document filtering | Search all documents or focus on a selected document. |
| 💬 Chat workspace | Create, rename, switch and delete persistent conversations. |
| ⚙️ Personalization | Profile settings, password updates, session revocation and RAG tuning. |
| 🌙 Adaptive interface | Midnight Obsidian dark mode, light mode and system theme detection. |

## 🏗 Architecture

```mermaid
flowchart TD
    U[User] --> F[Next.js / React Workspace]
    F <-->|HTTP / SSE| A[FastAPI Backend]
    A --> D[Document Loaders]
    D --> C[Token Chunking]
    C --> E[Multilingual E5 Embeddings]
    E --> S[(Storage / Document Index)]
    A --> R[Hybrid Retrieval]
    S --> R
    R --> V[Dense Search]
    R --> B[BM25 Search]
    V --> X[Reciprocal Rank Fusion]
    B --> X
    X --> L{Generation Mode}
    L --> O[Ollama - Local]
    L --> G[Groq - Cloud]
    O --> Q[Answer + Source Citations]
    G --> Q
    Q --> F
```

### Technology stack

| Layer | Technologies |
| :--- | :--- |
| Frontend | Next.js, React, TypeScript, Turbopack |
| Backend | Python, FastAPI, Uvicorn |
| Retrieval | multilingual-e5-small, cosine similarity, BM25, RRF |
| Generation | Ollama (`qwen2.5:3b`), Groq Cloud |
| Storage | SQLite; Neon / S3 integrations in project structure |
| Authentication | Argon2id, SHA-256 session token hashes, HttpOnly cookies |
| Deployment | Vercel, Render |

### How the RAG pipeline works

1. Upload a supported document and extract its text and metadata.
2. Split text into chunks (400-token limit, 60-token overlap).
3. Generate embeddings and index document chunks.
4. Retrieve relevant chunks using dense and BM25 search.
5. Combine rankings using RRF and provide evidence to the language model.
6. Stream the generated answer with source references back to the workspace.

## 🚀 Quick Start

### Prerequisites

- Python 3.10+
- Node.js (a version supported by the project's Next.js release) and npm
- [Ollama](https://ollama.com/) for local inference

### 1. Prepare the local model

```bash
ollama pull qwen2.5:3b
curl http://localhost:11434/api/tags
```

### 2. Start the backend

From the `rag-chatbot` directory:

```bash
python -m venv .venv
```

Activate the environment:

```powershell
# Windows PowerShell
.\.venv\Scripts\Activate.ps1
```

```bash
# macOS / Linux
source .venv/bin/activate
```

```bash
pip install -r requirements.txt
uvicorn backend.main:app --reload --port 8000
```

Copy `.env.example` to `.env` if custom configuration is needed.

### 3. Start the frontend

In a separate terminal, from `rag-chatbot`:

```bash
cd frontend
npm install
npm run dev
```

| Local service | URL |
| :--- | :--- |
| Workspace | http://localhost:3000 |
| Backend | http://localhost:8000 |
| API docs | http://localhost:8000/docs |
| Health check | http://localhost:8000/api/health |

## 📁 Project Structure

<details>
<summary><b>Explore the repository structure</b></summary>

```text
rag-chatbot/
├── backend/                   # Python FastAPI Backend & RAG Engine
│   ├── ragchat/               # Core intelligence (chunking, embeddings, retrieval, storage)
│   │   ├── chunker.py         # Token-aware text chunker with overlap
│   │   ├── config.py          # Centralized configuration & environment loader
│   │   ├── document_loader.py # Unified PDF, DOCX, TXT, MD loader
│   │   ├── embeddings.py      # HuggingFace & lightweight sentence transformers
│   │   ├── generator.py       # Ollama SSE streaming response generator
│   │   ├── ingest.py          # Document indexing and vector storage pipeline
│   │   ├── object_storage.py  # S3 / Neon object storage integration
│   │   ├── pdf_loader.py      # PDF parsing and page-level metadata extractor
│   │   ├── retrieval.py       # Dense vector search + BM25 Reciprocal Rank Fusion
│   │   └── storage.py         # User auth, sessions, SQLite/Neon storage layer
│   ├── data/                  # Local SQLite database directory
│   │   └── .gitkeep
│   ├── tests/                 # Automated test harnesses
│   │   ├── test_auth_isolation.py
│   │   ├── test_security_audit.py
│   │   ├── test_live_cloud_e2e.py
│   │   └── evaluate_rag_quality.py
│   ├── main.py                # FastAPI HTTP & SSE application entrypoint
│   └── __init__.py
├── frontend/                  # Next.js 16.4.3 (App Router) + React 19 + TypeScript
│   ├── app/                   # App routes (chat workspace, auth, layout, styles)
│   │   ├── login/page.tsx     # Authentication and sign-in portal
│   │   ├── globals.css        # Kinetic motion design system & dark mode themes
│   │   ├── layout.tsx         # Root HTML layout and font loading
│   │   └── page.tsx           # Full interactive chat workspace
│   ├── public/                # Static assets (logo, branding icons)
│   ├── neon.ts                # Neon configuration
│   ├── next.config.ts         # Next.js configuration and API proxies
│   ├── package.json           # Frontend dependencies & npm scripts
│   ├── tsconfig.json          # TypeScript compiler configuration
│   └── vercel.json            # Vercel deployment headers
├── render.yaml                # Render cloud deployment specification
├── requirements.txt           # Python dependencies for cloud & local setup
├── .env.example               # Environment variables template
└── README.md                  # Project overview and setup instructions
```

</details>

## 📡 API Reference

<details>
<summary><b>View all API endpoints</b></summary>


### Authentication

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `POST` | `/api/auth/register` | Register a new account (email, password, display_name). |
| `POST` | `/api/auth/login` | Login with email & password (sets secure HttpOnly session cookie). |
| `POST` | `/api/auth/logout` | Revoke active session and clear cookie. |
| `GET` | `/api/auth/me` | Retrieve current authenticated user profile. |
| `PATCH` | `/api/auth/profile` | Update user display name. |
| `POST` | `/api/auth/change-password` | Change account password with current verification. |
| `POST` | `/api/auth/reset-password` | Reset account password. |
| `POST` | `/api/auth/logout-all` | Revoke all active sessions across all devices. |

### Documents & Ingestion

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/documents` | List user's uploaded documents with page and chunk metrics. |
| `POST` | `/api/documents/upload` | Upload & index document (.pdf, .docx, .txt, .md). |
| `DELETE` | `/api/documents/{id}` | Delete a document and its cascading vector chunks. |
| `DELETE` | `/api/documents/clear` | Delete all documents belonging to current user. |

### Conversations & RAG Streaming

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/conversations` | List all conversation threads for current user. |
| `POST` | `/api/conversations` | Create a new conversation thread. |
| `GET` | `/api/conversations/{id}` | Retrieve thread message history and citation sources. |
| `PATCH` | `/api/conversations/{id}` | Rename conversation thread. |
| `DELETE` | `/api/conversations/{id}` | Delete a conversation thread and its messages. |
| `DELETE` | `/api/conversations/clear` | Clear all conversation history for user. |
| `POST` | `/api/chat/stream` | Server-Sent Events (SSE) streaming QA grounded in documents. |
| `POST` | `/api/chat` | Synchronous JSON chat response. |

### System Health

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/health` | System status, host Ollama availability, and model readiness (cached). |

</details>


## ☁️ Deployment

FindexFlow supports a Vercel frontend and Render backend, with Groq for cloud inference. Free-tier deployment is possible subject to provider quotas, availability and current pricing; continuous uptime is not guaranteed.

<details>
<summary><b>Backend — Render configuration</b></summary>

- Root directory: `rag-chatbot` (or repository root if applicable)
- Runtime: Python
- Build command: `pip install --upgrade pip && pip install -r requirements.txt`
- Start command: `uvicorn backend.main:app --host 0.0.0.0 --port $PORT`

| Environment variable | Example |
| :--- | :--- |
| `FRONTEND_ORIGIN` | `https://findex-flow.vercel.app,http://localhost:3000` |
| `COOKIE_SECURE` | `true` |
| `COOKIE_SAMESITE` | `none` |
| `GROQ_API_KEY` | Your private Groq API key |
| `CLOUD_LLM_MODEL` | `llama-3.3-70b-versatile` (check provider availability) |

</details>

<details>
<summary><b>Frontend — Vercel configuration</b></summary>

- Root directory: `rag-chatbot/frontend` (or `frontend`)
- Import the repository and configure these variables:

| Environment variable | Value |
| :--- | :--- |
| `NEXT_PUBLIC_API_URL` | `https://findexflow.onrender.com` |
| `BACKEND_URL` | `https://findexflow.onrender.com` |

</details>

## 🔒 Security & Privacy

- Argon2id password hashing and cryptographically random session tokens.
- SHA-256 token hashes stored instead of raw session tokens.
- HttpOnly session cookies and configurable cookie settings.
- User-scoped queries, parameterized SQL and origin verification.
- Filename sanitization and file signature validation.

**Local vs. cloud:** A fully local configuration is designed to keep document processing and inference on your machine. Cloud mode uses hosted services and may transmit retrieved document context to the configured AI provider. Do not upload sensitive documents without reviewing the deployment configuration and provider policies.

## 🧪 Testing

Run from `rag-chatbot`:

```bash
# Authentication and user isolation
python backend/tests/test_auth_isolation.py

# Security audit
python backend/tests/test_security_audit.py

# Frontend production build
cd frontend
npm run build
```

## 📄 License

A license has not yet been specified in this repository. Until a license file is added, do not assume that the code is available for reuse, modification, or redistribution.

---

<div align="center">

### ✦ FindexFlow — Make your documents talk.

If you find this project useful, consider giving the repository a ⭐.

[**Explore the live workspace**](https://findex-flow.vercel.app/)

</div>
