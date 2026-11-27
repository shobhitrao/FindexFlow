# FindexFlow ✦ Document Intelligence Workspace

> **Private, Hybrid AI Knowledge Engine.** Upload your PDFs, Word documents (.docx), text files, and markdown notes. Get instant, reliable answers grounded in your documents with exact page citations and zero cloud data leakage.

[![Live Demo](https://img.shields.io/badge/Demo-Live%20on%20Vercel-success?style=for-the-badge&logo=vercel)](https://findex-flow.vercel.app/)
[![API Status](https://img.shields.io/badge/API-Render%20Cloud-informational?style=for-the-badge&logo=render)](https://findexflow.onrender.com/api/health)

🌐 **Live Website**: [https://findex-flow.vercel.app/](https://findex-flow.vercel.app/)  
⚡ **Cloud API**: [https://findexflow.onrender.com/](https://findexflow.onrender.com/)

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Next.js](https://img.shields.io/badge/Next.js-16.4.3-black)](https://nextjs.org/)
[![React](https://img.shields.io/badge/React-19.2.0-blue)](https://react.dev/)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.115+-009688)](https://fastapi.tiangolo.com/)
[![Ollama](https://img.shields.io/badge/Ollama-qwen2.5%3A3b-orange)](https://ollama.ai/)
[![Embeddings](https://img.shields.io/badge/Embeddings-multilingual--e5--small-purple)](https://huggingface.co/intfloat/multilingual-e5-small)

---

## 🌟 Highlights & Key Features

- **Multi-Format Ingestion**: Full support for `.pdf`, `.docx`, `.txt`, `.md`, and `.markdown` documents with automatic page-level chunking and validation.
- **Grounded AI Answers**: Every response cites exact page numbers, document names, and snippet excerpts so you never have to guess whether the AI is hallucinating.
- **Token-by-Token Streaming**: Live Server-Sent Events (SSE) streaming answer generation powered locally by Ollama (`qwen2.5:3b`).
- **Hybrid Vector Retrieval & RRF**: Combines dense semantic vector search (`multilingual-e5-small`) with BM25 lexical keyword ranking using Reciprocal Rank Fusion.
- **Multi-User Isolation**: Single-tenant SQLite architecture with user-scoped database isolation, unique per-user document indexes, and IDOR protection.
- **Bank-Grade Authentication**: Modern Argon2id password hashing, cryptographically random 32-byte session tokens hashed with SHA-256 before storage, and HttpOnly session cookies.
- **Voice Dictation & Text-to-Speech**: Integrated Web Speech API microphone dictation and response speech synthesis.
- **Document Scope Filtering**: Ask questions across all documents or restrict retrieval scope to a specific document.
- **Full Conversation History**: Create, rename, switch between, and delete conversation threads with message persistence in SQLite.
- **Settings & Profile Customization**: Dedicated Settings modal for password updating, display name customization, session revocation ("Sign Out of All Sessions"), and RAG retrieval tuning (Top-K and similarity threshold).
- **Midnight Obsidian Dark Mode**: Complete dark palette with Sun/Moon navbar quick toggle, dedicated theme settings, and automatic system preference detection.
- **100% Localhost Privacy**: Documents, embeddings, vector search, and LLM inferences happen 100% locally. Zero telemetry, zero cloud data transfer.

---

## 🛠️ Architecture & Tech Stack

```
┌────────────────────────────────────────────────────────┐
│            Frontend (Next.js 16.4.3 / React 19)        │
│  - Turbopack compilation + TypeScript 5.9.0            │
│  - SSE Streaming Chat + Real-time Citations UI         │
│  - Plus Jakarta Sans Design System + Dark / Light Mode │
└───────────────────────────┬────────────────────────────┘
                            │ HTTP / SSE (/api/*)
┌───────────────────────────▼────────────────────────────┐
│                  Backend (FastAPI)                     │
│  - Document Loaders (pypdf, python-docx, text/md)      │
│  - Token Chunker (400 token limit, 60 overlap)         │
│  - Embedding Engine (intfloat/multilingual-e5-small)   │
│  - Hybrid Search (Dense Cosine Similarity + BM25 RRF)  │
│  - SQLite Storage (Users, Sessions, Docs, Chunks)      │
│  - In-Memory Health Check Cache (10s TTL)              │
└───────────────────────────┬────────────────────────────┘
                            │ Localhost:11434
┌───────────────────────────▼────────────────────────────┐
│                    Ollama (Local LLM)                  │
│  - Model: qwen2.5:3b                                   │
│  - Zero data sent outside your local machine           │
└────────────────────────────────────────────────────────┘
```

---

## 🚀 Quick Start Guide

### Prerequisites

1. **Python 3.10+** (Python 3.11 / 3.12 / 3.14 recommended)
2. **Node.js 18+** and `npm`
3. **Ollama** installed on your system ([Download Ollama](https://ollama.ai/))

---

### Step 1: Start Ollama and Pull the Model

Ensure the Ollama daemon is running on your system, then pull the configured model:

```bash
ollama pull qwen2.5:3b
```

Verify Ollama is reachable:
```bash
curl http://localhost:11434/api/tags
```

---

### Step 2: Backend Setup (FastAPI)

1. Open a terminal and navigate to the `rag-chatbot` directory:
   ```bash
   cd rag-chatbot
   ```

2. Create and activate a Python virtual environment:
   ```bash
   # On Windows (PowerShell):
   python -m venv .venv
   .venv\Scripts\activate

   # On macOS / Linux:
   python3 -m venv .venv
   source .venv/bin/activate
   ```

3. Install required Python packages:
   ```bash
   pip install -r requirements.txt
   ```

4. Configure environment variables (optional, defaults are pre-configured):
   ```bash
   # Copy example environment configuration if needed
   cp .env.example .env
   ```

5. Start the FastAPI backend server:
   ```bash
   uvicorn backend.main:app --reload --port 8000
   ```

The backend server will run at **`http://localhost:8000`**. You can verify health at **`http://localhost:8000/api/health`** and view interactive OpenAPI docs at **`http://localhost:8000/docs`**.

---

### Step 3: Frontend Setup (Next.js)

1. Open a second terminal and navigate to the frontend directory:
   ```bash
   cd rag-chatbot/frontend
   ```

2. Install dependencies:
   ```bash
   npm install
   ```

3. Start the Next.js development server:
   ```bash
   npm run dev
   ```

4. Open your browser and navigate to:
   ```
   http://localhost:3000
   ```

---

## 📂 Project Structure

```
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
│   ├── data/                  # Local SQLite database & persistence
│   │   ├── .gitkeep
│   │   └── rag_chatbot.sqlite3
│   ├── tests/                 # Automated test harnesses and benchmark reports
│   │   ├── test_auth_isolation.py
│   │   ├── test_security_audit.py
│   │   ├── test_live_cloud_e2e.py
│   │   ├── evaluate_rag_quality.py
│   │   ├── baseline_evaluation_report.json
│   │   └── improved_evaluation_report.json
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
├── docs/                      # Project documentation, audit reports & interview guides
│   ├── AUDIT_REPORT.md
│   ├── FindexFlow_Interview_Preparation_Notes.html
│   └── FindexFlow_Interview_Preparation_Notes.pdf
├── render.yaml                # Render cloud deployment specification
├── requirements.txt           # Python dependencies for cloud & local setup
├── .env.example               # Environment variables template
└── README.md                  # Project overview and setup instructions
```

---

## 🧪 Testing & Verification

Run the automated test suites to verify system security, authentication isolation, and frontend compilation:

```bash
# 1. Run multi-tenant authentication and document isolation tests
python backend/tests/test_auth_isolation.py

# 2. Run security audit suite (SQLi, IDOR, Token Hashing, Traversal checks)
python backend/tests/test_security_audit.py

# 3. Verify Next.js production build
cd frontend
npm run build
```

---

## 📡 API Endpoints Reference

### Authentication
- `POST   /api/auth/register` – Register a new account (`email`, `password`, `display_name`).
- `POST   /api/auth/login` – Login with email & password (sets secure HttpOnly session cookie).
- `POST   /api/auth/logout` – Revoke active session and clear cookie.
- `GET    /api/auth/me` – Retrieve current authenticated user profile.
- `PATCH  /api/auth/profile` – Update user display name.
- `POST   /api/auth/change-password` – Change account password with current verification.
- `POST   /api/auth/reset-password` – Reset account password.
- `POST   /api/auth/logout-all` – Revoke all active sessions across all devices.

### Documents & Ingestion
- `GET    /api/documents` – List user's uploaded documents with page and chunk metrics.
- `POST   /api/documents/upload` – Upload & index document (`.pdf`, `.docx`, `.txt`, `.md`).
- `DELETE /api/documents/{id}` – Delete a document and its cascading vector chunks.
- `DELETE /api/documents/clear` – Delete all documents belonging to current user.

### Conversations & RAG Streaming
- `GET    /api/conversations` – List all conversation threads for current user.
- `POST   /api/conversations` – Create a new conversation thread.
- `GET    /api/conversations/{id}` – Retrieve thread message history and citation sources.
- `PATCH  /api/conversations/{id}` – Rename conversation thread.
- `DELETE /api/conversations/{id}` – Delete a conversation thread and its messages.
- `DELETE /api/conversations/clear` – Clear all conversation history for user.
- `POST   /api/chat/stream` – Server-Sent Events (SSE) streaming QA grounded in documents.
- `POST   /api/chat` – Synchronous JSON chat response.

### System Health
- `GET    /api/health` – System status, host Ollama availability, and model readiness (cached).

---

## ☁️ 24/7 Cloud Deployment (Zero Cost ₹0)

FindexFlow is fully optimized for **₹0 free-tier cloud deployment** on **Vercel** (Frontend) and **Render** (Backend) with **Groq Cloud API** for ultra-fast, zero-RAM LLM streaming:

### 1. Backend on Render.com (Free)
1. Go to [Render Dashboard](https://dashboard.render.com/) → **New Web Service**.
2. Connect your GitHub repository (`FindexFlow`).
3. Set **Root Directory** to `rag-chatbot` (or leave empty if repo root is the app).
4. Select **Python 3** runtime:
   - **Build Command**: `pip install --upgrade pip && pip install -r requirements.txt`
   - **Start Command**: `uvicorn backend.main:app --host 0.0.0.0 --port $PORT`
5. Under **Environment Variables**, add:
   - `FRONTEND_ORIGIN`: `https://findexflow.vercel.app,http://localhost:3000`
   - `COOKIE_SECURE`: `true`
   - `COOKIE_SAMESITE`: `none`
   - `GROQ_API_KEY`: *(Your free key from [console.groq.com](https://console.groq.com/keys))*
   - `CLOUD_LLM_MODEL`: `llama-3.3-70b-versatile` (or `qwen-2.5-32b`)
6. Click **Deploy Web Service**. You will receive an API URL like `https://findexflow-backend.onrender.com`.

### 2. Frontend on Vercel.com (Free)
1. Go to [Vercel Dashboard](https://vercel.com/new) → Import your repository (`FindexFlow`).
2. Set **Root Directory** to `rag-chatbot/frontend` (or `frontend`).
3. Under **Environment Variables**, add:
   - `NEXT_PUBLIC_API_URL`: `https://findexflow-backend.onrender.com`
   - `BACKEND_URL`: `https://findexflow-backend.onrender.com`
4. Click **Deploy**. Your app will be live at `https://findexflow.vercel.app` (or your chosen name) with free 24/7 SSL!

---

## 🔒 Security & Data Privacy

1. **Password Hashing**: Passwords hashed using modern **Argon2id** with salt generation via `pwdlib[argon2]`.
2. **Session Security**: Cryptographically random 32-byte tokens (`secrets.token_urlsafe(32)`). Only SHA-256 token hashes are stored in the database. Cookies dispatched with `HttpOnly=True` and `SameSite="Lax"`.
3. **Multi-User Data Isolation**: User-level SQL parameters (`WHERE user_id = ?`) enforced across all document and chat queries.
4. **CSRF Protection**: Origin verification middleware restricts state-changing requests to trusted frontend origins (`http://localhost:3000`).
5. **Path Traversal & Injection Shield**: File uploads sanitized via `Path(filename).name`, file magic bytes validated (`%PDF-`, `PK`), and 100% of SQL queries parameterized.

---

## 📄 License

This project is licensed under the MIT License. See [LICENSE](LICENSE) for details.
