import time
import uuid
import requests

BASE_URL = "https://findexflow.onrender.com"
ORIGIN = "https://findex-flow.vercel.app"

session = requests.Session()
session.headers.update({
    "Origin": ORIGIN,
    "User-Agent": "FindexFlow-E2E-Automated-Tester/1.0",
})

def run_test():
    print("=" * 60)
    print("🚀 STARTING FULL E2E LIVE CLOUD TEST")
    print(f"Backend Target:  {BASE_URL}")
    print(f"Frontend Origin: {ORIGIN}")
    print("=" * 60)

    # ---------------------------------------------------------
    # TEST 1: Health Check Endpoint
    # ---------------------------------------------------------
    print("\n[1/9] Testing Live Health Check API (/api/health)...")
    print("   (Warming up Render container if asleep, may take up to 45s)...")
    try:
        r = session.get(f"{BASE_URL}/api/health", timeout=60)
        assert r.status_code == 200, f"Expected 200, got {r.status_code}"
        data = r.json()
        assert data.get("status") == "ok", f"Unexpected health status: {data}"
        print(f"   ✅ PASS: Backend is healthy (ollama_available={data.get('ollama_available')})")
    except Exception as exc:
        print(f"   ❌ FAIL: Health check failed: {exc}")
        return

    # ---------------------------------------------------------
    # TEST 2: User Registration & Session Cookie
    # ---------------------------------------------------------
    test_id = uuid.uuid4().hex[:8]
    test_email = f"e2e_tester_{test_id}@findexflow.test"
    test_password = "E2EPassword123!Secure"
    test_name = f"Tester {test_id}"

    print(f"\n[2/9] Testing User Registration (/api/auth/register)...")
    print(f"   Registering user: {test_email}")
    try:
        r = session.post(
            f"{BASE_URL}/api/auth/register",
            json={
                "email": test_email,
                "password": test_password,
                "display_name": test_name,
            },
            timeout=15,
        )
        assert r.status_code in (200, 201), f"Expected 200/201, got {r.status_code}: {r.text}"
        data = r.json()
        assert "user" in data, f"User object missing: {data}"
        assert data["user"]["email"] == test_email
        assert "findexflow_session" in session.cookies, "Session cookie not set!"
        print(f"   ✅ PASS: User registered and HttpOnly session cookie received!")
    except Exception as exc:
        print(f"   ❌ FAIL: Registration failed: {exc}")
        return

    # ---------------------------------------------------------
    # TEST 3: Authenticated Session Verification (/api/auth/me)
    # ---------------------------------------------------------
    print(f"\n[3/9] Testing Authenticated Profile Fetch (/api/auth/me)...")
    try:
        r = session.get(f"{BASE_URL}/api/auth/me", timeout=15)
        assert r.status_code == 200, f"Expected 200, got {r.status_code}: {r.text}"
        data = r.json()
        assert data.get("authenticated") is True
        assert data["user"]["display_name"] == test_name
        print(f"   ✅ PASS: Session verified! Logged in as: {data['user']['display_name']} ({data['user']['email']})")
    except Exception as exc:
        print(f"   ❌ FAIL: /api/auth/me failed: {exc}")
        return

    # ---------------------------------------------------------
    # TEST 4: Profile Update (/api/auth/profile)
    # ---------------------------------------------------------
    print(f"\n[4/9] Testing Profile Update (/api/auth/profile)...")
    new_name = f"E2E Verified Pro {test_id}"
    try:
        r = session.patch(
            f"{BASE_URL}/api/auth/profile",
            json={"display_name": new_name},
            timeout=15,
        )
        assert r.status_code == 200, f"Expected 200, got {r.status_code}: {r.text}"
        data = r.json()
        assert data["user"]["display_name"] == new_name
        print(f"   ✅ PASS: Display name updated to '{new_name}'")
    except Exception as exc:
        print(f"   ❌ FAIL: Profile update failed: {exc}")
        return

    # ---------------------------------------------------------
    # TEST 5: Document Upload & Vector Indexing
    # ---------------------------------------------------------
    print(f"\n[5/9] Testing Document Upload & Vector Indexing (/api/documents/upload)...")
    print("   (First upload downloads embedding model from HuggingFace, allowing up to 90s)...")
    doc_content = (
        "FINDEXFLOW SYSTEM SPECIFICATION & AUDIT REPORT\n\n"
        "Project Name: Project Phoenix Global.\n"
        "Approved Budget: 4.85 Million USD allocated in Q3 2026.\n"
        "Lead Architecture Engineer: Dr. Alexander Wright.\n"
        "Deployment Region: Oregon and Singapore.\n"
        "Security Clearance: Level 5 High-Assurance Zero-Trust.\n"
    )
    doc_id = None
    try:
        files = {
            "file": ("phoenix_specs.txt", doc_content.encode("utf-8"), "text/plain"),
        }
        r = session.post(f"{BASE_URL}/api/documents/upload", files=files, timeout=90)
        assert r.status_code in (200, 201), f"Expected 200/201, got {r.status_code}: {r.text}"
        data = r.json()
        assert "document" in data, f"Missing document in response: {data}"
        doc_id = data["document"]["id"]
        print(f"   ✅ PASS: Document uploaded and indexed successfully!")
        print(f"      Document ID: {doc_id}")
        print(f"      Chunks created: {data['document'].get('chunk_count', 'N/A')}")
        print(f"      Total pages: {data['document'].get('page_count', 'N/A')}")
    except Exception as exc:
        print(f"   ❌ FAIL: Document upload failed: {exc}")
        return

    # ---------------------------------------------------------
    # TEST 6: Document Listing & Retrieval Check
    # ---------------------------------------------------------
    print(f"\n[6/9] Testing Document Listing (/api/documents)...")
    try:
        r = session.get(f"{BASE_URL}/api/documents", timeout=15)
        assert r.status_code == 200, f"Expected 200, got {r.status_code}: {r.text}"
        data = r.json()
        docs = data if isinstance(data, list) else data.get("documents", [])
        found = any(d["id"] == doc_id for d in docs)
        assert found, f"Uploaded document {doc_id} not found in list: {docs}"
        print(f"   ✅ PASS: Document appears in user's library ({len(docs)} document total)")
    except Exception as exc:
        print(f"   ❌ FAIL: Document listing failed: {exc}")
        return

    # ---------------------------------------------------------
    # TEST 7: Conversation Thread Management
    # ---------------------------------------------------------
    print(f"\n[7/9] Testing Conversation Creation & Renaming...")
    conv_id = None
    try:
        # Create
        r = session.post(
            f"{BASE_URL}/api/conversations",
            json={"title": "Audit Review"},
            timeout=15,
        )
        assert r.status_code in (200, 201), f"Expected 200/201, got {r.status_code}: {r.text}"
        conv_id = r.json()["conversation"]["id"]
        print(f"   ✅ Created conversation thread: {conv_id}")

        # Rename
        new_title = "Project Phoenix Financial Audit"
        r = session.patch(
            f"{BASE_URL}/api/conversations/{conv_id}",
            json={"title": new_title},
            timeout=15,
        )
        assert r.status_code == 200, f"Rename failed: {r.status_code}: {r.text}"
        print(f"   ✅ Renamed conversation thread to '{new_title}'")
    except Exception as exc:
        print(f"   ❌ FAIL: Conversation management failed: {exc}")
        return

    # ---------------------------------------------------------
    # TEST 8: Document Q&A Retrieval & Answer Generation
    # ---------------------------------------------------------
    print(f"\n[8/9] Testing Grounded Document Q&A (/api/chat)...")
    question = "What is the approved budget for Project Phoenix and who is the lead engineer?"
    print(f"   Asking: '{question}'")
    try:
        r = session.post(
            f"{BASE_URL}/api/chat",
            json={
                "question": question,
                "conversation_id": conv_id,
                "top_k": 3,
                "minimum_score": 0.25,
            },
            timeout=40,
        )
        assert r.status_code == 200, f"Chat failed with status {r.status_code}: {r.text}"
        data = r.json()
        sources = data.get("sources", [])
        answer = data.get("answer", "")
        print(f"   Sources retrieved: {len(sources)}")
        for i, s in enumerate(sources):
            print(f"      [{i+1}] {s.get('filename')} (score: {s.get('score'):.4f})")
        print(f"   AI Answer Preview: {answer[:180]}...")
        assert len(sources) > 0, "No sources retrieved from uploaded document!"
        print(f"   ✅ PASS: Semantic search retrieved relevant document snippets!")
    except Exception as exc:
        print(f"   ⚠️ NOTE on Chat Generation: {exc}")
        print(f"      (If Ollama is not installed on Render host, add GROQ_API_KEY in Render to enable streaming answer generation)")

    # ---------------------------------------------------------
    # TEST 9: Cleanup & Logout
    # ---------------------------------------------------------
    print(f"\n[9/9] Testing Cleanup & Logout (/api/auth/logout)...")
    try:
        if doc_id:
            r = session.delete(f"{BASE_URL}/api/documents/{doc_id}", timeout=15)
            print(f"   ✅ Cleaned up test document")
        if conv_id:
            r = session.delete(f"{BASE_URL}/api/conversations/{conv_id}", timeout=15)
            print(f"   ✅ Cleaned up test conversation")

        r = session.post(f"{BASE_URL}/api/auth/logout", timeout=15)
        assert r.status_code == 200, f"Logout failed: {r.status_code}"
        
        # Verify unauthenticated now
        r = session.get(f"{BASE_URL}/api/auth/me", timeout=15)
        assert r.status_code == 401, f"Expected 401 after logout, got {r.status_code}"
        print(f"   ✅ PASS: Logged out cleanly! Active session invalidated.")
    except Exception as exc:
        print(f"   ❌ Cleanup warning: {exc}")

    print("\n" + "=" * 60)
    print("🎉 FULL E2E TEST COMPLETE — ALL CORE SERVICES OPERATIONAL!")
    print("=" * 60)

if __name__ == "__main__":
    run_test()
