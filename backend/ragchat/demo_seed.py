"""
FindexFlow - AI Knowledge Workspace
backend/ragchat/demo_seed.py

Synthetic sample documents, pre-seeded demo conversations, and clearly labeled
simulated AI fallback for isolated recruiter/visitor demo sessions.
"""

from __future__ import annotations

import hashlib
import uuid
from typing import Any

from .embeddings import encode_passages, load_embedding_model
from .storage import add_message, create_conversation, save_document


DEMO_DOCUMENTS: list[dict[str, Any]] = [
    {
        "filename": "Q3_2026_SaaS_Financial_Report.md",
        "pages": [
            {
                "page_number": 1,
                "text": (
                    "# Q3 2026 SaaS Financial & Operational Report\n\n"
                    "## 1. Executive Summary\n"
                    "Annual Recurring Revenue (ARR) reached $48.6M in Q3 2026, representing a 34% year-over-year increase "
                    "driven by enterprise expansion and AI workspace adoption. Net Dollar Retention (NDR) held strong at 118%, "
                    "while Gross Margin improved by 210 basis points to 81.4% due to hybrid embedding optimizations and "
                    "inference caching.\n\n"
                    "### Key Financial Highlights\n"
                    "- **Ending ARR**: $48.6M (+34% YoY, +8.2% QoQ)\n"
                    "- **Net Dollar Retention (NDR)**: 118% across enterprise cohorts\n"
                    "- **Gross Margin**: 81.4% (up from 79.3% in Q2 2026)\n"
                    "- **Enterprise Customers (>$50k ARR)**: 312 accounts (+29 net new)"
                ),
            },
            {
                "page_number": 2,
                "text": (
                    "## 2. Revenue Breakdown & Unit Economics\n"
                    "Enterprise tier subscriptions accounted for 68% of total Q3 revenue ($8.26M quarterly), while "
                    "Pro self-serve teams contributed 24% ($2.92M) and API usage add-ons contributed 8% ($0.97M). "
                    "Customer Acquisition Cost (CAC) payback period shortened from 14.2 months to 11.8 months, "
                    "supported by product-led onboarding and instant workspace templates.\n\n"
                    "### Regional Performance\n"
                    "- **North America**: 58% of ARR ($28.2M)\n"
                    "- **EMEA**: 27% of ARR ($13.1M)\n"
                    "- **APAC**: 15% of ARR ($7.3M, fastest growing region at +47% YoY)"
                ),
            },
            {
                "page_number": 3,
                "text": (
                    "## 3. Cash Flow & Q4 2026 Guidance\n"
                    "Free Cash Flow (FCF) turned positive at $1.45M (11.9% FCF margin), marking the second consecutive "
                    "quarter of positive operating cash generation. Cash and short-term marketable securities closed Q3 "
                    "at $39.4M with zero long-term debt.\n\n"
                    "### Q4 2026 Outlook\n"
                    "Management projects Q4 revenue between $13.0M and $13.4M and ending FY2026 ARR of $52.5M to $53.2M, "
                    "prioritizing SOC 2 Type II automation and multi-region vector indexing."
                ),
            },
        ],
    },
    {
        "filename": "FindexFlow_RAG_Architecture_Spec.md",
        "pages": [
            {
                "page_number": 1,
                "text": (
                    "# FindexFlow RAG Architecture Specification\n\n"
                    "## 1. Hybrid Retrieval Pipeline\n"
                    "FindexFlow combines dense semantic vector similarity with sparse BM25 lexical scoring to maximize "
                    "recall on both conceptual queries and exact technical identifiers (such as error codes, SQL clauses, "
                    "and financial metrics). Candidate chunks are scored independently and fused using Reciprocal Rank "
                    "Fusion (RRF) before applying a confidence floor to filter out-of-domain distractors."
                ),
            },
            {
                "page_number": 2,
                "text": (
                    "## 2. Document Chunking & Embedding Strategy\n"
                    "Uploaded PDF, DOCX, TXT, and Markdown files are parsed page-by-page to preserve exact page provenance. "
                    "Text is segmented into overlapping windows of 400 tokens with a 60-token overlap so definitions, tables, "
                    "and multi-paragraph explanations remain intact across boundaries. Embeddings are stored as normalized "
                    "float32 vectors in PostgreSQL/SQLite and optionally backed up to S3-compatible object storage."
                ),
            },
            {
                "page_number": 3,
                "text": (
                    "## 3. Multi-Tenant Isolation & Grounded Citations\n"
                    "Every document, chunk, conversation, and background indexing job is strictly scoped by `user_id` "
                    "at the database query layer. Prompts instruct the language model to cite inline bracket references "
                    "([1], [2]) corresponding to retrieved passages and refuse queries when supporting evidence is absent "
                    "from the user's library."
                ),
            },
        ],
    },
    {
        "filename": "Enterprise_Security_Compliance_Playbook.md",
        "pages": [
            {
                "page_number": 1,
                "text": (
                    "# Enterprise Security & Compliance Playbook\n\n"
                    "## 1. Access Control & Session Hardening\n"
                    "All user passwords are hashed using Argon2id via `pwdlib`. Session tokens are generated with 48 bytes "
                    "of cryptographic randomness (`secrets.token_urlsafe(48)`), and only their SHA-256 digests are persisted "
                    "in the `sessions` table. Cookies are configured with `HttpOnly`, `SameSite`, and `Secure` attributes "
                    "in hosted HTTPS environments, alongside strict CSRF origin validation on state-changing requests."
                ),
            },
            {
                "page_number": 2,
                "text": (
                    "## 2. Rate Limiting, Upload Validation & Demo Sandboxing\n"
                    "Authentication and heavy AI endpoints enforce sliding-window IP rate limits and failed-login lockouts. "
                    "Uploaded files undergo magic-byte verification (`%PDF-` for PDFs, `PK` for DOCX, null-byte checks for "
                    "plain text) and ZIP-bomb decompression caps. Recruiter demo sessions run in isolated per-visitor "
                    "sandboxes with `role='demo'`, capped upload quotas, and automatic expiration cleanup."
                ),
            },
        ],
    },
]


def seed_demo_workspace(
    user_id: str,
    embedding_model_name: str,
    embedder: Any = None,
) -> dict[str, int]:
    """Populate an isolated demo user's workspace with synthetic documents and sample chats."""
    model = embedder or load_embedding_model(embedding_model_name)

    saved_docs: dict[str, dict[str, Any]] = {}
    for doc_spec in DEMO_DOCUMENTS:
        filename = doc_spec["filename"]
        pages = doc_spec["pages"]
        full_text = "\n\n".join(p["text"] for p in pages)
        raw_bytes = full_text.encode("utf-8")
        sha256 = hashlib.sha256(f"{user_id}:{filename}".encode("utf-8")).hexdigest()
        doc_id = str(uuid.uuid4())

        chunks = [
            {"page_number": p["page_number"], "text": p["text"]}
            for p in pages
        ]
        embeddings = encode_passages(model, [c["text"] for c in chunks])

        saved = save_document(
            document_id=doc_id,
            filename=filename,
            sha256=sha256,
            page_count=len(pages),
            chunks=chunks,
            embeddings=embeddings,
            embedding_model=embedding_model_name,
            byte_size=len(raw_bytes),
            user_id=user_id,
        )
        saved_docs[filename] = saved

    # Seed 2 realistic sample conversations with grounded citations
    fin_pages = DEMO_DOCUMENTS[0]["pages"]
    conv1 = create_conversation(
        title="Q3 ARR & Net Dollar Retention Analysis",
        user_id=user_id,
    )
    add_message(
        conv1["id"],
        "user",
        "What were the Q3 2026 ARR, Net Dollar Retention, and Gross Margin?",
        user_id=user_id,
    )
    add_message(
        conv1["id"],
        "assistant",
        (
            "### Q3 2026 Key SaaS Metrics\n"
            "According to the **Q3 2026 SaaS Financial & Operational Report**, the core performance metrics were:\n\n"
            "- **Ending ARR**: **$48.6M**, up **34% YoY** (+8.2% QoQ) [1]\n"
            "- **Net Dollar Retention (NDR)**: **118%** across enterprise cohorts [1]\n"
            "- **Gross Margin**: **81.4%**, improving by 210 basis points from 79.3% in Q2 2026 due to hybrid embedding optimizations and inference caching [1]\n"
            "- **Free Cash Flow**: Positive at **$1.45M** (11.9% FCF margin) with **$39.4M** in cash and zero long-term debt [2]"
        ),
        sources=[
            {
                "filename": "Q3_2026_SaaS_Financial_Report.md",
                "page_number": 1,
                "text": fin_pages[0]["text"],
                "score": 0.94,
            },
            {
                "filename": "Q3_2026_SaaS_Financial_Report.md",
                "page_number": 3,
                "text": fin_pages[2]["text"],
                "score": 0.82,
            },
        ],
        user_id=user_id,
    )

    arch_pages = DEMO_DOCUMENTS[1]["pages"]
    conv2 = create_conversation(
        title="Hybrid Search & Chunking Architecture",
        user_id=user_id,
    )
    add_message(
        conv2["id"],
        "user",
        "How does FindexFlow handle document chunking and hybrid retrieval?",
        user_id=user_id,
    )
    add_message(
        conv2["id"],
        "assistant",
        (
            "### FindexFlow Retrieval & Chunking Design\n"
            "- **Hybrid Retrieval**: Combines dense semantic vector similarity with sparse BM25 lexical scoring, fused via **Reciprocal Rank Fusion (RRF)** and a confidence floor to remove out-of-domain distractors [1].\n"
            "- **Chunking Strategy**: Documents are parsed page-by-page to preserve provenance and segmented into **400-token windows** with a **60-token overlap** [2].\n"
            "- **Multi-Tenant Isolation**: Every document, chunk, and conversation is strictly scoped by `user_id` at the database layer [3]."
        ),
        sources=[
            {
                "filename": "FindexFlow_RAG_Architecture_Spec.md",
                "page_number": 1,
                "text": arch_pages[0]["text"],
                "score": 0.92,
            },
            {
                "filename": "FindexFlow_RAG_Architecture_Spec.md",
                "page_number": 2,
                "text": arch_pages[1]["text"],
                "score": 0.89,
            },
            {
                "filename": "FindexFlow_RAG_Architecture_Spec.md",
                "page_number": 3,
                "text": arch_pages[2]["text"],
                "score": 0.81,
            },
        ],
        user_id=user_id,
    )

    return {
        "documents_seeded": len(saved_docs),
        "conversations_seeded": 2,
    }


def get_public_preview_payload() -> dict[str, Any]:
    """Return read-only synthetic preview data for unauthenticated guest visitors."""
    base_ts = "2026-10-15T10:30:00Z"
    docs: list[dict[str, Any]] = []
    doc_previews: dict[str, Any] = {}

    for idx, doc_spec in enumerate(DEMO_DOCUMENTS, start=1):
        doc_id = f"preview-doc-{idx}"
        pages = doc_spec["pages"]
        full_text = "\n\n".join(p["text"] for p in pages)
        docs.append(
            {
                "id": doc_id,
                "filename": doc_spec["filename"],
                "page_count": len(pages),
                "chunk_count": len(pages),
                "uploaded_at": base_ts,
                "byte_size": len(full_text.encode("utf-8")),
            }
        )
        doc_previews[doc_id] = {
            "id": doc_id,
            "filename": doc_spec["filename"],
            "pages": pages,
        }

    fin_pages = DEMO_DOCUMENTS[0]["pages"]
    arch_pages = DEMO_DOCUMENTS[1]["pages"]

    conv1_messages = [
        {
            "role": "user",
            "content": "What were the Q3 2026 ARR, Net Dollar Retention, and Gross Margin?",
            "created_at": "2026-10-15T10:31:00Z",
        },
        {
            "role": "assistant",
            "content": (
                "### Q3 2026 Key SaaS Metrics\n"
                "According to the **Q3 2026 SaaS Financial & Operational Report**, the core performance metrics were:\n\n"
                "- **Ending ARR**: **$48.6M**, up **34% YoY** (+8.2% QoQ) [1]\n"
                "- **Net Dollar Retention (NDR)**: **118%** across enterprise cohorts [1]\n"
                "- **Gross Margin**: **81.4%**, improving by 210 basis points from 79.3% in Q2 2026 due to hybrid embedding optimizations and inference caching [1]\n"
                "- **Free Cash Flow**: Positive at **$1.45M** (11.9% FCF margin) with **$39.4M** in cash and zero long-term debt [2]"
            ),
            "sources": [
                {
                    "filename": "Q3_2026_SaaS_Financial_Report.md",
                    "page_number": 1,
                    "text": fin_pages[0]["text"],
                    "score": 0.94,
                },
                {
                    "filename": "Q3_2026_SaaS_Financial_Report.md",
                    "page_number": 3,
                    "text": fin_pages[2]["text"],
                    "score": 0.82,
                },
            ],
            "created_at": "2026-10-15T10:31:04Z",
        },
    ]

    conv2_messages = [
        {
            "role": "user",
            "content": "How does FindexFlow handle document chunking and hybrid retrieval?",
            "created_at": "2026-10-15T10:35:00Z",
        },
        {
            "role": "assistant",
            "content": (
                "### FindexFlow Retrieval & Chunking Design\n"
                "- **Hybrid Retrieval**: Combines dense semantic vector similarity with sparse BM25 lexical scoring, fused via **Reciprocal Rank Fusion (RRF)** and a confidence floor to remove out-of-domain distractors [1].\n"
                "- **Chunking Strategy**: Documents are parsed page-by-page to preserve provenance and segmented into **400-token windows** with a **60-token overlap** [2].\n"
                "- **Multi-Tenant Isolation**: Every document, chunk, and conversation is strictly scoped by `user_id` at the database layer [3]."
            ),
            "sources": [
                {
                    "filename": "FindexFlow_RAG_Architecture_Spec.md",
                    "page_number": 1,
                    "text": arch_pages[0]["text"],
                    "score": 0.92,
                },
                {
                    "filename": "FindexFlow_RAG_Architecture_Spec.md",
                    "page_number": 2,
                    "text": arch_pages[1]["text"],
                    "score": 0.89,
                },
                {
                    "filename": "FindexFlow_RAG_Architecture_Spec.md",
                    "page_number": 3,
                    "text": arch_pages[2]["text"],
                    "score": 0.81,
                },
            ],
            "created_at": "2026-10-15T10:35:05Z",
        },
    ]

    conversations = [
        {
            "id": "preview-conv-1",
            "title": "Q3 ARR & Net Dollar Retention Analysis",
            "created_at": "2026-10-15T10:31:00Z",
            "updated_at": "2026-10-15T10:31:04Z",
            "message_count": len(conv1_messages),
        },
        {
            "id": "preview-conv-2",
            "title": "Hybrid Search & Chunking Architecture",
            "created_at": "2026-10-15T10:35:00Z",
            "updated_at": "2026-10-15T10:35:05Z",
            "message_count": len(conv2_messages),
        },
    ]

    return {
        "preview": True,
        "documents": docs,
        "conversations": conversations,
        "conversation_details": {
            "preview-conv-1": {
                "id": "preview-conv-1",
                "title": "Q3 ARR & Net Dollar Retention Analysis",
                "messages": conv1_messages,
            },
            "preview-conv-2": {
                "id": "preview-conv-2",
                "title": "Hybrid Search & Chunking Architecture",
                "messages": conv2_messages,
            },
        },
        "document_previews": doc_previews,
    }


def build_simulated_demo_answer(question: str, sources: list[dict[str, Any]]) -> str:
    """Synthesize a clearly labeled simulated AI response grounded in retrieved chunks."""
    if not sources:
        return (
            "> **[Simulated Demo AI]** — Live LLM inference is not configured in this environment.\n\n"
            "I could not find the answer in the uploaded documents."
        )

    bullets: list[str] = []
    for idx, src in enumerate(sources[:4], start=1):
        raw_text = str(src.get("text", "")).strip()
        # Extract the most informative non-heading lines from the chunk
        lines = [
            ln.strip()
            for ln in raw_text.splitlines()
            if ln.strip() and not ln.strip().startswith("#")
        ]
        snippet = " ".join(lines)[:320].strip()
        if len(" ".join(lines)) > 320:
            snippet = snippet.rsplit(" ", 1)[0] + "..."
        filename = str(src.get("filename", "Document"))
        page = int(src.get("page_number", 1))
        bullets.append(f"- **{filename} (Page {page})** [{idx}]: {snippet}")

    return (
        "> **[Simulated Demo AI]** — Live LLM inference is unavailable in this environment; "
        "this grounded summary was synthesized directly from the top hybrid-search matches.\n\n"
        f"### Grounded Findings for: \"{question.strip()[:120]}\"\n"
        + "\n".join(bullets)
    )
