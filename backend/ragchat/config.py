
"""
FindexFlow - AI Knowledge Workspace
backend/ragchat/config.py

Configuration constants, environment loading, and model parameters for FindexFlow.
"""

from __future__ import annotations

import os
from pathlib import Path

from dotenv import load_dotenv


BACKEND_DIR = Path(__file__).resolve().parents[1]
PROJECT_DIR = Path(__file__).resolve().parents[2]

# Load Neon and local environment variables (.env.local overrides/supplements .env)
load_dotenv(PROJECT_DIR / ".env.local")
load_dotenv(PROJECT_DIR / ".env")
load_dotenv(BACKEND_DIR / ".env.local")
load_dotenv(BACKEND_DIR / ".env")

DATA_DIR = Path(os.getenv("DATA_DIR", str(BACKEND_DIR / "data")))
if not DATA_DIR.exists() and (PROJECT_DIR / "data").exists():
    DATA_DIR = PROJECT_DIR / "data"
DATA_DIR.mkdir(parents=True, exist_ok=True)
DATABASE_PATH = Path(os.getenv("DATABASE_PATH", str(DATA_DIR / "findexflow.sqlite3")))
DATABASE_URL = os.getenv("DATABASE_URL", "").strip()

# Neon Object Storage settings (S3-compatible)
AWS_ACCESS_KEY_ID = os.getenv("AWS_ACCESS_KEY_ID", "").strip()
AWS_SECRET_ACCESS_KEY = os.getenv("AWS_SECRET_ACCESS_KEY", "").strip()
AWS_ENDPOINT_URL_S3 = os.getenv("AWS_ENDPOINT_URL_S3", "").strip()
AWS_REGION = os.getenv("AWS_REGION", "us-east-2").strip()
NEON_STORAGE_BUCKET = os.getenv("NEON_STORAGE_BUCKET", "assets").strip()

EMBEDDING_MODEL_NAME = os.getenv(
    "EMBEDDING_MODEL",
    "all-MiniLM-L6-v2" if (os.getenv("RENDER") or os.getenv("PORT")) else "intfloat/multilingual-e5-small",
).strip()

OLLAMA_BASE_URL = os.getenv(
    "OLLAMA_BASE_URL",
    "http://localhost:11434",
).strip().rstrip("/")

OLLAMA_MODEL_NAME = os.getenv(
    "OLLAMA_MODEL",
    "qwen2.5:3b",
).strip()

try:
    MAX_UPLOAD_MB = int(os.getenv("MAX_UPLOAD_MB", "25"))
except ValueError as exc:
    raise ValueError(
        "MAX_UPLOAD_MB must be a whole number, for example 25."
    ) from exc

if MAX_UPLOAD_MB < 1:
    raise ValueError("MAX_UPLOAD_MB must be at least 1.")

if not EMBEDDING_MODEL_NAME:
    raise ValueError("EMBEDDING_MODEL cannot be empty.")

if not OLLAMA_BASE_URL:
    raise ValueError("OLLAMA_BASE_URL cannot be empty.")

if not OLLAMA_MODEL_NAME:
    raise ValueError("OLLAMA_MODEL cannot be empty.")

CHUNK_TOKEN_LIMIT = 400
CHUNK_OVERLAP_TOKENS = 60

if CHUNK_TOKEN_LIMIT < 1:
    raise ValueError("CHUNK_TOKEN_LIMIT must be positive.")

if not 0 <= CHUNK_OVERLAP_TOKENS < CHUNK_TOKEN_LIMIT:
    raise ValueError(
        "CHUNK_OVERLAP_TOKENS must be non-negative and smaller "
        "than CHUNK_TOKEN_LIMIT."
    )
