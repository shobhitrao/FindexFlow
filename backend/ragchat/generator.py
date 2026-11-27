
from __future__ import annotations

from functools import lru_cache
import json
import logging
import os
import re
from typing import Iterator

import requests

from ragchat.config import OLLAMA_BASE_URL, OLLAMA_MODEL_NAME


logger = logging.getLogger("rag_chatbot")

NO_ANSWER = "I could not find the answer in the uploaded documents."

ASSISTANT_INTRO = (
    "I am **FindexFlow**, an intelligent AI document assistant. "
    "I analyze your uploaded documents (PDF, DOCX, TXT) and answer questions strictly based on their content."
)


def is_assistant_query(query: str) -> bool:
    """Check if the user is asking about the bot/assistant itself."""
    if not query:
        return False
    q = query.strip().lower()
    q_clean = re.sub(r"[^\w\s]", "", q)
    patterns = [
        r"\bwho (are|r) (you|u)\b",
        r"\bwhat (are|r) (you|u)\b",
        r"\bwhat('?s| is) your name\b",
        r"\btell me about (yourself|you)\b",
        r"\bintroduce yourself\b",
        r"\bwhat can you do\b",
        r"\bwhat are your (features|capabilities)\b",
        r"\bwho (made|created|built|developed) (you|this)\b",
        r"\bwhat('?s| is) findexflow\b",
        r"\bhow can you help\b",
        r"\bhow do you work\b",
        r"^help\b",
        # Hindi / Hinglish
        r"\b(tum|aap) k(au|o)n ho\b",
        r"\bapne? b(aa|a)re me\b",
        r"\bapna (parichay|intro)\b",
        r"\b(tum|aap) kya kar sakte ho\b",
        r"\bkya kar sakte ho\b",
        r"\b(tumhara|aapka) naam kya hai\b",
        r"\bfindexflow kya hai\b",
    ]
    return any(re.search(pat, q_clean) for pat in patterns)

DEFAULT_MODEL = OLLAMA_MODEL_NAME
DEFAULT_BASE_URL = OLLAMA_BASE_URL


SYSTEM_PROMPT = """You are FindexFlow, an intelligent document analysis and question-answering assistant.

OBJECTIVE:
Provide a direct, accurate, consolidated, and well-structured answer to the user's question.

RULES:
1. Target Precision & Section Matching:
   - Directly answer the specific question asked.
   - When the document contains an explicit section or heading matching the question (for example, "5. Types of SQL Commands" classifying commands into DDL, DQL, DML, DCL, TCL), give that exact categorization and definition.
   - Do NOT conflate distinct concepts (e.g. do not confuse CRUD operations or SQL Data Types with SQL Command types). Only mention peripheral concepts if directly relevant or explicitly asked.
   - If multiple chunks discuss different topics, prioritize the chunk and section that specifically and directly addresses the user's question.

2. In-text Citations:
   - When stating facts from the provided sources, include inline bracket citations like [1] or [2] directly beside the claim or section.
   - Never cite numbers that were not provided.

3. Clean Markdown Structure:
   - Structure your response cleanly with clear headings (###), bullet points, and code blocks for SQL statements or syntax.
   - When presenting code or syntax inside tables, use simple single backtick inline code `code` — NEVER put multi-line code blocks or <br> tags inside markdown table cells.
   - Answer directly once. Do NOT add redundant "In summary", "Summary of commands", or repetitive lists at the end.

4. NO Trailing Reference List:
   - NEVER generate a "Reference:", "References:", "Sources:", or "Bibliography:" list at the bottom of your answer.
   - The user interface already displays and links all document sources and page citations separately. Only use inline citations like [1] in the body.

5. Strict Document Grounding & Zero External Answers:
   - Your answers must be strictly and exclusively grounded in the provided document sources.
   - If the uploaded document sources answer the question, focus on the document's facts and examples with inline bracket citations like [1].
   - If the uploaded document sources do NOT contain the answer to the user's question, you MUST respond ONLY with:
     "I could not find the answer in the uploaded documents."
   - Under NO circumstances should you provide general knowledge, external answers, or outside explanations when the information is not in the documents.

6. Conversation Awareness:
   - If conversation history is present, use it to resolve follow-up questions and pronouns.

7. Strict Document Fidelity & Zero Hallucination:
   - When answering from document sources, include ONLY the commands, syntax, data types, and options that appear in the provided text.
   - NEVER invent or inject external commands (such as VACUUM, ANALYZE, etc.) into the document-based answer.

8. Exhaustive Multi-Page Section Delivery (Never Truncate Cheat Sheets / Summaries):
   - When a user asks about a "Cheat Sheet", "Revision Sheet", "Summary", "Notes", or a numbered/named section (e.g., "What is One-Page Revision Cheat Sheet?", "Explain Section 28"):
     a) NEVER merely provide a high-level meta-description explaining what the sheet is! The user is asking for the ACTUAL CONTENT of the sheet.
     b) Sections and cheat sheets often span across consecutive pages without repeating the heading (for instance, Section 28 starts on Page 16 with CRUD, DDL, DML, DQL and CONTINUES seamlessly on Page 17 with Constraints, Filtering, Sorting, Grouping, Having, Joins, Set Operations, Subqueries, Views, Extras, and Example query).
     c) You MUST extract and output the COMPLETE contents across ALL continuing pages (Page 16 AND Page 17). Include every single category, rule, keyword, and example query provided in the sources.
     d) NEVER stop after the first few lines (e.g. stopping after DQL is strictly forbidden). Provide the complete, exhaustive reference!
"""


def _normalize_base_url(base_url: str) -> str:
    """Normalize Ollama URL to its API base URL."""

    if not isinstance(base_url, str):
        raise ValueError("OLLAMA_BASE_URL must be a string.")

    base_url = base_url.strip().rstrip("/")

    if not base_url:
        raise ValueError("OLLAMA_BASE_URL cannot be empty.")

    if base_url.endswith("/api/chat"):
        return base_url[:-len("/chat")]

    if base_url.endswith("/api"):
        return base_url

    return f"{base_url}/api"


def _call_ollama(
    *,
    messages: list[dict],
    model: str,
    base_url: str,
    timeout: int,
) -> str:
    """Make a normal text-generation request to Ollama."""

    response = requests.post(
        f"{base_url}/chat",
        json={
            "model": model,
            "messages": messages,
            "stream": False,
            "options": {
                "temperature": 0.2,
                "num_predict": 600,
            },
        },
        timeout=timeout,
    )

    response.raise_for_status()

    response_data = response.json()

    content = (
        response_data
        .get("message", {})
        .get("content", "")
    )

    if not isinstance(content, str) or not content.strip():
        raise ValueError("Ollama returned an empty response.")

    return content.strip()


def validate_citations(
    answer: str,
    source_count: int,
) -> str:
    """
    Remove citation references outside the supplied source range.

    This validates citation numbers, not semantic evidence.
    """

    if not isinstance(answer, str):
        return ""

    def replace_invalid(match: re.Match) -> str:
        number = int(match.group(1))

        if 1 <= number <= source_count:
            return match.group(0)

        logger.warning(
            "Invalid citation removed: [%d]",
            number,
        )

        return ""

    return re.sub(
        r"\[(\d+)\]",
        replace_invalid,
        answer,
    ).strip()


def strip_trailing_references(text: str) -> str:
    """
    Remove redundant trailing Reference(s) or Sources sections appended by LLMs.
    The web UI already provides interactive, linkable source pills and cards.
    """
    if not isinstance(text, str):
        return ""
    # Matches \n\nReference(s): ... or \n\nSources: ... or \n\nBibliography: ... to end of text
    cleaned = re.sub(
        r"\n+(?:#+\s*)?(?:References?|Sources?|Bibliography|Citations?)\s*:?\s*\n[\s\S]*$",
        "",
        text,
        flags=re.IGNORECASE,
    ).strip()
    return cleaned


def _parse_sections(content: str) -> tuple[str, str]:
    """Extract document-based and general knowledge sections."""

    pattern = re.compile(
        r"(?:DOCUMENT_BASED_ANSWER|PDF_BASED_ANSWER)\s*:\s*(.*?)"
        r"GENERAL_KNOWLEDGE\s*:\s*(.*)",
        re.IGNORECASE | re.DOTALL,
    )

    match = pattern.search(content)

    if not match:
        logger.warning(
            "Expected answer sections were missing. "
            "Treating the response as general knowledge."
        )

        return "", content.strip()

    doc_answer = match.group(1).strip()
    general_answer = match.group(2).strip()

    if doc_answer.upper() in {"NONE", "N/A", "NOT AVAILABLE"}:
        doc_answer = ""

    if general_answer.upper() in {"NONE", "N/A", "NOT AVAILABLE"}:
        general_answer = ""

    return doc_answer, general_answer


@lru_cache(maxsize=4)
def _resolve_cloud_model(auth_key: str, is_groq: bool) -> str:
    """Find the best active chat model supported by this API key."""
    configured = os.getenv("CLOUD_LLM_MODEL", "").strip()
    if not is_groq:
        return configured or "gpt-4o-mini"

    # Known deprecated, non-chat, or restricted models on Groq
    DEPRECATED_OR_RESTRICTED = {
        "llama-3.1-8b-instant",
        "llama-3.1-70b-versatile",
        "llama3-70b-8192",
        "llama3-8b-8192",
    }

    # Tested active Groq production chat models in priority order
    GROQ_PRIORITY_MODELS = [
        "openai/gpt-oss-20b",
        "llama-3.3-70b-versatile",
        "qwen/qwen3.8-27b",
        "openai/gpt-oss-120b",
        "mixtral-8x7b-32768",
        "gemma2-9b-it",
    ]

    default_groq = "openai/gpt-oss-20b"

    try:
        resp = requests.get(
            "https://api.groq.com/openai/v1/models",
            headers={"Authorization": f"Bearer {auth_key}"},
            timeout=5,
        )
        if resp.status_code == 200:
            data = resp.json().get("data", [])
            active_ids = {
                m.get("id")
                for m in data
                if isinstance(m, dict) and m.get("id")
            }

            # Filter out non-chat models (audio, tts, speech, moderation, embeddings, guards)
            chat_active = {
                mid
                for mid in active_ids
                if not any(
                    ex in mid.lower()
                    for ex in [
                        "whisper",
                        "orpheus",
                        "prompt-guard",
                        "embed",
                        "tts",
                        "audio",
                        "safeguard",
                        "vision",
                    ]
                )
                and mid not in DEPRECATED_OR_RESTRICTED
            }

            # If user configured a valid allowed chat model that is not deprecated, use it
            if configured and configured in chat_active and configured not in DEPRECATED_OR_RESTRICTED:
                return configured

            # Fallback list of tested Groq chat models in priority order
            for candidate in GROQ_PRIORITY_MODELS:
                if candidate in chat_active:
                    logger.info("Auto-selected active Groq model: %s", candidate)
                    return candidate

            # Pick any model from chat_active with known chat architectures
            for mid in sorted(chat_active):
                if any(arch in mid.lower() for arch in ["gpt-oss", "qwen", "llama", "mixtral", "gemma"]):
                    logger.info("Selected available chat model from Groq catalog: %s", mid)
                    return mid

    except Exception as exc:
        logger.warning("Could not auto-detect Groq models: %s", exc)

    if configured and configured not in DEPRECATED_OR_RESTRICTED:
        return configured
    return default_groq


def check_ollama(
    base_url: str = DEFAULT_BASE_URL,
    timeout: int = 10,
) -> tuple[bool, list[str], str | None]:
    """Check Ollama availability and installed models (or cloud LLM if configured)."""
    cloud_key = os.getenv("GROQ_API_KEY", "").strip() or os.getenv("OPENAI_API_KEY", "").strip()
    if cloud_key:
        is_groq = bool(os.getenv("GROQ_API_KEY", "").strip())
        cloud_model = _resolve_cloud_model(cloud_key, is_groq)
        return True, [cloud_model, DEFAULT_MODEL, OLLAMA_MODEL_NAME], None

    try:
        api_base = _normalize_base_url(base_url)

        response = requests.get(
            f"{api_base}/tags",
            timeout=timeout,
        )

        response.raise_for_status()

        data = response.json()

        models = [
            item["name"]
            for item in data.get("models", [])
            if isinstance(item, dict) and item.get("name")
        ]

        return True, models, None

    except (requests.RequestException, ValueError) as exc:
        logger.warning(
            "Ollama health check failed: %s",
            exc,
        )

        return False, [], str(exc)


def _stream_cloud_llm(messages: list[dict], timeout: int = 60) -> Iterator[str] | None:
    """Stream response from Groq or OpenAI if cloud API key is configured."""
    groq_api_key = os.getenv("GROQ_API_KEY", "").strip()
    openai_api_key = os.getenv("OPENAI_API_KEY", "").strip()

    if not groq_api_key and not openai_api_key:
        return None

    api_url = (
        "https://api.groq.com/openai/v1/chat/completions"
        if groq_api_key
        else "https://api.openai.com/v1/chat/completions"
    )
    auth_key = groq_api_key or openai_api_key
    cloud_model = _resolve_cloud_model(auth_key, bool(groq_api_key))

    headers = {
        "Authorization": f"Bearer {auth_key}",
        "Content-Type": "application/json",
    }
    payload = {
        "model": cloud_model,
        "messages": messages,
        "temperature": 0.2,
        "stream": True,
    }

    # Candidate models to try in sequence if primary fails
    models_to_try = [cloud_model]
    if groq_api_key:
        for alt in [
            "openai/gpt-oss-20b",
            "llama-3.3-70b-versatile",
            "qwen/qwen3.8-27b",
            "openai/gpt-oss-120b",
        ]:
            if alt not in models_to_try:
                models_to_try.append(alt)

    resp = None
    last_error = ""
    for candidate in models_to_try:
        payload["model"] = candidate
        try:
            resp = requests.post(
                api_url,
                headers=headers,
                json=payload,
                stream=True,
                timeout=timeout,
            )
            if resp.status_code == 200:
                logger.info("Successfully connected streaming with model: %s", candidate)
                break
            last_error = f"HTTP {resp.status_code}: {resp.text[:250]}"
            logger.warning(
                "Model %s failed on cloud provider (%s). Trying next candidate...",
                candidate,
                last_error,
            )
        except Exception as exc:
            last_error = str(exc)
            logger.warning(
                "Request with model %s encountered exception (%s). Trying next candidate...",
                candidate,
                last_error,
            )

    if resp is None or resp.status_code != 200:
        logger.error("All cloud LLM candidates failed. Last error: %s", last_error)
        raise RuntimeError(f"Cloud LLM error: {last_error}")

    resp.raise_for_status()

    def _generator():
        for line in resp.iter_lines():
            if not line:
                continue
            decoded = line.decode("utf-8").strip()
            if decoded.startswith("data: "):
                raw_chunk = decoded[6:].strip()
                if raw_chunk == "[DONE]":
                    break
                try:
                    c_data = json.loads(raw_chunk)
                    delta = (
                        c_data.get("choices", [{}])[0]
                        .get("delta", {})
                        .get("content", "")
                    )
                    if delta:
                        yield delta
                except Exception:
                    continue

    return _generator()


def _call_cloud_llm(messages: list[dict], timeout: int = 60) -> str | None:
    """Get complete response from Groq or OpenAI if cloud API key is configured."""
    groq_api_key = os.getenv("GROQ_API_KEY", "").strip()
    openai_api_key = os.getenv("OPENAI_API_KEY", "").strip()

    if not groq_api_key and not openai_api_key:
        return None

    api_url = (
        "https://api.groq.com/openai/v1/chat/completions"
        if groq_api_key
        else "https://api.openai.com/v1/chat/completions"
    )
    auth_key = groq_api_key or openai_api_key
    cloud_model = _resolve_cloud_model(auth_key, bool(groq_api_key))

    headers = {
        "Authorization": f"Bearer {auth_key}",
        "Content-Type": "application/json",
    }
    payload = {
        "model": cloud_model,
        "messages": messages,
        "temperature": 0.2,
        "stream": False,
    }

    models_to_try = [cloud_model]
    if groq_api_key:
        for alt in [
            "openai/gpt-oss-20b",
            "llama-3.3-70b-versatile",
            "qwen/qwen3.8-27b",
            "openai/gpt-oss-120b",
        ]:
            if alt not in models_to_try:
                models_to_try.append(alt)

    resp = None
    last_error = ""
    for candidate in models_to_try:
        payload["model"] = candidate
        try:
            resp = requests.post(
                api_url,
                headers=headers,
                json=payload,
                timeout=timeout,
            )
            if resp.status_code == 200:
                logger.info("Successfully received answer with model: %s", candidate)
                break
            last_error = f"HTTP {resp.status_code}: {resp.text[:250]}"
            logger.warning(
                "Model %s failed on cloud provider (%s). Trying next candidate...",
                candidate,
                last_error,
            )
        except Exception as exc:
            last_error = str(exc)
            logger.warning(
                "Request with model %s encountered exception (%s). Trying next candidate...",
                candidate,
                last_error,
            )

    if resp is None or resp.status_code != 200:
        logger.error("All cloud LLM candidates failed. Last error: %s", last_error)
        raise RuntimeError(f"Cloud LLM error: {last_error}")

    resp.raise_for_status()
    data = resp.json()
    return data.get("choices", [{}])[0].get("message", {}).get("content", "")


def generate_answer(
    question: str,
    sources: list[dict],
    model: str | None = None,
    timeout: int = 120,
    base_url: str = DEFAULT_BASE_URL,
    model_name: str | None = None,
    history: list[dict] | None = None,
) -> str:
    """
    Generate a direct, consolidated, and well-structured answer.
    Preserves document facts, SQL/code examples, and citations without redundant sections.
    """

    if not isinstance(question, str):
        raise ValueError("Question must be a string.")

    question = question.strip()

    if not question:
        return "Please enter a question."

    if sources is None:
        sources = []

    if not isinstance(sources, list):
        raise ValueError("Sources must be a list.")

    selected_model = (
        model_name or model or DEFAULT_MODEL
    ).strip()

    if not selected_model:
        raise RuntimeError(
            "Ollama model name cannot be empty."
        )

    # --------------------------------------------------------
    # Prepare numbered document sources
    # --------------------------------------------------------

    context_parts: list[str] = []
    prev_filename = None
    prev_page = None

    for source in sources:

        if not isinstance(source, dict):
            continue

        text = source.get("text", "")

        if not isinstance(text, str) or not text.strip():
            continue

        source_number = len(context_parts) + 1

        filename = str(
            source.get("filename", "Unknown file")
        )

        page = source.get(
            "page_number",
            "Unknown",
        )

        is_cont = bool(source.get("is_continuation", False))
        if not is_cont and prev_filename == filename and isinstance(page, int) and isinstance(prev_page, int) and page == prev_page + 1:
            is_cont = True

        if is_cont and prev_page is not None:
            header = (
                f"SOURCE [{source_number}] (CONTINUATION OF PRECEDING PAGE {prev_page})\n"
                f"Filename: {filename}\n"
                f"Page: {page}\n"
                f"NOTE: This source directly continues the ongoing topic/section from Page {prev_page}. "
                f"All categories, clauses, constraints, queries, and examples here belong to that same ongoing section!"
            )
        else:
            header = (
                f"SOURCE [{source_number}]\n"
                f"Filename: {filename}\n"
                f"Page: {page}"
            )

        context_parts.append(
            f"{header}\n\n"
            f"CONTENT:\n"
            f"{text.strip()}"
        )
        prev_filename = filename
        prev_page = page if isinstance(page, int) else None

    if not context_parts:
        if is_assistant_query(question):
            return ASSISTANT_INTRO
        return NO_ANSWER

    context = "\n\n".join(context_parts)
    user_content = f"""USER QUESTION:
{question}

NUMBERED DOCUMENT SOURCES:
{context}

INSTRUCTIONS:
1. Provide a direct, well-structured, and comprehensive answer to the user question strictly using the provided document sources.
2. If the provided document sources do NOT contain the answer to the user question, reply ONLY with: "I could not find the answer in the uploaded documents."
3. Do NOT provide outside general knowledge or external answers when the question is not covered in the document sources.
4. If a source contains a dedicated section matching the question (e.g. classification, rules, syntax, cheat sheet), prioritize that exact section.
5. EXHAUSTIVE MULTI-PAGE COMPLETENESS: When the question asks about a cheat sheet, summary, or section that spans across multiple consecutive source pages (e.g. Page 16 continuing into Page 17), you MUST present the FULL, EXHAUSTIVE content from ALL pages. Include all categories, constraints, clauses, queries, and examples across both pages. Do NOT summarize or stop after only the first few items.
6. Use inline citations like [1] or [2] for factual statements from the sources.
7. Do NOT output a "Reference:" or "Sources:" list at the end.
8. Do NOT include redundant summary repetitions at the end.
9. When formatting tables, use inline code backticks `code` inside table cells. Do NOT use multi-line code blocks or <br> tags inside table cells."""

    messages: list[dict[str, str]] = [
        {
            "role": "system",
            "content": SYSTEM_PROMPT,
        },
    ]

    # Prepend conversation history if available
    if history and isinstance(history, list):
        for turn in history[-4:]:
            role = turn.get("role")
            content = turn.get("content")
            if role in ("user", "assistant") and isinstance(content, str) and content.strip():
                messages.append({"role": role, "content": content.strip()})

    messages.append(
        {
            "role": "user",
            "content": user_content,
        }
    )

    api_base = _normalize_base_url(base_url)

    cloud_key = os.getenv("GROQ_API_KEY", "").strip() or os.getenv("OPENAI_API_KEY", "").strip()
    if cloud_key:
        try:
            cloud_answer = _call_cloud_llm(messages, timeout=timeout)
            if cloud_answer:
                if "could not find the answer in the uploaded documents" in cloud_answer.lower():
                    return NO_ANSWER
                validated = validate_citations(cloud_answer, len(context_parts))
                if context_parts and "could not find the answer in the uploaded documents" not in validated.lower():
                    valid_citations = re.findall(r"\[(\d+)\]", validated)
                    if not valid_citations and len(context_parts) > 0:
                        validated = f"{validated.strip()} [1]"
                return strip_trailing_references(validated).strip()
        except Exception as exc:
            logger.warning("Cloud LLM generation failed: %s", exc)
            if os.getenv("RENDER") or os.getenv("PORT"):
                raise RuntimeError(f"Cloud LLM error: {exc}. Please verify GROQ_API_KEY in Render settings.") from exc
    elif os.getenv("RENDER") or os.getenv("PORT"):
        raise RuntimeError("GROQ_API_KEY is not configured in Render environment variables. Please add GROQ_API_KEY to enable 24/7 AI answers.")

    try:
        logger.info(
            "Answer generation started | model=%s | sources=%d",
            selected_model,
            len(context_parts),
        )

        content = ""
        for attempt in range(2):
            try:
                content = _call_ollama(
                    messages=messages,
                    model=selected_model,
                    base_url=api_base,
                    timeout=timeout,
                )
                if content.strip():
                    break
            except ValueError:
                if attempt == 1:
                    raise

            logger.warning(
                "Empty generation response. Retry attempt %d.",
                attempt + 1,
            )

        if not content.strip():
            raise ValueError(
                "Ollama returned an empty response after retry."
            )

        if "could not find the answer in the uploaded documents" in content.lower():
            return NO_ANSWER

        # Validate citations against provided sources
        validated = validate_citations(
            content,
            len(context_parts),
        )

        # Ensure citation attribution when answering from sources
        if context_parts and "could not find the answer in the uploaded documents" not in validated.lower():
            valid_citations = re.findall(
                r"\[(\d+)\]",
                validated,
            )
            if not valid_citations and len(context_parts) > 0:
                validated = f"{validated.strip()} [1]"

        return strip_trailing_references(validated).strip()

    except requests.Timeout:
        raise RuntimeError(
            "Ollama response timed out. Please try again."
        ) from None

    except requests.ConnectionError:
        raise RuntimeError(
            "Ollama connection failed. Check that Ollama is running "
            "and verify OLLAMA_BASE_URL."
        ) from None

    except requests.HTTPError as exc:
        status_code = (
            exc.response.status_code
            if exc.response is not None
            else "unknown"
        )
        raise RuntimeError(
            f"Ollama HTTP error: {status_code}"
        ) from None

    except Exception as exc:
        logger.exception("Answer generation failed.")
        raise RuntimeError(
            f"Could not generate the answer: {exc}"
        ) from None


def generate_answer_stream(
    question: str,
    sources: list[dict],
    model: str | None = None,
    timeout: int = 120,
    base_url: str = DEFAULT_BASE_URL,
    model_name: str | None = None,
    history: list[dict] | None = None,
) -> Iterator[str]:
    """
    Stream a direct, consolidated answer token-by-token.
    Yields individual string tokens from Cloud LLM or Ollama.
    """
    if not isinstance(question, str):
        raise ValueError("Question must be a string.")

    question = question.strip()
    if not question:
        yield "Please enter a question."
        return

    if sources is None:
        sources = []

    selected_model = (model_name or model or DEFAULT_MODEL).strip()
    if not selected_model:
        raise RuntimeError("Ollama model name cannot be empty.")

    context_parts: list[str] = []
    prev_filename = None
    prev_page = None

    for source in sources:
        if not isinstance(source, dict):
            continue
        text = source.get("text", "")
        if not isinstance(text, str) or not text.strip():
            continue
        source_number = len(context_parts) + 1
        filename = str(source.get("filename", "Unknown file"))
        page = source.get("page_number", "Unknown")

        is_cont = bool(source.get("is_continuation", False))
        if not is_cont and prev_filename == filename and isinstance(page, int) and isinstance(prev_page, int) and page == prev_page + 1:
            is_cont = True

        if is_cont and prev_page is not None:
            header = (
                f"SOURCE [{source_number}] (CONTINUATION OF PRECEDING PAGE {prev_page})\n"
                f"Filename: {filename}\n"
                f"Page: {page}\n"
                f"NOTE: This source directly continues the ongoing topic/section from Page {prev_page}. "
                f"All categories, clauses, constraints, queries, and examples here belong to that same ongoing section!"
            )
        else:
            header = (
                f"SOURCE [{source_number}]\n"
                f"Filename: {filename}\n"
                f"Page: {page}"
            )

        context_parts.append(
            f"{header}\n\nCONTENT:\n{text.strip()}"
        )
        prev_filename = filename
        prev_page = page if isinstance(page, int) else None

    if not context_parts:
        if is_assistant_query(question):
            yield ASSISTANT_INTRO
            return
        yield NO_ANSWER
        return

    context = "\n\n".join(context_parts)
    user_content = f"""USER QUESTION:
{question}

NUMBERED DOCUMENT SOURCES:
{context}

INSTRUCTIONS:
1. Provide a direct, well-structured, and comprehensive answer to the user question strictly using the provided document sources.
2. If the provided document sources do NOT contain the answer to the user question, reply ONLY with: "I could not find the answer in the uploaded documents."
3. Do NOT provide outside general knowledge or external answers when the question is not covered in the document sources.
4. If a source contains a dedicated section matching the question (e.g. classification, rules, syntax, cheat sheet), prioritize that exact section.
5. EXHAUSTIVE MULTI-PAGE COMPLETENESS: When the question asks about a cheat sheet, summary, or section that spans across multiple consecutive source pages (e.g. Page 16 continuing into Page 17), you MUST present the FULL, EXHAUSTIVE content from ALL pages. Include all categories, constraints, clauses, queries, and examples across both pages. Do NOT summarize or stop after only the first few items.
6. Use inline citations like [1] or [2] for factual statements from the sources.
7. Do NOT output a "Reference:" or "Sources:" list at the end.
8. Do NOT include redundant summary repetitions at the end.
9. When formatting tables, use inline code backticks `code` inside table cells. Do NOT use multi-line code blocks or <br> tags inside table cells."""

    messages: list[dict[str, str]] = [
        {
            "role": "system",
            "content": SYSTEM_PROMPT,
        },
    ]

    # Prepend conversation history if available
    if history and isinstance(history, list):
        for turn in history[-4:]:
            role = turn.get("role")
            content = turn.get("content")
            if role in ("user", "assistant") and isinstance(content, str) and content.strip():
                messages.append({"role": role, "content": content.strip()})

    messages.append({"role": "user", "content": user_content})

    cloud_key = os.getenv("GROQ_API_KEY", "").strip() or os.getenv("OPENAI_API_KEY", "").strip()
    if cloud_key:
        try:
            cloud_gen = _stream_cloud_llm(messages, timeout=timeout)
            if cloud_gen is not None:
                buffer = ""
                not_found_seen = False
                for token in cloud_gen:
                    if not_found_seen:
                        break
                    buffer += token
                    if "could not find the answer in the uploaded documents" in buffer.lower():
                        not_found_seen = True
                        yield NO_ANSWER
                        return
                    if len(buffer) > 60:
                        yield buffer
                        buffer = ""
                if buffer and not not_found_seen:
                    if "could not find the answer in the uploaded documents" in buffer.lower():
                        yield NO_ANSWER
                    else:
                        yield buffer
                return
        except Exception as exc:
            logger.warning("Cloud LLM streaming failed: %s", exc)
            yield f"Cloud AI streaming error: {exc}. Please verify your GROQ_API_KEY in Render."
            return
    elif os.getenv("RENDER") or os.getenv("PORT"):
        yield "AI streaming is running in cloud mode. Please set GROQ_API_KEY in Render environment variables to enable 24/7 AI chat."
        return

    api_base = _normalize_base_url(base_url)

    try:
        response = requests.post(
            f"{api_base}/chat",
            json={
                "model": selected_model,
                "messages": messages,
                "stream": True,
                "options": {
                    "temperature": 0.2,
                    "num_predict": 600,
                },
            },
            stream=True,
            timeout=timeout,
        )
        response.raise_for_status()

        buffer = ""
        not_found_seen = False
        for line in response.iter_lines():
            if not line:
                continue
            try:
                chunk = json.loads(line.decode("utf-8"))
            except Exception:
                continue

            content = chunk.get("message", {}).get("content", "")
            if content:
                if not_found_seen:
                    break
                buffer += content
                if "could not find the answer in the uploaded documents" in buffer.lower():
                    not_found_seen = True
                    yield NO_ANSWER
                    break
                if len(buffer) > 60:
                    yield buffer
                    buffer = ""

            if chunk.get("done", False):
                break

        if buffer and not not_found_seen:
            if "could not find the answer in the uploaded documents" in buffer.lower():
                yield NO_ANSWER
            else:
                yield buffer

    except requests.Timeout:
        raise RuntimeError("Ollama response timed out. Please try again.") from None
    except requests.ConnectionError:
        raise RuntimeError(
            "Ollama connection failed. Check that Ollama is running and verify OLLAMA_BASE_URL."
        ) from None
    except requests.HTTPError as exc:
        status_code = exc.response.status_code if exc.response is not None else "unknown"
        raise RuntimeError(f"Ollama HTTP error: {status_code}") from None
    except Exception as exc:
        logger.exception("Answer stream generation failed.")
        raise RuntimeError(f"Could not stream answer: {exc}") from None

