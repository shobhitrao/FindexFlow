
"""
FindexFlow - AI Knowledge Workspace
backend/ragchat/chunker.py

Document chunking engine for FindexFlow.
"""

from __future__ import annotations

import logging

from .config import CHUNK_OVERLAP_TOKENS, CHUNK_TOKEN_LIMIT


logger = logging.getLogger("findexflow")


def _split_text(text: str, tokenizer=None) -> list[str]:
    """Split text into overlapping token chunks."""

    if not isinstance(text, str) or not text.strip():
        return []

    if CHUNK_TOKEN_LIMIT < 1:
        raise ValueError("CHUNK_TOKEN_LIMIT must be positive.")

    if not 0 <= CHUNK_OVERLAP_TOKENS < CHUNK_TOKEN_LIMIT:
        raise ValueError(
            "CHUNK_OVERLAP_TOKENS must be non-negative and smaller "
            "than CHUNK_TOKEN_LIMIT."
        )

    if tokenizer is None or not hasattr(tokenizer, "encode"):
        import re
        tokens = re.findall(r"\S+|\n+", text)
        if not tokens:
            return []
        chunks: list[str] = []
        start = 0
        while start < len(tokens):
            end = min(start + CHUNK_TOKEN_LIMIT, len(tokens))
            chunk_tokens = tokens[start:end]
            chunk_parts: list[str] = []
            for t in chunk_tokens:
                if "\n" in t:
                    chunk_parts.append(t)
                else:
                    if chunk_parts and not chunk_parts[-1].endswith(("\n", " ")):
                        chunk_parts.append(" ")
                    chunk_parts.append(t)
            chunk = "".join(chunk_parts).strip()
            if chunk:
                chunks.append(chunk)
            if end >= len(tokens):
                break
            start = end - CHUNK_OVERLAP_TOKENS
        return chunks

    token_ids = tokenizer.encode(
        text,
        add_special_tokens=False,
    )

    if not token_ids:
        return []

    chunks: list[str] = []
    start = 0

    while start < len(token_ids):
        end = min(
            start + CHUNK_TOKEN_LIMIT,
            len(token_ids),
        )

        chunk = tokenizer.decode(
            token_ids[start:end],
            skip_special_tokens=True,
            clean_up_tokenization_spaces=True,
        ).strip()

        if chunk:
            chunks.append(chunk)

        if end >= len(token_ids):
            break

        start = end - CHUNK_OVERLAP_TOKENS

    return chunks


def chunk_pages(
    pages: list[dict],
    tokenizer=None,
) -> list[dict]:
    """
    Split extracted PDF pages into overlapping chunks.

    Each returned chunk retains its original page number
    for source citations.
    """

    chunks: list[dict] = []

    for page in pages:
        if not isinstance(page, dict):
            logger.warning("Skipping an invalid page entry.")
            continue

        text = page.get("text", "")
        page_number = page.get("page_number")

        if not isinstance(text, str) or not text.strip():
            continue

        if page_number is None:
            logger.warning(
                "Skipping a page without a page number."
            )
            continue

        try:
            page_number = int(page_number)
        except (TypeError, ValueError):
            logger.warning(
                "Skipping a page with an invalid page number: %r",
                page_number,
            )
            continue

        if page_number < 1:
            logger.warning(
                "Skipping an invalid page number: %s",
                page_number,
            )
            continue

        for text_chunk in _split_text(text, tokenizer):
            chunks.append(
                {
                    "page_number": page_number,
                    "text": text_chunk,
                }
            )

    return chunks
