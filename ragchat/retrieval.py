
from __future__ import annotations

import logging
import re

import numpy as np
from sentence_transformers import SentenceTransformer

from .embeddings import encode_query
from .storage import get_all_chunks


logger = logging.getLogger("rag_chatbot")


def retrieve(
    question: str,
    model: SentenceTransformer,
    top_k: int = 4,
) -> list[dict]:
    """
    Retrieve relevant PDF chunks.

    For explicit PHASE questions, prioritize chunks that
    mention the requested phase.

    Returns original semantic similarity scores so the API
    can apply its minimum_score threshold.
    """

    rows = get_all_chunks()

    if not rows:
        return []

    query_vector = np.asarray(
        encode_query(model, question),
        dtype=np.float32,
    ).reshape(-1)

    if query_vector.size == 0:
        return []

    valid_rows: list[dict] = []
    vectors: list[np.ndarray] = []

    for row in rows:
        vector = np.frombuffer(
            row["embedding"],
            dtype=np.float32,
        )

        if (
            vector.shape != query_vector.shape
            or not np.all(np.isfinite(vector))
        ):
            continue

        valid_rows.append(row)
        vectors.append(vector)

    if not vectors:
        return []

    matrix = np.vstack(vectors)

    semantic_scores = matrix @ query_vector

    # Detect explicit PHASE requests.
    phase_match = re.search(
        r"\bphase\s*[-:]?\s*(\d+)\b",
        question,
        re.IGNORECASE,
    )

    candidate_indices = np.arange(len(valid_rows))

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

        if matching_indices:
            candidate_indices = np.asarray(
                matching_indices,
                dtype=int,
            )

            logger.info(
                "PHASE %d: %d matching chunks found",
                requested_phase,
                len(matching_indices),
            )

        else:
            logger.info(
                "PHASE %d: no matching chunks found",
                requested_phase,
            )

            # Never substitute another phase when the
            # explicitly requested phase is missing.
            return []

    # Rank eligible chunks by semantic similarity.
    ranked_indices = sorted(
        candidate_indices,
        key=lambda index: float(semantic_scores[index]),
        reverse=True,
    )

    selected_indices = ranked_indices[:max(1, int(top_k))]

    results: list[dict] = []

    for index in selected_indices:
        row = valid_rows[int(index)]

        results.append(
            {
                "filename": row["filename"],
                "page_number": int(row["page_number"]),
                "text": row["text"],
                "score": float(semantic_scores[index]),
            }
        )

    return results
