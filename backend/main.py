
from __future__ import annotations

import logging
import os
import re
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from ragchat.config import (
    EMBEDDING_MODEL_NAME,
    MAX_UPLOAD_MB,
    OLLAMA_BASE_URL,
    OLLAMA_MODEL_NAME,
)
from ragchat.embeddings import load_embedding_model
from ragchat.generator import NO_ANSWER, check_ollama, generate_answer
from ragchat.ingest import index_pdf
from ragchat.retrieval import retrieve
from ragchat.storage import (
    delete_document,
    initialize_database,
    list_documents,
)

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("rag_chatbot")

MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024


class ChatRequest(BaseModel):
    question: str = Field(min_length=1, max_length=2000)
    top_k: int = Field(default=4, ge=1, le=8)
    minimum_score: float = Field(default=0.35, ge=0.0, le=0.9)


class SourceResponse(BaseModel):
    filename: str
    page_number: int
    text: str
    score: float


class ChatResponse(BaseModel):
    answer: str
    sources: list[SourceResponse]
    model: str


@asynccontextmanager
async def lifespan(_: FastAPI):
    initialize_database()
    yield


app = FastAPI(
    title="PDF Knowledge Chat API",
    description="Local-first PDF retrieval and chat API.",
    version="0.1.0",
    lifespan=lifespan,
)

frontend_origin = os.getenv(
    "FRONTEND_ORIGIN",
    "http://localhost:3000",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        frontend_origin,
        "http://127.0.0.1:3000",
    ],
    allow_credentials=False,
    allow_methods=["GET", "POST", "DELETE"],
    allow_headers=["Content-Type"],
)


@app.get("/api/health")
async def health() -> dict[str, Any]:
    try:
        ollama_ready, models, _ = await run_in_threadpool(
            check_ollama,
            OLLAMA_BASE_URL,
        )

        return {
            "status": "ok",
            "ollama_available": ollama_ready,
            "configured_model_available": (
                OLLAMA_MODEL_NAME in models
            ),
        }

    except Exception:
        logger.exception("Health check failed")

        return {
            "status": "degraded",
            "ollama_available": False,
            "configured_model_available": False,
        }


@app.get("/api/documents")
async def get_documents() -> list[dict[str, Any]]:
    documents = await run_in_threadpool(list_documents)

    return [
        {
            "id": item["id"],
            "filename": item["filename"],
            "page_count": item["page_count"],
            "chunk_count": item["chunk_count"],
            "uploaded_at": item["uploaded_at"],
            "byte_size": item["byte_size"],
        }
        for item in documents
    ]


@app.post("/api/documents/upload")
async def upload_document(
    file: UploadFile = File(...),
) -> dict[str, Any]:
    filename = Path(
        (file.filename or "upload.pdf").replace("\\", "/")
    ).name

    if not filename.lower().endswith(".pdf"):
        raise HTTPException(
            status_code=415,
            detail="Sirf PDF files upload karo.",
        )

    try:
        pdf_bytes = await file.read(MAX_UPLOAD_BYTES + 1)
    finally:
        await file.close()

    if not pdf_bytes:
        raise HTTPException(
            status_code=400,
            detail="File khaali hai.",
        )

    if len(pdf_bytes) > MAX_UPLOAD_BYTES:
        raise HTTPException(
            status_code=413,
            detail=f"PDF {MAX_UPLOAD_MB} MB limit se badi hai.",
        )

    try:
        embedding_model = await run_in_threadpool(
            load_embedding_model,
            EMBEDDING_MODEL_NAME,
        )

        result = await run_in_threadpool(
            index_pdf,
            filename=filename,
            pdf_bytes=pdf_bytes,
            model=embedding_model,
        )

    except ValueError as exc:
        raise HTTPException(
            status_code=400,
            detail=str(exc),
        ) from exc

    except Exception as exc:
        logger.exception("PDF indexing failed for %s", filename)

        raise HTTPException(
            status_code=500,
            detail="PDF index nahi ho payi. Backend logs check karo.",
        ) from exc

    document = result["document"]

    return {
        "status": result["status"],
        "document": {
            "id": document["id"],
            "filename": document["filename"],
            "page_count": document["page_count"],
            "chunk_count": document["chunk_count"],
            "uploaded_at": document["uploaded_at"],
            "byte_size": document["byte_size"],
        },
    }


@app.delete("/api/documents/{document_id}")
async def remove_document(
    document_id: str,
) -> dict[str, str]:
    documents = await run_in_threadpool(list_documents)

    if not any(item["id"] == document_id for item in documents):
        raise HTTPException(
            status_code=404,
            detail="Document nahi mila.",
        )

    await run_in_threadpool(delete_document, document_id)

    return {"status": "deleted"}


@app.post("/api/chat", response_model=ChatResponse)
async def chat(request: ChatRequest) -> ChatResponse:
    question = request.question.strip()

    if not question:
        raise HTTPException(
            status_code=422,
            detail="Sawal khaali nahi ho sakta.",
        )

    documents = await run_in_threadpool(list_documents)

    if not documents:
        raise HTTPException(
            status_code=409,
            detail="Pehle sidebar se kam se kam ek PDF upload aur index karo.",
        )

    mismatched_models = {
        item["embedding_model"]
        for item in documents
        if item["embedding_model"] != EMBEDDING_MODEL_NAME
    }

    if mismatched_models:
        raise HTTPException(
            status_code=409,
            detail=(
                "Embedding model badla hai. "
                "Documents delete karke dobara index karo."
            ),
        )

    try:
        embedding_model = await run_in_threadpool(
            load_embedding_model,
            EMBEDDING_MODEL_NAME,
        )

        candidates = await run_in_threadpool(
            retrieve,
            question,
            model=embedding_model,
            top_k=request.top_k,
        )

        sources = [
            item
            for item in candidates
            if item["score"] >= request.minimum_score
        ]

        phase_match = re.search(
            r"\bphase\s*[-:]?\s*(\d+)\b",
            question,
            re.IGNORECASE,
        )

        if phase_match:
            requested_phase = int(phase_match.group(1))

            phase_pattern = re.compile(
                rf"\bphase\s*[-:]?\s*{requested_phase}\b",
                re.IGNORECASE,
            )

            sources = [
                item
                for item in sources
                if phase_pattern.search(item["text"])
            ]

        if not sources:
            return ChatResponse(
                answer=NO_ANSWER,
                sources=[],
                model=OLLAMA_MODEL_NAME,
            )

        logger.info(
            "Selected %d source(s) for question: %s",
            len(sources),
            question[:200],
        )

        for index, source in enumerate(sources, start=1):
            logger.info(
                "Source [%d]: file=%s page=%s score=%.4f",
                index,
                source["filename"],
                source["page_number"],
                source["score"],
            )

        answer = await run_in_threadpool(
            generate_answer,
            question=question,
            sources=sources,
            base_url=OLLAMA_BASE_URL,
            model_name=OLLAMA_MODEL_NAME,
        )

        return ChatResponse(
            answer=answer,
            sources=sources,
            model=OLLAMA_MODEL_NAME,
        )

    except HTTPException:
        raise

    except RuntimeError as exc:
        logger.exception("Chat generation failed")
        raise HTTPException(
            status_code=503,
            detail=str(exc),
        ) from exc

    except Exception as exc:
        logger.exception("Chat request failed")
        raise HTTPException(
            status_code=500,
            detail=f"Jawab generate nahi ho paya: {type(exc).__name__}. Backend logs check karo.",
        ) from exc
