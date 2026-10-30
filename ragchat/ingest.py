
from __future__ import annotations

import logging
from hashlib import sha256
from pathlib import Path

import numpy as np
from sentence_transformers import SentenceTransformer

from .config import EMBEDDING_MODEL_NAME
from .chunker import chunk_pages
from .embeddings import encode_passages
from .pdf_loader import extract_pdf_pages
from .storage import get_document_by_hash, save_document

logger = logging.getLogger("rag_chatbot")


def index_pdf(
    *,
    filename: str,
    pdf_bytes: bytes,
    model: SentenceTransformer,
) -> dict:
    """Extract, chunk, embed, and store a PDF document."""

    if not isinstance(pdf_bytes, bytes) or not pdf_bytes:
        raise ValueError("PDF file empty hai ya valid bytes nahi mile.")

    safe_filename = Path(filename or "").name
    if not safe_filename:
        raise ValueError("PDF filename valid nahi hai.")

    file_hash = sha256(pdf_bytes).hexdigest()

    # Avoid indexing the same PDF more than once.
    existing = get_document_by_hash(file_hash)
    if existing:
        return {"status": "duplicate", "document": existing}

    # Extract text page by page.
    pages = extract_pdf_pages(pdf_bytes)
    if not pages:
        raise ValueError("PDF se koi pages extract nahi hue.")

    # Split extracted text into manageable chunks.
    chunks = chunk_pages(pages, model.tokenizer)
    if not chunks:
        raise ValueError("PDF se index karne layak text nahi mila.")

    # Generate embeddings for all chunks.
    texts = [chunk["text"] for chunk in chunks]
    vectors = np.asarray(
        encode_passages(model, texts),
        dtype=np.float32,
    )

    if vectors.ndim != 2 or vectors.shape[0] != len(chunks):
        raise ValueError(
            "Embedding count aur PDF chunks ki count match nahi karti."
        )

    if vectors.shape[1] == 0 or not np.isfinite(vectors).all():
        raise ValueError("Valid embeddings generate nahi hui.")

    # Save the document and its chunks.
    save_document(
        document_id=file_hash,
        filename=safe_filename,
        sha256=file_hash,
        page_count=len(pages),
        chunks=chunks,
        embeddings=vectors,
        embedding_model=EMBEDDING_MODEL_NAME,
        byte_size=len(pdf_bytes),
    )

    document = get_document_by_hash(file_hash)
    if not document:
        raise RuntimeError(
            "PDF index ho gayi, lekin database se document retrieve nahi hua."
        )

    logger.info(
        "PDF indexed successfully: filename=%s pages=%s chunks=%s",
        safe_filename,
        len(pages),
        len(chunks),
    )

    return {"status": "indexed", "document": document}
