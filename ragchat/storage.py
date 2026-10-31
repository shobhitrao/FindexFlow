
from __future__ import annotations

import json
import sqlite3
import uuid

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
    """Create document, chunk, conversation and message tables."""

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


            CREATE TABLE IF NOT EXISTS conversations (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL DEFAULT 'New conversation',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS messages (
                id TEXT PRIMARY KEY,
                conversation_id TEXT NOT NULL
                    REFERENCES conversations(id) ON DELETE CASCADE,
                role TEXT NOT NULL
                    CHECK(role IN ('user', 'assistant')),
                content TEXT NOT NULL,
                sources TEXT NOT NULL DEFAULT '[]',
                created_at TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_messages_conversation
                ON messages(conversation_id, created_at);

            CREATE INDEX IF NOT EXISTS idx_conversations_updated
                ON conversations(updated_at DESC);
            """
        )


# ============================================================
# DOCUMENT MANAGEMENT
# ============================================================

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
        if (
            not isinstance(chunk.get("text"), str)
            or not chunk["text"].strip()
        ):
            raise ValueError(
                "Every chunk must contain non-empty text."
            )

        page_number = int(chunk["page_number"])

        if not 1 <= page_number <= page_count:
            raise ValueError(
                f"Invalid chunk page number: {page_number}."
            )

    uploaded_at = datetime.now(timezone.utc).isoformat(
        timespec="seconds"
    )

    with connection() as conn:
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


# ============================================================
# CONVERSATION MANAGEMENT
# ============================================================

def create_conversation(
    title: str = "New conversation",
) -> dict:
    """Create a new conversation."""

    conversation_id = str(uuid.uuid4())
    now = datetime.now(timezone.utc).isoformat(
        timespec="seconds"
    )

    with connection() as conn:
        conn.execute(
            """
            INSERT INTO conversations (
                id,
                title,
                created_at,
                updated_at
            )
            VALUES (?, ?, ?, ?)
            """,
            (conversation_id, title, now, now),
        )

        row = conn.execute(
            "SELECT * FROM conversations WHERE id = ?",
            (conversation_id,),
        ).fetchone()

    return dict(row)


def list_conversations() -> list[dict]:
    """Return conversations, newest activity first."""

    with connection() as conn:
        rows = conn.execute(
            """
            SELECT
                c.*,
                COUNT(m.id) AS message_count
            FROM conversations AS c
            LEFT JOIN messages AS m
                ON m.conversation_id = c.id
            GROUP BY c.id
            ORDER BY c.updated_at DESC
            """
        ).fetchall()

    return [dict(row) for row in rows]


def get_conversation(
    conversation_id: str,
) -> dict | None:
    """Get a conversation with all its messages."""

    with connection() as conn:
        conversation = conn.execute(
            """
            SELECT *
            FROM conversations
            WHERE id = ?
            """,
            (conversation_id,),
        ).fetchone()

        if not conversation:
            return None

        messages = conn.execute(
            """
            SELECT *
            FROM messages
            WHERE conversation_id = ?
            ORDER BY created_at ASC, rowid ASC
            """,
            (conversation_id,),
        ).fetchall()

    result = dict(conversation)
    result["messages"] = []

    for message in messages:
        item = dict(message)
        item["sources"] = json.loads(item["sources"])
        result["messages"].append(item)

    return result


def add_message(
    conversation_id: str,
    role: str,
    content: str,
    sources: list[dict] | None = None,
) -> dict:
    """Save a message and update conversation activity."""

    if role not in ("user", "assistant"):
        raise ValueError(
            "Role must be 'user' or 'assistant'."
        )

    if not content.strip():
        raise ValueError(
            "Message content cannot be empty."
        )

    message_id = str(uuid.uuid4())
    now = datetime.now(timezone.utc).isoformat(
        timespec="seconds"
    )

    sources_json = json.dumps(
        sources or [],
        ensure_ascii=False,
    )

    with connection() as conn:
        with conn:
            conversation = conn.execute(
                """
                SELECT title
                FROM conversations
                WHERE id = ?
                """,
                (conversation_id,),
            ).fetchone()

            if not conversation:
                raise ValueError("Conversation not found.")

            conn.execute(
                """
                INSERT INTO messages (
                    id,
                    conversation_id,
                    role,
                    content,
                    sources,
                    created_at
                )
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (
                    message_id,
                    conversation_id,
                    role,
                    content.strip(),
                    sources_json,
                    now,
                ),
            )

            if (
                role == "user"
                and conversation["title"] == "New conversation"
            ):
                title = " ".join(content.split())[:60]

                conn.execute(
                    """
                    UPDATE conversations
                    SET title = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (title, now, conversation_id),
                )
            else:
                conn.execute(
                    """
                    UPDATE conversations
                    SET updated_at = ?
                    WHERE id = ?
                    """,
                    (now, conversation_id),
                )

            row = conn.execute(
                """
                SELECT *
                FROM messages
                WHERE id = ?
                """,
                (message_id,),
            ).fetchone()

    result = dict(row)
    result["sources"] = json.loads(result["sources"])

    return result


def rename_conversation(
    conversation_id: str,
    title: str,
) -> dict | None:
    """Rename an existing conversation."""

    title = " ".join(title.split())

    if not title:
        raise ValueError(
            "Conversation title cannot be empty."
        )

    title = title[:100]

    now = datetime.now(timezone.utc).isoformat(
        timespec="seconds"
    )

    with connection() as conn:
        with conn:
            cursor = conn.execute(
                """
                UPDATE conversations
                SET title = ?, updated_at = ?
                WHERE id = ?
                """,
                (title, now, conversation_id),
            )

            if cursor.rowcount == 0:
                return None

            row = conn.execute(
                """
                SELECT *
                FROM conversations
                WHERE id = ?
                """,
                (conversation_id,),
            ).fetchone()

    return dict(row)


def delete_conversation(
    conversation_id: str,
) -> bool:
    """Delete a conversation and its messages."""

    with connection() as conn:
        with conn:
            cursor = conn.execute(
                """
                DELETE FROM conversations
                WHERE id = ?
                """,
                (conversation_id,),
            )

    return cursor.rowcount > 0
