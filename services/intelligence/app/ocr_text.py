"""OCR text claim check for dms.version.ocr_completed.v1.

The OCR task commits every page to ``ocr_results`` *before* it publishes
``dms.version.ocr_completed.v1``, so the store is the source of truth and the
event never has to carry the text. It used to carry the whole text three
times (``content``, ``full_text``, ``text``): a 276-page PDF (402,540 chars)
made a ~1.2 MB payload, NATS refused it (``max_payload`` 1 MiB), and language
detection, classification, NER, embeddings, the search index and OCR quality
never ran for that version.

The contract now (ADR 0124):

* The event is a reference: tenant / document / version ids,
  ``text_in_store: true`` and ``text_length``. Document text does not leave
  the store by default, because the event is copied verbatim into the
  hash-chained audit log, tenant webhooks and event streams, and JetStream,
  none of which crypto-shredding can erase. An operator can opt back in to
  carrying the text once, as ``content``, while its JSON-encoded size fits
  :func:`inline_limit_bytes` (``SEDOC_OCR_EVENT_INLINE_TEXT_MAX_BYTES``,
  default 0). Empty text is sent as ``content: ""`` (there is nothing to
  read).
* Every consumer that needs the text uses the inline copy when the event has
  one (which also covers events published before this change, carrying
  ``content`` / ``text`` / ``full_text``) and otherwise reads ``ocr_results``
  for the event's version inside a tenant-scoped transaction
  (:func:`load_ocr_text` / :func:`resolve_ocr_text`).

Both paths build the text the same way (:func:`join_page_texts`): every page
in page order joined with a blank line. NER offsets, the embed chunker's page
map and the redaction-candidate page index all assume exactly that shape.
"""
from __future__ import annotations

import asyncio
import json
from typing import Iterable, Mapping

from app.config import settings
from app.db.pool import get_pool

# Upper bound on one version's text handed to downstream stages. A single
# pathological PDF must not blow up a Celery message, the search document or
# a worker's memory.
MAX_OCR_TEXT_BYTES = 10 * 1024 * 1024

# Separator between pages in the document-wide text.
PAGE_SEPARATOR = "\n\n"

# Whatever ocr_event_inline_text_max_bytes is set to, the inline text never
# exceeds this, so the event stays well under the NATS max_payload (1 MiB).
INLINE_TEXT_HARD_CAP_BYTES = 512 * 1024


def cap_text_bytes(text: str, max_bytes: int = MAX_OCR_TEXT_BYTES) -> str:
    """Truncate ``text`` to at most ``max_bytes`` of UTF-8 without splitting
    a character."""
    raw = text.encode("utf-8")
    if len(raw) <= max_bytes:
        return text
    return raw[:max_bytes].decode("utf-8", errors="ignore")


def join_page_texts(texts: Iterable[str | None]) -> str:
    """Join page texts (in page order) into the document-wide text.

    Every page counts, blank ones included, so a character offset maps back
    to a page the same way the chunker and the redaction page index compute
    it. A document whose pages are all blank yields ``""``.
    """
    joined = PAGE_SEPARATOR.join(t or "" for t in texts)
    if not joined.strip():
        return ""
    return cap_text_bytes(joined)


def inline_limit_bytes() -> int:
    """The configured inline limit, clamped to [0, INLINE_TEXT_HARD_CAP_BYTES]."""
    try:
        configured = int(settings.ocr_event_inline_text_max_bytes)
    except (AttributeError, TypeError, ValueError):
        configured = 0
    return max(0, min(configured, INLINE_TEXT_HARD_CAP_BYTES))


def encoded_size(text: str) -> int:
    """Bytes ``text`` occupies in the published event.

    app.events.publisher serialises with ``json.dumps`` (ensure_ascii), so
    the output is pure ASCII and its length is its byte size. Escaping
    matters: a non-ASCII character becomes ``\\uXXXX`` (6 bytes, 12 for an
    astral one) and a control character 2-6 bytes, so the raw UTF-8 length
    under-counts.
    """
    return len(json.dumps(text))


def should_inline(text: str, limit: int | None = None) -> bool:
    """Whether the OCR-completed event may carry ``text`` inline.

    Empty text is always inline (it is two bytes, carries no document
    content and tells consumers there is nothing to read); otherwise the
    limit must be on (> 0, off by default) and the encoded size must fit it.
    """
    if not text:
        return True
    limit = inline_limit_bytes() if limit is None else limit
    return limit > 0 and encoded_size(text) <= limit


def inline_text(data: Mapping) -> str:
    """The OCR text carried on an OCR-completed event, or ``""``.

    ``content`` is the current key; ``text`` and ``full_text`` are the
    aliases events published before the claim check also carried.
    """
    for key in ("content", "text", "full_text"):
        value = data.get(key)
        if isinstance(value, str) and value:
            return value
    return ""


async def load_ocr_text(*, tenant_id: str, version_id: str) -> str:
    """Rebuild a version's text from ``ocr_results``.

    Runs in a transaction with ``app.current_tenant`` set: ``set_config(...,
    true)`` is transaction-local, and ocr_results is FORCE ROW LEVEL
    SECURITY, so under the NOBYPASSRLS app role a read outside the
    transaction would see no rows. Returns ``""`` when the version has no
    OCR rows (or only blank pages).
    """
    pool = await get_pool()
    async with pool.acquire() as conn:
        async with conn.transaction():
            await conn.execute(
                "SELECT set_config('app.current_tenant', $1, true)", tenant_id
            )
            rows = await conn.fetch(
                """
                SELECT text_content FROM ocr_results
                 WHERE tenant_id = $1 AND version_id = $2
                 ORDER BY page_number ASC
                """,
                tenant_id, version_id,
            )
    return join_page_texts(r["text_content"] for r in rows)


def resolve_ocr_text(*, tenant_id: str, version_id: str, text: str) -> str:
    """For synchronous Celery tasks: ``text`` when the caller passed it,
    else the version's text read from ``ocr_results``.

    The post-OCR fan-out passes ``text=""`` when the event carried
    ``text_in_store: true``. A DB error propagates so the task's autoretry
    covers it instead of processing an empty document.
    """
    if text:
        return text
    return asyncio.run(load_ocr_text(tenant_id=tenant_id, version_id=version_id))
