
from __future__ import annotations

from functools import lru_cache
from typing import TYPE_CHECKING

import numpy as np

if TYPE_CHECKING:
    from sentence_transformers import SentenceTransformer


@lru_cache(maxsize=1)
def load_embedding_model(
    model_name: str,
) -> SentenceTransformer:
    """Load and cache the sentence-transformer model lazily with constrained threads."""

    model_name = model_name.strip()

    if not model_name:
        raise ValueError("Embedding model name cannot be empty.")

    try:
        import torch
        torch.set_num_threads(1)
    except Exception:
        pass

    from sentence_transformers import SentenceTransformer
    return SentenceTransformer(model_name)


def encode_passages(
    model: SentenceTransformer,
    passages: list[str],
) -> np.ndarray:
    """Encode document passages using the E5 passage prefix."""

    if not passages:
        return np.empty(
            (0, model.get_sentence_embedding_dimension()),
            dtype=np.float32,
        )

    prefixed = [
        f"passage: {text.strip()}"
        for text in passages
    ]

    vectors = model.encode(
        prefixed,
        batch_size=16,
        show_progress_bar=False,
        normalize_embeddings=True,
        convert_to_numpy=True,
    )

    vectors = np.asarray(vectors, dtype=np.float32)

    if vectors.ndim != 2 or vectors.shape[0] != len(passages):
        raise ValueError(
            "Passage embedding model returned an unexpected shape."
        )

    if not np.all(np.isfinite(vectors)):
        raise ValueError(
            "Passage embeddings contain invalid numeric values."
        )

    return vectors


def encode_query(
    model: SentenceTransformer,
    question: str,
) -> np.ndarray:
    """Encode a user question using the E5 query prefix."""

    question = question.strip()

    if not question:
        raise ValueError("Question cannot be empty.")

    vector = model.encode(
        f"query: {question}",
        show_progress_bar=False,
        normalize_embeddings=True,
        convert_to_numpy=True,
    )

    vector = np.asarray(vector, dtype=np.float32).reshape(-1)

    if vector.size == 0 or not np.all(np.isfinite(vector)):
        raise ValueError(
            "Query embedding is empty or contains invalid values."
        )

    return vector
