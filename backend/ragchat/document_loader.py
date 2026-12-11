"""
FindexFlow - AI Knowledge Workspace
backend/ragchat/document_loader.py

Unified document pagination and text extraction for FindexFlow.
"""

from __future__ import annotations

import io
import zipfile
from pathlib import Path
from typing import Callable, Sequence

import docx

from .pdf_loader import extract_pdf_pages


def _paginate_blocks(blocks: Sequence[str], target_page_chars: int = 2500) -> list[dict]:
    """Group paragraphs or text blocks into logical pages for citation indexing."""
    pages: list[dict] = []
    current_page_number = 1
    current_page_text: list[str] = []
    current_char_count = 0

    for block in blocks:
        block = block.strip()
        if not block:
            continue
        if current_char_count + len(block) > target_page_chars and current_page_text:
            pages.append({
                "page_number": current_page_number,
                "text": "\n\n".join(current_page_text),
            })
            current_page_number += 1
            current_page_text = [block]
            current_char_count = len(block)
        else:
            current_page_text.append(block)
            current_char_count += len(block)

    if current_page_text:
        pages.append({
            "page_number": current_page_number,
            "text": "\n\n".join(current_page_text),
        })

    return pages


_MAX_DOCX_ENTRIES = 2000
_MAX_DOCX_UNCOMPRESSED_BYTES = 100 * 1024 * 1024  # 100 MB


def _validate_docx_archive(file_bytes: bytes) -> None:
    """Guard against malformed or ZIP-bomb .docx archives before XML parsing."""
    try:
        with zipfile.ZipFile(io.BytesIO(file_bytes)) as archive:
            infos = archive.infolist()
            if len(infos) > _MAX_DOCX_ENTRIES:
                raise ValueError("Word file exceeds maximum internal archive entries.")
            total_uncompressed = 0
            for info in infos:
                if info.flag_bits & 0x1:
                    raise ValueError("Encrypted Word documents are not supported.")
                total_uncompressed += max(0, info.file_size)
                if total_uncompressed > _MAX_DOCX_UNCOMPRESSED_BYTES:
                    raise ValueError("Word document uncompressed content exceeds safety limit.")
    except zipfile.BadZipFile as exc:
        raise ValueError("Failed to read Word file. The document is not a valid .docx archive.") from exc


def extract_docx_pages(file_bytes: bytes) -> list[dict]:
    """Extract text from Word (.docx) files including paragraphs and tables."""
    if not file_bytes:
        raise ValueError("The Word document is empty.")

    _validate_docx_archive(file_bytes)

    try:
        doc = docx.Document(io.BytesIO(file_bytes))
        blocks: list[str] = []

        for p in doc.paragraphs:
            text = p.text.strip()
            if text:
                blocks.append(text)

        for table in doc.tables:
            for row in table.rows:
                row_cells = [cell.text.strip() for cell in row.cells if cell.text.strip()]
                if row_cells:
                    # Deduplicate adjacent cells if merged
                    deduped: list[str] = []
                    for c in row_cells:
                        if not deduped or deduped[-1] != c:
                            deduped.append(c)
                    blocks.append(" | ".join(deduped))

        if not blocks:
            raise ValueError("Could not extract any readable text from the Word document.")

        return _paginate_blocks(blocks)

    except ValueError:
        raise
    except Exception as exc:
        raise ValueError("Failed to read Word file. The document may be corrupted or encrypted.") from exc


def extract_text_pages(file_bytes: bytes) -> list[dict]:
    """Extract text from plain text or Markdown (.txt, .md) files."""
    if not file_bytes:
        raise ValueError("The uploaded file is empty.")

    try:
        text = file_bytes.decode("utf-8")
    except UnicodeDecodeError:
        try:
            text = file_bytes.decode("latin-1")
        except Exception:
            text = file_bytes.decode("utf-8", errors="replace")

    text = text.replace("\r\n", "\n").replace("\r", "\n").strip()
    if not text:
        raise ValueError("No readable text found in the file.")

    paragraphs = [p.strip() for p in text.split("\n\n") if p.strip()]
    if not paragraphs:
        paragraphs = [p.strip() for p in text.split("\n") if p.strip()]

    return _paginate_blocks(paragraphs)


def extract_document_pages(
    filename: str,
    file_bytes: bytes,
    progress_callback: Callable[[int, int], None] | None = None,
) -> list[dict]:
    """Extract page-indexed text blocks from supported document formats."""
    ext = Path(filename).suffix.lower()

    if ext == ".pdf":
        return extract_pdf_pages(file_bytes, progress_callback=progress_callback)
    elif ext == ".docx":
        pages = extract_docx_pages(file_bytes)
        if progress_callback:
            progress_callback(len(pages), len(pages))
        return pages
    elif ext in {".txt", ".md", ".markdown"}:
        pages = extract_text_pages(file_bytes)
        if progress_callback:
            progress_callback(len(pages), len(pages))
        return pages
    else:
        raise ValueError(
            f"Unsupported file format '{ext}'. Only PDF (.pdf), Word (.docx), "
            "and Text (.txt, .md) files are supported."
        )

