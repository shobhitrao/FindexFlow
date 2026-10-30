# Folio — PDF knowledge website

A local-first website for chatting with your PDF documents. The browser UI is built with Next.js; a FastAPI backend extracts, chunks, and indexes PDFs, retrieves relevant passages, and asks a local Ollama model to answer with citations.

## Features

- Responsive website layout with a document library, PDF upload, and chat.
- Page-aware text extraction from selectable-text PDFs.
- Token-aware overlapping chunks and multilingual E5 embeddings.
- SQLite storage for extracted text, vectors, and document metadata.
- Similarity search with a configurable server-side no-answer threshold.
- Answers in Hindi, Hinglish, or English, with source pages and snippets.
- Delete documents; re-uploading changed content under the same name replaces its index.
- Ollama model and backend health indicators.

## Project structure

~~~text
rag-chatbot/
├── backend/
│   └── main.py               FastAPI routes for upload, chat, health, and delete
├── frontend/
│   ├── app/
│   │   ├── layout.tsx        Site metadata and root layout
│   │   ├── page.tsx          Website and interactive chat
│   │   └── globals.css       Responsive website styling
│   ├── package.json
│   └── .env.local.example
├── ragchat/
│   ├── config.py             Local settings
│   ├── pdf_loader.py         PDF text extraction
│   ├── chunker.py            Token-based chunking
│   ├── embeddings.py         E5 embeddings
│   ├── storage.py            SQLite persistence
│   ├── ingest.py             PDF indexing flow
│   ├── retrieval.py          Similarity search
│   └── generator.py          Ollama answer generation
├── data/                     SQLite database is created here
├── .env.example
└── requirements.txt
~~~

## Requirements

- Python 3.11+
- Node.js 20.9+
- Ollama installed and running locally

## Run on Windows

Open a PowerShell terminal at the project folder. Start the backend:

~~~powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
Copy-Item .env.example .env
ollama pull qwen2.5:3b
uvicorn backend.main:app --reload --port 8000
~~~

Keep that terminal running. In a second terminal:

~~~powershell
cd frontend
Copy-Item .env.local.example .env.local
npm install
npm run dev
~~~

Open http://localhost:3000. FastAPI's API documentation is at http://localhost:8000/docs.

The first PDF index downloads the multilingual embedding model. Ollama receives the question and retrieved PDF excerpts at the configured OLLAMA_BASE_URL, which defaults to localhost.

## Settings and data

- Set OLLAMA_MODEL, OLLAMA_BASE_URL, EMBEDDING_MODEL, MAX_UPLOAD_MB, and FRONTEND_ORIGIN in the root .env file.
- The local database is data/rag_chatbot.sqlite3. It stores extracted PDF text and embeddings, not the original PDFs. Remove that database file to clear the indexed library.
- The minimum match score starts at 0.35. Tune it using your own documents and questions; it is a starting heuristic, not a measured quality threshold.

## Current MVP limits

This is a single-user local website. It does not yet include login, persistent chat history, OCR for scanned PDFs, DOCX support, hybrid search, or a production job queue. Check citations against the cited pages when accuracy matters.
