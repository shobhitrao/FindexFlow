
from __future__ import annotations

import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Iterator, Sequence

import numpy as np

from .config import DATA_DIR, DATABASE_PATH


@contextmanager
def connection() -> Iterator[sqlite3.Connection]:
    """Open a SQLite connection with foreign keys enabled."""

    DATA_DIR.mkdir(parents=True, exist_ok=True)

    conn = sqlite3.connect(
        str(DATABASE_PATH),
        timeout=30,
    )
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA busy_timeout = 30000")

    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def initialize_database() -> None:
    """Create the document and chunk tables if they do not exist."""

    with connection() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS documents (
                id TEXT PRIMARY KEY,
                filename TEXT NOT NULL,
                sha256 TEXT NOT NULL UNIQUE,
                page_count INTEGER NOT NULL,
                chunk_count INTEGER NOT NULL,
                embedding_model TEXT NOT NULL,
                byte_size INTEGER NOT NULL,
                uploaded_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS chunks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                document_id TEXT NOT NULL
                    REFERENCES documents(id) ON DELETE CASCADE,
                page_number INTEGER NOT NULL,
                ordinal INTEGER NOT NULL,
                text TEXT NOT NULL,
                embedding BLOB NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_chunks_document_id
                ON chunks(document_id);

            CREATE INDEX IF NOT EXISTS idx_chunks_page_number
                ON chunks(page_number);
            """
        )


def get_document_by_hash(sha256: str) -> dict | None:
    """Find a previously indexed document by its content hash."""

    with connection() as conn:
        row = conn.execute(
            "SELECT * FROM documents WHERE sha256 = ?",
            (sha256,),
        ).fetchone()

    return dict(row) if row else None


def save_document(
    *,
    document_id: str,
    filename: str,
    sha256: str,
    page_count: int,
    chunks: Sequence[dict],
    embeddings: np.ndarray,
    embedding_model: str,
    byte_size: int,
) -> None:
    """Save a document and its embeddings in one transaction."""

    if not filename.strip():
        raise ValueError("Document filename cannot be empty.")

    if not sha256.strip():
        raise ValueError("Document SHA-256 cannot be empty.")

    if page_count < 1:
        raise ValueError("Document must contain at least one page.")

    if byte_size < 1:
        raise ValueError("Document size must be positive.")

    if not embedding_model.strip():
        raise ValueError("Embedding model name cannot be empty.")

    embeddings = np.asarray(embeddings, dtype=np.float32)

    if embeddings.ndim != 2:
        raise ValueError("Embeddings must be a two-dimensional array.")

    if len(chunks) != embeddings.shape[0]:
        raise ValueError(
            "Chunk count and embedding count do not match."
        )

    if not chunks:
        raise ValueError("Cannot save a document without chunks.")

    if not np.all(np.isfinite(embeddings)):
        raise ValueError("Embeddings contain invalid numeric values.")

    for chunk in chunks:
        if not isinstance(chunk.get("text"), str) or not chunk["text"].strip():
            raise ValueError("Every chunk must contain non-empty text.")

        page_number = int(chunk["page_number"])

        if not 1 <= page_number <= page_count:
            raise ValueError(
                f"Invalid chunk page number: {page_number}."
            )

    uploaded_at = datetime.now(timezone.utc).isoformat(
        timespec="seconds"
    )

    with connection() as conn:
        # Use a single transaction so a failed insert does not
        # leave the document without its complete chunk index.
        with conn:
            existing = conn.execute(
                """
                SELECT id
                FROM documents
                WHERE filename = ? COLLATE NOCASE
                   OR sha256 = ?
                """,
                (filename, sha256),
            ).fetchall()

            for row in existing:
                conn.execute(
                    "DELETE FROM documents WHERE id = ?",
                    (row["id"],),
                )

            conn.execute(
                """
                INSERT INTO documents (
                    id,
                    filename,
                    sha256,
                    page_count,
                    chunk_count,
                    embedding_model,
                    byte_size,
                    uploaded_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    document_id,
                    filename,
                    sha256,
                    page_count,
                    len(chunks),
                    embedding_model,
                    byte_size,
                    uploaded_at,
                ),
            )

            conn.executemany(
                """
                INSERT INTO chunks (
                    document_id,
                    page_number,
                    ordinal,
                    text,
                    embedding
                )
                VALUES (?, ?, ?, ?, ?)
                """,
                [
                    (
                        document_id,
                        int(chunk["page_number"]),
                        ordinal,
                        chunk["text"].strip(),
                        embeddings[ordinal].tobytes(),
                    )
                    for ordinal, chunk in enumerate(chunks)
                ],
            )


def list_documents() -> list[dict]:
    """Return indexed documents, newest first."""

    with connection() as conn:
        rows = conn.execute(
            """
            SELECT *
            FROM documents
            ORDER BY uploaded_at DESC, filename COLLATE NOCASE
            """
        ).fetchall()

    return [dict(row) for row in rows]


def delete_document(document_id: str) -> None:
    """Delete a document and cascade-delete its chunks."""

    with connection() as conn:
        with conn:
            conn.execute(
                "DELETE FROM documents WHERE id = ?",
                (document_id,),
            )


def get_all_chunks() -> list[dict]:
    """Return all indexed chunks and their source filenames."""

    with connection() as conn:
        rows = conn.execute(
            """
            SELECT
                c.id,
                c.document_id,
                c.page_number,
                c.ordinal,
                c.text,
                c.embedding,
                d.filename
            FROM chunks AS c
            JOIN documents AS d ON d.id = c.document_id
            ORDER BY d.filename COLLATE NOCASE, c.ordinal
            """
        ).fetchall()

    return [dict(row) for row in rows]
