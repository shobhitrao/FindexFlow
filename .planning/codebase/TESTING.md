# Testing Patterns

**Analysis Date:** 2026-11-04

## Test Framework

**Runner:**
- Python standard execution or `pytest` (compatible with both)
- Standalone test scripts: `test_auth_isolation.py`

**Assertion Library:**
- Standard Python `assert` statements with descriptive step outputs.

**Run Commands:**
```bash
# Run auth isolation and storage tests
python test_auth_isolation.py

# Check database schema integrity
python check_database.py
```

## Test File Organization

**Location:**
- Currently located at repository root level: `test_auth_isolation.py`.
- Recommended expansion path: Dedicated `tests/` directory with `tests/unit/` and `tests/integration/`.

**Naming:**
- Scripts prefixed with `test_` (e.g. `test_auth_isolation.py`).

## Test Structure

**Suite Organization:**
```python
import tempfile
from pathlib import Path
import ragchat.storage as storage

def run_test():
    with tempfile.TemporaryDirectory() as temp_dir:
        # 1. Setup isolated database instance
        test_dir = Path(temp_dir)
        storage.DATA_DIR = test_dir
        storage.DATABASE_PATH = test_dir / "test.sqlite3"
        storage.initialize_database()

        # 2. Execute scenario steps & assertions
        user_a = storage.create_user("usera@example.com", "TestPassword123", "User A")
        user_b = storage.create_user("userb@example.com", "TestPassword123", "User B")
        
        assert storage.authenticate_user("usera@example.com", "TestPassword123") is not None
        assert storage.authenticate_user("usera@example.com", "WrongPassword") is None
```

## Mocking

**Framework:**
- `unittest.mock` (standard library).

**Patterns:**
- For database isolation, redirect module-level `storage.DATA_DIR` and `storage.DATABASE_PATH` to a temporary directory rather than mocking SQLite calls, testing real database transactions and constraint behaviors.
- For external services (Ollama, Hugging Face), mock HTTP network requests (`requests.post`) to avoid requiring live daemon processes during continuous integration.

**What to Mock:**
- Network calls to Ollama (`http://localhost:11434/api/chat`).
- Remote model weight downloads from Hugging Face.

**What NOT to Mock:**
- SQLite database schema, foreign key enforcement, and SQL transactions.
- Argon2 password hashing and verification logic.
- Token generation and SHA-256 session token hashing.

## Fixtures and Factories

**Test Data:**
- Synthetic PDF byte streams generated in memory (`b"%PDF-1.4..."`).
- Deterministic mock vectors (`np.zeros((dim,), dtype=np.float32)` or normalized pseudo-random vectors).

**Location:**
- Inlined within test modules using `tempfile.TemporaryDirectory()`.

## Coverage

**Requirements:**
- High-priority coverage: Multi-tenant user isolation, session expiration, duplicate PDF handling, and unauthorized document access.
- Current coverage: Multi-tenant database isolation is verified by `test_auth_isolation.py`.

## Test Types

**Unit Tests:**
- Tokenizer chunking bounds (`chunker.py`).
- PDF text and password error handling (`pdf_loader.py`).
- Reciprocal Rank Fusion scoring math (`retrieval.py`).

**Integration Tests:**
- User registration -> Login -> Session token issuance -> Logout flow (`test_auth_isolation.py`).
- Document upload -> Chunking -> Embedding vector storage -> Deletion cascades.

---

*Testing analysis: 2026-11-04*

