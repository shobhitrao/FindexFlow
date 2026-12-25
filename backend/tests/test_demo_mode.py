from __future__ import annotations

import os
import sys
import tempfile
from pathlib import Path

from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

os.environ["DATABASE_URL"] = ""
os.environ["EMBEDDING_ENGINE"] = "lightweight"
os.environ["GROQ_API_KEY"] = ""
os.environ["OPENAI_API_KEY"] = ""
os.environ["AWS_ACCESS_KEY_ID"] = ""
os.environ["AWS_SECRET_ACCESS_KEY"] = ""
os.environ["AWS_ENDPOINT_URL_S3"] = ""

import ragchat.storage as storage
import main as backend_main


def run_demo_tests():
    print("=== STARTING DEMO MODE INTEGRATION & ISOLATION TESTS ===")
    with tempfile.TemporaryDirectory() as temp_dir:
        test_dir = Path(temp_dir)
        orig_data_dir = storage.DATA_DIR
        orig_db_path = storage.DATABASE_PATH
        orig_db_url = storage.DATABASE_URL
        orig_ollama_url = backend_main.OLLAMA_BASE_URL
        orig_groq = os.environ.get("GROQ_API_KEY", "")
        orig_openai = os.environ.get("OPENAI_API_KEY", "")
        try:
            storage.DATA_DIR = test_dir
            storage.DATABASE_PATH = test_dir / "demo_test.sqlite3"
            storage.DATABASE_URL = ""
            backend_main.OLLAMA_BASE_URL = "http://127.0.0.1:59999"
            os.environ["GROQ_API_KEY"] = ""
            os.environ["OPENAI_API_KEY"] = ""
            storage.invalidate_user_cache()
            storage.initialize_database()

            real_client = TestClient(backend_main.app, headers={"Origin": "http://localhost:3000"})
            demo1_client = TestClient(backend_main.app, headers={"Origin": "http://localhost:3000"})
            demo2_client = TestClient(backend_main.app, headers={"Origin": "http://localhost:3000"})

            # 1. Create a real user with private data
            reg_res = real_client.post(
                "/api/auth/register",
                json={
                    "email": "realowner@example.com",
                    "password": "RealPassword123!",
                    "display_name": "Real Owner",
                },
            )
            assert reg_res.status_code == 200, reg_res.text
            real_token = reg_res.json()["token"]
            real_headers = {"Authorization": f"Bearer {real_token}"}
            real_user = reg_res.json()["user"]
            assert real_user["role"] == "user"
            assert real_user["is_demo"] is False

            # Upload a private doc as real user
            up_res = real_client.post(
                "/api/documents/upload",
                headers=real_headers,
                files={"file": ("secret_real_doc.txt", b"Top secret real user revenue is $999M.", "text/plain")},
            )
            assert up_res.status_code == 200, up_res.text
            real_doc_id = up_res.json()["document"]["id"]
            print("1. Real user registration & private document upload: PASS")

            # 2. Start Demo Session #1
            demo1_res = demo1_client.post("/api/auth/demo")
            assert demo1_res.status_code == 200, demo1_res.text
            demo1_data = demo1_res.json()
            assert demo1_data["status"] == "demo_started"
            assert demo1_data["user"]["role"] == "demo"
            assert demo1_data["user"]["is_demo"] is True
            assert demo1_data["documents_seeded"] == 3
            assert demo1_data["conversations_seeded"] == 2
            demo1_token = demo1_data["token"]
            demo1_headers = {"Authorization": f"Bearer {demo1_token}"}
            print("2. One-click demo session creation & synthetic seeding: PASS")

            # 3. Verify demo user sees seeded docs/conversations, NOT real user's doc
            docs_res = demo1_client.get("/api/documents", headers=demo1_headers)
            assert docs_res.status_code == 200
            docs_payload = docs_res.json()
            demo_docs = docs_payload if isinstance(docs_payload, list) else docs_payload["documents"]
            assert len(demo_docs) == 3
            assert all(d["id"] != real_doc_id for d in demo_docs)
            assert all(d["filename"] != "secret_real_doc.txt" for d in demo_docs)

            convs_res = demo1_client.get("/api/conversations", headers=demo1_headers)
            assert convs_res.status_code == 200
            convs_payload = convs_res.json()
            demo_convs = convs_payload if isinstance(convs_payload, list) else convs_payload["conversations"]
            assert len(demo_convs) == 2
            print("3. Demo user isolated from real user data: PASS")

            # 4. Start Demo Session #2 and verify per-visitor isolation
            demo2_res = demo2_client.post("/api/auth/demo")
            assert demo2_res.status_code == 200
            demo2_token = demo2_res.json()["token"]
            demo2_headers = {"Authorization": f"Bearer {demo2_token}"}
            assert demo2_res.json()["user"]["id"] != demo1_data["user"]["id"]

            # Demo 1 deletes a doc; Demo 2 still has all 3
            del_res = demo1_client.delete(f"/api/documents/{demo_docs[0]['id']}", headers=demo1_headers)
            assert del_res.status_code == 200
            d1_after = demo1_client.get("/api/documents", headers=demo1_headers).json()
            d2_after = demo2_client.get("/api/documents", headers=demo2_headers).json()
            assert len(d1_after if isinstance(d1_after, list) else d1_after["documents"]) == 2
            assert len(d2_after if isinstance(d2_after, list) else d2_after["documents"]) == 3
            print("4. Per-visitor demo sandbox isolation: PASS")

            # 5. Verify restricted endpoints block demo users
            cp_res = demo1_client.post(
                "/api/auth/change-password",
                headers=demo1_headers,
                json={"current_password": "anything123", "new_password": "NewPassword123!"},
            )
            assert cp_res.status_code == 403

            prof_res = demo1_client.patch(
                "/api/auth/profile",
                headers=demo1_headers,
                json={"display_name": "Hacked Name"},
            )
            assert prof_res.status_code == 403

            # Demo user cannot log in via /api/auth/login
            login_demo_res = demo1_client.post(
                "/api/auth/login",
                json={"email": demo1_data["user"]["email"], "password": "anypassword"},
            )
            assert login_demo_res.status_code == 401
            print("5. Demo permission restrictions & login block: PASS")

            # 6. Verify demo chat works & returns clearly labeled simulated AI when LLM unavailable
            chat_res = demo2_client.post(
                "/api/chat",
                headers=demo2_headers,
                json={"question": "What was Q3 2026 ARR and Net Dollar Retention?"},
            )
            assert chat_res.status_code == 200, chat_res.text
            chat_data = chat_res.json()
            assert "[Simulated Demo AI]" in chat_data["answer"]
            assert len(chat_data["sources"]) >= 1
            print("6. Demo chat retrieval & labeled simulated AI response: PASS")

            # 7. Verify session preservation on /api/auth/me and clean logout
            me_res = demo2_client.get("/api/auth/me", headers=demo2_headers)
            assert me_res.status_code == 200
            assert me_res.json()["user"]["is_demo"] is True

            out_res = demo2_client.post("/api/auth/logout", headers=demo2_headers)
            assert out_res.status_code == 200
            assert demo2_client.get("/api/auth/me", headers=demo2_headers).status_code == 401
            print("7. Demo session persistence & exit demo logout: PASS")

            # 8. Verify real user still works cleanly
            real_me = real_client.get("/api/auth/me", headers=real_headers)
            assert real_me.status_code == 200
            assert real_me.json()["user"]["email"] == "realowner@example.com"
            print("8. Existing real-user authentication intact: PASS")

            # 9. Verify public GET /api/preview works without auth and exposes no real user data
            anon_client = TestClient(backend_main.app)
            prev_res = anon_client.get("/api/preview")
            assert prev_res.status_code == 200, prev_res.text
            prev_data = prev_res.json()
            assert prev_data["preview"] is True
            assert len(prev_data["documents"]) == 3
            assert len(prev_data["conversations"]) == 2
            assert all(d["filename"] != "secret_real_doc.txt" for d in prev_data["documents"])
            assert "preview-conv-1" in prev_data["conversation_details"]
            print("9. Public /api/preview endpoint & data isolation: PASS")

            print("\nALL DEMO MODE TESTS PASSED SUCCESSFULLY!")
        finally:
            storage.DATA_DIR = orig_data_dir
            storage.DATABASE_PATH = orig_db_path
            storage.DATABASE_URL = orig_db_url
            backend_main.OLLAMA_BASE_URL = orig_ollama_url
            os.environ["GROQ_API_KEY"] = orig_groq
            os.environ["OPENAI_API_KEY"] = orig_openai
            storage.invalidate_user_cache()


if __name__ == "__main__":
    run_demo_tests()
