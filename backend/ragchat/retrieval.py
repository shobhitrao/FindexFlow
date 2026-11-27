
"""
FindexFlow - AI Knowledge Workspace
backend/ragchat/retrieval.py

Hybrid Reciprocal Rank Fusion (RRF) retrieval engine combining semantic embeddings and BM25.
"""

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


logger = logging.getLogger("findexflow")


# Reciprocal Rank Fusion constant calibrated for focused corpora.
RRF_K = 20

# Relative contribution of semantic and keyword rankings.
SEMANTIC_WEIGHT = 0.5
BM25_WEIGHT = 0.5

# BM25 parameters.
BM25_K1 = 1.5
BM25_B = 0.75

# Safe English conversational words that never collide with SQL, Python, C++, or technical syntax.
# Notice: 'where', 'having', 'from', 'into', 'order', 'group', 'by', 'like', 'as', 'in', 'or', 'not',
# 'and', 'between', 'all', 'any', 'for', 'while', 'do', 'with', 'is', 'null' are explicitly preserved!
_BM25_STOP_WORDS = {
    "a", "an", "the", "this", "that", "these", "those",
    "i", "me", "my", "myself", "we", "our", "ours", "ourselves",
    "you", "your", "yours", "yourself", "yourselves",
    "he", "him", "his", "himself", "she", "her", "hers", "herself",
    "it", "its", "itself", "they", "them", "their", "theirs", "themselves",
    "what", "which", "who", "whom", "whose", "why", "how",
    "am", "is", "are", "was", "were", "be", "been", "being",
    "to", "of", "by", "at", "about",
}

# Conversational question framework words downweighted so domain technical nouns/entities dominate BM25 scoring.
_FRAMEWORK_WORDS = {
    "difference", "different", "differ", "between",
    "explain", "explaining", "explanation",
    "what", "how", "why", "when",
    "compare", "comparison", "versus", "vs",
    "define", "definition", "overview", "describe", "description",
    "give", "show", "provide", "list", "detail", "details",
}


def _stem(token: str) -> str:
    """Lightweight English stemmer for SQL and technical keywords (plurals and common suffixes)."""
    t = token.lower()
    if len(t) <= 3:
        return t
    if t.endswith("ies") and len(t) > 4:
        return t[:-3] + "y"
    if t.endswith("es") and len(t) > 3:
        if t.endswith(("shes", "ches", "sses", "xes", "zes")):
            return t[:-2]
        return t[:-1]
    if t.endswith("s") and not t.endswith("ss") and len(t) > 3:
        return t[:-1]
    return t


def _tokenize(text: str, filter_stops: bool = True, stem: bool = False) -> list[str]:
    """Tokenize text while preserving technical terms, stripping punctuation, and filtering stop words."""

    if not isinstance(text, str):
        return []

    raw_tokens = re.findall(
        r"[a-zA-Z0-9_+#.-]+",
        text.lower(),
    )
    tokens = []
    for t in raw_tokens:
        clean = t.strip(".,;:!?()[]{}'\"`~\\/")
        if clean:
            tokens.append(_stem(clean) if stem else clean)

    if filter_stops:
        filtered = [t for t in tokens if t not in _BM25_STOP_WORDS]
        # Keep non-stopword tokens if any exist; only fallback if query consists entirely of stop words
        return filtered if filtered else tokens
    return tokens


def _bm25_scores(
    query: str,
    documents: list[str],
) -> np.ndarray:
    """Calculate BM25 relevance scores with term coordination, stemming, and framework calibration."""

    document_tokens = [
        _tokenize(document, stem=True)
        for document in documents
    ]

    query_tokens = _tokenize(query, stem=True)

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
    unique_query_terms = set(query_tokens)

    for index, tokens in enumerate(document_tokens):

        term_frequencies = Counter(tokens)
        document_length = document_lengths[index]

        score = 0.0
        matched_distinct_terms = 0

        for term, query_count in query_frequency.items():

            frequency = term_frequencies.get(term, 0)

            if frequency == 0:
                continue

            matched_distinct_terms += 1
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

            # Technical terms carry full weight; question boilerplate carries calibrated weight
            term_weight = 0.35 if term in _FRAMEWORK_WORDS else 1.25

            term_score = (
                inverse_document_frequency
                * frequency
                * (BM25_K1 + 1.0)
                / denominator
            )

            score += term_score * query_count * term_weight

        # Lucene coordination factor: reward chunks that match multiple distinct query terms
        coord = (
            (matched_distinct_terms / len(unique_query_terms)) ** 1.3
            if unique_query_terms
            else 1.0
        )

        scores[index] = float(score * coord)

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
    document_ids: list[str] | None = None,
) -> list[dict[str, Any]]:
    """
    Retrieve relevant PDF chunks using hybrid search.

    Combines:
    1. Semantic similarity using SentenceTransformers.
    2. Keyword relevance using BM25.
    3. Reciprocal Rank Fusion for final ranking.

    Explicit PHASE requests are restricted to matching chunks.

    Retrieval is restricted to the authenticated user's documents
    and optionally a specific document_id or set of document_ids.

    The returned score remains the original semantic similarity
    so the existing API minimum_score threshold stays compatible.
    """

    if not isinstance(question, str) or not question.strip():
        return []

    if not user_id or not user_id.strip():
        raise ValueError("Authenticated user_id is required.")

    # Only retrieve chunks belonging to the authenticated user (and specific documents if provided).
    rows = get_all_chunks(user_id=user_id, document_id=document_id, document_ids=document_ids)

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
    # Candidate documents & BM25 keyword search
    # --------------------------------------------------------

    candidate_rows = valid_rows
    candidate_texts = [row["text"] for row in candidate_rows]
    candidate_semantic_scores = semantic_scores

    keyword_scores = _bm25_scores(
        question,
        candidate_texts,
    )

    # --------------------------------------------------------
    # Exact phrase and sequential n-gram proximity bonus
    # --------------------------------------------------------

    clean_q = re.sub(r"[^\w\s]", " ", question.lower()).strip()
    q_words = clean_q.split()
    phrase_boost = np.zeros(len(candidate_texts), dtype=np.float32)

    if len(q_words) >= 2:
        exact_phrase = clean_q
        meaningful_bigrams = [
            " ".join(q_words[i : i + 2])
            for i in range(len(q_words) - 1)
            if any(w not in _BM25_STOP_WORDS for w in q_words[i : i + 2])
        ]
        has_significant_word = any(w not in _BM25_STOP_WORDS for w in q_words)
        for idx, text in enumerate(candidate_texts):
            lower_text = text.lower()
            if has_significant_word and exact_phrase in lower_text:
                phrase_boost[idx] += 4.0
            elif meaningful_bigrams:
                matched_bigrams = sum(1 for bg in meaningful_bigrams if bg in lower_text)
                phrase_boost[idx] += (matched_bigrams / len(meaningful_bigrams)) * 1.5

    effective_keyword_scores = keyword_scores + phrase_boost

    # --------------------------------------------------------
    # Hybrid ranking using RRF
    # --------------------------------------------------------

    fused_scores = _reciprocal_rank_fusion(
        candidate_semantic_scores,
        effective_keyword_scores,
    )

    ranked_positions = np.argsort(
        -fused_scores,
        kind="stable",
    )

    # Multi-page and multi-document diversity selection with dominant-match pruning
    target_count = max(1, int(top_k))
    selected_positions: list[int] = []
    seen_page_keys: set[tuple[str, int]] = set()

    top_pos = ranked_positions[0] if len(ranked_positions) > 0 else 0
    top_bm25 = effective_keyword_scores[top_pos] if len(effective_keyword_scores) > 0 else 0.0
    top_fused = fused_scores[top_pos] if len(fused_scores) > 0 else 0.0

    for pos in ranked_positions:
        if len(selected_positions) >= target_count:
            break
        row = candidate_rows[int(pos)]
        key = (row["filename"], int(row["page_number"]))
        if key in seen_page_keys:
            continue

        cur_bm25 = effective_keyword_scores[int(pos)]
        cur_sem = candidate_semantic_scores[int(pos)]
        cur_fused = fused_scores[int(pos)]

        # Dominant match pruning: when top chunk is a high-confidence match, prune weak distractors
        if len(selected_positions) > 0 and top_bm25 >= 6.0:
            if cur_bm25 < top_bm25 * 0.40 and cur_sem < 0.16 and cur_fused < top_fused * 0.70:
                continue

        seen_page_keys.add(key)
        selected_positions.append(int(pos))

    # Fill remaining slots if diversity pass did not fill target_count
    if len(selected_positions) < target_count:
        for pos in ranked_positions:
            if len(selected_positions) >= target_count:
                break
            if int(pos) not in selected_positions:
                selected_positions.append(int(pos))

    # --------------------------------------------------------
    # Sequential Continuation Inclusion:
    # If a high-confidence match is selected on (filename, page P),
    # ensure its immediate sequential continuation page (filename, page P + 1)
    # is included so multi-page tables, cheat-sheets, or sections are never truncated.
    # --------------------------------------------------------
    final_positions: list[int] = list(selected_positions)
    continuation_idx_set: set[int] = set()

    if selected_positions and (top_bm25 >= 2.5 or (candidate_semantic_scores[selected_positions[0]] >= 0.20)):
        primary_row = candidate_rows[selected_positions[0]]
        prim_fname = primary_row["filename"]
        prim_page = int(primary_row["page_number"])
        next_page = prim_page + 1

        has_next_page = False
        for pos in final_positions:
            if candidate_rows[pos]["filename"] == prim_fname and int(candidate_rows[pos]["page_number"]) == next_page:
                has_next_page = True
                continuation_idx_set.add(pos)
                break

        if not has_next_page:
            for c_idx, c_row in enumerate(candidate_rows):
                if c_row["filename"] == prim_fname and int(c_row["page_number"]) == next_page:
                    final_positions.insert(1, c_idx)
                    continuation_idx_set.add(c_idx)
                    logger.info(
                        "Included sequential continuation chunk | file=%s | page=%d",
                        prim_fname,
                        next_page,
                    )
                    break

    # --------------------------------------------------------
    # Prepare results
    # --------------------------------------------------------

    results: list[dict[str, Any]] = []

    for i, position in enumerate(final_positions):

        row = candidate_rows[int(position)]

        semantic_score = float(
            candidate_semantic_scores[int(position)]
        )

        is_cont = position in continuation_idx_set or any(
            candidate_rows[int(p)]["filename"] == row["filename"] and
            int(candidate_rows[int(p)]["page_number"]) + 1 == int(row["page_number"])
            for p in final_positions[:i]
        )

        results.append(
            {
                "filename": row["filename"],
                "page_number": int(row["page_number"]),
                "text": row["text"],
                "score": semantic_score,
                "bm25_score": float(effective_keyword_scores[int(position)]),
                "fused_score": float(fused_scores[int(position)]),
                "is_continuation": is_cont,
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
