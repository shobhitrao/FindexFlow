
from __future__ import annotations

import logging
import os
import re
import time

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
    add_message,
    create_conversation,
    delete_conversation,
    delete_document,
    get_conversation,
    initialize_database,
    list_conversations,
    list_documents,
    rename_conversation,
)


logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)s | %(name)s | %(message)s",
)

logger = logging.getLogger("findexflow")

MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024


# ============================================================
# REQUEST / RESPONSE MODELS
# ============================================================

class ChatRequest(BaseModel):
    question: str = Field(min_length=1, max_length=2000)
    top_k: int = Field(default=4, ge=1, le=8)
    minimum_score: float = Field(default=0.35, ge=0.0, le=0.9)
    conversation_id: str | None = None


class SourceResponse(BaseModel):
    filename: str
    page_number: int
    text: str
    score: float


class ChatResponse(BaseModel):
    answer: str
    sources: list[SourceResponse]
    model: str


class ConversationCreateRequest(BaseModel):
    title: str = Field(
        default="New conversation",
        min_length=1,
        max_length=100,
    )


class ConversationRenameRequest(BaseModel):
    title: str = Field(
        min_length=1,
        max_length=100,
    )


# ============================================================
# APPLICATION SETUP
# ============================================================

@asynccontextmanager
async def lifespan(_: FastAPI):
    initialize_database()
    logger.info("FindexFlow database initialized.")
    yield


app = FastAPI(
    title="FindexFlow API",
    description="Local-first PDF retrieval and chat API.",
    version="0.2.0",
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
    allow_methods=[
        "GET",
        "POST",
        "PATCH",
        "DELETE",
    ],
    allow_headers=["Content-Type"],
)


# ============================================================
# HEALTH CHECK
# ============================================================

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


# ============================================================
# DOCUMENT APIs
# ============================================================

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
        logger.exception(
            "PDF indexing failed for %s",
            filename,
        )

        raise HTTPException(
            status_code=500,
            detail=(
                "PDF index nahi ho payi. "
                "Backend logs check karo."
            ),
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

    if not any(
        item["id"] == document_id
        for item in documents
    ):
        raise HTTPException(
            status_code=404,
            detail="Document nahi mila.",
        )

    await run_in_threadpool(
        delete_document,
        document_id,
    )

    return {"status": "deleted"}


# ============================================================
# CONVERSATION APIs
# ============================================================

@app.post("/api/conversations")
async def new_conversation(
    request: ConversationCreateRequest,
) -> dict[str, Any]:

    title = " ".join(request.title.split())

    if not title:
        raise HTTPException(
            status_code=422,
            detail="Conversation title khaali nahi ho sakta.",
        )

    conversation = await run_in_threadpool(
        create_conversation,
        title,
    )

    return {
        "status": "created",
        "conversation": conversation,
    }


@app.get("/api/conversations")
async def get_conversations() -> list[dict[str, Any]]:
    conversations = await run_in_threadpool(
        list_conversations
    )

    return conversations


@app.get("/api/conversations/{conversation_id}")
async def get_conversation_details(
    conversation_id: str,
) -> dict[str, Any]:

    conversation = await run_in_threadpool(
        get_conversation,
        conversation_id,
    )

    if conversation is None:
        raise HTTPException(
            status_code=404,
            detail="Conversation nahi mila.",
        )

    return conversation


@app.patch("/api/conversations/{conversation_id}")
async def update_conversation(
    conversation_id: str,
    request: ConversationRenameRequest,
) -> dict[str, Any]:

    title = " ".join(request.title.split())

    if not title:
        raise HTTPException(
            status_code=422,
            detail="Conversation title khaali nahi ho sakta.",
        )

    conversation = await run_in_threadpool(
        rename_conversation,
        conversation_id,
        title,
    )

    if conversation is None:
        raise HTTPException(
            status_code=404,
            detail="Conversation nahi mila.",
        )

    return {
        "status": "renamed",
        "conversation": conversation,
    }


@app.delete("/api/conversations/{conversation_id}")
async def remove_conversation(
    conversation_id: str,
) -> dict[str, str]:

    deleted = await run_in_threadpool(
        delete_conversation,
        conversation_id,
    )

    if not deleted:
        raise HTTPException(
            status_code=404,
            detail="Conversation nahi mila.",
        )

    return {"status": "deleted"}


# ============================================================
# RAG CHAT API
# ============================================================

@app.post("/api/chat", response_model=ChatResponse)
async def chat(request: ChatRequest) -> ChatResponse:

    request_started = time.perf_counter()

    question = request.question.strip()

    if not question:
        raise HTTPException(
            status_code=422,
            detail="Sawal khaali nahi ho sakta.",
        )

    logger.info(
        "Chat request started | question=%s | top_k=%s | minimum_score=%.2f",
        question[:150],
        request.top_k,
        request.minimum_score,
    )

    # --------------------------------------------------------
    # Validate conversation
    # --------------------------------------------------------

    if request.conversation_id:
        conversation = await run_in_threadpool(
            get_conversation,
            request.conversation_id,
        )

        if conversation is None:
            raise HTTPException(
                status_code=404,
                detail="Conversation nahi mila.",
            )

    # --------------------------------------------------------
    # Check indexed documents
    # --------------------------------------------------------

    documents_started = time.perf_counter()

    documents = await run_in_threadpool(list_documents)

    logger.info(
        "Document lookup completed in %.3f seconds",
        time.perf_counter() - documents_started,
    )

    if not documents:
        raise HTTPException(
            status_code=409,
            detail=(
                "Pehle sidebar se kam se kam "
                "ek PDF upload aur index karo."
            ),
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

    # --------------------------------------------------------
    # Save user message
    # --------------------------------------------------------

    if request.conversation_id:
        await run_in_threadpool(
            add_message,
            request.conversation_id,
            "user",
            question,
        )

    try:
        # ----------------------------------------------------
        # Load embedding model
        # ----------------------------------------------------

        embedding_started = time.perf_counter()

        embedding_model = await run_in_threadpool(
            load_embedding_model,
            EMBEDDING_MODEL_NAME,
        )

        embedding_time = time.perf_counter() - embedding_started

        logger.info(
            "Embedding model loaded in %.3f seconds",
            embedding_time,
        )

        # ----------------------------------------------------
        # Retrieve relevant chunks
        # ----------------------------------------------------

        retrieval_started = time.perf_counter()

        candidates = await run_in_threadpool(
            retrieve,
            question,
            model=embedding_model,
            top_k=request.top_k,
        )

        retrieval_time = time.perf_counter() - retrieval_started

        logger.info(
            "Retrieval completed in %.3f seconds | candidates=%d",
            retrieval_time,
            len(candidates),
        )

        # ----------------------------------------------------
        # Apply similarity threshold
        # ----------------------------------------------------

        sources = [
            item
            for item in candidates
            if item["score"] >= request.minimum_score
        ]

        # ----------------------------------------------------
        # Explicit PHASE filtering
        # ----------------------------------------------------

        phase_match = re.search(
            r"\bphase\s*[-:]?\s*(\d+)\b",
            question,
            re.IGNORECASE,
        )

        if phase_match:
            requested_phase = int(
                phase_match.group(1)
            )

            phase_pattern = re.compile(
                rf"\bphase\s*[-:]?\s*{requested_phase}\b",
                re.IGNORECASE,
            )

            sources = [
                item
                for item in sources
                if phase_pattern.search(item["text"])
            ]

        # ----------------------------------------------------
        # Log selected sources
        # ----------------------------------------------------

        logger.info(
            "Selected source count: %d",
            len(sources),
        )

        for index, source in enumerate(
            sources,
            start=1,
        ):
            logger.info(
                "Source [%d] | file=%s | page=%s | score=%.4f | chars=%d",
                index,
                source["filename"],
                source["page_number"],
                source["score"],
                len(source["text"]),
            )

        # ----------------------------------------------------
        # No relevant source
        # ----------------------------------------------------

        if not sources:
            response = ChatResponse(
                answer=NO_ANSWER,
                sources=[],
                model=OLLAMA_MODEL_NAME,
            )

            if request.conversation_id:
                await run_in_threadpool(
                    add_message,
                    request.conversation_id,
                    "assistant",
                    response.answer,
                    [],
                )

            logger.info(
                "Chat completed without sources in %.3f seconds",
                time.perf_counter() - request_started,
            )

            return response

        # ----------------------------------------------------
        # Generate answer
        # ----------------------------------------------------

        generation_started = time.perf_counter()

        logger.info(
            "Generation started | model=%s | source_count=%d",
            OLLAMA_MODEL_NAME,
            len(sources),
        )

        answer = await run_in_threadpool(
            generate_answer,
            question=question,
            sources=sources,
            base_url=OLLAMA_BASE_URL,
            model_name=OLLAMA_MODEL_NAME,
        )

        generation_time = time.perf_counter() - generation_started

        logger.info(
            "Generation completed in %.3f seconds",
            generation_time,
        )

        # ----------------------------------------------------
        # Build response
        # ----------------------------------------------------

        response = ChatResponse(
            answer=answer,
            sources=sources,
            model=OLLAMA_MODEL_NAME,
        )

        # ----------------------------------------------------
        # Save assistant response
        # ----------------------------------------------------

        if request.conversation_id:
            await run_in_threadpool(
                add_message,
                request.conversation_id,
                "assistant",
                answer,
                sources,
            )

        logger.info(
            (
                "Chat completed | total=%.3f seconds | "
                "embedding=%.3f | retrieval=%.3f | generation=%.3f"
            ),
            time.perf_counter() - request_started,
            embedding_time,
            retrieval_time,
            generation_time,
        )

        return response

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
            detail=(
                "Jawab generate nahi ho paya: "
                f"{type(exc).__name__}. "
                "Backend logs check karo."
            ),
        ) from exc
