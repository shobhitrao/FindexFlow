
from __future__ import annotations

from io import BytesIO
from typing import Callable

from pypdf import PdfReader
from pypdf.errors import PdfReadError


def extract_pdf_pages(
    pdf_bytes: bytes,
    progress_callback: Callable[[int, int], None] | None = None,
) -> list[dict]:
    """
    Extract selectable text from a PDF while preserving original
    page numbers.

    OCR for scanned/image-only PDFs is not supported.
    """

    if not isinstance(pdf_bytes, bytes) or not pdf_bytes:
        raise ValueError("The PDF file is empty.")

    if b"%PDF-" not in pdf_bytes[:1024]:
        raise ValueError("The uploaded file does not appear to be a valid PDF.")

    try:
        reader = PdfReader(
            BytesIO(pdf_bytes),
            strict=False,
        )

        if reader.is_encrypted:
            try:
                unlocked = reader.decrypt("")
            except Exception as exc:
                raise ValueError(
                    "The PDF is password-protected. Please remove the password and try again."
                ) from exc

            if not unlocked:
                raise ValueError(
                    "The PDF is password-protected. Please remove the password and try again."
                )

        total_pages = len(reader.pages)
        if total_pages == 0:
            raise ValueError("The PDF file contains no pages.")

        pages: list[dict] = []
        if progress_callback:
            progress_callback(0, total_pages)

        for page_number, page in enumerate(reader.pages, start=1):
            try:
                text = (page.extract_text() or "").strip()
            except Exception as exc:
                raise ValueError(
                    f"Failed to extract text from PDF page {page_number}."
                ) from exc

            pages.append(
                {
                    "page_number": page_number,
                    "text": text,
                }
            )
            if progress_callback and (page_number % 25 == 0 or page_number == total_pages):
                progress_callback(page_number, total_pages)

        del reader

    except ValueError:
        raise

    except (PdfReadError, OSError, EOFError) as exc:
        raise ValueError(
            "Failed to read PDF; the file may be corrupted."
        ) from exc

    except Exception as exc:
        raise ValueError(
            "Could not read PDF. The file may be corrupted or unsupported."
        ) from exc

    if not any(page["text"] for page in pages):
        raise ValueError(
            "No selectable text found in the PDF. Image-based or scanned PDFs "
            "requiring OCR are not currently supported."
        )

    return pages
