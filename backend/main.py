
"""
FindexFlow - AI Knowledge Workspace
backend/main.py

FastAPI application server powering FindexFlow document intelligence,
hybrid vector search, and token-by-token streaming chat.
"""

from __future__ import annotations

import hmac
import json
import logging
import os
import re
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor

# Constrain threadpools only in resource-constrained cloud containers (e.g. Render 512MB free tier)
if os.getenv("RENDER") or os.getenv("PORT"):
    os.environ.setdefault("OMP_NUM_THREADS", "1")
    os.environ.setdefault("MKL_NUM_THREADS", "1")
    os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")
    os.environ.setdefault("VECLIB_MAXIMUM_THREADS", "1")
    os.environ.setdefault("NUMEXPR_NUM_THREADS", "1")
    os.environ.setdefault("TORCH_NUM_THREADS", "1")
else:
    # On multi-core host machines, leverage parallel threads for fast matrix operations
    _cores = str(min(8, os.cpu_count() or 4))
    os.environ.setdefault("OMP_NUM_THREADS", _cores)
    os.environ.setdefault("MKL_NUM_THREADS", _cores)
    os.environ.setdefault("OPENBLAS_NUM_THREADS", _cores)
    os.environ.setdefault("TORCH_NUM_THREADS", _cores)

import sys
from pathlib import Path

# Add backend directory to sys.path to ensure 'ragchat' resolves seamlessly
BACKEND_DIR = Path(__file__).resolve().parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))
REPO_ROOT = BACKEND_DIR.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from contextlib import asynccontextmanager
from typing import Any

from fastapi import (
    Depends,
    FastAPI,
    File,
    HTTPException,
    Query,
    Request,
    Response,
    UploadFile,
)
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from ragchat.config import (
    EMBEDDING_MODEL_NAME,
    MAX_UPLOAD_MB,
    OLLAMA_BASE_URL,
    OLLAMA_MODEL_NAME,
)
from ragchat.generator import (
    check_ollama,
    generate_answer,
    generate_answer_stream,
    get_assistant_self_answer,
    is_assistant_query,
    strip_trailing_references,
)


def _load_embedder(model_name: str):
    from ragchat.embeddings import load_embedding_model
    return load_embedding_model(model_name)


def _index_doc(**kwargs):
    from ragchat.ingest import index_document
    return index_document(**kwargs)


def _retrieve_docs(*args, **kwargs):
    from ragchat.retrieval import retrieve
    return retrieve(*args, **kwargs)
from ragchat.demo_seed import (
    build_simulated_demo_answer,
    get_public_preview_payload,
    seed_demo_workspace,
)
from ragchat.storage import (
    add_message,
    authenticate_user,
    cleanup_expired_demo_users,
    clear_all_conversations,
    clear_all_documents,
    create_conversation,
    create_demo_user,
    create_session,
    create_user,
    delete_conversation,
    delete_document,
    delete_session,
    delete_user_sessions,
    get_conversation,
    get_document,
    get_storage_status,
    get_user_by_session,
    initialize_database,
    list_conversations,
    list_documents,
    rename_conversation,
    reset_user_password,
    update_user_password,
    update_user_profile,
)


# ============================================================
# LOGGING AND CONFIGURATION
# ============================================================

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)s | %(name)s | %(message)s",
)

logger = logging.getLogger("findexflow")

MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024

SESSION_COOKIE_NAME = "findexflow_session"
try:
    _raw_session_hours = int(os.getenv("SESSION_HOURS", "720"))
except ValueError:
    _raw_session_hours = 720
SESSION_HOURS = max(1, min(_raw_session_hours, 720))  # Clamp between 1h and 30 days
SESSION_MAX_AGE = SESSION_HOURS * 60 * 60

try:
    _raw_demo_hours = int(os.getenv("DEMO_SESSION_HOURS", "4"))
except ValueError:
    _raw_demo_hours = 4
DEMO_SESSION_HOURS = max(1, min(_raw_demo_hours, 24))
DEMO_MAX_DOCUMENTS = max(1, int(os.getenv("DEMO_MAX_DOCUMENTS", "5")))
DEMO_MAX_UPLOAD_MB = max(1, min(int(os.getenv("DEMO_MAX_UPLOAD_MB", "2")), MAX_UPLOAD_MB))
DEMO_MAX_UPLOAD_BYTES = DEMO_MAX_UPLOAD_MB * 1024 * 1024
DEMO_CHAT_LIMIT = max(1, int(os.getenv("DEMO_CHAT_LIMIT", "20")))
DEMO_CHAT_WINDOW = 3600
DEMO_AUTH_RATE_LIMIT_MAX = max(1, int(os.getenv("DEMO_AUTH_RATE_LIMIT_MAX", "12")))

def _clean_env(name: str, default: str = "") -> str:
    """Read an environment variable and strip whitespace or accidental quotes."""
    return os.getenv(name, default).strip().strip('"').strip("'")


def _resolve_cookie_settings() -> tuple[bool, str]:
    """Determine cookie Secure and SameSite flags safely for local and hosted HTTPS."""
    is_hosted = any(
        bool(os.getenv(var, "").strip())
        for var in ("RENDER", "RENDER_SERVICE_ID", "RENDER_INSTANCE_ID")
    )
    default_secure = "true" if is_hosted else "false"
    default_samesite = "none" if is_hosted else "lax"

    secure = _clean_env("COOKIE_SECURE", default_secure).lower() in {"1", "true", "yes"}
    samesite = _clean_env("COOKIE_SAMESITE", default_samesite).lower()
    if samesite not in {"lax", "strict", "none"}:
        samesite = default_samesite

    # Browsers reject SameSite=None cookies unless Secure is also true.
    if samesite == "none":
        secure = True

    return secure, samesite


COOKIE_SECURE, COOKIE_SAMESITE = _resolve_cookie_settings()

frontend_origins_raw = os.getenv(
    "FRONTEND_ORIGIN",
    "http://localhost:3000",
)

frontend_origins = {
    orig.strip().rstrip("/")
    for orig in frontend_origins_raw.split(",")
    if orig.strip()
}

ALLOWED_ORIGINS = frontend_origins | {
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "https://findexflow.vercel.app",
    "https://findex-flow.vercel.app",
}

VERCEL_PREVIEW_ORIGIN_REGEX = r"^https://findex-?flow(?:-[a-z0-9-]+)?\.vercel\.app$"
_VERCEL_PREVIEW_ORIGIN_PATTERN = re.compile(VERCEL_PREVIEW_ORIGIN_REGEX, re.IGNORECASE)


# ============================================================
# REQUEST / RESPONSE MODELS
# ============================================================

class RegisterRequest(BaseModel):
    email: str = Field(min_length=5, max_length=254)
    password: str = Field(min_length=8, max_length=128)
    display_name: str = Field(min_length=1, max_length=80)


class LoginRequest(BaseModel):
    email: str = Field(min_length=5, max_length=254)
    password: str = Field(min_length=1, max_length=128)


class ChangePasswordRequest(BaseModel):
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=8, max_length=128)


class ResetPasswordRequest(BaseModel):
    email: str = Field(min_length=5, max_length=254)
    new_password: str = Field(min_length=8, max_length=128)


class UpdateProfileRequest(BaseModel):
    display_name: str = Field(min_length=1, max_length=60)


class ChatRequest(BaseModel):
    question: str = Field(min_length=1, max_length=2000)
    top_k: int = Field(default=3, ge=1, le=8)
    minimum_score: float = Field(default=0.20, ge=0.0, le=0.9)
    conversation_id: str | None = None
    document_id: str | None = None
    document_ids: list[str] | None = Field(default=None, max_length=100)


class SourceResponse(BaseModel):
    filename: str
    page_number: int
    text: str
    score: float


class ChatResponse(BaseModel):
    answer: str
    sources: list[SourceResponse]
    model: str


class ConversationCreateRequest(BaseModel):
    title: str = Field(
        default="New conversation",
        min_length=1,
        max_length=100,
    )


class ConversationRenameRequest(BaseModel):
    title: str = Field(
        min_length=1,
        max_length=100,
    )


# ============================================================
# APPLICATION SETUP
# ============================================================

@asynccontextmanager
async def lifespan(_: FastAPI):
    initialize_database()
    logger.info("FindexFlow database initialized.")
    yield


_ENABLE_API_DOCS = (
    os.getenv("ENABLE_API_DOCS", "").strip().lower() in {"1", "true", "yes"}
    or not any(bool(os.getenv(var, "").strip()) for var in ("RENDER", "RENDER_SERVICE_ID", "RENDER_INSTANCE_ID"))
)

app = FastAPI(
    title="FindexFlow API",
    description="FindexFlow - Private, Grounded AI Document Intelligence & Knowledge Workspace API.",
    version="0.3.0",
    lifespan=lifespan,
    docs_url="/docs" if _ENABLE_API_DOCS else None,
    redoc_url="/redoc" if _ENABLE_API_DOCS else None,
    openapi_url="/openapi.json" if _ENABLE_API_DOCS else None,
)


app.add_middleware(
    CORSMiddleware,
    allow_origins=sorted(ALLOWED_ORIGINS),
    allow_origin_regex=VERCEL_PREVIEW_ORIGIN_REGEX,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-Password-Reset-Secret"],
)


_RATE_LIMIT_LOCK = threading.Lock()
_RATE_BUCKETS: dict[str, list[float]] = {}
_FAILED_LOGIN_BUCKETS: dict[str, list[float]] = {}

_AUTH_RATE_LIMIT_MAX = 20
_AUTH_RATE_LIMIT_WINDOW = 60.0
_FAILED_LOGIN_MAX = 8
_FAILED_LOGIN_WINDOW = 300.0
_HEAVY_RATE_LIMIT_MAX = 30
_HEAVY_RATE_LIMIT_WINDOW = 60.0


def reset_rate_limiters() -> None:
    """Clear in-memory rate-limit and failed-login tracking buckets (used by tests)."""
    with _RATE_LIMIT_LOCK:
        _RATE_BUCKETS.clear()
        _FAILED_LOGIN_BUCKETS.clear()


def _get_client_ip(request: Request) -> str:
    # Prefer proxy-verified single-value headers or rightmost X-Forwarded-For hop to resist client header spoofing.
    for hdr in ("cf-connecting-ip", "true-client-ip", "x-real-ip"):
        val = request.headers.get(hdr, "").strip()
        if val:
            return val
    forwarded = request.headers.get("x-forwarded-for", "").strip()
    if forwarded:
        last_ip = forwarded.split(",")[-1].strip()
        if last_ip:
            return last_ip
    return request.client.host if request.client and request.client.host else "unknown"


def _consume_rate_bucket(
    buckets: dict[str, list[float]],
    key: str,
    limit: int,
    window_seconds: float,
) -> tuple[bool, int]:
    now = time.monotonic()
    cutoff = now - window_seconds
    with _RATE_LIMIT_LOCK:
        hits = [ts for ts in buckets.get(key, []) if ts > cutoff]
        if len(hits) >= limit:
            buckets[key] = hits
            retry_after = max(1, int(window_seconds - (now - hits[0])) + 1)
            return False, retry_after
        hits.append(now)
        buckets[key] = hits
        if len(buckets) > 2048:
            stale = [k for k, v in buckets.items() if not v or v[-1] <= cutoff]
            for k in stale:
                buckets.pop(k, None)
        return True, 0


def _is_login_locked(ip: str, email: str) -> tuple[bool, int]:
    clean_email = (email or "").strip().lower()
    ip_key = f"fail:{ip}:{clean_email}"
    email_key = f"fail_email:{clean_email}"
    now = time.monotonic()
    cutoff = now - _FAILED_LOGIN_WINDOW
    with _RATE_LIMIT_LOCK:
        ip_hits = [ts for ts in _FAILED_LOGIN_BUCKETS.get(ip_key, []) if ts > cutoff]
        email_hits = [ts for ts in _FAILED_LOGIN_BUCKETS.get(email_key, []) if ts > cutoff]
        _FAILED_LOGIN_BUCKETS[ip_key] = ip_hits
        _FAILED_LOGIN_BUCKETS[email_key] = email_hits
        if len(ip_hits) >= _FAILED_LOGIN_MAX:
            retry_after = max(1, int(_FAILED_LOGIN_WINDOW - (now - ip_hits[0])) + 1)
            return True, retry_after
        if clean_email and len(email_hits) >= (_FAILED_LOGIN_MAX * 2):
            retry_after = max(1, int(_FAILED_LOGIN_WINDOW - (now - email_hits[0])) + 1)
            return True, retry_after
        return False, 0


def _record_login_failure(ip: str, email: str) -> None:
    clean_email = (email or "").strip().lower()
    ip_key = f"fail:{ip}:{clean_email}"
    email_key = f"fail_email:{clean_email}"
    now = time.monotonic()
    cutoff = now - _FAILED_LOGIN_WINDOW
    with _RATE_LIMIT_LOCK:
        for k in (ip_key, email_key) if clean_email else (ip_key,):
            hits = [ts for ts in _FAILED_LOGIN_BUCKETS.get(k, []) if ts > cutoff]
            hits.append(now)
            _FAILED_LOGIN_BUCKETS[k] = hits


def _clear_login_failures(ip: str, email: str) -> None:
    clean_email = (email or "").strip().lower()
    with _RATE_LIMIT_LOCK:
        _FAILED_LOGIN_BUCKETS.pop(f"fail:{ip}:{clean_email}", None)
        if clean_email:
            _FAILED_LOGIN_BUCKETS.pop(f"fail_email:{clean_email}", None)


# Reject unsafe cross-origin requests, enforce rate limits, and attach security headers.
@app.middleware("http")
async def protect_session_requests(request: Request, call_next):
    unsafe_methods = {"POST", "PUT", "PATCH", "DELETE"}

    if (
        request.method in unsafe_methods
        and SESSION_COOKIE_NAME in request.cookies
    ):
        origin = request.headers.get("origin")

        is_allowed = False
        if origin:
            clean_origin = origin.rstrip("/")
            if clean_origin in ALLOWED_ORIGINS or _VERCEL_PREVIEW_ORIGIN_PATTERN.match(clean_origin):
                is_allowed = True

        if not is_allowed:
            return Response(
                content='{"detail":"Invalid request origin."}',
                status_code=403,
                media_type="application/json",
            )

    path = request.url.path
    if request.method in unsafe_methods:
        client_ip = _get_client_ip(request)
        if path in {
            "/api/auth/login",
            "/api/auth/register",
            "/api/auth/reset-password",
            "/api/auth/change-password",
            "/api/auth/demo",
        }:
            limit_max = DEMO_AUTH_RATE_LIMIT_MAX if path == "/api/auth/demo" else _AUTH_RATE_LIMIT_MAX
            allowed, retry_after = _consume_rate_bucket(
                _RATE_BUCKETS,
                f"auth:{client_ip}:{path}",
                limit_max,
                _AUTH_RATE_LIMIT_WINDOW,
            )
            if not allowed:
                return JSONResponse(
                    status_code=429,
                    content={"detail": "Too many authentication attempts. Please wait and try again."},
                    headers={"Retry-After": str(retry_after)},
                )
        elif path in {"/api/chat", "/api/chat/stream", "/api/documents/upload"}:
            allowed, retry_after = _consume_rate_bucket(
                _RATE_BUCKETS,
                f"heavy:{client_ip}:{path}",
                _HEAVY_RATE_LIMIT_MAX,
                _HEAVY_RATE_LIMIT_WINDOW,
            )
            if not allowed:
                return JSONResponse(
                    status_code=429,
                    content={"detail": "Rate limit exceeded. Please slow down and try again shortly."},
                    headers={"Retry-After": str(retry_after)},
                )

    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "no-referrer")
    response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
    if COOKIE_SECURE:
        response.headers.setdefault(
            "Strict-Transport-Security",
            "max-age=31536000; includeSubDomains",
        )
    if path.startswith("/api/auth"):
        response.headers.setdefault("Cache-Control", "no-store")
    return response


# ============================================================
# AUTHENTICATION HELPERS
# ============================================================

def _extract_auth_tokens(request: Request) -> tuple[str | None, str | None]:
    """Return (bearer_token, cookie_token) from the incoming request."""
    bearer_token: str | None = None
    auth_header = request.headers.get("authorization", "")
    if auth_header.lower().startswith("bearer "):
        candidate = auth_header[7:].strip()
        if candidate:
            bearer_token = candidate

    cookie_raw = request.cookies.get(SESSION_COOKIE_NAME)
    cookie_token = cookie_raw.strip() if isinstance(cookie_raw, str) and cookie_raw.strip() else None
    return bearer_token, cookie_token


async def get_current_user(request: Request) -> dict[str, Any]:
    """Resolve the authenticated user from Bearer token or HTTP-only cookie."""
    bearer_token, cookie_token = _extract_auth_tokens(request)
    candidates: list[str] = []
    if bearer_token:
        candidates.append(bearer_token)
    if cookie_token and cookie_token not in candidates:
        candidates.append(cookie_token)

    if not candidates:
        raise HTTPException(
            status_code=401,
            detail="Login required.",
        )

    for token in candidates:
        user = await run_in_threadpool(
            get_user_by_session,
            token,
        )
        if user:
            return user

    raise HTTPException(
        status_code=401,
        detail="Session expired or invalid. Please login again.",
    )


def set_session_cookie(
    response: Response,
    token: str,
    max_age: int = SESSION_MAX_AGE,
) -> None:
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=token,
        max_age=max_age,
        httponly=True,
        secure=COOKIE_SECURE,
        samesite=COOKIE_SAMESITE,
        path="/",
    )


def clear_session_cookie(response: Response) -> None:
    response.delete_cookie(
        key=SESSION_COOKIE_NAME,
        httponly=True,
        secure=COOKIE_SECURE,
        samesite=COOKIE_SAMESITE,
        path="/",
    )


def public_user(user: dict[str, Any]) -> dict[str, Any]:
    """Return only safe user fields."""
    role = str(user.get("role") or "user")
    return {
        "id": user["id"],
        "email": user["email"],
        "display_name": user["display_name"],
        "role": role,
        "is_demo": role == "demo",
        "created_at": user["created_at"],
    }


def _is_demo_user(user: dict[str, Any]) -> bool:
    return str(user.get("role") or "user") == "demo"


def _require_non_demo_user(user: dict[str, Any], action: str = "perform this action") -> None:
    if _is_demo_user(user):
        raise HTTPException(
            status_code=403,
            detail=f"Demo accounts cannot {action}. Create a free personal account to unlock full access.",
        )


def _enforce_demo_chat_quota(user: dict[str, Any]) -> None:
    if not _is_demo_user(user):
        return
    allowed, retry_after = _consume_rate_bucket(
        _RATE_BUCKETS,
        f"demo_chat:{user['id']}",
        DEMO_CHAT_LIMIT,
        DEMO_CHAT_WINDOW,
    )
    if not allowed:
        raise HTTPException(
            status_code=429,
            detail=(
                f"Demo session limit reached ({DEMO_CHAT_LIMIT} AI queries per hour). "
                "Create a free personal account to continue without demo limits."
            ),
            headers={"Retry-After": str(retry_after)},
        )


def _is_llm_unavailable_text(text: str) -> bool:
    lower = (text or "").lower()
    return (
        "please set groq_api_key" in lower
        or "cloud ai streaming error" in lower
        or "unable to connect to ollama" in lower
        or "could not connect to ollama" in lower
        or "ollama is not running" in lower
        or "groq_api_key is not configured" in lower
        or "ai generation timed out" in lower
    )


# ============================================================
# AUTHENTICATION APIs
# ============================================================

@app.post("/api/auth/register")
async def register(
    request: RegisterRequest,
    response: Response,
) -> dict[str, Any]:
    """Create a new account and start a session."""

    try:
        user = await run_in_threadpool(
            create_user,
            request.email,
            request.password,
            request.display_name,
        )

        token, _ = await run_in_threadpool(
            create_session,
            user["id"],
            SESSION_HOURS,
        )

    except ValueError as exc:
        raise HTTPException(
            status_code=409,
            detail=str(exc),
        ) from exc

    except Exception as exc:
        logger.exception("Account registration failed.")

        raise HTTPException(
            status_code=500,
            detail="Account registration failed.",
        ) from exc

    set_session_cookie(response, token)

    logger.info(
        "New account registered | user_id=%s",
        user["id"],
    )

    return {
        "status": "registered",
        "user": public_user(user),
        "token": token,
    }


@app.post("/api/auth/login")
async def login(
    request: LoginRequest,
    http_request: Request,
    response: Response,
) -> dict[str, Any]:
    """Authenticate credentials and issue a session cookie."""
    client_ip = _get_client_ip(http_request)
    locked, retry_after = _is_login_locked(client_ip, request.email)
    if locked:
        raise HTTPException(
            status_code=429,
            detail="Too many failed login attempts. Please wait a few minutes before retrying.",
            headers={"Retry-After": str(retry_after)},
        )

    user = await run_in_threadpool(
        authenticate_user,
        request.email,
        request.password,
    )

    if not user:
        _record_login_failure(client_ip, request.email)
        raise HTTPException(
            status_code=401,
            detail="Invalid email or password.",
        )

    _clear_login_failures(client_ip, request.email)

    try:
        token, _ = await run_in_threadpool(
            create_session,
            user["id"],
            SESSION_HOURS,
        )

    except Exception as exc:
        logger.exception("Session creation failed.")

        raise HTTPException(
            status_code=500,
            detail="Could not create login session.",
        ) from exc

    set_session_cookie(response, token)

    logger.info(
        "User logged in | user_id=%s",
        user["id"],
    )

    return {
        "status": "logged_in",
        "user": public_user(user),
        "token": token,
    }


@app.post("/api/auth/demo")
async def start_demo_session(
    response: Response,
) -> dict[str, Any]:
    """Start an isolated, ephemeral demo session seeded with synthetic sample data."""
    try:
        await run_in_threadpool(cleanup_expired_demo_users)
        user = await run_in_threadpool(create_demo_user, "Demo Visitor")
        from ragchat.embeddings import LightweightEmbeddingModel, load_embedding_model
        if load_embedding_model.cache_info().currsize > 0:
            embedder = await run_in_threadpool(_load_embedder, EMBEDDING_MODEL_NAME)
        else:
            embedder = LightweightEmbeddingModel(model_name=EMBEDDING_MODEL_NAME, dim=384)
        seed_info = await run_in_threadpool(
            seed_demo_workspace,
            user["id"],
            EMBEDDING_MODEL_NAME,
            embedder,
        )
        token, _ = await run_in_threadpool(
            create_session,
            user["id"],
            DEMO_SESSION_HOURS,
        )
    except Exception as exc:
        logger.exception("Demo session creation failed.")
        raise HTTPException(
            status_code=500,
            detail="Could not start demo session. Please try again.",
        ) from exc

    set_session_cookie(response, token, max_age=DEMO_SESSION_HOURS * 60 * 60)
    logger.info("Demo session started | user_id=%s", user["id"])

    return {
        "status": "demo_started",
        "user": public_user(user),
        "token": token,
        "demo_limits": {
            "session_hours": DEMO_SESSION_HOURS,
            "max_documents": DEMO_MAX_DOCUMENTS,
            "max_upload_mb": DEMO_MAX_UPLOAD_MB,
            "chat_limit_per_hour": DEMO_CHAT_LIMIT,
        },
        **seed_info,
    }


@app.post("/api/auth/logout")
async def logout(
    request: Request,
    response: Response,
) -> dict[str, str]:
    """Revoke the current session(s)."""
    bearer_token, cookie_token = _extract_auth_tokens(request)
    seen: set[str] = set()
    for token in (bearer_token, cookie_token):
        if token and token not in seen:
            seen.add(token)
            await run_in_threadpool(
                delete_session,
                token,
            )

    clear_session_cookie(response)

    return {
        "status": "logged_out",
    }


@app.get("/api/auth/me")
async def current_user(
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    """Return the currently authenticated user."""

    return {
        "authenticated": True,
        "user": public_user(user),
    }


@app.post("/api/auth/change-password")
async def change_password(
    request: ChangePasswordRequest,
    http_request: Request,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, str]:
    """Change user password after verifying current credentials and revoke other sessions."""
    _require_non_demo_user(user, "change passwords")
    bearer_token, cookie_token = _extract_auth_tokens(http_request)
    active_token = bearer_token or cookie_token
    try:
        await run_in_threadpool(
            update_user_password,
            user["id"],
            request.current_password,
            request.new_password,
            keep_token=active_token,
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=400,
            detail=str(exc),
        ) from exc
    except Exception as exc:
        logger.exception("Password update failed | user_id=%s", user["id"])
        raise HTTPException(
            status_code=500,
            detail="An error occurred while updating the password. Please try again.",
        ) from exc

    return {
        "status": "password_updated",
        "message": "Password has been successfully updated.",
    }


@app.post("/api/auth/reset-password")
async def reset_password(
    request: ResetPasswordRequest,
    http_request: Request,
) -> dict[str, str]:
    """Reset user password when explicitly authorized via reset secret or opt-in flag."""
    allow_unverified = (
        os.getenv("ALLOW_UNVERIFIED_PASSWORD_RESET", "false").strip().lower()
        in {"1", "true", "yes"}
    )
    reset_secret = os.getenv("PASSWORD_RESET_SECRET", "").strip()
    provided_secret = http_request.headers.get("x-password-reset-secret", "").strip()

    secret_authorized = bool(
        reset_secret and provided_secret and hmac.compare_digest(provided_secret, reset_secret)
    )

    if not allow_unverified and not secret_authorized:
        raise HTTPException(
            status_code=403,
            detail=(
                "Unverified password reset is disabled for account security. "
                "Please sign in and use Settings -> Security to change your password."
            ),
        )

    try:
        await run_in_threadpool(
            reset_user_password,
            request.email,
            request.new_password,
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=400,
            detail=str(exc),
        ) from exc
    except Exception as exc:
        logger.exception("Password reset failed | email=%s", request.email)
        raise HTTPException(
            status_code=500,
            detail="An error occurred while resetting the password. Please try again.",
        ) from exc

    return {
        "status": "password_reset",
        "message": "Password has been successfully reset. Please sign in with your new password.",
    }


@app.patch("/api/auth/profile")
async def update_profile(
    request: UpdateProfileRequest,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    """Update user display name."""
    _require_non_demo_user(user, "modify profile settings")
    try:
        updated = await run_in_threadpool(
            update_user_profile,
            user["id"],
            request.display_name,
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=400,
            detail=str(exc),
        ) from exc
    except Exception as exc:
        logger.exception("Profile update failed | user_id=%s", user["id"])
        raise HTTPException(
            status_code=500,
            detail="An error occurred while updating the profile.",
        ) from exc

    return {
        "status": "profile_updated",
        "user": public_user(updated),
    }


@app.post("/api/auth/logout-all")
async def logout_all(
    response: Response,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, str]:
    """Revoke all sessions for the user and clear cookie."""
    await run_in_threadpool(
        delete_user_sessions,
        user["id"],
    )
    clear_session_cookie(response)
    return {
        "status": "logged_out_all",
        "message": "All active sessions have been revoked.",
    }


# ============================================================
# ROOT & HEALTH CHECK
# ============================================================

@app.get("/", include_in_schema=False)
async def root() -> dict[str, Any]:
    return {
        "name": "FindexFlow API",
        "status": "online",
        "version": "0.3.0",
        "docs_url": "/docs",
        "health_url": "/api/health",
        "frontend_url": "http://localhost:3000",
        "message": "FindexFlow backend is running smoothly. Visit /docs for API documentation.",
    }


@app.get("/favicon.ico", include_in_schema=False)
async def favicon() -> Response:
    return Response(status_code=204)


_last_health_check_time: float = 0.0
_last_health_check_result: dict[str, Any] = {}
HEALTH_CHECK_TTL_SECONDS: float = 10.0


@app.get("/api/preview")
async def public_preview() -> dict[str, Any]:
    """Return read-only synthetic workspace data for unauthenticated Guest Preview Mode."""
    return get_public_preview_payload()


@app.get("/api/health")
async def health() -> dict[str, Any]:
    global _last_health_check_time, _last_health_check_result
    now = time.time()
    storage_status = get_storage_status()
    if _last_health_check_result and (now - _last_health_check_time) < HEALTH_CHECK_TTL_SECONDS:
        cached = {
            k: v
            for k, v in _last_health_check_result.items()
            if k != "database_warning"
        }
        return {**cached, **storage_status}

    try:
        ollama_ready, models, _ = await run_in_threadpool(
            check_ollama,
            OLLAMA_BASE_URL,
        )

        has_groq = bool(os.getenv("GROQ_API_KEY", "").strip())
        has_openai = bool(os.getenv("OPENAI_API_KEY", "").strip())
        active_model = models[0] if (has_groq or has_openai) and models else OLLAMA_MODEL_NAME

        result = {
            "status": "ok",
            "ollama_available": ollama_ready,
            "configured_model_available": (
                OLLAMA_MODEL_NAME in models or has_groq or has_openai
            ),
            "cloud_configured": has_groq or has_openai,
            "cloud_provider": "groq" if has_groq else ("openai" if has_openai else None),
            "active_model": active_model,
            "embedding_model": EMBEDDING_MODEL_NAME,
            **storage_status,
        }
        _last_health_check_time = now
        _last_health_check_result = result
        return result

    except Exception:
        logger.exception("Health check failed")

        return {
            "status": "degraded",
            "ollama_available": False,
            "configured_model_available": False,
            **storage_status,
        }


# ============================================================
# DOCUMENT APIs
# ============================================================

@app.get("/api/documents")
async def get_documents(
    user: dict[str, Any] = Depends(get_current_user),
) -> list[dict[str, Any]]:
    documents = await run_in_threadpool(
        list_documents,
        user_id=user["id"],
    )

    return [
        {
            "id": item["id"],
            "filename": item["filename"],
            "page_count": item["page_count"],
            "chunk_count": item["chunk_count"],
            "uploaded_at": item["uploaded_at"],
            "byte_size": item["byte_size"],
        }
        for item in documents
    ]


_INDEX_JOBS_LOCK = threading.Lock()
_INDEX_JOBS: dict[str, dict[str, Any]] = {}
_INDEX_JOB_TTL_SECONDS = 1800.0
_INDEX_EXECUTOR = ThreadPoolExecutor(max_workers=2, thread_name_prefix="findexflow-index")


def _prune_expired_jobs(now: float) -> None:
    """Drop finished indexing jobs older than TTL to keep memory bounded."""
    stale_ids = [
        jid
        for jid, job in _INDEX_JOBS.items()
        if job.get("status") != "processing"
        and (now - float(job.get("updated_at", 0.0))) > _INDEX_JOB_TTL_SECONDS
    ]
    for jid in stale_ids:
        _INDEX_JOBS.pop(jid, None)


def _format_public_document(document: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": document["id"],
        "filename": document["filename"],
        "page_count": document["page_count"],
        "chunk_count": document["chunk_count"],
        "uploaded_at": document["uploaded_at"],
        "byte_size": document["byte_size"],
    }


def _run_index_job(
    *,
    job_id: str,
    user_id: str,
    filename: str,
    file_bytes: bytes,
) -> None:
    """Execute document extraction, embedding, and DB persistence in a worker thread."""
    def _update(stage: str, current: int, total: int, message: str) -> None:
        with _INDEX_JOBS_LOCK:
            job = _INDEX_JOBS.get(job_id)
            if not job:
                return
            job["stage"] = stage
            job["current"] = current
            job["total"] = total
            job["message"] = message
            job["updated_at"] = time.time()

    try:
        embedding_model = _load_embedder(EMBEDDING_MODEL_NAME)
        result = _index_doc(
            filename=filename,
            file_bytes=file_bytes,
            model=embedding_model,
            user_id=user_id,
            progress_callback=_update,
        )
        document = result["document"]
        with _INDEX_JOBS_LOCK:
            job = _INDEX_JOBS.get(job_id)
            if job:
                job["status"] = result["status"]
                job["stage"] = "done"
                job["document"] = _format_public_document(document)
                job["message"] = "Document indexed." if result["status"] == "indexed" else "Document already indexed."
                job["updated_at"] = time.time()
    except ValueError as exc:
        with _INDEX_JOBS_LOCK:
            job = _INDEX_JOBS.get(job_id)
            if job:
                job["status"] = "failed"
                job["stage"] = "failed"
                job["error"] = str(exc)
                job["message"] = str(exc)
                job["updated_at"] = time.time()
    except Exception:
        logger.exception(
            "Background document indexing failed for %s | user_id=%s | job_id=%s",
            filename,
            user_id,
            job_id,
        )
        with _INDEX_JOBS_LOCK:
            job = _INDEX_JOBS.get(job_id)
            if job:
                job["status"] = "failed"
                job["stage"] = "failed"
                job["error"] = "Failed to index document. Check server logs."
                job["message"] = "Failed to index document. Check server logs."
                job["updated_at"] = time.time()


@app.post("/api/documents/upload")
async def upload_document(
    file: UploadFile = File(...),
    async_mode: bool = Query(False, alias="async"),
    user: dict[str, Any] = Depends(get_current_user),
) -> Any:
    is_demo = _is_demo_user(user)
    if is_demo:
        existing_docs = await run_in_threadpool(list_documents, user_id=user["id"])
        if len(existing_docs) >= DEMO_MAX_DOCUMENTS:
            raise HTTPException(
                status_code=403,
                detail=(
                    f"Demo workspace is limited to {DEMO_MAX_DOCUMENTS} documents. "
                    "Delete a demo file or create a free account for unlimited uploads."
                ),
            )

    raw_name = Path(
        (file.filename or "upload.pdf").replace("\\", "/")
    ).name
    filename = re.sub(r"[\x00-\x1f\x7f]+", "", raw_name)[:180] or "upload.pdf"

    ext = Path(filename).suffix.lower()
    allowed_extensions = {".pdf", ".docx", ".txt", ".md", ".markdown"}

    if ext not in allowed_extensions:
        raise HTTPException(
            status_code=415,
            detail="Only PDF, Word (.docx), and Text (.txt, .md) files are supported for upload.",
        )

    effective_max_bytes = DEMO_MAX_UPLOAD_BYTES if is_demo else MAX_UPLOAD_BYTES
    effective_max_mb = DEMO_MAX_UPLOAD_MB if is_demo else MAX_UPLOAD_MB

    try:
        file_bytes = await file.read(effective_max_bytes + 1)
    finally:
        await file.close()

    if not file_bytes:
        raise HTTPException(
            status_code=400,
            detail="The uploaded file is empty.",
        )

    if len(file_bytes) > effective_max_bytes:
        raise HTTPException(
            status_code=413,
            detail=f"File exceeds maximum upload limit of {effective_max_mb} MB.",
        )

    if ext == ".pdf" and not file_bytes.startswith(b"%PDF-"):
        raise HTTPException(
            status_code=415,
            detail="Please upload a valid PDF file.",
        )

    if ext == ".docx" and not file_bytes.startswith(b"PK"):
        raise HTTPException(
            status_code=415,
            detail="Please upload a valid Word (.docx) document.",
        )

    if ext in {".txt", ".md", ".markdown"} and b"\x00" in file_bytes[:1024]:
        raise HTTPException(
            status_code=415,
            detail="Binary content detected. Only valid plain text or markdown files are supported.",
        )

    if async_mode:
        job_id = str(uuid.uuid4())
        now = time.time()
        with _INDEX_JOBS_LOCK:
            _prune_expired_jobs(now)
            active_for_user = sum(
                1
                for j in _INDEX_JOBS.values()
                if j.get("user_id") == user["id"] and j.get("status") == "processing"
            )
            if active_for_user >= 4:
                raise HTTPException(
                    status_code=429,
                    detail="Too many concurrent uploads in progress. Please wait for current files to finish.",
                )
            _INDEX_JOBS[job_id] = {
                "job_id": job_id,
                "user_id": user["id"],
                "filename": filename,
                "status": "processing",
                "stage": "queued",
                "current": 0,
                "total": 0,
                "message": "Queued for indexing...",
                "document": None,
                "error": None,
                "updated_at": now,
            }
        _INDEX_EXECUTOR.submit(
            _run_index_job,
            job_id=job_id,
            user_id=user["id"],
            filename=filename,
            file_bytes=file_bytes,
        )
        return JSONResponse(
            status_code=202,
            content={
                "status": "processing",
                "job_id": job_id,
                "filename": filename,
                "message": "Queued for indexing...",
            },
        )

    try:
        embedding_model = await run_in_threadpool(
            _load_embedder,
            EMBEDDING_MODEL_NAME,
        )

        result = await run_in_threadpool(
            _index_doc,
            filename=filename,
            file_bytes=file_bytes,
            model=embedding_model,
            user_id=user["id"],
        )

    except ValueError as exc:
        raise HTTPException(
            status_code=400,
            detail=str(exc),
        ) from exc

    except Exception as exc:
        logger.exception(
            "Document indexing failed for %s | user_id=%s",
            filename,
            user["id"],
        )

        raise HTTPException(
            status_code=500,
            detail="Failed to index document. Check server logs.",
        ) from exc

    document = result["document"]

    return {
        "status": result["status"],
        "document": _format_public_document(document),
    }


@app.get("/api/documents/jobs/{job_id}")
async def get_upload_job_status(
    job_id: str,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    """Return indexing job progress/result strictly for the owning user."""
    with _INDEX_JOBS_LOCK:
        job = _INDEX_JOBS.get(job_id)
        if not job or job.get("user_id") != user["id"]:
            raise HTTPException(status_code=404, detail="Upload job not found.")
        return {
            "job_id": job["job_id"],
            "filename": job["filename"],
            "status": job["status"],
            "stage": job["stage"],
            "current": job["current"],
            "total": job["total"],
            "message": job["message"],
            "document": job["document"],
            "error": job["error"],
        }


@app.delete("/api/documents/clear")
async def clear_documents(
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    """Delete all documents and their chunks for the user."""
    count = await run_in_threadpool(
        clear_all_documents,
        user["id"],
    )
    return {
        "status": "cleared",
        "deleted_count": count,
    }


@app.delete("/api/documents/{document_id}")
async def remove_document(
    document_id: str,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, str]:

    deleted = await run_in_threadpool(
        delete_document,
        document_id,
        user_id=user["id"],
    )

    if not deleted:
        raise HTTPException(
            status_code=404,
            detail="Document not found.",
        )

    return {"status": "deleted"}


# ============================================================
# CONVERSATION APIs
# ============================================================

@app.post("/api/conversations")
async def new_conversation(
    request: ConversationCreateRequest,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:

    title = " ".join(request.title.split())

    if not title:
        raise HTTPException(
            status_code=422,
            detail="Conversation title cannot be empty.",
        )

    conversation = await run_in_threadpool(
        create_conversation,
        title,
        user_id=user["id"],
    )

    return {
        "status": "created",
        "id": conversation["id"],
        "conversation": conversation,
    }


@app.get("/api/conversations")
async def get_conversations(
    user: dict[str, Any] = Depends(get_current_user),
) -> list[dict[str, Any]]:

    conversations = await run_in_threadpool(
        list_conversations,
        user_id=user["id"],
    )

    return conversations


@app.get("/api/conversations/{conversation_id}")
async def get_conversation_details(
    conversation_id: str,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:

    conversation = await run_in_threadpool(
        get_conversation,
        conversation_id,
        user_id=user["id"],
    )

    if conversation is None:
        raise HTTPException(
            status_code=404,
            detail="Conversation not found.",
        )

    return conversation


@app.patch("/api/conversations/{conversation_id}")
async def update_conversation(
    conversation_id: str,
    request: ConversationRenameRequest,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:

    title = " ".join(request.title.split())

    if not title:
        raise HTTPException(
            status_code=422,
            detail="Conversation title cannot be empty.",
        )

    conversation = await run_in_threadpool(
        rename_conversation,
        conversation_id,
        title,
        user_id=user["id"],
    )

    if conversation is None:
        raise HTTPException(
            status_code=404,
            detail="Conversation not found.",
        )

    return {
        "status": "renamed",
        "conversation": conversation,
    }


@app.delete("/api/conversations/clear")
async def clear_conversations(
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    """Delete all conversations and messages for the user."""
    count = await run_in_threadpool(
        clear_all_conversations,
        user["id"],
    )
    return {
        "status": "cleared",
        "deleted_count": count,
    }


@app.delete("/api/conversations/{conversation_id}")
async def remove_conversation(
    conversation_id: str,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, str]:

    deleted = await run_in_threadpool(
        delete_conversation,
        conversation_id,
        user_id=user["id"],
    )

    if not deleted:
        raise HTTPException(
            status_code=404,
            detail="Conversation not found.",
        )

    return {"status": "deleted"}


# ============================================================
# RAG CHAT API
# ============================================================

async def _validate_selected_document_ids(
    request: ChatRequest,
    user_id: str,
) -> list[str] | None:
    """Normalize and verify ownership of requested document scope IDs."""
    raw_ids = (
        request.document_ids
        if request.document_ids
        else ([request.document_id] if request.document_id else [])
    )
    active_doc_ids = list(
        dict.fromkeys(str(did).strip() for did in raw_ids if str(did).strip())
    )
    if not active_doc_ids:
        return None
    for did in active_doc_ids:
        target_doc = await run_in_threadpool(
            get_document,
            did,
            user_id=user_id,
        )
        if target_doc is None:
            raise HTTPException(
                status_code=404,
                detail=f"Selected document '{did}' not found.",
            )
    return active_doc_ids


@app.post("/api/chat", response_model=ChatResponse)
async def chat(
    request: ChatRequest,
    user: dict[str, Any] = Depends(get_current_user),
) -> ChatResponse:

    request_started = time.perf_counter()

    question = request.question.strip()

    if not question:
        raise HTTPException(
            status_code=422,
            detail="Question cannot be empty.",
        )

    user_id = user["id"]
    _enforce_demo_chat_quota(user)

    logger.info(
        "Chat request started | user_id=%s | question=%s | "
        "top_k=%s | minimum_score=%.2f",
        user_id,
        question[:150],
        request.top_k,
        request.minimum_score,
    )

    # --------------------------------------------------------
    # Validate conversation ownership
    # --------------------------------------------------------

    if request.conversation_id:
        conversation = await run_in_threadpool(
            get_conversation,
            request.conversation_id,
            user_id=user_id,
        )

        if conversation is None:
            raise HTTPException(
                status_code=404,
                detail="Conversation not found.",
            )

    active_doc_ids = await _validate_selected_document_ids(request, user_id)

    # --------------------------------------------------------
    # Answer direct questions about FindexFlow / the assistant itself
    # --------------------------------------------------------

    if is_assistant_query(question):
        self_answer = get_assistant_self_answer(question)
        if request.conversation_id:
            await run_in_threadpool(
                add_message,
                request.conversation_id,
                "user",
                question,
                user_id=user_id,
            )
            await run_in_threadpool(
                add_message,
                request.conversation_id,
                "assistant",
                self_answer,
                [],
                user_id=user_id,
            )
        return ChatResponse(
            answer=self_answer,
            sources=[],
            model=OLLAMA_MODEL_NAME,
        )

    # --------------------------------------------------------
    # Load only this user's documents
    # --------------------------------------------------------

    documents_started = time.perf_counter()

    documents = await run_in_threadpool(
        list_documents,
        user_id=user_id,
    )

    logger.info(
        "Document lookup completed in %.3f seconds | user_id=%s",
        time.perf_counter() - documents_started,
        user_id,
    )

    if not documents:
        raise HTTPException(
            status_code=409,
            detail="Please upload and index at least one document first.",
        )

    mismatched_models = {
        item["embedding_model"]
        for item in documents
        if item["embedding_model"] != EMBEDDING_MODEL_NAME
    }

    if mismatched_models:
        raise HTTPException(
            status_code=409,
            detail=(
                "The embedding model has changed. "
                "Please delete existing documents and re-index."
            ),
        )

    # --------------------------------------------------------
    # Conversational context and message tracking
    # --------------------------------------------------------

    conversation_history: list[dict] = []
    if request.conversation_id:
        conv_data = await run_in_threadpool(
            get_conversation,
            request.conversation_id,
            user_id=user_id,
        )
        if conv_data and conv_data.get("messages"):
            conversation_history = list(conv_data["messages"])

        await run_in_threadpool(
            add_message,
            request.conversation_id,
            "user",
            question,
            user_id=user_id,
        )

    # Conversational query reformulation for follow-up questions
    retrieval_query = question
    followup_patterns = [
        r"\b(it|this|that|these|those|the second one|the first one|the last one|the other one)\b",
        r"\b(explain that|what about|how about|give an example|another one|more details)\b",
        r"\b(what does that mean|why is that|show me that)\b",
    ]
    is_followup = any(re.search(pat, question, re.IGNORECASE) for pat in followup_patterns) or len(question.split()) <= 4
    if is_followup and conversation_history:
        prev_user_queries = [
            m.get("content", "")
            for m in conversation_history
            if m.get("role") == "user"
        ]
        if prev_user_queries:
            last_query = prev_user_queries[-1].strip()
            retrieval_query = f"{last_query} {question}"

    try:
        # ----------------------------------------------------
        # Load embedding model
        # ----------------------------------------------------

        embedding_started = time.perf_counter()

        embedding_model = await run_in_threadpool(
            _load_embedder,
            EMBEDDING_MODEL_NAME,
        )

        embedding_time = time.perf_counter() - embedding_started

        logger.info(
            "Embedding model loaded in %.3f seconds",
            embedding_time,
        )

        # ----------------------------------------------------
        # Retrieve user-specific chunks
        # ----------------------------------------------------

        retrieval_started = time.perf_counter()

        candidates = await run_in_threadpool(
            _retrieve_docs,
            retrieval_query,
            model=embedding_model,
            top_k=request.top_k,
            user_id=user_id,
            document_ids=active_doc_ids,
        )

        retrieval_time = time.perf_counter() - retrieval_started

        logger.info(
            "Retrieval completed in %.3f seconds | candidates=%d",
            retrieval_time,
            len(candidates),
        )

        # ----------------------------------------------------
        # Smart Fallback & Similarity Threshold
        # ----------------------------------------------------

        top_bm25 = max((item.get("bm25_score", 0.0) for item in candidates), default=0.0)
        top_sem = max((item.get("score", 0.0) for item in candidates), default=0.0)

        # If a specific document was targeted but has poor relevance,
        # automatically fallback to searching across all user documents!
        if active_doc_ids and (not candidates or (top_bm25 < 1.5 and top_sem < 0.20)):
            logger.info("Filtered documents yielded low relevance. Falling back to library-wide search.")
            all_candidates = await run_in_threadpool(
                _retrieve_docs,
                retrieval_query,
                model=embedding_model,
                top_k=request.top_k,
                user_id=user_id,
                document_ids=None,
            )
            all_top_bm25 = max((item.get("bm25_score", 0.0) for item in all_candidates), default=0.0)
            all_top_sem = max((item.get("score", 0.0) for item in all_candidates), default=0.0)
            if all_top_bm25 > top_bm25 or all_top_sem > top_sem:
                candidates = all_candidates
                top_bm25 = all_top_bm25
                top_sem = all_top_sem

        effective_min_score = min(request.minimum_score, 0.15)

        sources = []
        for item in candidates:
            bm = item.get("bm25_score", 0.0)
            sem = item.get("score", 0.0)
            is_cont = item.get("is_continuation", False) or any(
                item.get("filename") == s.get("filename") and
                item.get("page_number") == s.get("page_number", 0) + 1
                for s in sources
            )

            # Prune noisy distractors when top candidate is a dominant match (never prune sequential continuation)
            if top_bm25 >= 6.0 and len(sources) >= 1 and not is_cont:
                if bm < top_bm25 * 0.35 and sem < 0.16:
                    continue

            # A chunk is relevant if it has keyword support, semantic similarity, or is sequential continuation
            if is_cont or bm >= 0.5 or sem >= effective_min_score:
                item["is_continuation"] = is_cont
                sources.append(item)

        # If candidates have zero keyword match and low semantic score, treat as out-of-domain
        if sources and all(s.get("bm25_score", 0.0) < 0.5 and s.get("score", 0.0) < 0.18 for s in sources):
            logger.info("Candidates below out-of-domain confidence floor. Treating as no relevant sources.")
            sources = []

        # ----------------------------------------------------
        # Log selected sources
        # ----------------------------------------------------

        logger.info(
            "Selected source count: %d",
            len(sources),
        )

        for index, source in enumerate(
            sources,
            start=1,
        ):
            logger.info(
                "Source [%d] | file=%s | page=%s | score=%.4f | chars=%d",
                index,
                source["filename"],
                source["page_number"],
                source["score"],
                len(source["text"]),
            )

        # ----------------------------------------------------
        # Generate answer
        # ----------------------------------------------------

        if not sources:
            logger.info("No relevant document sources found.")

        generation_started = time.perf_counter()

        logger.info(
            "Generation started | model=%s | source_count=%d",
            OLLAMA_MODEL_NAME,
            len(sources),
        )

        try:
            answer = await run_in_threadpool(
                generate_answer,
                question=question,
                sources=sources,
                base_url=OLLAMA_BASE_URL,
                model_name=OLLAMA_MODEL_NAME,
                history=conversation_history,
            )
        except Exception as llm_exc:
            if _is_demo_user(user):
                logger.info("Demo chat falling back to simulated AI response: %s", llm_exc)
                answer = build_simulated_demo_answer(question, sources)
            else:
                raise

        if _is_demo_user(user) and _is_llm_unavailable_text(answer):
            answer = build_simulated_demo_answer(question, sources)

        generation_time = time.perf_counter() - generation_started

        logger.info(
            "Generation completed in %.3f seconds",
            generation_time,
        )

        # ----------------------------------------------------
        # Build response
        # ----------------------------------------------------

        response = ChatResponse(
            answer=answer,
            sources=sources,
            model=OLLAMA_MODEL_NAME,
        )

        # ----------------------------------------------------
        # Save assistant response
        # ----------------------------------------------------

        if request.conversation_id:
            await run_in_threadpool(
                add_message,
                request.conversation_id,
                "assistant",
                answer,
                sources,
                user_id=user_id,
            )

        logger.info(
            (
                "Chat completed | total=%.3f seconds | "
                "embedding=%.3f | retrieval=%.3f | generation=%.3f"
            ),
            time.perf_counter() - request_started,
            embedding_time,
            retrieval_time,
            generation_time,
        )

        return response

    except HTTPException:
        raise

    except RuntimeError as exc:
        logger.exception("Chat generation failed")

        raise HTTPException(
            status_code=503,
            detail="AI answer generation is temporarily unavailable. Please try again.",
        ) from exc

    except Exception as exc:
        logger.exception("Chat request failed")

        raise HTTPException(
            status_code=500,
            detail=f"Failed to generate answer: {type(exc).__name__}. Check server logs.",
        ) from exc


@app.post("/api/chat/stream")
async def chat_stream(
    request: ChatRequest,
    user: dict[str, Any] = Depends(get_current_user),
):
    question = request.question.strip()

    if not question:
        raise HTTPException(
            status_code=422,
            detail="Question cannot be empty.",
        )

    user_id = user["id"]
    _enforce_demo_chat_quota(user)

    logger.info(
        "Chat stream request started | user_id=%s | question=%s | "
        "top_k=%s | minimum_score=%.2f",
        user_id,
        question[:150],
        request.top_k,
        request.minimum_score,
    )

    # 1. Validate conversation ownership
    if request.conversation_id:
        conversation = await run_in_threadpool(
            get_conversation,
            request.conversation_id,
            user_id=user_id,
        )

        if conversation is None:
            raise HTTPException(
                status_code=404,
                detail="Conversation not found.",
            )

    active_doc_ids = await _validate_selected_document_ids(request, user_id)

    # Handle direct questions about FindexFlow / the assistant itself cleanly (no unrelated doc retrieval)
    if is_assistant_query(question):
        self_answer = get_assistant_self_answer(question)
        if request.conversation_id:
            await run_in_threadpool(
                add_message,
                request.conversation_id,
                "user",
                question,
                user_id=user_id,
            )

        def self_event_generator():
            yield f"data: {json.dumps({'type': 'sources', 'sources': [], 'model': OLLAMA_MODEL_NAME})}\n\n"
            yield f"data: {json.dumps({'type': 'token', 'token': self_answer})}\n\n"
            if request.conversation_id and self_answer:
                add_message(
                    request.conversation_id,
                    "assistant",
                    self_answer,
                    [],
                    user_id=user_id,
                )
            yield f"data: {json.dumps({'type': 'done', 'full_text': self_answer, 'sources': []})}\n\n"

        return StreamingResponse(
            self_event_generator(),
            media_type="text/event-stream",
            headers={
                "Cache-Control": "no-cache",
                "Connection": "keep-alive",
                "X-Accel-Buffering": "no",
            },
        )

    # 2. Check user documents
    documents = await run_in_threadpool(
        list_documents,
        user_id=user_id,
    )

    if not documents:
        raise HTTPException(
            status_code=409,
            detail="Please upload and index at least one document first.",
        )

    mismatched_models = {
        item["embedding_model"]
        for item in documents
        if item["embedding_model"] != EMBEDDING_MODEL_NAME
    }

    if mismatched_models:
        raise HTTPException(
            status_code=409,
            detail=(
                "The embedding model has changed. "
                "Please delete existing documents and re-index."
            ),
        )

    # 3. Conversational context and message tracking
    conversation_history: list[dict] = []
    if request.conversation_id:
        conv_data = await run_in_threadpool(
            get_conversation,
            request.conversation_id,
            user_id=user_id,
        )
        if conv_data and conv_data.get("messages"):
            conversation_history = list(conv_data["messages"])

        await run_in_threadpool(
            add_message,
            request.conversation_id,
            "user",
            question,
            user_id=user_id,
        )

    # Conversational query reformulation for follow-up questions
    retrieval_query = question
    followup_patterns = [
        r"\b(it|this|that|these|those|the second one|the first one|the last one|the other one)\b",
        r"\b(explain that|what about|how about|give an example|another one|more details)\b",
        r"\b(what does that mean|why is that|show me that)\b",
    ]
    is_followup = any(re.search(pat, question, re.IGNORECASE) for pat in followup_patterns) or len(question.split()) <= 4
    if is_followup and conversation_history:
        prev_user_queries = [
            m.get("content", "")
            for m in conversation_history
            if m.get("role") == "user"
        ]
        if prev_user_queries:
            last_query = prev_user_queries[-1].strip()
            retrieval_query = f"{last_query} {question}"

    # 4. Load embedding model and retrieve sources
    embedding_model = await run_in_threadpool(
        _load_embedder,
        EMBEDDING_MODEL_NAME,
    )

    candidates = await run_in_threadpool(
        _retrieve_docs,
        retrieval_query,
        model=embedding_model,
        top_k=request.top_k,
        user_id=user_id,
        document_ids=active_doc_ids,
    )

    top_bm25 = max((item.get("bm25_score", 0.0) for item in candidates), default=0.0)
    top_sem = max((item.get("score", 0.0) for item in candidates), default=0.0)

    # If specific documents were targeted but have poor relevance,
    # automatically fallback to searching across all user documents!
    if active_doc_ids and (not candidates or (top_bm25 < 1.5 and top_sem < 0.20)):
        logger.info("Filtered documents yielded low relevance. Falling back to library-wide search.")
        all_candidates = await run_in_threadpool(
            _retrieve_docs,
            retrieval_query,
            model=embedding_model,
            top_k=request.top_k,
            user_id=user_id,
            document_ids=None,
        )
        all_top_bm25 = max((item.get("bm25_score", 0.0) for item in all_candidates), default=0.0)
        all_top_sem = max((item.get("score", 0.0) for item in all_candidates), default=0.0)
        if all_top_bm25 > top_bm25 or all_top_sem > top_sem:
            candidates = all_candidates
            top_bm25 = all_top_bm25
            top_sem = all_top_sem

    effective_min_score = min(request.minimum_score, 0.15)

    sources = []
    for item in candidates:
        bm = item.get("bm25_score", 0.0)
        sem = item.get("score", 0.0)
        is_cont = item.get("is_continuation", False) or any(
            item.get("filename") == s.get("filename") and
            item.get("page_number") == s.get("page_number", 0) + 1
            for s in sources
        )

        # Prune noisy distractors when top candidate has a solid keyword/semantic match (never prune sequential continuation)
        if (top_bm25 >= 2.5 or top_sem >= 0.25) and len(sources) >= 1 and not is_cont:
            if bm < top_bm25 * 0.35 and sem < 0.20:
                continue

        # A chunk is relevant if it has keyword support, semantic similarity, or is sequential continuation
        if is_cont or bm >= 0.5 or sem >= effective_min_score:
            item["is_continuation"] = is_cont
            sources.append(item)

        # Cap at requested top_k (plus at most 1 sequential continuation) for fast CPU inference
        if len(sources) >= request.top_k + (1 if any(s.get("is_continuation") for s in sources) else 0):
            break

    # Filter out spurious candidates when no semantic and no keyword match exists
    if sources and all(s.get("bm25_score", 0.0) < 0.5 and s.get("score", 0.0) < 0.18 for s in sources):
        logger.info("Candidates below out-of-domain confidence floor. Treating as no relevant sources.")
        sources = []

    clean_sources = [
        {
            "filename": str(s.get("filename", "")),
            "page_number": int(s.get("page_number", 1)),
            "text": str(s.get("text", "")),
            "score": float(s.get("score", 0.0)),
            "is_continuation": bool(s.get("is_continuation", False)),
        }
        for s in sources
    ]

    def event_generator():
        # First event: emit sources metadata
        yield f"data: {json.dumps({'type': 'sources', 'sources': clean_sources, 'model': OLLAMA_MODEL_NAME})}\n\n"

        accumulated: list[str] = []
        try:
            for token in generate_answer_stream(
                question=question,
                sources=clean_sources,
                base_url=OLLAMA_BASE_URL,
                model_name=OLLAMA_MODEL_NAME,
                history=conversation_history,
            ):
                accumulated.append(token)
                if not (_is_demo_user(user) and _is_llm_unavailable_text("".join(accumulated))):
                    yield f"data: {json.dumps({'type': 'token', 'token': token})}\n\n"

            raw_answer = "".join(accumulated)
            if _is_demo_user(user) and (not raw_answer.strip() or _is_llm_unavailable_text(raw_answer)):
                simulated = build_simulated_demo_answer(question, clean_sources)
                accumulated = [simulated]
                yield f"data: {json.dumps({'type': 'token', 'token': simulated})}\n\n"

            full_answer = strip_trailing_references("".join(accumulated)).strip()
            clean_ans = full_answer.lower()
            is_refusal = (
                "could not find the answer in the uploaded documents" in clean_ans
                or "not found in the uploaded documents" in clean_ans
                or "no relevant excerpts were found" in clean_ans
                or "no information found in the uploaded documents" in clean_ans
                or "not present in the uploaded documents" in clean_ans
            )
            effective_sources = [] if is_refusal else clean_sources

            # Save assistant message in DB
            if request.conversation_id and full_answer:
                add_message(
                    request.conversation_id,
                    "assistant",
                    full_answer,
                    effective_sources,
                    user_id=user_id,
                )

            yield f"data: {json.dumps({'type': 'done', 'full_text': full_answer, 'sources': effective_sources})}\n\n"

        except Exception:
            logger.exception("Error during answer streaming generation")
            yield f"data: {json.dumps({'type': 'error', 'error': 'Failed to generate answer. Please try again.'})}\n\n"

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )

