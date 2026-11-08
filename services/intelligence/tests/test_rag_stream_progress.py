"""The Ask stream says what it is doing (QA2).

The tester's 68 s was 65 s of model loading before the first token, with
nothing coming down the stream. Silence is what makes a wait look like a hang,
and a gap over Kong's 60 s read timeout would end the stream outright.
"""
from __future__ import annotations

import json
import time
from unittest import mock

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.identity import Identity, require_identity
from app.tasks.rag import NO_ANSWER_SENTINEL, stream_ask

TENANT = "00000000-0000-0000-0000-00000000000a"
USER = "00000000-0000-0000-0000-00000000000b"
DOC = "00000000-0000-0000-0000-00000000000c"
CHUNK = {
    "document_id": DOC, "version_id": "v1", "chunk_index": 0, "text": "Revenue grew 12%.",
    "document_title": "Report", "score": 0.9,
}


def _llm(answer: str):
    def _gen(*_a, **_kw):
        yield answer, False, None
        yield "", True, {"model": "stub", "input_tokens": 1, "output_tokens": 1,
                         "cost_usd": 0.0, "elapsed_ms": 1, "full_text": answer}
    return _gen


def _run(chunks, answer="Revenue grew 12% [1].", ready=True):
    with mock.patch("app.tasks.rag._retrieve", return_value=chunks), \
         mock.patch("app.tasks.rag.rag_models_ready", return_value=ready), \
         mock.patch("app.tasks.rag.load_rag_models"), \
         mock.patch("app.llm_gateway.stream_completion", new=_llm(answer)):
        return list(stream_ask(
            tenant_id=TENANT, user_id=USER, user_groups=[],
            question="q", scope="document", scope_id=DOC,
        ))


def _types(events):
    return [(t, p.get("stage")) if t == "status" else t for t, p in events]


def test_the_stream_says_searching_before_any_retrieval_starts():
    with mock.patch("app.tasks.rag._retrieve", return_value=[CHUNK]) as retrieve, \
         mock.patch("app.tasks.rag.rag_models_ready", return_value=True):
        gen = stream_ask(tenant_id=TENANT, user_id=USER, user_groups=[], question="q",
                         scope="document", scope_id=DOC)
        first = next(gen)
        retrieve.assert_not_called()
    gen.close()
    assert first == ("status", {"stage": "searching"})


def test_cold_models_are_announced_before_searching():
    assert _types(_run([CHUNK], ready=False))[:2] == [
        ("status", "preparing"), ("status", "searching"),
    ]


def test_preparing_stays_up_for_the_whole_load():
    """Searching is announced only once the models are loaded: announcing it
    straight after preparing would hide the message for the slow part."""
    with mock.patch("app.tasks.rag._retrieve", return_value=[CHUNK]), \
         mock.patch("app.tasks.rag.rag_models_ready", return_value=False), \
         mock.patch("app.tasks.rag.load_rag_models") as load:
        gen = stream_ask(tenant_id=TENANT, user_id=USER, user_groups=[], question="q",
                         scope="document", scope_id=DOC)
        assert next(gen) == ("status", {"stage": "preparing"})
        load.assert_not_called()
        assert next(gen) == ("status", {"stage": "searching"})
        load.assert_called_once()
    gen.close()


def test_a_model_that_cannot_load_ends_the_stream_with_its_error():
    with mock.patch("app.tasks.rag.rag_models_ready", return_value=False), \
         mock.patch("app.tasks.rag.load_rag_models", side_effect=OSError("offline")):
        gen = stream_ask(tenant_id=TENANT, user_id=USER, user_groups=[], question="q",
                         scope="document", scope_id=DOC)
        next(gen)
        with pytest.raises(OSError):
            next(gen)


def test_ready_models_skip_the_preparing_stage():
    assert ("status", "preparing") not in _types(_run([CHUNK]))


def test_stages_run_in_order_around_the_answer():
    types = _types(_run([CHUNK]))
    assert types[:3] == [("status", "searching"), "citations", ("status", "writing")]
    assert types.index(("status", "writing")) < types.index("chunk")
    assert types[-1] == "done"


def test_nothing_to_write_from_never_claims_to_be_writing():
    assert ("status", "writing") not in _types(_run([]))


def test_the_refusal_is_exactly_what_it_was():
    events = _run([CHUNK], answer=NO_ANSWER_SENTINEL)
    done = dict(events)["done"]
    assert done["full_text"] == NO_ANSWER_SENTINEL
    assert done["citations"] == []


def test_citations_are_exactly_what_they_were():
    events = _run([CHUNK])
    done = dict(events)["done"]
    assert done["full_text"] == "Revenue grew 12% [1]."
    assert [c["document_id"] for c in done["citations"]] == [DOC]


# ---- the SSE route ------------------------------------------------------

@pytest.fixture
def client():
    from app.api.routes import router
    app = FastAPI()
    app.include_router(router)
    app.dependency_overrides[require_identity] = lambda: Identity(
        tenant_id=TENANT, user_id=USER, role="member", groups=("g1",))
    return TestClient(app)


async def _conv(**_kw):
    return "conv-1"


async def _empty(**_kw):
    return []


async def _no_catalogue(*_a, **_kw):
    return None


def _post(client, stream_fn, path="/api/v1/intelligence/qa", keepalive=0.02):
    with mock.patch("app.rag_persist.list_allowed_doc_ids", new=_empty), \
         mock.patch("app.api.routes._load_qa_catalogue", new=_no_catalogue), \
         mock.patch("app.api.routes.ensure_conversation", new=_conv), \
         mock.patch("app.api.routes.list_messages", new=_empty), \
         mock.patch("app.api.routes.append_message", new=_empty), \
         mock.patch("app.api.routes.stream_ask", new=stream_fn), \
         mock.patch("app.api.routes.QA_KEEPALIVE_SECONDS", keepalive):
        return client.post(path, json={"question": "q", "scope": "global"})


def _data(text):
    return [json.loads(line[len("data: "):]) for line in text.splitlines()
            if line.startswith("data: ")]


def test_a_stage_reaches_the_client_as_an_sse_event(client):
    def _stream(**_kw):
        yield "status", {"stage": "searching"}
        yield "done", {"full_text": "ok", "citations": []}

    r = _post(client, _stream)
    assert {"type": "status", "stage": "searching"} in _data(r.text)


def test_a_silent_gap_is_filled_with_keepalives(client):
    def _stream(**_kw):
        time.sleep(0.2)  # the model load: no event for a long while
        yield "done", {"full_text": "ok", "citations": []}

    r = _post(client, _stream)
    assert r.status_code == 200
    assert r.text.count(": keep-alive\n\n") >= 2
    assert r.text.index(": keep-alive") < r.text.index('"type": "done"')


def test_keepalives_are_comments_no_client_parses_as_an_event(client):
    def _stream(**_kw):
        time.sleep(0.1)
        yield "done", {"full_text": "ok", "citations": []}

    r = _post(client, _stream)
    assert [e["type"] for e in _data(r.text)] == ["conversation", "done"]


def test_a_quick_answer_sends_no_keepalive(client):
    def _stream(**_kw):
        yield "done", {"full_text": "ok", "citations": []}

    assert ": keep-alive" not in _post(client, _stream, keepalive=5).text


def test_a_failure_after_a_silent_gap_is_still_reported(client):
    def _stream(**_kw):
        time.sleep(0.1)
        raise RuntimeError("provider said no")
        yield  # pragma: no cover

    events = _data(_post(client, _stream).text)
    assert events[-1] == {"type": "error", "message": "the answer could not be generated"}


def test_the_sync_route_ignores_stages(client):
    def _stream(**_kw):
        yield "status", {"stage": "searching"}
        yield "chunk", {"text": "ok"}
        yield "status", {"stage": "writing"}
        yield "done", {"full_text": "ok", "citations": [], "model": "m"}

    r = _post(client, _stream, path="/api/v1/intelligence/qa/sync")
    assert r.status_code == 200
    assert r.json()["answer"] == "ok"
