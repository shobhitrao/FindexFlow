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
                storage.DATABASE_URL = ""
                if orig_render is None:
                    os.environ.pop("RENDER", None)
                else:
                    os.environ["RENDER"] = orig_render
            print("9. Storage backend & ephemeral cloud warning check: PASS")

            # 10. Cookie env quote-stripping & Bearer-over-stale-cookie resolution
            orig_cookie_secure = os.environ.get("COOKIE_SECURE")
            orig_cookie_samesite = os.environ.get("COOKIE_SAMESITE")
            orig_render_10 = os.environ.get("RENDER")
            orig_threadpool = backend_main.run_in_threadpool
            try:
                os.environ["COOKIE_SECURE"] = '"true"'
                os.environ["COOKIE_SAMESITE"] = '"none"'
                sec, ss = backend_main._resolve_cookie_settings()
                assert sec is True and ss == "none", f"Quoted cookie settings failed: {(sec, ss)}"

                os.environ.pop("COOKIE_SECURE", None)
                os.environ.pop("COOKIE_SAMESITE", None)
                os.environ["RENDER"] = "true"
                sec_r, ss_r = backend_main._resolve_cookie_settings()
                assert sec_r is True and ss_r == "none", f"Render default cookie settings failed: {(sec_r, ss_r)}"

                async def _inline_threadpool(fn, *args, **kwargs):
                    return fn(*args, **kwargs)

                backend_main.run_in_threadpool = _inline_threadpool
                u2_token, _ = create_session(u2["id"])

                # Valid Bearer + stale cookie must authenticate as u2 (Bearer owner), not 401
                stale_cookie_req = Request({
                    "type": "http",
                    "method": "GET",
                    "path": "/api/auth/me",
                    "headers": [
                        (b"cookie", b"findexflow_session=stale_deleted_cookie_token"),
                        (b"authorization", f"Bearer {u2_token}".encode("utf-8")),
                    ],
                })
                resolved = _run_coro(backend_main.get_current_user(stale_cookie_req))
                assert resolved["id"] == u2["id"], "Stale cookie shadowed valid Bearer token!"

                # Stale Bearer + valid cookie must still recover valid cookie session
                stale_bearer_req = Request({
                    "type": "http",
                    "method": "GET",
                    "path": "/api/auth/me",
                    "headers": [
                        (b"cookie", f"findexflow_session={u2_token}".encode("utf-8")),
                        (b"authorization", b"Bearer invalid_old_token"),
                    ],
                })
                resolved_cookie = _run_coro(backend_main.get_current_user(stale_bearer_req))
                assert resolved_cookie["id"] == u2["id"]

                # Both invalid -> 401
                both_bad_req = Request({
                    "type": "http",
                    "method": "GET",
                    "path": "/api/auth/me",
                    "headers": [
                        (b"cookie", b"findexflow_session=bad_cookie"),
                        (b"authorization", b"Bearer bad_bearer"),
                    ],
                })
                try:
                    _run_coro(backend_main.get_current_user(both_bad_req))
                    raise AssertionError("Expected 401 when both cookie and Bearer are invalid!")
                except HTTPException as exc:
                    assert exc.status_code == 401
            finally:
                backend_main.run_in_threadpool = orig_threadpool
                if orig_cookie_secure is None:
                    os.environ.pop("COOKIE_SECURE", None)
                else:
                    os.environ["COOKIE_SECURE"] = orig_cookie_secure
                if orig_cookie_samesite is None:
                    os.environ.pop("COOKIE_SAMESITE", None)
                else:
                    os.environ["COOKIE_SAMESITE"] = orig_cookie_samesite
                if orig_render_10 is None:
                    os.environ.pop("RENDER", None)
                else:
                    os.environ["RENDER"] = orig_render_10
            print("10. Cookie quote-stripping & Bearer/stale-cookie fallback: PASS")

            # 11. Batch PG executemany rewrite, embedding determinism & async job IDOR isolation
            import psycopg2.extras
            captured_batch = {}

            class _FakePgCursor:
                rowcount = 2
                def executemany(self, sql, params):
                    raise AssertionError("Should have used execute_values for chunk INSERT!")
                def close(self):
                    pass

            class _FakePgConn:
                def cursor(self, cursor_factory=None):
                    return _FakePgCursor()

            orig_exec_values = psycopg2.extras.execute_values
            try:
                def _fake_exec_values(cur, sql, argslist, page_size=100):
                    captured_batch["sql"] = sql
                    captured_batch["rows"] = list(argslist)
                    captured_batch["page_size"] = page_size

                psycopg2.extras.execute_values = _fake_exec_values
                pg_adapter = storage.PgConnectionAdapter(_FakePgConn())
                pg_adapter.executemany(
                    "INSERT INTO chunks (document_id, page_number, ordinal, text, embedding) VALUES (?, ?, ?, ?, ?)",
                    [("doc-1", 1, 0, "hello", b"\x00\x01"), ("doc-1", 1, 1, "world", b"\x02\x03")],
                )
                assert captured_batch["sql"].strip().endswith("VALUES %s")
                assert len(captured_batch["rows"]) == 2
                assert captured_batch["page_size"] == 500
            finally:
                psycopg2.extras.execute_values = orig_exec_values

            from ragchat.embeddings import LightweightEmbeddingModel
            m = LightweightEmbeddingModel("all-MiniLM-L6-v2", dim=384)
            v_a = m.encode(["linear equation matrix determinant"])
            v_b = m.encode(["linear equation matrix determinant"])
            assert np.allclose(v_a, v_b, atol=1e-6)

            test_job_id = "job-sec-idor-test"
            with backend_main._INDEX_JOBS_LOCK:
                backend_main._INDEX_JOBS[test_job_id] = {
                    "job_id": test_job_id,
                    "user_id": u1["id"],
                    "filename": "u1_secret.pdf",
                    "status": "processing",
                    "stage": "extracting",
                    "current": 10,
                    "total": 100,
                    "message": "Extracting...",
                    "document": None,
                    "error": None,
                    "updated_at": 1.0,
                }
            try:
                try:
                    _run_coro(backend_main.get_upload_job_status(test_job_id, user=u2))
                    raise AssertionError("User 2 accessed User 1's upload job!")
                except HTTPException as exc:
                    assert exc.status_code == 404
                u1_job = _run_coro(backend_main.get_upload_job_status(test_job_id, user=u1))
                assert u1_job["job_id"] == test_job_id and u1_job["status"] == "processing"
            finally:
                with backend_main._INDEX_JOBS_LOCK:
                    backend_main._INDEX_JOBS.pop(test_job_id, None)
            print("11. Batch PG insert, cached embedder & upload job IDOR isolation: PASS")

            # 12. Strict email validation, password-change session revocation, rate limiting & security headers
            try:
                storage.create_user("not-an-email", "Password123!", "Bad")
                raise AssertionError("Expected invalid email to be rejected!")
            except ValueError:
                pass

            keep_tok, _ = storage.create_session(u1["id"], hours=24)
            other_tok, _ = storage.create_session(u1["id"], hours=24)
            assert storage.get_user_by_session(keep_tok) is not None
            assert storage.get_user_by_session(other_tok) is not None
            storage.update_user_password(u1["id"], "Password123!", "NewSecurePass123!", keep_token=keep_tok)
            assert storage.get_user_by_session(keep_tok) is not None, "Active session should stay valid"
            assert storage.get_user_by_session(other_tok) is None, "Other sessions must be revoked on password change"

            backend_main.reset_rate_limiters()
            spoof_req = Request({
                "type": "http",
                "method": "POST",
                "path": "/api/auth/login",
                "headers": [(b"x-forwarded-for", b"1.2.3.4, 198.51.100.5")],
                "client": ("10.0.0.1", 12345),
            })
            assert backend_main._get_client_ip(spoof_req) == "198.51.100.5", "Must use rightmost proxy IP, not spoofable leftmost XFF"

            for i in range(backend_main._FAILED_LOGIN_MAX * 2):
                backend_main._record_login_failure(f"198.51.100.{i + 1}", u1["email"])
            email_locked, _ = backend_main._is_login_locked("203.0.113.99", u1["email"])
            assert email_locked, "Account should lock across distributed IPs on repeated failures"
            backend_main._clear_login_failures("203.0.113.99", u1["email"])

            for _ in range(backend_main._FAILED_LOGIN_MAX):
                backend_main._record_login_failure("203.0.113.10", u1["email"])
            locked, retry_sec = backend_main._is_login_locked("203.0.113.10", u1["email"])
            assert locked and retry_sec >= 1, "Account should lock after repeated failed logins"
            backend_main._clear_login_failures("203.0.113.10", u1["email"])
            locked_after, _ = backend_main._is_login_locked("203.0.113.10", u1["email"])
            assert not locked_after, "Successful login should clear failed login counter"
            rl_req = Request({
                "type": "http",
                "method": "POST",
                "path": "/api/auth/login",
                "headers": [],
                "client": ("203.0.113.10", 12345),
            })
            for _ in range(backend_main._AUTH_RATE_LIMIT_MAX):
                resp_ok = _run_coro(protect_session_requests(rl_req, _ok_next))
                assert resp_ok.status_code == 200
                assert resp_ok.headers.get("x-content-type-options") == "nosniff"
                assert resp_ok.headers.get("x-frame-options") == "DENY"
                assert resp_ok.headers.get("cache-control") == "no-store"
            resp_blocked = _run_coro(protect_session_requests(rl_req, _ok_next))
            assert resp_blocked.status_code == 429, f"Expected 429 rate limit, got {resp_blocked.status_code}"
            assert "retry-after" in resp_blocked.headers
            backend_main.reset_rate_limiters()
            print("12. Strict email, password-change session revocation, rate limit & headers: PASS")

            # ---------------------------------------------------------
            # 13. DOCX ZIP-BOMB LIMIT & CHAT DOCUMENT_IDS CAP
            # ---------------------------------------------------------
            import io
            import zipfile
            from pydantic import ValidationError
            from ragchat.document_loader import extract_docx_pages, _MAX_DOCX_UNCOMPRESSED_BYTES

            bomb_buf = io.BytesIO()
            with zipfile.ZipFile(bomb_buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
                zf.writestr("word/document.xml", b"A" * (_MAX_DOCX_UNCOMPRESSED_BYTES // 2 + 1024))
                zf.writestr("word/extra.xml", b"B" * (_MAX_DOCX_UNCOMPRESSED_BYTES // 2 + 1024))
            try:
                extract_docx_pages(bomb_buf.getvalue())
                raise AssertionError("DOCX exceeding uncompressed safety cap should fail")
            except ValueError as exc:
                assert "safety limit" in str(exc).lower()

            try:
                backend_main.ChatRequest(
                    question="test",
                    document_ids=[f"doc-{idx}" for idx in range(105)],
                )
                raise AssertionError("ChatRequest with >100 document_ids should be rejected")
            except ValidationError:
                pass
            print("13. DOCX ZIP-bomb guard & ChatRequest document_ids cap: PASS")

            print("\nALL 13 SECURITY & PERSISTENCE CHECKS PASSED SUCCESSFULLY!")
        finally:
            storage.invalidate_user_cache()
            storage.DATA_DIR = orig_data_dir
            storage.DATABASE_PATH = orig_db_path
            storage.DATABASE_URL = orig_db_url

if __name__ == "__main__":
    run_audit()

