
"""
FindexFlow - AI Knowledge Workspace
backend/ragchat/ingest.py

Multi-format document ingestion pipeline (PDF, DOCX, TXT, MD) for FindexFlow.
"""

from __future__ import annotations

import uuid
from hashlib import sha256
from pathlib import Path
from typing import TYPE_CHECKING

import numpy as np

if TYPE_CHECKING:
    from sentence_transformers import SentenceTransformer

from .config import EMBEDDING_MODEL_NAME
from .chunker import chunk_pages
from .document_loader import extract_document_pages
from .embeddings import encode_passages
from .storage import get_document_by_hash, save_document


def index_document(
    *,
    filename: str,
    file_bytes: bytes,
    model: SentenceTransformer,
    user_id: str,
) -> dict:
    """Extract, chunk, embed and save a document (.pdf, .docx, .txt, .md) for one user."""

    if not user_id or not user_id.strip():
        raise ValueError("Authenticated user_id is required.")

    if not file_bytes:
        raise ValueError("File is empty.")

    file_hash = sha256(file_bytes).hexdigest()

    # Duplicate detection is restricted to the current user.
    existing = get_document_by_hash(
        file_hash,
        user_id=user_id,
    )

    if existing:
        return {
            "status": "duplicate",
            "document": existing,
        }

    pages = extract_document_pages(filename, file_bytes)

    chunks = chunk_pages(
        pages,
        getattr(model, "tokenizer", None),
    )

    if not chunks:
        raise ValueError(
            "No indexable text chunks could be extracted from the document."
        )

    vectors = encode_passages(
        model,
        [chunk["text"] for chunk in chunks],
    )

    doc_id = str(uuid.uuid4())

    storage_key = None
    try:
        from .object_storage import is_object_storage_available, upload_file_to_storage
        if is_object_storage_available():
            clean_name = Path(filename).name
            content_type = "application/pdf" if clean_name.lower().endswith(".pdf") else "application/octet-stream"
            storage_key = upload_file_to_storage(
                key=f"documents/{user_id}/{doc_id}/{clean_name}",
                data=file_bytes,
                content_type=content_type,
            )
    except Exception as exc:
        import logging
        logging.getLogger("ragchat.ingest").warning("Could not backup to object storage: %s", exc)

    save_document(
        document_id=doc_id,
        filename=Path(filename).name,
        sha256=file_hash,
        page_count=len(pages),
        chunks=chunks,
        embeddings=np.asarray(
            vectors,
            dtype=np.float32,
        ),
        embedding_model=EMBEDDING_MODEL_NAME,
        byte_size=len(file_bytes),
        user_id=user_id,
        storage_key=storage_key,
    )

    document = get_document_by_hash(
        file_hash,
        user_id=user_id,
    )

    return {
        "status": "indexed",
        "document": document,
    }
