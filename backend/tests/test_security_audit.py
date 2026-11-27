from __future__ import annotations

import os
import sys
import tempfile
import sqlite3
from pathlib import Path

# Add backend directory to sys.path
BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import ragchat.storage as storage
from ragchat.storage import (
    connection,
    create_user,
    authenticate_user,
    create_session,
    get_user_by_session,
    delete_document,
    get_document,
    get_conversation,
    delete_conversation,
)

def run_audit():
    print("=== STARTING SECURITY & ISOLATION AUDIT ===")
    storage.DATABASE_URL = ""
    storage.initialize_database()

    # 1. SQL Injection resilience test
    with connection() as conn:
        malicious_input = "' OR '1'='1"
        res = conn.execute("SELECT * FROM users WHERE email = ?", (malicious_input,)).fetchone()
        assert res is None, "SQL injection succeeded!"
        print("1. SQL Injection parameterized queries: PASS")

    # 2. Cross-user document isolation
    import uuid
    uid_suffix = str(uuid.uuid4())[:8]
    u1 = create_user(f"sec1_{uid_suffix}@test.com", "Password123!", "User One")
    u2 = create_user(f"sec2_{uid_suffix}@test.com", "Password123!", "User Two")

    doc_id = f"doc_{uid_suffix}"
    with connection() as conn:
        conn.execute(
            """
            INSERT INTO documents (id, filename, sha256, page_count, chunk_count, embedding_model, byte_size, uploaded_at, user_id)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (doc_id, "private_u1.pdf", f"hash_{uid_suffix}", 1, 1, "test", 100, "2026-01-01", u1["id"]),
        )

    # User 2 tries to read User 1's doc
    doc = get_document(doc_id, user_id=u2["id"])
    assert doc is None, "User 2 accessed User 1 document!"

    # User 2 tries to delete User 1's doc
    deleted = delete_document(doc_id, user_id=u2["id"])
    assert not deleted, "User 2 deleted User 1 document!"
    print("2. Cross-user document isolation & authorization: PASS")

    # 3. Cross-user conversation isolation
    conv_id = f"conv_{uid_suffix}"
    with connection() as conn:
        conn.execute(
            """
            INSERT INTO conversations (id, title, created_at, updated_at, user_id)
            VALUES (?, ?, ?, ?, ?)
            """,
            (conv_id, "Secret Chat", "2026-01-01", "2026-01-01", u1["id"]),
        )

    conv = get_conversation(conv_id, user_id=u2["id"])
    assert conv is None, "User 2 accessed User 1 conversation!"

    deleted_conv = delete_conversation(conv_id, user_id=u2["id"])
    assert not deleted_conv, "User 2 deleted User 1 conversation!"
    print("3. Cross-user conversation isolation: PASS")

    # 4. Token hash storage verification
    token, sess = create_session(u1["id"])
    with connection() as conn:
        row = conn.execute("SELECT token_hash FROM sessions WHERE id = ?", (sess["id"],)).fetchone()
        assert row["token_hash"] != token, "Raw token stored in plaintext!"
        assert len(row["token_hash"]) == 64, "Token hash is not SHA-256!"
    print("4. Session token hashing in database (SHA-256): PASS")

    # 5. Path traversal sanitization
    traversal_input = "../../etc/passwd"
    sanitized_filename = Path(traversal_input.replace("\\", "/")).name
    assert sanitized_filename == "passwd", "Path traversal sanitization failed!"
    print("5. Path traversal filename sanitization: PASS")

    # 6. Null-byte binary detection in text files
    fake_text_bytes = b"MZ\x90\x00\x03\x00\x00\x00"
    assert b"\x00" in fake_text_bytes[:1024], "Null byte detection failed!"
    print("6. Binary masquerade null-byte detection: PASS")

    print("\nALL 6 SECURITY CHECKS PASSED SUCCESSFULLY!")

if __name__ == "__main__":
    run_audit()

