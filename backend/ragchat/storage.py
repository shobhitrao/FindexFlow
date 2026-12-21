"""
FindexFlow - AI Knowledge Workspace
backend/ragchat/storage.py

Database layer for FindexFlow supporting Neon PostgreSQL and SQLite fallback.
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import re
import secrets
import sqlite3
import threading
import uuid

from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from typing import Sequence

import numpy as np
from pwdlib import PasswordHash

from .config import DATA_DIR, DATABASE_PATH, DATABASE_URL

logger = logging.getLogger("findexflow.storage")
password_hash = PasswordHash.recommended()

import time

_DOCS_CACHE: dict[str, tuple[float, list[dict]]] = {}
_CHUNKS_CACHE: dict[tuple[str, str | None], tuple[float, list[dict]]] = {}
_SESSION_CACHE: dict[str, tuple[float, str, dict]] = {}
_SESSION_CACHE_LOCK = threading.Lock()
CACHE_TTL_SECONDS = 300.0
SESSION_CACHE_TTL_SECONDS = 30.0


def is_ephemeral_cloud_runtime() -> bool:
    """Return True when running in a hosted ephemeral container without Postgres."""
    is_hosted_container = any(
        bool(os.getenv(var, "").strip())
        for var in ("RENDER", "RENDER_SERVICE_ID", "RENDER_INSTANCE_ID", "DYNO")
    )
    return is_hosted_container and not bool(DATABASE_URL)


def get_storage_status() -> dict[str, object]:
    """Return non-sensitive database backend and persistence status."""
    backend = "postgresql" if DATABASE_URL else "sqlite"
    ephemeral = is_ephemeral_cloud_runtime()
    status: dict[str, object] = {
        "database_backend": backend,
        "persistent_database": not ephemeral,
    }
    if ephemeral:
        status["database_warning"] = (
            "DATABASE_URL is not configured in this hosted runtime; "
            "accounts and documents use ephemeral SQLite and reset on redeploy or restart."
        )
    return status


def invalidate_user_cache(user_id: str | None = None) -> None:
    """Invalidate in-memory document, chunk, and session cache for a user or all users."""
    if user_id:
        _DOCS_CACHE.pop(user_id, None)
        to_del = [k for k in _CHUNKS_CACHE if k[0] == user_id]
        for k in to_del:
            _CHUNKS_CACHE.pop(k, None)
        with _SESSION_CACHE_LOCK:
            sess_del = [th for th, (_, _, u) in _SESSION_CACHE.items() if u.get("id") == user_id]
            for th in sess_del:
                _SESSION_CACHE.pop(th, None)
    else:
        _DOCS_CACHE.clear()
        _CHUNKS_CACHE.clear()
        with _SESSION_CACHE_LOCK:
            _SESSION_CACHE.clear()


def _invalidate_session_cache_for_user(user_id: str, keep_hash: str | None = None) -> None:
    with _SESSION_CACHE_LOCK:
        to_del = [
            th
            for th, (_, _, u) in _SESSION_CACHE.items()
            if u.get("id") == user_id and (keep_hash is None or th != keep_hash)
        ]
        for th in to_del:
            _SESSION_CACHE.pop(th, None)


_EMAIL_PATTERN = re.compile(r"^[^@\s\x00-\x1f]+@[^@\s\x00-\x1f]+\.[^@\s\x00-\x1f]+$")


def _is_valid_email(email: str) -> bool:
    return bool(email and len(email) <= 254 and _EMAIL_PATTERN.match(email))


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _now_precise() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="microseconds")


def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


class PgCursorAdapter:
    """Wrap psycopg2 RealDictCursor so it behaves identically to sqlite3 cursor."""

    def __init__(self, cursor):
        self._cursor = cursor

    def fetchone(self) -> dict | None:
        row = self._cursor.fetchone()
        return dict(row) if row is not None else None

    def fetchall(self) -> list[dict]:
        rows = self._cursor.fetchall()
        return [dict(r) for r in rows]

    @property
    def rowcount(self) -> int:
        return self._cursor.rowcount

    def __iter__(self):
        return iter(self.fetchall())


def _convert_sql_for_pg(sql: str) -> str:
    """Convert SQLite parameter markers and non-standard syntax to PostgreSQL."""
    pg_sql = sql
    pg_sql = re.sub(r'\bCOLLATE\s+NOCASE\b', '', pg_sql, flags=re.IGNORECASE)
    pg_sql = re.sub(r'\browid\b', 'id', pg_sql, flags=re.IGNORECASE)
    pg_sql = pg_sql.replace('?', '%s')
    return pg_sql


class PgConnectionAdapter:
    """Wrap psycopg2 connection to expose sqlite3-compatible .execute() interface."""

    def __init__(self, raw_conn):
        import psycopg2.extras
        self._conn = raw_conn
        self._cursor = raw_conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)

    def execute(self, sql: str, params: tuple | list = ()):
        import psycopg2
        pg_sql = _convert_sql_for_pg(sql)
        formatted_params = []
        for p in params:
            if isinstance(p, (bytes, bytearray, memoryview)):
                formatted_params.append(psycopg2.Binary(bytes(p)))
            else:
                formatted_params.append(p)
        self._cursor.execute(pg_sql, formatted_params)
        return PgCursorAdapter(self._cursor)

    def executemany(self, sql: str, params_list: Sequence[tuple | list]):
        if not params_list:
            return PgCursorAdapter(self._cursor)

        import psycopg2
        import psycopg2.extras

        formatted_list = []
        for params in params_list:
            row_params = []
            for p in params:
                if isinstance(p, (bytes, bytearray, memoryview)):
                    row_params.append(psycopg2.Binary(bytes(p)))
                else:
                    row_params.append(p)
            formatted_list.append(tuple(row_params))

        batch_match = re.match(
            r"^(\s*INSERT\s+INTO\s+.+?\bVALUES)\s*\(([^()]+)\)\s*;?\s*$",
            sql,
            flags=re.IGNORECASE | re.DOTALL,
        )
        if batch_match:
            placeholders = [p.strip() for p in batch_match.group(2).split(",")]
            if (
                placeholders
                and all(p == "?" for p in placeholders)
                and len(formatted_list[0]) == len(placeholders)
            ):
                batch_sql = _convert_sql_for_pg(f"{batch_match.group(1)} %s")
                psycopg2.extras.execute_values(
                    self._cursor,
                    batch_sql,
                    formatted_list,
                    page_size=500,
                )
                return PgCursorAdapter(self._cursor)

        pg_sql = _convert_sql_for_pg(sql)
        self._cursor.executemany(pg_sql, formatted_list)
        return PgCursorAdapter(self._cursor)

    def commit(self):
        self._conn.commit()

    def rollback(self):
        self._conn.rollback()

    def close(self, close_conn: bool = True):
        try:
            self._cursor.close()
        except Exception:
            pass
        if close_conn:
            self._conn.close()

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc_val, exc_tb):
        if exc_type is not None:
            self.rollback()
        else:
            self.commit()


_PG_POOL_LOCK = threading.Lock()
_PG_POOL = None
_PG_POOL_DSN = ""


def _get_pg_pool():
    """Return a thread-safe psycopg2 connection pool for the active DATABASE_URL."""
    global _PG_POOL, _PG_POOL_DSN
    import psycopg2.pool

    with _PG_POOL_LOCK:
        if _PG_POOL is not None and _PG_POOL_DSN == DATABASE_URL:
            return _PG_POOL

        if _PG_POOL is not None:
            try:
                _PG_POOL.closeall()
            except Exception:
                pass
            _PG_POOL = None

        _PG_POOL = psycopg2.pool.ThreadedConnectionPool(
            minconn=1,
            maxconn=10,
            dsn=DATABASE_URL,
            keepalives=1,
            keepalives_idle=30,
            keepalives_interval=10,
            keepalives_count=5,
        )
        _PG_POOL_DSN = DATABASE_URL
        return _PG_POOL


def _reset_pg_pool() -> None:
    """Close and discard the PostgreSQL connection pool (used on fatal pool errors)."""
    global _PG_POOL, _PG_POOL_DSN
    with _PG_POOL_LOCK:
        if _PG_POOL is not None:
            try:
                _PG_POOL.closeall()
            except Exception:
                pass
            _PG_POOL = None
            _PG_POOL_DSN = ""


@contextmanager
def connection():
    """Open a database connection (Neon Postgres if DATABASE_URL is set, else SQLite)."""
    if DATABASE_URL:
        import psycopg2
        pool = _get_pg_pool()
        raw_conn = pool.getconn()
        # Verify pooled connection is alive (Neon idle suspend can close sockets).
        if getattr(raw_conn, "closed", 0):
            pool.putconn(raw_conn, close=True)
            raw_conn = pool.getconn()
        else:
            try:
                with raw_conn.cursor() as probe_cur:
                    probe_cur.execute("SELECT 1")
                raw_conn.rollback()
            except (psycopg2.OperationalError, psycopg2.InterfaceError):
                try:
                    pool.putconn(raw_conn, close=True)
                except Exception:
                    pass
                _reset_pg_pool()
                pool = _get_pg_pool()
                raw_conn = pool.getconn()

        adapter = PgConnectionAdapter(raw_conn)
        broken = False
        try:
            yield adapter
            adapter.commit()
        except (psycopg2.OperationalError, psycopg2.InterfaceError):
            broken = True
            try:
                adapter.rollback()
            except Exception:
                pass
            raise
        except Exception:
            try:
                adapter.rollback()
            except Exception:
                broken = True
            raise
        finally:
            adapter.close(close_conn=False)
            try:
                pool.putconn(raw_conn, close=broken or bool(getattr(raw_conn, "closed", 0)))
            except Exception:
                try:
                    raw_conn.close()
                except Exception:
                    pass
    else:
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(str(DATABASE_PATH), timeout=30)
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


def _columns(conn: sqlite3.Connection, table: str) -> set[str]:
    return {
        row["name"]
        for row in conn.execute(f"PRAGMA table_info({table})")
    }


def _has_unique_index(
    conn: sqlite3.Connection,
    table: str,
    expected_columns: list[str],
) -> bool:
    """Check whether a table has a unique index on exact columns."""
    indexes = conn.execute(
        f"PRAGMA index_list({table})"
    ).fetchall()

    for index in indexes:
        if not index["unique"]:
            continue

        index_name = index["name"].replace('"', '""')
        rows = conn.execute(
            f'PRAGMA index_info("{index_name}")'
        ).fetchall()

        columns = [row["name"] for row in rows]

        if columns == expected_columns:
            return True

    return False


def _migrate_documents_table() -> None:
    """
    Remove the old global UNIQUE(sha256) constraint.

    New uniqueness rule:
        UNIQUE(user_id, sha256)

    Existing document IDs and chunks are preserved.
    """
    DATA_DIR.mkdir(parents=True, exist_ok=True)

    conn = sqlite3.connect(str(DATABASE_PATH), timeout=30)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA busy_timeout = 30000")

    try:
        # Foreign keys must be disabled before beginning the transaction.
        conn.execute("PRAGMA foreign_keys = OFF")

        conn.execute("BEGIN IMMEDIATE")

        columns = {
            row["name"]
            for row in conn.execute("PRAGMA table_info(documents)")
        }

        if "user_id" not in columns:
            conn.execute(
                "ALTER TABLE documents ADD COLUMN user_id TEXT REFERENCES users(id)"
            )
        if "storage_key" not in columns:
            conn.execute(
                "ALTER TABLE documents ADD COLUMN storage_key TEXT"
            )

        has_global_unique = _has_unique_index(
            conn,
            "documents",
            ["sha256"],
        )

        has_composite_unique = _has_unique_index(
            conn,
            "documents",
            ["user_id", "sha256"],
        )

        if has_global_unique or not has_composite_unique:
            conn.execute("DROP TABLE IF EXISTS documents_new")

            conn.execute(
                """
                CREATE TABLE documents_new (
                    id TEXT PRIMARY KEY,
                    filename TEXT NOT NULL,
                    sha256 TEXT NOT NULL,
                    page_count INTEGER NOT NULL,
                    chunk_count INTEGER NOT NULL,
                    embedding_model TEXT NOT NULL,
                    byte_size INTEGER NOT NULL,
                    uploaded_at TEXT NOT NULL,
                    user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
                    storage_key TEXT,
                    UNIQUE(user_id, sha256)
                )
                """
            )

            conn.execute(
                """
                INSERT INTO documents_new (
                    id,
                    filename,
                    sha256,
                    page_count,
                    chunk_count,
                    embedding_model,
                    byte_size,
                    uploaded_at,
                    user_id,
                    storage_key
                )
                SELECT
                    id,
                    filename,
                    sha256,
                    page_count,
                    chunk_count,
                    embedding_model,
                    byte_size,
                    uploaded_at,
                    user_id,
                    storage_key
                FROM documents
                """
            )

            conn.execute("DROP TABLE documents")
            conn.execute(
                "ALTER TABLE documents_new RENAME TO documents"
            )

        conn.execute(
            """
            CREATE INDEX IF NOT EXISTS idx_documents_user
            ON documents(user_id, uploaded_at DESC)
            """
        )

        # Validate foreign keys before committing the migration.
        violations = conn.execute(
            "PRAGMA foreign_key_check"
        ).fetchall()

        if violations:
            raise RuntimeError(
                f"Database migration produced foreign-key violations: {violations}"
            )

        conn.commit()

    except Exception:
        conn.rollback()
        raise

    finally:
        conn.close()


def initialize_database() -> None:
    """
    Initialize authentication and application tables.

    If DATABASE_URL is configured (Neon PostgreSQL), provisions the schema
    in PostgreSQL. Otherwise, sets up local SQLite tables and migrations.
    """
    if DATABASE_URL:
        import psycopg2
        logger.info("Initializing Neon PostgreSQL database schema...")
        raw_conn = psycopg2.connect(DATABASE_URL)
        try:
            cur = raw_conn.cursor()
            cur.execute("""
                CREATE TABLE IF NOT EXISTS users (
                    id TEXT PRIMARY KEY,
                    email TEXT NOT NULL UNIQUE,
                    password_hash TEXT NOT NULL,
                    display_name TEXT NOT NULL,
                    role TEXT NOT NULL DEFAULT 'user',
                    created_at TEXT NOT NULL
                );
                ALTER TABLE users ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'user';

                CREATE TABLE IF NOT EXISTS sessions (
                    id TEXT PRIMARY KEY,
                    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                    token_hash TEXT NOT NULL UNIQUE,
                    expires_at TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

                CREATE TABLE IF NOT EXISTS documents (
                    id TEXT PRIMARY KEY,
                    filename TEXT NOT NULL,
                    sha256 TEXT NOT NULL,
                    page_count INTEGER NOT NULL,
                    chunk_count INTEGER NOT NULL,
                    embedding_model TEXT NOT NULL,
                    byte_size INTEGER NOT NULL,
                    uploaded_at TEXT NOT NULL,
                    user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
                    storage_key TEXT,
                    UNIQUE(user_id, sha256)
                );
                ALTER TABLE documents ADD COLUMN IF NOT EXISTS storage_key TEXT;
                CREATE INDEX IF NOT EXISTS idx_documents_user ON documents(user_id, uploaded_at DESC);

                CREATE TABLE IF NOT EXISTS chunks (
                    id SERIAL PRIMARY KEY,
                    document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
                    page_number INTEGER NOT NULL,
                    ordinal INTEGER NOT NULL,
                    text TEXT NOT NULL,
                    embedding BYTEA NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_chunks_document ON chunks(document_id, ordinal);

                CREATE TABLE IF NOT EXISTS conversations (
                    id TEXT PRIMARY KEY,
                    title TEXT NOT NULL DEFAULT 'New conversation',
                    user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_conversations_user ON conversations(user_id, updated_at DESC);

                CREATE TABLE IF NOT EXISTS messages (
                    id TEXT PRIMARY KEY,
                    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
                    role TEXT NOT NULL CHECK(role IN ('user', 'assistant')),
                    content TEXT NOT NULL,
                    sources TEXT NOT NULL DEFAULT '[]',
                    created_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id, created_at ASC);
            """)
            raw_conn.commit()
            cur.close()
            logger.info("Neon PostgreSQL schema is active and verified.")
        finally:
            raw_conn.close()
        return

    if is_ephemeral_cloud_runtime():
        logger.critical(
            "DATABASE_URL is NOT configured in hosted runtime! "
            "Falling back to ephemeral local SQLite at %s; users, passwords, sessions, and documents will reset on redeploy or restart.",
            DATABASE_PATH,
        )

    with connection() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS users (
                id TEXT PRIMARY KEY,
                email TEXT NOT NULL COLLATE NOCASE UNIQUE,
                password_hash TEXT NOT NULL,
                display_name TEXT NOT NULL,
                role TEXT NOT NULL DEFAULT 'user',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS sessions (
                id TEXT PRIMARY KEY,
                user_id TEXT NOT NULL
                    REFERENCES users(id) ON DELETE CASCADE,
                token_hash TEXT NOT NULL UNIQUE,
                expires_at TEXT NOT NULL,
                created_at TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_sessions_user
                ON sessions(user_id);

            CREATE TABLE IF NOT EXISTS documents (
                id TEXT PRIMARY KEY,
                filename TEXT NOT NULL,
                sha256 TEXT NOT NULL,
                page_count INTEGER NOT NULL,
                chunk_count INTEGER NOT NULL,
                embedding_model TEXT NOT NULL,
                byte_size INTEGER NOT NULL,
                uploaded_at TEXT NOT NULL,
                user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
                storage_key TEXT,
                UNIQUE(user_id, sha256)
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
                updated_at TEXT NOT NULL,
                user_id TEXT REFERENCES users(id) ON DELETE CASCADE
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

        # Add ownership and storage columns to databases created earlier.
        user_columns = _columns(conn, "users")
        if "role" not in user_columns:
            conn.execute(
                """
                ALTER TABLE users
                ADD COLUMN role TEXT NOT NULL DEFAULT 'user'
                """
            )

        document_columns = _columns(conn, "documents")
        if "user_id" not in document_columns:
            conn.execute(
                """
                ALTER TABLE documents
                ADD COLUMN user_id TEXT REFERENCES users(id)
                """
            )
        if "storage_key" not in document_columns:
            conn.execute(
                """
                ALTER TABLE documents
                ADD COLUMN storage_key TEXT
                """
            )

        conversation_columns = _columns(conn, "conversations")
        if "user_id" not in conversation_columns:
            conn.execute(
                """
                ALTER TABLE conversations
                ADD COLUMN user_id TEXT REFERENCES users(id)
                """
            )

        conn.execute(
            """
            CREATE INDEX IF NOT EXISTS idx_conversations_user
            ON conversations(user_id, updated_at DESC)
            """
        )

    # Run separately because SQLite requires foreign_keys OFF
    # before starting the table-rebuild transaction.
    _migrate_documents_table()


# ============================================================
# AUTHENTICATION
# ============================================================

def create_user(
    email: str,
    password: str,
    display_name: str,
    role: str = "user",
) -> dict:
    """Register a user and assign legacy data to the first account."""
    email = email.strip().lower()
    display_name = " ".join(display_name.split())
    clean_role = (role or "user").strip().lower()
    if clean_role not in ("user", "demo"):
        raise ValueError("Invalid user role.")

    if not _is_valid_email(email):
        raise ValueError("A valid email address is required.")

    if len(password) < 8:
        raise ValueError("Password must contain at least 8 characters.")

    if len(password) > 128:
        raise ValueError("Password is too long.")

    if not display_name:
        raise ValueError("Display name cannot be empty.")

    user_id = str(uuid.uuid4())
    hashed_password = password_hash.hash(password)
    now = _now()

    with connection() as conn:
        existing = conn.execute(
            "SELECT id FROM users WHERE email = ?",
            (email,),
        ).fetchone()

        if existing:
            raise ValueError("An account with this email already exists.")

        user_count = conn.execute(
            "SELECT COUNT(*) AS total FROM users WHERE role = 'user'"
        ).fetchone()["total"]

        conn.execute(
            """
            INSERT INTO users (
                id, email, password_hash, display_name, role, created_at
            )
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (user_id, email, hashed_password, display_name, clean_role, now),
        )

        # Only the first real account receives old single-user records.
        if clean_role == "user" and user_count == 0:
            conn.execute(
                "UPDATE documents SET user_id = ? WHERE user_id IS NULL",
                (user_id,),
            )
            conn.execute(
                """
                UPDATE conversations
                SET user_id = ?
                WHERE user_id IS NULL
                """,
                (user_id,),
            )

        row = conn.execute(
            """
            SELECT id, email, display_name, role, created_at
            FROM users
            WHERE id = ?
            """,
            (user_id,),
        ).fetchone()

    return dict(row)


def create_demo_user(display_name: str = "Demo Visitor") -> dict:
    """Create an isolated, ephemeral demo user with a non-loginable random secret."""
    clean_name = " ".join((display_name or "Demo Visitor").split())[:60] or "Demo Visitor"
    demo_id = uuid.uuid4().hex[:12]
    email = f"demo-{demo_id}@demo.findexflow.local"
    random_secret = secrets.token_urlsafe(32)
    return create_user(
        email=email,
        password=random_secret,
        display_name=clean_name,
        role="demo",
    )


def cleanup_expired_demo_users(max_age_hours: int = 24) -> int:
    """Remove expired demo users and their isolated sandbox data."""
    now = _now()
    cutoff = (datetime.now(timezone.utc) - timedelta(hours=max(1, max_age_hours))).isoformat(
        timespec="seconds"
    )
    with connection() as conn:
        conn.execute(
            "DELETE FROM sessions WHERE expires_at <= ?",
            (now,),
        )
        stale_rows = conn.execute(
            """
            SELECT u.id
            FROM users AS u
            WHERE u.role = 'demo'
              AND (
                u.created_at <= ?
                OR NOT EXISTS (
                    SELECT 1 FROM sessions AS s
                    WHERE s.user_id = u.id AND s.expires_at > ?
                )
              )
            """,
            (cutoff, now),
        ).fetchall()
        stale_ids = [r["id"] for r in stale_rows]
        if not stale_ids:
            return 0
        for uid in stale_ids:
            _invalidate_session_cache_for_user(uid)
            conn.execute("DELETE FROM users WHERE id = ? AND role = 'demo'", (uid,))
        return len(stale_ids)


def authenticate_user(email: str, password: str) -> dict | None:
    """Verify credentials without exposing password hashes."""
    email = email.strip().lower()

    with connection() as conn:
        row = conn.execute(
            "SELECT * FROM users WHERE email = ?",
            (email,),
        ).fetchone()

    if not row:
        return None

    if (row["role"] or "user") == "demo":
        return None

    try:
        valid = password_hash.verify(password, row["password_hash"])
    except Exception:
        return None

    if not valid:
        return None

    return {
        "id": row["id"],
        "email": row["email"],
        "display_name": row["display_name"],
        "role": row["role"] or "user",
        "created_at": row["created_at"],
    }


def create_session(
    user_id: str,
    hours: int = 24,
    days: int | None = None,
) -> tuple[str, dict]:
    """Create a random session token; store only its hash (default: 24 hours)."""
    if days is not None:
        if not 1 <= days <= 30:
            raise ValueError("Session duration must be between 1 and 30 days.")
        duration = timedelta(days=days)
    else:
        if not 1 <= hours <= 720:
            raise ValueError("Session duration must be between 1 and 720 hours.")
        duration = timedelta(hours=hours)

    token = secrets.token_urlsafe(48)
    session_id = str(uuid.uuid4())

    now = datetime.now(timezone.utc)
    expires_at = (now + duration).isoformat(
        timespec="seconds"
    )

    with connection() as conn:
        user = conn.execute(
            "SELECT id FROM users WHERE id = ?",
            (user_id,),
        ).fetchone()

        if not user:
            raise ValueError("User not found.")

        conn.execute(
            """
            INSERT INTO sessions (
                id, user_id, token_hash, expires_at, created_at
            )
            VALUES (?, ?, ?, ?, ?)
            """,
            (
                session_id,
                user_id,
                _hash_token(token),
                expires_at,
                now.isoformat(timespec="seconds"),
            ),
        )

    return token, {
        "id": session_id,
        "user_id": user_id,
        "expires_at": expires_at,
    }


def get_user_by_session(token: str) -> dict | None:
    """Resolve an active session to its user (with short TTL cache invalidated on revocation)."""
    if not token:
        return None

    token_hash = _hash_token(token)
    now = _now()
    mono_now = time.monotonic()

    with _SESSION_CACHE_LOCK:
        cached = _SESSION_CACHE.get(token_hash)
        if cached:
            cached_at, expires_at, cached_user = cached
            if (mono_now - cached_at) < SESSION_CACHE_TTL_SECONDS and expires_at > now:
                return dict(cached_user)
            _SESSION_CACHE.pop(token_hash, None)

    with connection() as conn:
        row = conn.execute(
            """
            SELECT
                u.id,
                u.email,
                u.display_name,
                u.role,
                u.created_at,
                s.expires_at AS session_expires_at
            FROM sessions AS s
            JOIN users AS u ON u.id = s.user_id
            WHERE s.token_hash = ?
              AND s.expires_at > ?
            """,
            (token_hash, now),
        ).fetchone()

        if not row:
            conn.execute(
                "DELETE FROM sessions WHERE expires_at <= ?",
                (now,),
            )
            return None

    expires_at = str(row["session_expires_at"])
    user_data = {
        "id": row["id"],
        "email": row["email"],
        "display_name": row["display_name"],
        "role": row["role"] or "user",
        "created_at": row["created_at"],
    }
    with _SESSION_CACHE_LOCK:
        if len(_SESSION_CACHE) > 2048:
            _SESSION_CACHE.clear()
        _SESSION_CACHE[token_hash] = (mono_now, expires_at, dict(user_data))

    return dict(user_data)


def delete_session(token: str) -> None:
    """Revoke one session."""
    if not token:
        return

    token_hash = _hash_token(token)
    with _SESSION_CACHE_LOCK:
        _SESSION_CACHE.pop(token_hash, None)

    with connection() as conn:
        conn.execute(
            "DELETE FROM sessions WHERE token_hash = ?",
            (token_hash,),
        )


def delete_user_sessions(user_id: str) -> None:
    """Revoke every session belonging to a user."""
    _invalidate_session_cache_for_user(user_id)
    with connection() as conn:
        conn.execute(
            "DELETE FROM sessions WHERE user_id = ?",
            (user_id,),
        )


def update_user_password(
    user_id: str,
    current_password: str,
    new_password: str,
    keep_token: str | None = None,
) -> None:
    """Verify current password, update hash, and revoke other active sessions."""
    if not user_id:
        raise ValueError("User ID required.")

    if not current_password:
        raise ValueError("Current password required.")

    if len(new_password) < 8:
        raise ValueError("New password must be at least 8 characters long.")

    if len(new_password) > 128:
        raise ValueError("Password exceeds maximum allowed length.")

    keep_hash = _hash_token(keep_token) if keep_token else None

    with connection() as conn:
        row = conn.execute(
            "SELECT password_hash FROM users WHERE id = ?",
            (user_id,),
        ).fetchone()

        if not row:
            raise ValueError("User account not found.")

        try:
            valid = password_hash.verify(current_password, row["password_hash"])
        except Exception:
            valid = False

        if not valid:
            raise ValueError("Current password is incorrect.")

        if current_password == new_password:
            raise ValueError("New password must be different from current password.")

        new_hash = password_hash.hash(new_password)
        conn.execute(
            "UPDATE users SET password_hash = ? WHERE id = ?",
            (new_hash, user_id),
        )
        if keep_hash:
            conn.execute(
                "DELETE FROM sessions WHERE user_id = ? AND token_hash != ?",
                (user_id, keep_hash),
            )
            _invalidate_session_cache_for_user(user_id, keep_hash=keep_hash)
        else:
            conn.execute(
                "DELETE FROM sessions WHERE user_id = ?",
                (user_id,),
            )
            _invalidate_session_cache_for_user(user_id)


def reset_user_password(
    email: str,
    new_password: str,
) -> None:
    """Reset user password using registered email address."""
    clean_email = (email or "").strip().lower()
    if not _is_valid_email(clean_email):
        raise ValueError("Valid email address required.")

    if len(new_password) < 8:
        raise ValueError("New password must be at least 8 characters long.")

    if len(new_password) > 128:
        raise ValueError("Password exceeds maximum allowed length.")

    with connection() as conn:
        row = conn.execute(
            "SELECT id, role FROM users WHERE email = ?",
            (clean_email,),
        ).fetchone()

        if not row:
            raise ValueError("No account found registered with this email address.")

        if (row["role"] or "user") == "demo":
            raise ValueError("Demo accounts cannot reset passwords.")

        user_id = row["id"]
        new_hash = password_hash.hash(new_password)
        conn.execute(
            "UPDATE users SET password_hash = ? WHERE id = ?",
            (new_hash, user_id),
        )
        conn.execute(
            "DELETE FROM sessions WHERE user_id = ?",
            (user_id,),
        )
        _invalidate_session_cache_for_user(user_id)


def update_user_profile(
    user_id: str,
    display_name: str,
) -> dict:
    """Update user display name."""
    if not user_id:
        raise ValueError("User ID required.")

    clean_name = " ".join(display_name.strip().split())
    if not clean_name:
        raise ValueError("Display name cannot be empty.")

    if len(clean_name) > 60:
        raise ValueError("Display name must not exceed 60 characters.")

    with connection() as conn:
        conn.execute(
            "UPDATE users SET display_name = ? WHERE id = ?",
            (clean_name, user_id),
        )
        row = conn.execute(
            "SELECT id, email, display_name, role, created_at FROM users WHERE id = ?",
            (user_id,),
        ).fetchone()

        if not row:
            raise ValueError("User account not found.")

        _invalidate_session_cache_for_user(user_id)
        return dict(row)


def clear_all_conversations(user_id: str) -> int:
    """Delete all conversations and their associated messages for a user."""
    if not user_id:
        return 0
    with connection() as conn:
        cursor = conn.execute(
            "DELETE FROM conversations WHERE user_id = ?",
            (user_id,),
        )
        return cursor.rowcount


def clear_all_documents(user_id: str) -> int:
    """Delete all documents, their chunks, and any S3 object backups for a user."""
    if not user_id:
        return 0
    invalidate_user_cache(user_id)
    storage_keys: list[str] = []
    with connection() as conn:
        doc_cols = _columns(conn, "documents") if not DATABASE_URL else {"storage_key"}
        if "storage_key" in doc_cols:
            rows = conn.execute(
                "SELECT storage_key FROM documents WHERE user_id = ? AND storage_key IS NOT NULL",
                (user_id,),
            ).fetchall()
            storage_keys = [row["storage_key"] for row in rows if row.get("storage_key")]
        cursor = conn.execute(
            "DELETE FROM documents WHERE user_id = ?",
            (user_id,),
        )
        deleted_count = cursor.rowcount

    if storage_keys:
        try:
            from .object_storage import delete_file_from_storage
            for key in storage_keys:
                delete_file_from_storage(key)
        except Exception as exc:
            logger.warning("Could not delete one or more objects from storage: %s", exc)

    return deleted_count


# ============================================================
# DOCUMENT MANAGEMENT
# ============================================================

def get_document_by_hash(
    sha256: str,
    user_id: str | None = None,
) -> dict | None:
    if not user_id:
        return None

    with connection() as conn:
        row = conn.execute(
            """
            SELECT *
            FROM documents
            WHERE sha256 = ? AND user_id = ?
            """,
            (sha256, user_id),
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
    user_id: str | None = None,
    storage_key: str | None = None,
) -> dict:
    if not user_id:
        raise ValueError("user_id is required to save a document.")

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
        raise ValueError("Chunk count and embedding count do not match.")
    if not chunks:
        raise ValueError("Cannot save a document without chunks.")
    if not np.all(np.isfinite(embeddings)):
        raise ValueError("Embeddings contain invalid numeric values.")

    for chunk in chunks:
        if (
            not isinstance(chunk.get("text"), str)
            or not chunk["text"].strip()
        ):
            raise ValueError("Every chunk must contain non-empty text.")

        page_number = int(chunk["page_number"])
        if not 1 <= page_number <= page_count:
            raise ValueError(f"Invalid chunk page number: {page_number}.")

    uploaded_at = _now()

    with connection() as conn:
        with conn:
            user = conn.execute(
                "SELECT id FROM users WHERE id = ?",
                (user_id,),
            ).fetchone()

            if not user:
                raise ValueError("Invalid document owner.")

            # Replace only this user's document with the same filename
            # or identical file hash. Other users' copies are untouched.
            existing = conn.execute(
                """
                SELECT id
                FROM documents
                WHERE user_id = ?
                  AND (
                    LOWER(filename) = LOWER(?)
                    OR sha256 = ?
                  )
                """,
                (user_id, filename, sha256),
            ).fetchall()

            for row in existing:
                conn.execute(
                    """
                    DELETE FROM documents
                    WHERE id = ? AND user_id = ?
                    """,
                    (row["id"], user_id),
                )

            doc_cols = _columns(conn, "documents") if not DATABASE_URL else {"storage_key"}
            if "storage_key" in doc_cols:
                conn.execute(
                    """
                    INSERT INTO documents (
                        id, filename, sha256, page_count, chunk_count,
                        embedding_model, byte_size, uploaded_at, user_id, storage_key
                    )
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
                        user_id,
                        storage_key,
                    ),
                )
            else:
                conn.execute(
                    """
                    INSERT INTO documents (
                        id, filename, sha256, page_count, chunk_count,
                        embedding_model, byte_size, uploaded_at, user_id
                    )
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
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
                        user_id,
                    ),
                )

            conn.executemany(
                """
                INSERT INTO chunks (
                    document_id, page_number, ordinal, text, embedding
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
            invalidate_user_cache(user_id)

    return {
        "id": document_id,
        "filename": filename,
        "sha256": sha256,
        "page_count": page_count,
        "chunk_count": len(chunks),
        "embedding_model": embedding_model,
        "byte_size": byte_size,
        "uploaded_at": uploaded_at,
        "user_id": user_id,
        "storage_key": storage_key,
    }


def update_document_storage_key(
    document_id: str,
    user_id: str,
    storage_key: str,
) -> bool:
    """Attach an S3 object storage key to an already-saved document."""
    if not document_id or not user_id or not storage_key:
        return False

    with connection() as conn:
        doc_cols = _columns(conn, "documents") if not DATABASE_URL else {"storage_key"}
        if "storage_key" not in doc_cols:
            return False
        cur = conn.execute(
            """
            UPDATE documents
            SET storage_key = ?
            WHERE id = ? AND user_id = ?
            """,
            (storage_key, document_id, user_id),
        )
        updated = cur.rowcount > 0

    if updated:
        invalidate_user_cache(user_id)
    return updated


def list_documents(user_id: str | None = None) -> list[dict]:
    if not user_id:
        return []

    now = time.time()
    cached = _DOCS_CACHE.get(user_id)
    if cached and (now - cached[0]) < CACHE_TTL_SECONDS:
        return [dict(d) for d in cached[1]]

    with connection() as conn:
        rows = conn.execute(
            """
            SELECT *
            FROM documents
            WHERE user_id = ?
            ORDER BY uploaded_at DESC, filename COLLATE NOCASE
            """,
            (user_id,),
        ).fetchall()

    result = [dict(row) for row in rows]
    _DOCS_CACHE[user_id] = (now, result)
    return [dict(d) for d in result]


def delete_document(
    document_id: str,
    user_id: str | None = None,
) -> bool:
    if not user_id:
        return False

    invalidate_user_cache(user_id)
    storage_key = None
    with connection() as conn:
        doc_cols = _columns(conn, "documents") if not DATABASE_URL else {"storage_key"}
        if "storage_key" in doc_cols:
            doc = conn.execute(
                "SELECT storage_key FROM documents WHERE id = ? AND user_id = ?",
                (document_id, user_id),
            ).fetchone()
            if doc and doc["storage_key"]:
                storage_key = doc["storage_key"]

        cursor = conn.execute(
            """
            DELETE FROM documents
            WHERE id = ? AND user_id = ?
            """,
            (document_id, user_id),
        )

    if storage_key:
        try:
            from .object_storage import delete_file_from_storage
            delete_file_from_storage(storage_key)
        except Exception as exc:
            logger.warning("Could not delete file from object storage: %s", exc)

    return cursor.rowcount > 0


def get_document(
    document_id: str,
    user_id: str | None = None,
) -> dict | None:
    """Fetch a document by its ID and user ownership."""
    if not user_id or not document_id:
        return None

    with connection() as conn:
        row = conn.execute(
            """
            SELECT *
            FROM documents
            WHERE id = ? AND user_id = ?
            """,
            (document_id, user_id),
        ).fetchone()

    return dict(row) if row else None


def get_all_chunks(
    user_id: str | None = None,
    document_id: str | None = None,
    document_ids: list[str] | None = None,
) -> list[dict]:
    if not user_id:
        return []

    target_ids: list[str] | None = None
    if document_ids:
        target_ids = sorted(list({str(d) for d in document_ids if d}))
    elif document_id:
        target_ids = [document_id]

    now = time.time()
    cache_key = (user_id, tuple(target_ids) if target_ids else None)
    cached = _CHUNKS_CACHE.get(cache_key)
    if cached and (now - cached[0]) < CACHE_TTL_SECONDS:
        return [dict(c) for c in cached[1]]

    query = """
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
        WHERE d.user_id = ?
    """
    params: list[str] = [user_id]
    if target_ids:
        if len(target_ids) == 1:
            query += " AND c.document_id = ?"
            params.append(target_ids[0])
        else:
            placeholders = ", ".join(["?"] * len(target_ids))
            query += f" AND c.document_id IN ({placeholders})"
            params.extend(target_ids)

    query += " ORDER BY d.filename COLLATE NOCASE, c.ordinal"

    with connection() as conn:
        rows = conn.execute(query, tuple(params)).fetchall()

    result = [dict(row) for row in rows]
    _CHUNKS_CACHE[cache_key] = (now, result)
    return [dict(c) for c in result]


# ============================================================
# CONVERSATION MANAGEMENT
# ============================================================

def create_conversation(
    title: str = "New conversation",
    user_id: str | None = None,
) -> dict:
    if not user_id:
        raise ValueError("user_id is required to create a conversation.")

    conversation_id = str(uuid.uuid4())
    now = _now()

    with connection() as conn:
        user = conn.execute(
            "SELECT id FROM users WHERE id = ?",
            (user_id,),
        ).fetchone()

        if not user:
            raise ValueError("Invalid conversation owner.")

        conn.execute(
            """
            INSERT INTO conversations (
                id, title, created_at, updated_at, user_id
            )
            VALUES (?, ?, ?, ?, ?)
            """,
            (conversation_id, title, now, now, user_id),
        )

        row = conn.execute(
            """
            SELECT *
            FROM conversations
            WHERE id = ? AND user_id = ?
            """,
            (conversation_id, user_id),
        ).fetchone()

    return dict(row)


def list_conversations(user_id: str | None = None) -> list[dict]:
    if not user_id:
        return []

    with connection() as conn:
        rows = conn.execute(
            """
            SELECT
                c.*,
                COUNT(m.id) AS message_count
            FROM conversations AS c
            LEFT JOIN messages AS m
                ON m.conversation_id = c.id
            WHERE c.user_id = ?
            GROUP BY c.id
            ORDER BY c.updated_at DESC
            """,
            (user_id,),
        ).fetchall()

    return [dict(row) for row in rows]


def get_conversation(
    conversation_id: str,
    user_id: str | None = None,
) -> dict | None:
    if not user_id:
        return None

    with connection() as conn:
        conversation = conn.execute(
            """
            SELECT *
            FROM conversations
            WHERE id = ? AND user_id = ?
            """,
            (conversation_id, user_id),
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
    user_id: str | None = None,
) -> dict:
    if role not in ("user", "assistant"):
        raise ValueError("Role must be 'user' or 'assistant'.")

    if not content.strip():
        raise ValueError("Message content cannot be empty.")

    if not user_id:
        raise ValueError("user_id is required to save a message.")

    message_id = str(uuid.uuid4())
    now = _now_precise()
    sources_json = json.dumps(sources or [], ensure_ascii=False)

    with connection() as conn:
        with conn:
            conversation = conn.execute(
                """
                SELECT title
                FROM conversations
                WHERE id = ? AND user_id = ?
                """,
                (conversation_id, user_id),
            ).fetchone()

            if not conversation:
                raise ValueError("Conversation not found.")

            conn.execute(
                """
                INSERT INTO messages (
                    id, conversation_id, role, content, sources, created_at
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

            if role == "user" and conversation["title"] == "New conversation":
                title = " ".join(content.split())[:60]

                conn.execute(
                    """
                    UPDATE conversations
                    SET title = ?, updated_at = ?
                    WHERE id = ? AND user_id = ?
                    """,
                    (title, now, conversation_id, user_id),
                )
            else:
                conn.execute(
                    """
                    UPDATE conversations
                    SET updated_at = ?
                    WHERE id = ? AND user_id = ?
                    """,
                    (now, conversation_id, user_id),
                )

            row = conn.execute(
                "SELECT * FROM messages WHERE id = ?",
                (message_id,),
            ).fetchone()

    result = dict(row)
    result["sources"] = json.loads(result["sources"])
    return result


def rename_conversation(
    conversation_id: str,
    title: str,
    user_id: str | None = None,
) -> dict | None:
    title = " ".join(title.split())[:100]

    if not title:
        raise ValueError("Conversation title cannot be empty.")

    if not user_id:
        return None

    now = _now()

    with connection() as conn:
        cursor = conn.execute(
            """
            UPDATE conversations
            SET title = ?, updated_at = ?
            WHERE id = ? AND user_id = ?
            """,
            (title, now, conversation_id, user_id),
        )

        if cursor.rowcount == 0:
            return None

        row = conn.execute(
            """
            SELECT *
            FROM conversations
            WHERE id = ? AND user_id = ?
            """,
            (conversation_id, user_id),
        ).fetchone()

    return dict(row)


def delete_conversation(
    conversation_id: str,
    user_id: str | None = None,
) -> bool:
    if not user_id:
        return False

    with connection() as conn:
        cursor = conn.execute(
            """
            DELETE FROM conversations
            WHERE id = ? AND user_id = ?
            """,
            (conversation_id, user_id),
        )

    return cursor.rowcount > 0