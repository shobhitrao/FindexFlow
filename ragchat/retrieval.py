
from __future__ import annotations

import logging
import re
from collections import Counter
from typing import TYPE_CHECKING, Any

import numpy as np

if TYPE_CHECKING:
    from sentence_transformers import SentenceTransformer

from .embeddings import encode_query
from .storage import get_all_chunks


logger = logging.getLogger("rag_chatbot")


# Reciprocal Rank Fusion constant.
RRF_K = 60

# Relative contribution of semantic and keyword rankings.
SEMANTIC_WEIGHT = 0.5
BM25_WEIGHT = 0.5

# BM25 parameters.
BM25_K1 = 1.5
BM25_B = 0.75


def _tokenize(text: str) -> list[str]:
    """Tokenize text while preserving technical terms."""

    if not isinstance(text, str):
        return []

    return re.findall(
        r"[a-zA-Z0-9_+#.-]+",
        text.lower(),
    )


def _bm25_scores(
    query: str,
    documents: list[str],
) -> np.ndarray:
    """Calculate BM25 relevance scores for document chunks."""

    document_tokens = [
        _tokenize(document)
        for document in documents
    ]

    query_tokens = _tokenize(query)

    if not document_tokens or not query_tokens:
        return np.zeros(len(documents), dtype=np.float32)

    document_count = len(document_tokens)

    document_lengths = [
        len(tokens)
        for tokens in document_tokens
    ]

    average_length = (
        sum(document_lengths) / document_count
        if document_count
        else 0.0
    )

    if average_length == 0:
        return np.zeros(document_count, dtype=np.float32)

    document_frequencies: Counter[str] = Counter()

    for tokens in document_tokens:
        document_frequencies.update(set(tokens))

    scores = np.zeros(
        document_count,
        dtype=np.float32,
    )

    query_frequency = Counter(query_tokens)

    for index, tokens in enumerate(document_tokens):

        term_frequencies = Counter(tokens)
        document_length = document_lengths[index]

        score = 0.0

        for term, query_count in query_frequency.items():

            frequency = term_frequencies.get(term, 0)

            if frequency == 0:
                continue

            document_frequency = document_frequencies[term]

            inverse_document_frequency = np.log(
                1.0
                + (
                    document_count
                    - document_frequency
                    + 0.5
                )
                / (
                    document_frequency + 0.5
                )
            )

            denominator = frequency + BM25_K1 * (
                1.0
                - BM25_B
                + BM25_B * document_length / average_length
            )

            term_score = (
                inverse_document_frequency
                * frequency
                * (BM25_K1 + 1.0)
                / denominator
            )

            score += term_score * query_count

        scores[index] = float(score)

    return scores


def _reciprocal_rank_fusion(
    semantic_scores: np.ndarray,
    bm25_scores: np.ndarray,
) -> np.ndarray:
    """Combine semantic and BM25 rankings using RRF."""

    count = len(semantic_scores)

    if count == 0:
        return np.array([], dtype=np.float32)

    semantic_order = np.argsort(
        -semantic_scores,
        kind="stable",
    )

    bm25_order = np.argsort(
        -bm25_scores,
        kind="stable",
    )

    semantic_ranks = np.empty(count, dtype=np.int32)
    bm25_ranks = np.empty(count, dtype=np.int32)

    semantic_ranks[semantic_order] = np.arange(
        1,
        count + 1,
    )

    bm25_ranks[bm25_order] = np.arange(
        1,
        count + 1,
    )

    fused_scores = (
        SEMANTIC_WEIGHT
        / (RRF_K + semantic_ranks)
        +
        BM25_WEIGHT
        / (RRF_K + bm25_ranks)
    )

    return fused_scores.astype(np.float32)


def retrieve(
    question: str,
    model: SentenceTransformer,
    top_k: int = 4,
    user_id: str | None = None,
    document_id: str | None = None,
) -> list[dict[str, Any]]:
    """
    Retrieve relevant PDF chunks using hybrid search.

    Combines:
    1. Semantic similarity using SentenceTransformers.
    2. Keyword relevance using BM25.
    3. Reciprocal Rank Fusion for final ranking.

    Explicit PHASE requests are restricted to matching chunks.

    Retrieval is restricted to the authenticated user's documents
    and optionally a specific document_id.

    The returned score remains the original semantic similarity
    so the existing API minimum_score threshold stays compatible.
    """

    if not isinstance(question, str) or not question.strip():
        return []

    if not user_id or not user_id.strip():
        raise ValueError("Authenticated user_id is required.")

    # Only retrieve chunks belonging to the authenticated user (and specific document if provided).
    rows = get_all_chunks(user_id=user_id, document_id=document_id)

    if not rows:
        return []

    try:
        query_vector = np.asarray(
            encode_query(model, question),
            dtype=np.float32,
        ).reshape(-1)

    except Exception:
        logger.exception("Query embedding generation failed.")
        raise

    if (
        query_vector.size == 0
        or not np.all(np.isfinite(query_vector))
    ):
        logger.warning("Invalid query embedding.")
        return []

    valid_rows: list[dict[str, Any]] = []
    vectors: list[np.ndarray] = []

    for row in rows:

        try:
            vector = np.frombuffer(
                row["embedding"],
                dtype=np.float32,
            )

            if (
                vector.shape != query_vector.shape
                or not np.all(np.isfinite(vector))
            ):
                continue

            text = row.get("text", "")

            if not isinstance(text, str) or not text.strip():
                continue

            valid_rows.append(row)
            vectors.append(vector)

        except (KeyError, TypeError, ValueError):
            logger.warning(
                "Skipping invalid stored chunk."
            )
            continue

    if not vectors:
        logger.warning("No valid document embeddings found.")
        return []

    matrix = np.vstack(vectors)

    semantic_scores = matrix @ query_vector

    # --------------------------------------------------------
    # Explicit PHASE filtering
    # --------------------------------------------------------

    phase_match = re.search(
        r"\bphase\s*[-:]?\s*(\d+)\b",
        question,
        re.IGNORECASE,
    )

    candidate_indices = np.arange(
        len(valid_rows),
        dtype=int,
    )

    if phase_match:

        requested_phase = int(phase_match.group(1))

        phase_pattern = re.compile(
            rf"\bphase\s*[-:]?\s*{requested_phase}\b",
            re.IGNORECASE,
        )

        matching_indices = [
            index
            for index, row in enumerate(valid_rows)
            if phase_pattern.search(row["text"])
        ]

        if not matching_indices:

            logger.info(
                "PHASE %d: no matching chunks found.",
                requested_phase,
            )

            return []

        candidate_indices = np.asarray(
            matching_indices,
            dtype=int,
        )

        logger.info(
            "PHASE %d: %d matching chunks found.",
            requested_phase,
            len(matching_indices),
        )

    # --------------------------------------------------------
    # Candidate documents
    # --------------------------------------------------------

    candidate_rows = [
        valid_rows[int(index)]
        for index in candidate_indices
    ]

    candidate_texts = [
        row["text"]
        for row in candidate_rows
    ]

    candidate_semantic_scores = semantic_scores[
        candidate_indices
    ]

    # --------------------------------------------------------
    # BM25 keyword search
    # --------------------------------------------------------

    keyword_scores = _bm25_scores(
        question,
        candidate_texts,
    )

    # --------------------------------------------------------
    # Hybrid ranking using RRF
    # --------------------------------------------------------

    fused_scores = _reciprocal_rank_fusion(
        candidate_semantic_scores,
        keyword_scores,
    )

    ranked_positions = np.argsort(
        -fused_scores,
        kind="stable",
    )

    selected_positions = ranked_positions[
        :max(1, int(top_k))
    ]

    # --------------------------------------------------------
    # Prepare results
    # --------------------------------------------------------

    results: list[dict[str, Any]] = []

    for position in selected_positions:

        row = candidate_rows[int(position)]

        semantic_score = float(
            candidate_semantic_scores[int(position)]
        )

        results.append(
            {
                "filename": row["filename"],
                "page_number": int(row["page_number"]),
                "text": row["text"],
                "score": semantic_score,
                "bm25_score": float(keyword_scores[int(position)]),
                "fused_score": float(fused_scores[int(position)]),
            }
        )

    logger.info(
        "Hybrid retrieval completed | "
        "user_id=%s | total_chunks=%d | candidates=%d | returned=%d",
        user_id,
        len(valid_rows),
        len(candidate_rows),
        len(results),
    )

    for rank, position in enumerate(selected_positions, start=1):

        logger.info(
            "Hybrid result [%d] | page=%s | semantic=%.4f | "
            "bm25=%.4f | rrf=%.6f",
            rank,
            candidate_rows[int(position)]["page_number"],
            float(candidate_semantic_scores[int(position)]),
            float(keyword_scores[int(position)]),
            float(fused_scores[int(position)]),
        )

    return results
