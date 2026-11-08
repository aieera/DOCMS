"""Cross-encoder re-ranker for RAG pipeline."""
from __future__ import annotations
import logging
import threading
from app.config import settings

log = logging.getLogger(__name__)
_model = None
# See app.models.embedder: preload and a first question can race.
_load_lock = threading.Lock()

def _load():
    global _model
    if _model is None:
        with _load_lock:
            if _model is None:
                from sentence_transformers import CrossEncoder
                log.info("loading reranker %s", settings.reranker_model)
                _model = CrossEncoder(settings.reranker_model)
    return _model

def is_loaded() -> bool:
    return _model is not None

def ensure_loaded() -> None:
    _load()

def rerank(question: str, passages: list[str]) -> list[float]:
    model = _load()
    pairs = [(question, p) for p in passages]
    return model.predict(pairs).tolist()
