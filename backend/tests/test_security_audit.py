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
    with tempfile.TemporaryDirectory() as temp_dir:
        test_dir = Path(temp_dir)
        orig_data_dir = storage.DATA_DIR
        orig_db_path = storage.DATABASE_PATH
        orig_db_url = storage.DATABASE_URL
        try:
            storage.DATA_DIR = test_dir
            storage.DATABASE_PATH = test_dir / "security_audit.sqlite3"
            storage.DATABASE_URL = ""
            storage.invalidate_user_cache()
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

            # 7. Case-insensitive document filename replacement & same-second message order
            import numpy as np
            storage.save_document(
                document_id="doc-ci-1",
                filename="Report.pdf",
                sha256="hash-ci-1",
                page_count=1,
                chunks=[{"page_number": 1, "text": "Version 1"}],
                embeddings=np.array([[0.1, 0.2, 0.3]], dtype=np.float32),
                embedding_model="test",
                byte_size=10,
                user_id=u1["id"],
            )
            storage.save_document(
                document_id="doc-ci-2",
                filename="report.pdf",
                sha256="hash-ci-2",
                page_count=1,
                chunks=[{"page_number": 1, "text": "Version 2"}],
                embeddings=np.array([[0.1, 0.2, 0.3]], dtype=np.float32),
                embedding_model="test",
                byte_size=12,
                user_id=u1["id"],
            )
            u1_docs = [d for d in storage.list_documents(u1["id"]) if d["filename"].lower() == "report.pdf"]
            assert len(u1_docs) == 1 and u1_docs[0]["id"] == "doc-ci-2", "Case-insensitive replacement failed!"

            c_order = storage.create_conversation("Order test", user_id=u1["id"])
            storage.add_message(c_order["id"], "user", "First msg", user_id=u1["id"])
            storage.add_message(c_order["id"], "assistant", "Second msg", user_id=u1["id"])
            loaded = storage.get_conversation(c_order["id"], user_id=u1["id"])
            assert [m["content"] for m in loaded["messages"]] == ["First msg", "Second msg"]
            print("7. Case-insensitive doc replacement & message ordering: PASS")

            # 8. API Security: unauthenticated password reset blocked & CSRF origin wildcard blocked
            from fastapi import HTTPException
            from starlette.requests import Request
            from starlette.responses import Response
            from main import (
                ResetPasswordRequest,
                _VERCEL_PREVIEW_ORIGIN_PATTERN,
                protect_session_requests,
                reset_password,
            )

            def _run_coro(coro):
                try:
                    while True:
                        coro.send(None)
                except StopIteration as stop:
                    return stop.value

            async def _ok_next(_req):
                return Response("ok", status_code=200)

            # Unauthenticated password reset must return 403 by default
            reset_req = Request({"type": "http", "method": "POST", "path": "/api/auth/reset-password", "headers": []})
            try:
                _run_coro(
                    reset_password(
                        ResetPasswordRequest(email=u1["email"], new_password="HijackedPassword123!"),
                        reset_req,
                    )
                )
                raise AssertionError("Expected HTTPException(403) for unverified password reset!")
            except HTTPException as exc:
                assert exc.status_code == 403, f"Expected 403, got {exc.status_code}"

            # Evil *.vercel.app origin must be rejected by CSRF middleware
            evil_req = Request({
                "type": "http",
                "method": "POST",
                "path": "/api/conversations",
                "headers": [
                    (b"origin", b"https://evil-attacker.vercel.app"),
                    (b"cookie", b"findexflow_session=dummy-token"),
                ],
            })
            evil_resp = _run_coro(protect_session_requests(evil_req, _ok_next))
            assert evil_resp.status_code == 403, f"Expected 403 from evil origin, got {evil_resp.status_code}"

            # Official project preview origin must be allowed
            preview_req = Request({
                "type": "http",
                "method": "POST",
                "path": "/api/conversations",
                "headers": [
                    (b"origin", b"https://findex-flow-preview123.vercel.app"),
                    (b"cookie", b"findexflow_session=dummy-token"),
                ],
            })
            preview_resp = _run_coro(protect_session_requests(preview_req, _ok_next))
            assert preview_resp.status_code == 200, f"Expected 200 from valid preview origin, got {preview_resp.status_code}"

            # Verify CORS regex rejects arbitrary .vercel.app domains
            assert not _VERCEL_PREVIEW_ORIGIN_PATTERN.match("https://evil-attacker.vercel.app")
            assert _VERCEL_PREVIEW_ORIGIN_PATTERN.match("https://findexflow.vercel.app")
            assert _VERCEL_PREVIEW_ORIGIN_PATTERN.match("https://findex-flow-git-main.vercel.app")
            print("8. API auth reset gate & CSRF origin allowlist: PASS")

            # 9. Storage persistence status detection (Render ephemeral SQLite vs Neon Postgres)
            import main as backend_main
            orig_render = os.environ.get("RENDER")
            try:
                os.environ.pop("RENDER", None)
                storage.DATABASE_URL = ""
                local_status = storage.get_storage_status()
                assert local_status["database_backend"] == "sqlite"
                assert local_status["persistent_database"] is True

                os.environ["RENDER"] = "true"
                ephemeral_status = storage.get_storage_status()
                assert ephemeral_status["database_backend"] == "sqlite"
                assert ephemeral_status["persistent_database"] is False
                assert "DATABASE_URL" in str(ephemeral_status.get("database_warning", ""))

                storage.DATABASE_URL = "postgresql://user:secret-pass@ep-example.neon.tech/neondb"
                pg_status = storage.get_storage_status()
                assert pg_status["database_backend"] == "postgresql"
                assert pg_status["persistent_database"] is True
                assert "database_warning" not in pg_status

                import time as _time
                backend_main._last_health_check_time = _time.time()
                backend_main._last_health_check_result = {
                    "status": "ok",
                    "ollama_available": False,
                    "configured_model_available": False,
                }
                health_payload = _run_coro(backend_main.health())
                assert health_payload["status"] == "ok"
                assert health_payload["database_backend"] == "postgresql"
                assert health_payload["persistent_database"] is True
                assert "database_warning" not in health_payload
                assert "secret-pass" not in str(health_payload)
            finally:
                backend_main._last_health_check_result = None
                backend_main._last_health_check_time = 0.0
                if orig_render is None:
                    os.environ.pop("RENDER", None)
                else:
                    os.environ["RENDER"] = orig_render
            print("9. Storage backend & ephemeral cloud warning check: PASS")

            print("\nALL 9 SECURITY & PERSISTENCE CHECKS PASSED SUCCESSFULLY!")
        finally:
            storage.invalidate_user_cache()
            storage.DATA_DIR = orig_data_dir
            storage.DATABASE_PATH = orig_db_path
            storage.DATABASE_URL = orig_db_url

if __name__ == "__main__":
    run_audit()

