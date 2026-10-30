
from __future__ import annotations

from io import BytesIO

from pypdf import PdfReader
from pypdf.errors import PdfReadError


def extract_pdf_pages(pdf_bytes: bytes) -> list[dict]:
    """
    Extract selectable text from a PDF while preserving original
    page numbers.

    OCR for scanned/image-only PDFs is not supported.
    """

    if not isinstance(pdf_bytes, bytes) or not pdf_bytes:
        raise ValueError("PDF file khaali hai.")

    if b"%PDF-" not in pdf_bytes[:1024]:
        raise ValueError("Yeh valid PDF file nahi lagti.")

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
                    "PDF password-protected hai. Pehle password hatao."
                ) from exc

            if not unlocked:
                raise ValueError(
                    "PDF password-protected hai. Pehle password hatao."
                )

        if len(reader.pages) == 0:
            raise ValueError("PDF mein koi page nahi hai.")

        pages: list[dict] = []

        for page_number, page in enumerate(reader.pages, start=1):
            try:
                text = (page.extract_text() or "").strip()
            except Exception as exc:
                raise ValueError(
                    f"PDF ke page {page_number} ka text extract nahi hua."
                ) from exc

            pages.append(
                {
                    "page_number": page_number,
                    "text": text,
                }
            )

    except ValueError:
        raise

    except (PdfReadError, OSError, EOFError) as exc:
        raise ValueError(
            "PDF padhne mein dikkat hui; file corrupt ho sakti hai."
        ) from exc

    except Exception as exc:
        raise ValueError(
            "PDF read nahi ho payi. File corrupt ya unsupported ho sakti hai."
        ) from exc

    if not any(page["text"] for page in pages):
        raise ValueError(
            "PDF se selectable text nahi mila. Shayad yeh scanned PDF hai; "
            "OCR abhi supported nahi hai."
        )

    return pages
