from __future__ import annotations
import os, sys

import pytest

from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))


@pytest.fixture(autouse=True)
def _rag_models_count_as_loaded(monkeypatch):
    """stream_ask loads the embedder and re-ranker when they are cold, and a
    unit test that mocks retrieval must not fetch them from Hugging Face. A
    test about loading patches `_model` back to None itself."""
    from app.models import embedder, reranker
    monkeypatch.setattr(embedder, "_model", object())
    monkeypatch.setattr(reranker, "_model", object())
