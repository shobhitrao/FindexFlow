
import os
import sys
import tempfile
from pathlib import Path

# Add backend directory to sys.path
BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

# Ensure isolated local test mode
os.environ["DATABASE_URL"] = ""

import numpy as np
import ragchat.storage as storage


def run_test():
    with tempfile.TemporaryDirectory() as temp_dir:
        # Use a separate temporary database.
        test_dir = Path(temp_dir)
        storage.DATA_DIR = test_dir
        storage.DATABASE_PATH = test_dir / "test.sqlite3"
        storage.DATABASE_URL = ""

        storage.initialize_database()
        print("1. Temporary database initialized: PASS")

        # Create two independent users.
        user_a = storage.create_user(
            "usera@example.com",
            "TestPassword123",
            "User A",
        )

        user_b = storage.create_user(
            "userb@example.com",
            "TestPassword123",
            "User B",
        )
        print("2. Two users registered: PASS")

        # Test password authentication.
        assert storage.authenticate_user(
            "usera@example.com", "TestPassword123"
        ) is not None

        assert storage.authenticate_user(
            "usera@example.com", "WrongPassword"
        ) is None

        print("3. Password authentication: PASS")

        # Test sessions.
        token, _ = storage.create_session(user_a["id"])
        assert storage.get_user_by_session(token)["id"] == user_a["id"]

        storage.delete_session(token)
        assert storage.get_user_by_session(token) is None

        print("4. Session creation and logout: PASS")

        # Same PDF hash uploaded by both users.
        same_hash = "test_pdf_same_hash_123"

        test_chunks = [
            {"page_number": 1, "text": "Temporary test document"}
        ]
        test_embeddings = np.array([[0.1, 0.2, 0.3]], dtype=np.float32)

        for user in (user_a, user_b):
            storage.save_document(
                document_id=f"doc-{user['id']}",
                filename="same.pdf",
                sha256=same_hash,
                page_count=1,
                chunks=test_chunks,
                embeddings=test_embeddings,
                embedding_model="test-model",
                byte_size=100,
                user_id=user["id"],
            )

        docs_a = storage.list_documents(user_a["id"])
        docs_b = storage.list_documents(user_b["id"])

        assert len(docs_a) == 1
        assert len(docs_b) == 1
        assert docs_a[0]["id"] != docs_b[0]["id"]

        print("5. Same PDF hash allowed for separate users: PASS")

        # Verify document isolation.
        assert storage.get_document_by_hash(
            same_hash, user_id=user_a["id"]
        )["id"] == docs_a[0]["id"]

        assert storage.get_document_by_hash(
            same_hash, user_id=user_b["id"]
        )["id"] == docs_b[0]["id"]

        assert storage.get_all_chunks(user_a["id"])[0]["document_id"] == docs_a[0]["id"]
        assert storage.get_all_chunks(user_b["id"])[0]["document_id"] == docs_b[0]["id"]

        print("6. Document and chunk isolation: PASS")

        # Verify conversation isolation.
        conversation = storage.create_conversation(
            user_id=user_a["id"]
        )

        storage.add_message(
            conversation["id"],
            "user",
            "Test question",
            user_id=user_a["id"],
        )

        assert storage.get_conversation(
            conversation["id"], user_id=user_a["id"]
        ) is not None

        assert storage.get_conversation(
            conversation["id"], user_id=user_b["id"]
        ) is None

        assert storage.list_conversations(user_b["id"]) == []

        print("7. Conversation isolation: PASS")

        # Verify database integrity.
        with storage.connection() as conn:
            violations = conn.execute(
                "PRAGMA foreign_key_check"
            ).fetchall()

        assert not violations, violations

        print("8. Foreign key integrity: PASS")

        print("\nALL AUTHENTICATION AND ISOLATION TESTS PASSED")


if __name__ == "__main__":
    run_test()
