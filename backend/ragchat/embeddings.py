
"""
FindexFlow - AI Knowledge Workspace
backend/ragchat/embeddings.py

SentenceTransformers embedding pipeline for FindexFlow.
"""

from __future__ import annotations

from functools import lru_cache
import hashlib
import logging
import os
import re
from typing import TYPE_CHECKING, Any, Iterable

import numpy as np

if TYPE_CHECKING:
    from sentence_transformers import SentenceTransformer

logger = logging.getLogger("findexflow")


_STOP_WORDS = {
    "a", "about", "above", "after", "again", "against", "all", "am", "an", "and", "any", "are",
    "aren't", "as", "at", "be", "because", "been", "before", "being", "below", "between", "both",
    "but", "by", "can't", "cannot", "could", "couldn't", "did", "didn't", "do", "does", "doesn't",
    "doing", "don't", "down", "during", "each", "few", "for", "from", "further", "had", "hadn't",
    "has", "hasn't", "have", "haven't", "having", "he", "he'd", "he'll", "he's", "her", "here",
    "here's", "hers", "herself", "him", "himself", "his", "how", "how's", "i", "i'd", "i'll", "i'm",
    "i've", "if", "in", "into", "is", "isn't", "it", "it's", "its", "itself", "let's", "me", "more",
    "most", "mustn't", "my", "myself", "no", "nor", "not", "of", "off", "on", "once", "only", "or",
    "other", "ought", "our", "ours", "ourselves", "out", "over", "own", "same", "shan't", "she",
    "she'd", "she'll", "she's", "should", "shouldn't", "so", "some", "such", "than", "that", "that's",
    "the", "their", "theirs", "them", "themselves", "then", "there", "there's", "these", "they",
    "they'd", "they'll", "they're", "they've", "this", "those", "through", "to", "too", "under",
    "until", "up", "very", "was", "wasn't", "we", "we'd", "we'll", "we're", "we've", "were", "weren't",
    "what", "what's", "when", "when's", "where", "where's", "which", "while", "who", "who's", "whom",
    "why", "why's", "with", "won't", "would", "wouldn't", "you", "you'd", "you'll", "you're", "you've",
    "your", "yours", "yourself", "yourselves"
}


class LightweightTokenizer:
    """Whitespace and structure-aware tokenizer compatible with chunker."""

    def encode(self, text: str, add_special_tokens: bool = False) -> list[str]:
        if not isinstance(text, str) or not text.strip():
            return []
        # Match words, punctuation, and explicit newline boundaries
        return re.findall(r"\S+|\n+", text)

    def decode(
        self,
        tokens: list[Any],
        skip_special_tokens: bool = True,
        clean_up_tokenization_spaces: bool = True,
    ) -> str:
        if not tokens:
            return ""
        result: list[str] = []
        for t in tokens:
            st = str(t)
            if not st:
                continue
            if "\n" in st:
                result.append(st)
            else:
                if result and not result[-1].endswith(("\n", " ")):
                    result.append(" ")
                result.append(st)
        return "".join(result).strip()


@lru_cache(maxsize=32768)
def _word_hash_terms(word: str, dim: int) -> tuple[tuple[int, float], ...]:
    """Compute and cache sparse hash-projection weights for one token and its 3/4-grams."""
    is_stop = word in _STOP_WORDS
    weight = 0.15 if is_stop else 2.5
    acc: dict[int, float] = {}

    h = hashlib.md5(word.encode("utf-8"), usedforsecurity=False).digest()
    idx = int.from_bytes(h[:4], "little") % dim
    sign = 1.0 if (int.from_bytes(h[4:8], "little") % 2 == 0) else -1.0
    acc[idx] = acc.get(idx, 0.0) + sign * weight

    if not is_stop and len(word) >= 3:
        for n in (3, 4):
            for i in range(len(word) - n + 1):
                sub = word[i : i + n]
                hs = hashlib.md5(sub.encode("utf-8"), usedforsecurity=False).digest()
                s_idx = int.from_bytes(hs[:4], "little") % dim
                s_sign = 1.0 if (int.from_bytes(hs[4:8], "little") % 2 == 0) else -1.0
                acc[s_idx] = acc.get(s_idx, 0.0) + s_sign * 0.4

    return tuple(acc.items())


@lru_cache(maxsize=32768)
def _bigram_hash_term(bigram: str, dim: int) -> tuple[int, float]:
    """Compute and cache hash-projection slot and signed weight for one bigram."""
    h = hashlib.md5(bigram.encode("utf-8"), usedforsecurity=False).digest()
    idx = int.from_bytes(h[:4], "little") % dim
    sign = 1.8 if (int.from_bytes(h[4:8], "little") % 2 == 0) else -1.8
    return idx, sign


class LightweightEmbeddingModel:
    """
    Zero-PyTorch, zero-OOM embedding model for memory-constrained cloud environments (e.g. Render 512MB).

    Generates deterministic, L2-normalized 384-dimensional dense vectors using subword & n-gram
    feature hashing (signed hash projection with sublinear term-frequency scaling).
    Coupled with FindexFlow's hybrid BM25 + RRF reranking, this provides high-accuracy retrieval
    with virtually zero RAM overhead and instant execution.
    """

    def __init__(self, model_name: str = "all-MiniLM-L6-v2", dim: int = 384) -> None:
        self.model_name_or_path = model_name
        self.dim = int(dim)
        self.tokenizer = LightweightTokenizer()

    def get_sentence_embedding_dimension(self) -> int:
        return self.dim

    def _embed_single(self, text: str) -> np.ndarray:
        vec = np.zeros(self.dim, dtype=np.float32)
        if not isinstance(text, str) or not text.strip():
            vec[0] = 1.0
            return vec

        words = re.findall(r"[\w]+", text.lower())
        if not words:
            vec[0] = 1.0
            return vec

        # 1. Word unigrams + subwords (3-4 char n-grams) via cached hash projection
        dim = self.dim
        for w in words:
            for idx, delta in _word_hash_terms(w, dim):
                vec[idx] += delta

        # 2. Word bigrams (skip pure stop-word pairs)
        for i in range(len(words) - 1):
            w1, w2 = words[i], words[i + 1]
            if w1 in _STOP_WORDS and w2 in _STOP_WORDS:
                continue
            b_idx, b_delta = _bigram_hash_term(f"{w1}_{w2}", dim)
            vec[b_idx] += b_delta

        # Sublinear scaling to prevent runaway frequent term saturation
        signs = np.sign(vec)
        vec = signs * np.sqrt(np.abs(vec))

        norm = float(np.linalg.norm(vec))
        if norm > 1e-9:
            vec /= norm
        else:
            vec[0] = 1.0

        return vec.astype(np.float32)

    def encode(
        self,
        sentences: str | list[str] | Iterable[str],
        batch_size: int = 8,
        show_progress_bar: bool = False,
        normalize_embeddings: bool = True,
        convert_to_numpy: bool = True,
        **kwargs: Any,
    ) -> np.ndarray:
        if isinstance(sentences, str):
            return self._embed_single(sentences)

        sentence_list = list(sentences)
        if not sentence_list:
            return np.empty((0, self.dim), dtype=np.float32)

        return np.vstack([self._embed_single(s) for s in sentence_list])


@lru_cache(maxsize=1)
def load_embedding_model(
    model_name: str,
) -> Any:
    """Load and cache the embedding model lazily with automatic fallback to lightweight embedder."""

    model_name = model_name.strip()

    if not model_name:
        raise ValueError("Embedding model name cannot be empty.")

    force_lightweight = (
        os.getenv("EMBEDDING_ENGINE", "").lower() == "lightweight"
        or os.getenv("RENDER") is not None
        or os.getenv("PORT") is not None
        or os.getenv("LOW_MEMORY", "").lower() in {"1", "true", "yes"}
    )

    if force_lightweight:
        logger.info(
            "Using LightweightEmbeddingModel (zero-RAM subword vectorizer) for cloud/low-memory environment."
        )
        return LightweightEmbeddingModel(model_name=model_name, dim=384)

    try:
        import torch
        torch.set_num_threads(1)
        from sentence_transformers import SentenceTransformer
        logger.info("Loading SentenceTransformer model: %s", model_name)
        return SentenceTransformer(model_name, device="cpu")
    except Exception as exc:
        logger.warning(
            "SentenceTransformer could not be loaded (%s). Falling back to LightweightEmbeddingModel.",
            exc,
        )
        return LightweightEmbeddingModel(model_name=model_name, dim=384)


def encode_passages(
    model: Any,
    passages: list[str],
) -> np.ndarray:
    """Encode document passages."""

    if not passages:
        dim = (
            model.get_sentence_embedding_dimension()
            if hasattr(model, "get_sentence_embedding_dimension")
            else 384
        )
        return np.empty((0, dim), dtype=np.float32)

    model_id = str(getattr(model, "model_name_or_path", "")).lower()
    is_e5 = "e5" in model_id

    prefixed = [
        f"passage: {text.strip()}" if is_e5 else text.strip()
        for text in passages
    ]

    vectors = model.encode(
        prefixed,
        batch_size=8,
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
    model: Any,
    question: str,
) -> np.ndarray:
    """Encode a user question using the E5 query prefix if applicable."""

    question = question.strip()

    if not question:
        raise ValueError("Question cannot be empty.")

    model_id = str(getattr(model, "model_name_or_path", "")).lower()
    is_e5 = "e5" in model_id
    query_text = f"query: {question}" if is_e5 else question

    vector = model.encode(
        query_text,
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
