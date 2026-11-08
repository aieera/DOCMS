"""dms.version.ocr_completed.v1 claim check (QA 2026-11-04, backfill finding).

A 276-page PDF OCR'd fine (402,540 characters) but the completed event put
the whole text in `content`, `full_text` and `text`: ~1.2 MB, over the NATS
max_payload of 1,048,576 bytes. publish_cloudevent raised MaxPayloadError,
the OCR stage was marked failed (event_publish_failed) and language
detection, classification, NER, embeddings, the search index and OCR quality
never ran.

Pinned here:

* the event is a reference by default (ids + `text_in_store`, ADR 0124):
  document text does not leave the store. An operator opt-in
  (SEDOC_OCR_EVENT_INLINE_TEXT_MAX_BYTES) carries it at most once
  (`content`), only while its encoded size fits the limit;
* a 400k-character document produces an event well under 1 MiB, and the
  real publisher accepts it from a broker enforcing max_payload;
* every consumer that needs the text reads ocr_results when it is not
  inline, inside a tenant transaction, and uses the inline copy (including
  old events' aliases) when there is one;
* the inline text and the store rebuild are the same string.
"""
from __future__ import annotations

import asyncio
import json
import os
import tempfile
from unittest import mock

import nats.errors
import pytest

from app import nats_consumer
from app import ocr_text
from app.config import settings
from app.ocr_text import (
    INLINE_TEXT_HARD_CAP_BYTES,
    MAX_OCR_TEXT_BYTES,
    encoded_size,
    inline_text,
    join_page_texts,
    load_ocr_text,
    resolve_ocr_text,
    should_inline,
)
from app.tasks import ocr as ocr_task
from tests.fake_pg import FakePool, assert_tenant_scoped

NATS_MAX_PAYLOAD = 1_048_576  # sedoc NATS /varz max_payload
TENANT = "762ff59c-e171-4b08-ae31-8abc41c25c87"
DOC = "c4665ae8-b0e9-4025-ae26-369a098dd317"
VERSION = "451c8a0a-161b-41de-b3c0-a6c49ed33cf2"

_PROSE = ("It was the best of times, it was the worst of times, it was the age "
          "of wisdom, it was the age of foolishness.\n")


def _prose(n: int) -> str:
    return (_PROSE * (n // len(_PROSE) + 1))[:n]


def _book_pages() -> list[str]:
    """276 pages whose joined text is exactly 402,540 characters, the size
    of the document that failed in the QA backfill."""
    pages = [_prose(1457) for _ in range(275)]
    pages.append(_prose(402_540 - 275 * 1457 - 275 * 2))
    assert len(join_page_texts(pages)) == 402_540
    return pages


def _envelope(full_text: str) -> dict:
    return ocr_task._build_ocr_completed_envelope(
        tenant_id=TENANT, document_id=DOC, version_id=VERSION,
        page_count=276, language="en", avg_conf=0.989,
        full_text=full_text, engine="pymupdf", correlation_id="corr-1",
    )


def _wire_bytes(envelope: dict) -> int:
    """Size on the wire, serialised exactly as app.events.publisher does."""
    return len(json.dumps(envelope, default=str).encode("utf-8"))


@pytest.fixture
def inline_opt_in(monkeypatch):
    """An operator opted in to inline text up to 256 KiB."""
    monkeypatch.setattr(settings, "ocr_event_inline_text_max_bytes", 256 * 1024)


# ---------------------------------------------------------------------------
# Envelope builder
# ---------------------------------------------------------------------------

def test_default_event_is_a_reference_even_for_small_text():
    from app.config import Settings
    assert Settings.model_fields["ocr_event_inline_text_max_bytes"].default == 0
    assert ocr_text.inline_limit_bytes() == 0
    env = _envelope("hello world")
    data = env["data"]
    assert "content" not in data and "full_text" not in data and "text" not in data
    assert data["text_in_store"] is True
    assert data["text_length"] == 11
    assert "hello world" not in json.dumps(env), "no document text on the event"
    # Unchanged contract fields.
    assert env["type"] == "dms.version.ocr_completed.v1"
    assert env["subject"] == f"version/{VERSION}"
    assert env["tenantid"] == TENANT
    for key, want in (("tenant_id", TENANT), ("document_id", DOC), ("version_id", VERSION),
                      ("page_count", 276), ("language", "en"), ("confidence_avg", 0.989),
                      ("engine", "pymupdf")):
        assert data[key] == want


def test_opt_in_carries_small_text_exactly_once(inline_opt_in):
    env = _envelope("hello world")
    data = env["data"]
    assert data["content"] == "hello world"
    assert "full_text" not in data and "text" not in data
    assert data["text_in_store"] is False
    assert data["text_length"] == 11
    # Unchanged contract fields.
    assert env["type"] == "dms.version.ocr_completed.v1"
    assert env["tenantid"] == TENANT
    for key, want in (("tenant_id", TENANT), ("document_id", DOC), ("version_id", VERSION),
                      ("page_count", 276), ("language", "en"), ("confidence_avg", 0.989),
                      ("engine", "pymupdf")):
        assert data[key] == want


def test_400k_character_document_is_a_reference_well_under_max_payload(inline_opt_in):
    text = join_page_texts(_book_pages())
    env = _envelope(text)
    data = env["data"]
    assert "content" not in data and "full_text" not in data and "text" not in data
    assert data["text_in_store"] is True
    assert data["text_length"] == 402_540
    size = _wire_bytes(env)
    assert size < NATS_MAX_PAYLOAD
    assert size < 4096, f"a reference event should be tiny, got {size} bytes"


def test_old_envelope_shape_was_over_max_payload():
    """Sanity check of the regression itself: three copies of the same text
    do not fit, one inline copy would, and the new event is a reference."""
    text = join_page_texts(_book_pages())
    old = {"data": {"content": text, "full_text": text, "text": text}}
    assert _wire_bytes(old) > NATS_MAX_PAYLOAD


def test_encoded_size_counts_json_escaping_not_raw_utf8():
    arabic = "مرحبا بالعالم " * 10_000  # 140k chars, ~250 KiB of UTF-8
    assert len(arabic.encode("utf-8")) < 256 * 1024
    assert encoded_size(arabic) > 256 * 1024  # \\uXXXX = 6 bytes per letter
    assert not should_inline(arabic, limit=256 * 1024)

    ctrl = "\x01" * 100_000  # 100 KB raw, 600 KB escaped
    assert not should_inline(ctrl, limit=256 * 1024)

    astral = "\U0001F600" * 30_000  # 120 KB raw, 360 KB escaped (surrogate pairs)
    assert not should_inline(astral, limit=256 * 1024)


@pytest.mark.parametrize("text", [
    _prose(200_000),
    _prose(262_000),
    "مرحبا " * 20_000,
    "\x01\x02" * 40_000,
    "\U0001F600" * 20_000,
    "quote \" and backslash \\ " * 9_000,
], ids=["ascii-200k", "ascii-262k", "arabic-120k", "control-80k", "astral-20k", "escapes-216k"])
def test_any_inline_event_stays_under_the_inline_limit(inline_opt_in, text):
    env = _envelope(text)
    size = _wire_bytes(env)
    if env["data"]["text_in_store"]:
        assert size < 4096
    else:
        assert encoded_size(env["data"]["content"]) <= 256 * 1024
        assert size <= 256 * 1024 + 4096
    assert size < NATS_MAX_PAYLOAD


def test_inline_boundary_is_on_encoded_bytes():
    limit = 1000
    fits = "a" * (limit - 2)          # + 2 quote characters = limit
    assert encoded_size(fits) == limit
    assert should_inline(fits, limit=limit)
    assert not should_inline(fits + "a", limit=limit)


def test_empty_text_is_inline_and_never_read_from_store():
    data = _envelope("")["data"]
    assert data["content"] == ""
    assert data["text_in_store"] is False


def test_negative_limit_means_never(monkeypatch):
    monkeypatch.setattr(settings, "ocr_event_inline_text_max_bytes", -5)
    assert ocr_text.inline_limit_bytes() == 0
    data = _envelope("short")["data"]
    assert "content" not in data and data["text_in_store"] is True


def test_misconfigured_limit_is_clamped_to_the_hard_cap(monkeypatch):
    monkeypatch.setattr(settings, "ocr_event_inline_text_max_bytes", 50 * 1024 * 1024)
    assert ocr_text.inline_limit_bytes() == INLINE_TEXT_HARD_CAP_BYTES
    env = _envelope(_prose(900_000))
    assert env["data"]["text_in_store"] is True
    assert _wire_bytes(env) < NATS_MAX_PAYLOAD


# ---------------------------------------------------------------------------
# Publish through the real publisher against a broker enforcing max_payload
# ---------------------------------------------------------------------------

class _MaxPayloadJetStream:
    def __init__(self):
        self.published: list[tuple[str, int]] = []

    async def publish(self, subject, payload, headers=None):
        if len(payload) > NATS_MAX_PAYLOAD:
            raise nats.errors.MaxPayloadError
        self.published.append((subject, len(payload)))


class _FakeNC:
    def __init__(self, js):
        self._js = js

    def jetstream(self):
        return self._js

    async def drain(self):
        return None


def _publish(envelope: dict) -> tuple[bool, _MaxPayloadJetStream]:
    js = _MaxPayloadJetStream()
    with mock.patch("app.events.publisher.nats.connect",
                    new=mock.AsyncMock(return_value=_FakeNC(js))):
        ok = asyncio.run(ocr_task._publish_ocr_completed(envelope, "corr-1"))
    return ok, js


def test_publishing_the_400k_document_succeeds():
    ok, js = _publish(_envelope(join_page_texts(_book_pages())))
    assert ok is True
    assert js.published and js.published[0][0] == "dms.version.ocr_completed.v1"
    assert js.published[0][1] < NATS_MAX_PAYLOAD


def test_publishing_the_old_shape_fails_like_production():
    text = join_page_texts(_book_pages())
    env = _envelope("x")
    env["data"].update(content=text, full_text=text, text=text)
    ok, js = _publish(env)
    assert ok is False and not js.published


# ---------------------------------------------------------------------------
# Store read: tenant transaction + text shape
# ---------------------------------------------------------------------------

def _rows(texts):
    return [{"text_content": t} for t in texts]


def _assert_tenant_scoped(conn, table: str = "ocr_results"):
    assert_tenant_scoped(conn, TENANT)
    assert [c[0] for c in conn.calls] == ["execute", "fetch"], conn.calls
    select = conn.calls[1]
    assert table in select[1]
    assert select[2] == (TENANT, VERSION)


def test_load_ocr_text_runs_in_a_tenant_transaction_and_joins_pages():
    pool = FakePool(fetch=_rows(["Alpha page", "", None, "Delta page"]))
    with mock.patch("app.ocr_text.get_pool", new=mock.AsyncMock(return_value=pool)):
        text = asyncio.run(load_ocr_text(tenant_id=TENANT, version_id=VERSION))
    _assert_tenant_scoped(pool.conn)
    # Blank pages keep their place so offsets map back to the right page.
    assert text == "Alpha page\n\n\n\n\n\nDelta page"


def test_load_ocr_text_all_blank_is_empty():
    pool = FakePool(fetch=_rows(["", "  ", None]))
    with mock.patch("app.ocr_text.get_pool", new=mock.AsyncMock(return_value=pool)):
        assert asyncio.run(load_ocr_text(tenant_id=TENANT, version_id=VERSION)) == ""


def test_load_ocr_text_is_capped():
    pool = FakePool(fetch=_rows(["a" * (6 * 1024 * 1024), "b" * (6 * 1024 * 1024)]))
    with mock.patch("app.ocr_text.get_pool", new=mock.AsyncMock(return_value=pool)):
        text = asyncio.run(load_ocr_text(tenant_id=TENANT, version_id=VERSION))
    assert len(text.encode("utf-8")) == MAX_OCR_TEXT_BYTES


def test_persist_load_ocr_text_is_the_tenant_scoped_one():
    """extract imports load_ocr_text from app.persist; that copy ran
    set_config outside a transaction (no rows under NOBYPASSRLS)."""
    from app import persist
    assert persist.load_ocr_text is load_ocr_text


def test_embed_page_loader_runs_in_a_tenant_transaction():
    from app.tasks import embed
    pool = FakePool(fetch=[{"page_number": 1, "text_content": "Alpha"}])
    with mock.patch("app.persist.get_pool", new=mock.AsyncMock(return_value=pool)):
        pages = asyncio.run(embed._load_pages_for_version(TENANT, VERSION))
    assert pages == [{"page_number": 1, "text_content": "Alpha"}]
    _assert_tenant_scoped(pool.conn)


def test_resolve_prefers_inline_text_and_falls_back_to_the_store():
    loader = mock.AsyncMock(return_value="from the store")
    with mock.patch("app.ocr_text.load_ocr_text", new=loader):
        assert resolve_ocr_text(tenant_id=TENANT, version_id=VERSION, text="inline") == "inline"
        loader.assert_not_called()
        assert resolve_ocr_text(tenant_id=TENANT, version_id=VERSION, text="") == "from the store"
        loader.assert_awaited_once_with(tenant_id=TENANT, version_id=VERSION)


def test_inline_text_and_store_rebuild_are_the_same_string():
    """ocr_file's text (what goes inline) and load_ocr_text over the rows
    _persist_pages writes for the same pages must be identical — NER
    offsets are stored against whichever one the task saw, and the
    redaction page index maps them back assuming the store shape."""
    import fitz

    with tempfile.TemporaryDirectory() as tmp:
        path = os.path.join(tmp, "doc.pdf")
        pdf = fitz.open()
        for body in ("Alpha page text", None, "Gamma page text"):
            page = pdf.new_page()
            if body:
                page.insert_text((72, 72), body)
        pdf.save(path)
        pdf.close()
        pages, total_text, engine, _ = ocr_task.ocr_file(path, "application/pdf", "en", "auto")

    assert engine == "pymupdf" and len(pages) == 3
    pool = FakePool(fetch=_rows([p["text"] for p in pages]))
    with mock.patch("app.ocr_text.get_pool", new=mock.AsyncMock(return_value=pool)):
        stored = asyncio.run(load_ocr_text(tenant_id=TENANT, version_id=VERSION))
    assert stored == total_text
    # Redaction's page index: page 3 starts after page 1 + "\n\n" + "" + "\n\n".
    start = total_text.index("Gamma")
    assert start == len(pages[0]["text"]) + 2 + 0 + 2


# ---------------------------------------------------------------------------
# Consumer: intel-ocr-done (classify, NER, embed → clauses, duplicates)
# ---------------------------------------------------------------------------

class _Msg:
    subject = "dms.version.ocr_completed.v1"

    def __init__(self, envelope: dict):
        self.data = json.dumps(envelope, default=str).encode("utf-8")
        self.headers = {"correlation-id": "corr-1"}
        self.acked = self.naked = self.termed = False

    async def ack(self):
        self.acked = True

    async def nak(self, delay=None):
        self.naked = True

    async def term(self):
        self.termed = True


def _dispatch(envelope: dict) -> tuple[_Msg, dict]:
    calls: dict = {}
    msg = _Msg(envelope)
    with mock.patch.object(nats_consumer.classify_document, "apply_async") as cls_, \
         mock.patch.object(nats_consumer.detect_entities, "apply_async") as ner_, \
         mock.patch.object(nats_consumer.detect_duplicates, "apply_async") as dup_, \
         mock.patch.object(nats_consumer.generate_embeddings, "si") as emb_, \
         mock.patch.object(nats_consumer.detect_clauses, "si"), \
         mock.patch.object(nats_consumer, "chain") as chain_, \
         mock.patch("app.ocr_text.load_ocr_text",
                    new=mock.AsyncMock(side_effect=AssertionError("consumer must not read the store"))):
        asyncio.run(nats_consumer.IntelligenceConsumer()._on_ocr_completed(msg))
        calls["classify"] = cls_.call_args.kwargs["kwargs"] if cls_.called else None
        calls["ner"] = ner_.call_args.kwargs["kwargs"] if ner_.called else None
        calls["dup"] = dup_.call_args.kwargs["kwargs"] if dup_.called else None
        calls["embed"] = emb_.call_args.kwargs if emb_.called else None
        calls["chained"] = chain_.return_value.apply_async.called
    return msg, calls


def test_consumer_dispatches_reference_events_with_empty_text():
    msg, calls = _dispatch(_envelope(join_page_texts(_book_pages())))
    assert msg.acked and not msg.naked and not msg.termed
    for stage in ("classify", "ner", "dup", "embed"):
        kw = calls[stage]
        assert kw is not None, stage
        assert kw["text"] == "", f"{stage} must read ocr_results itself"
        assert (kw["tenant_id"], kw["document_id"], kw["version_id"]) == (TENANT, DOC, VERSION)
    assert calls["chained"]


def test_consumer_passes_inline_text_through(inline_opt_in):
    msg, calls = _dispatch(_envelope("Invoice Number: 42"))
    assert msg.acked
    for stage in ("classify", "ner", "dup", "embed"):
        assert calls[stage]["text"] == "Invoice Number: 42"


@pytest.mark.parametrize("alias", ["content", "text", "full_text"])
def test_consumer_accepts_pre_claim_check_events(alias):
    env = _envelope("x")
    data = env["data"]
    for key in ("content", "text_in_store", "text_length"):
        data.pop(key, None)
    data[alias] = "legacy body"
    msg, calls = _dispatch(env)
    assert msg.acked
    assert calls["classify"]["text"] == "legacy body"
    assert inline_text(data) == "legacy body"


# ---------------------------------------------------------------------------
# Each task reads ocr_results when the text is not inline
# ---------------------------------------------------------------------------

STORE_TEXT = "Invoice Number: 1001. Amount Due: $5. Contact jane@example.com."


@pytest.fixture
def store():
    loader = mock.AsyncMock(return_value=STORE_TEXT)
    with mock.patch("app.ocr_text.load_ocr_text", new=loader):
        yield loader


def test_classify_reads_the_store_when_text_is_not_inline(store):
    from app.tasks.classify import classify_document
    with mock.patch("app.tasks.classify.mark_enqueued", new=mock.AsyncMock()), \
         mock.patch("app.tasks.classify.mark_completed", new=mock.AsyncMock()), \
         mock.patch("app.tasks.classify.publish_cloudevent", new=mock.AsyncMock()), \
         mock.patch("app.tasks.classify._tier1_rules", return_value=("invoice", 0.95, [])) as rules, \
         mock.patch("app.tasks.classify.upsert_classification", new=mock.AsyncMock()), \
         mock.patch("app.tasks.classify.apply_document_class", new=mock.AsyncMock(return_value=True)):
        out = classify_document.apply(args=[TENANT, DOC, VERSION, ""]).get()
    assert out["status"] == "completed"
    store.assert_awaited_once_with(tenant_id=TENANT, version_id=VERSION)
    rules.assert_called_once_with(STORE_TEXT)


def test_classify_uses_inline_text_without_a_store_read(store):
    from app.tasks.classify import classify_document
    with mock.patch("app.tasks.classify.mark_enqueued", new=mock.AsyncMock()), \
         mock.patch("app.tasks.classify.mark_completed", new=mock.AsyncMock()), \
         mock.patch("app.tasks.classify.publish_cloudevent", new=mock.AsyncMock()), \
         mock.patch("app.tasks.classify._tier1_rules", return_value=("invoice", 0.95, [])) as rules, \
         mock.patch("app.tasks.classify.upsert_classification", new=mock.AsyncMock()), \
         mock.patch("app.tasks.classify.apply_document_class", new=mock.AsyncMock(return_value=True)):
        classify_document.apply(args=[TENANT, DOC, VERSION, "inline text"]).get()
    store.assert_not_called()
    rules.assert_called_once_with("inline text")


def test_ner_reads_the_store_when_text_is_not_inline(store):
    from app.tasks.ner import detect_entities
    run = mock.AsyncMock(return_value=[])
    with mock.patch("app.tasks.ner.mark_enqueued", new=mock.AsyncMock()), \
         mock.patch("app.tasks.ner.mark_completed", new=mock.AsyncMock()), \
         mock.patch("app.tasks.ner.publish_cloudevent", new=mock.AsyncMock()), \
         mock.patch("app.tasks.ner.replace_entities", new=mock.AsyncMock()), \
         mock.patch("app.tasks.ner._run_async", new=run):
        out = detect_entities.apply(kwargs={
            "tenant_id": TENANT, "document_id": DOC, "version_id": VERSION, "text": "",
        }).get()
    assert out["status"] == "completed"
    store.assert_awaited_once_with(tenant_id=TENANT, version_id=VERSION)
    assert run.await_args.kwargs["text"] == STORE_TEXT


def _run_embed(text: str, pages_loader):
    from app.tasks import embed
    with mock.patch.object(embed, "mark_enqueued", new=mock.AsyncMock()), \
         mock.patch.object(embed, "mark_completed", new=mock.AsyncMock()), \
         mock.patch.object(embed, "_load_pages_for_version", new=pages_loader), \
         mock.patch.object(embed, "_load_workspace_id", new=mock.AsyncMock(return_value=None)), \
         mock.patch.object(embed, "_load_document_title", new=mock.AsyncMock(return_value=None)), \
         mock.patch.object(embed, "chunk_text", return_value=[]) as chunk:
        out = embed.generate_embeddings.apply(kwargs={
            "tenant_id": TENANT, "document_id": DOC, "version_id": VERSION, "text": text,
        }).get()
    return out, chunk


def test_embed_builds_the_text_from_the_pages_it_loads(store):
    """One ocr_results read: the text and the chunker's page map come from
    the same rows, so they cannot belong to different OCR runs."""
    pages = [{"page_number": 1, "text_content": "Alpha"},
             {"page_number": 2, "text_content": ""},
             {"page_number": 3, "text_content": "Gamma"}]
    loader = mock.AsyncMock(return_value=pages)
    out, chunk = _run_embed("", loader)
    assert out["status"] == "skipped"  # chunker stubbed to return nothing
    store.assert_not_called()
    loader.assert_awaited_once_with(TENANT, VERSION, strict=True)
    assert chunk.call_args.args[0] == "Alpha\n\n\n\nGamma" == join_page_texts(
        p["text_content"] for p in pages)
    assert chunk.call_args.kwargs["pages"] == pages


def test_embed_keeps_inline_text_and_a_lenient_page_read(store):
    loader = mock.AsyncMock(return_value=[])
    _, chunk = _run_embed("inline text", loader)
    loader.assert_awaited_once_with(TENANT, VERSION, strict=False)
    assert chunk.call_args.args[0] == "inline text"
    store.assert_not_called()


def test_embed_page_read_failure_raises_when_it_is_the_text_source():
    """Swallowing it would embed an empty document and mark it done; the
    error must reach Celery's autoretry instead."""
    from app.tasks import embed
    boom = mock.AsyncMock(side_effect=ConnectionError("db down"))
    with mock.patch("app.persist.get_pool", new=boom):
        assert asyncio.run(embed._load_pages_for_version(TENANT, VERSION)) == []
        with pytest.raises(ConnectionError):
            asyncio.run(embed._load_pages_for_version(TENANT, VERSION, strict=True))


def test_duplicates_reads_the_store_when_text_is_not_inline(store):
    from app.tasks import duplicate
    fake_redis = mock.MagicMock()
    fake_redis.keys.return_value = []
    with mock.patch.object(duplicate.redispy.Redis, "from_url", return_value=fake_redis), \
         mock.patch.object(duplicate, "_simhash", wraps=duplicate._simhash) as simhash:
        out = duplicate.detect_duplicates.apply(args=[TENANT, DOC, VERSION, ""]).get()
    assert out["status"] == "completed"
    store.assert_awaited_once_with(tenant_id=TENANT, version_id=VERSION)
    simhash.assert_called_once_with(STORE_TEXT)
