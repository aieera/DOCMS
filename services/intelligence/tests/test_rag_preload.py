"""Ask's models load when the API comes up, not on someone's first question.

Measured on this stack (QA2): the first question after a container is created
took 68 s, of which 65 s was importing sentence_transformers and fetching and
loading the embedder and the re-ranker; the next question took 3.9 s. Same
remedy as the OCR workers' BUG-16 preload.
"""
from __future__ import annotations

import threading
import time
from unittest import mock

from fastapi.testclient import TestClient

from app import main as main_mod
from app.main import _warm_rag_models, preload_rag_models
from app.models import embedder, reranker


def test_warm_starts_a_daemon_thread_so_startup_never_waits():
    with mock.patch.object(main_mod.settings, "rag_preload_models", True), \
         mock.patch.object(main_mod.threading, "Thread") as thread:
        _warm_rag_models()
    thread.assert_called_once()
    assert thread.call_args.kwargs["target"] is main_mod.preload_rag_models
    # /healthz has to keep answering through a load that took over a minute.
    assert thread.call_args.kwargs["daemon"] is True
    thread.return_value.start.assert_called_once()


def test_preload_can_be_turned_off():
    with mock.patch.object(main_mod.settings, "rag_preload_models", False), \
         mock.patch.object(main_mod.threading, "Thread") as thread:
        _warm_rag_models()
    thread.assert_not_called()


def test_preload_warms_both_models_through_a_real_inference():
    with mock.patch("app.models.embedder.embed_single") as embed, \
         mock.patch("app.models.reranker.rerank") as rerank:
        preload_rag_models()
    embed.assert_called_once()
    rerank.assert_called_once()


def test_preload_failure_does_not_take_the_api_down():
    # No route to huggingface.co, for instance. Ask falls back to loading on
    # the first question, which is the old behaviour rather than an outage.
    with mock.patch("app.models.embedder.embed_single", side_effect=OSError("offline")):
        preload_rag_models()  # must not raise


def test_lifespan_warms_the_models():
    with mock.patch.object(main_mod, "_warm_rag_models") as warm, \
         mock.patch.object(main_mod, "IntelligenceConsumer") as consumer:
        consumer.return_value.start = mock.AsyncMock()
        consumer.return_value.stop = mock.AsyncMock()
        with TestClient(main_mod.app):
            warm.assert_called_once()


def _load_concurrently(module, patch_target):
    built: list[object] = []

    def _slow_model(*_a, **_kw):
        built.append(object())
        time.sleep(0.05)
        return built[-1]

    results: list[object] = []
    with mock.patch.object(module, "_model", None), \
         mock.patch(patch_target, side_effect=_slow_model):
        threads = [threading.Thread(target=lambda: results.append(module._load()))
                   for _ in range(4)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
    return built, results


def test_a_question_during_the_preload_waits_for_it_instead_of_loading_twice():
    built, results = _load_concurrently(embedder, "sentence_transformers.SentenceTransformer")
    assert len(built) == 1
    assert all(r is built[0] for r in results)


def test_the_reranker_loads_once_under_concurrency():
    built, results = _load_concurrently(reranker, "sentence_transformers.CrossEncoder")
    assert len(built) == 1
    assert all(r is built[0] for r in results)


def test_readiness_follows_both_models():
    from app.tasks.rag import rag_models_ready
    sentinel = object()
    with mock.patch.object(embedder, "_model", None), mock.patch.object(reranker, "_model", None):
        assert rag_models_ready() is False
    with mock.patch.object(embedder, "_model", sentinel), mock.patch.object(reranker, "_model", None):
        assert rag_models_ready() is False
    with mock.patch.object(embedder, "_model", sentinel), mock.patch.object(reranker, "_model", sentinel):
        assert rag_models_ready() is True
