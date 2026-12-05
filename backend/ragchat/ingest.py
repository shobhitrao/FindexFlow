
"""
FindexFlow - AI Knowledge Workspace
backend/ragchat/ingest.py

Multi-format document ingestion pipeline (PDF, DOCX, TXT, MD) for FindexFlow.
"""

from __future__ import annotations

import gc
import logging
import uuid
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from pathlib import Path
from typing import TYPE_CHECKING, Callable

import numpy as np

if TYPE_CHECKING:
    from sentence_transformers import SentenceTransformer

from .config import EMBEDDING_MODEL_NAME
from .chunker import chunk_pages
from .document_loader import extract_document_pages
from .embeddings import encode_passages
from .storage import get_document_by_hash, save_document, update_document_storage_key

logger = logging.getLogger("findexflow.ingest")
_S3_UPLOAD_EXECUTOR = ThreadPoolExecutor(max_workers=2, thread_name_prefix="findexflow-s3")


def _backup_document_async(
    *,
    doc_id: str,
    user_id: str,
    clean_name: str,
    file_bytes: bytes,
) -> None:
    """Upload raw document bytes to Neon S3 without blocking the upload response."""
    try:
        from .object_storage import (
            delete_file_from_storage,
            is_object_storage_available,
            upload_file_to_storage,
        )

        if not is_object_storage_available():
            return

        content_type = (
            "application/pdf"
            if clean_name.lower().endswith(".pdf")
            else "application/octet-stream"
        )
        key = f"documents/{user_id}/{doc_id}/{clean_name}"
        uploaded_key = upload_file_to_storage(
            key=key,
            data=file_bytes,
            content_type=content_type,
        )
        if uploaded_key:
            attached = update_document_storage_key(doc_id, user_id, uploaded_key)
            if not attached:
                # Document was deleted before async S3 upload completed; remove orphan blob.
                delete_file_from_storage(uploaded_key)
    except Exception as exc:
        logger.warning("Could not backup to object storage: %s", exc)


def index_document(
    *,
    filename: str,
    file_bytes: bytes,
    model: SentenceTransformer,
    user_id: str,
    progress_callback: Callable[[str, int, int, str], None] | None = None,
) -> dict:
    """Extract, chunk, embed and save a document (.pdf, .docx, .txt, .md) for one user."""

    if not user_id or not user_id.strip():
        raise ValueError("Authenticated user_id is required.")

    if not file_bytes:
        raise ValueError("File is empty.")

    def _report(stage: str, current: int, total: int, message: str) -> None:
        if progress_callback:
            progress_callback(stage, current, total, message)

    _report("hashing", 0, 1, "Checking document fingerprint...")
    file_hash = sha256(file_bytes).hexdigest()

    # Duplicate detection is restricted to the current user.
    existing = get_document_by_hash(
        file_hash,
        user_id=user_id,
    )

    if existing:
        _report("done", 1, 1, "Document already indexed.")
        return {
            "status": "duplicate",
            "document": existing,
        }

    def _on_extract_progress(done: int, total: int) -> None:
        _report(
            "extracting",
            done,
            total,
            f"Extracting pages ({done}/{total})..." if total else "Extracting document text...",
        )

    _report("extracting", 0, 0, "Extracting document text...")
    pages = extract_document_pages(filename, file_bytes, progress_callback=_on_extract_progress)

    _report("chunking", 0, len(pages), "Chunking document passages...")
    chunks = chunk_pages(
        pages,
        getattr(model, "tokenizer", None),
    )

    if not chunks:
        raise ValueError(
            "No indexable text chunks could be extracted from the document."
        )

    page_count = len(pages)
    del pages

    _report("embedding", 0, len(chunks), f"Generating embeddings ({len(chunks)} passages)...")
    vectors = encode_passages(
        model,
        [chunk["text"] for chunk in chunks],
    )

    doc_id = str(uuid.uuid4())
    clean_name = Path(filename).name
    byte_size = len(file_bytes)

    _report("saving", 0, len(chunks), f"Saving {len(chunks)} passages to database...")
    document = save_document(
        document_id=doc_id,
        filename=clean_name,
        sha256=file_hash,
        page_count=page_count,
        chunks=chunks,
        embeddings=np.asarray(
            vectors,
            dtype=np.float32,
        ),
        embedding_model=EMBEDDING_MODEL_NAME,
        byte_size=byte_size,
        user_id=user_id,
        storage_key=None,
    )

    del chunks, vectors
    if page_count >= 200:
        gc.collect()

    try:
        from .object_storage import is_object_storage_available

        if is_object_storage_available():
            _S3_UPLOAD_EXECUTOR.submit(
                _backup_document_async,
                doc_id=doc_id,
                user_id=user_id,
                clean_name=clean_name,
                file_bytes=file_bytes,
            )
    except Exception as exc:
        logger.warning("Could not schedule background object storage upload: %s", exc)

    _report("done", 1, 1, "Indexed successfully.")
    return {
        "status": "indexed",
        "document": document,
    }
