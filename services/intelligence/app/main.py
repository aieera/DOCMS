"""FastAPI entrypoint — REST API + NATS consumer for the intelligence service."""
from __future__ import annotations

import asyncio
import logging
import threading
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.responses import Response
from prometheus_client import CONTENT_TYPE_LATEST, generate_latest

from app.api.routes import router, internal_router, admin_router
from app.config import settings
from app.db.pool import close_pool
from app.models import embedder, reranker
from app.nats_consumer import IntelligenceConsumer

logging.basicConfig(
    level=getattr(logging, settings.log_level.upper(), logging.INFO),
    format="%(asctime)s %(levelname)s %(name)s %(message)s",
)
log = logging.getLogger(__name__)


def preload_rag_models() -> None:
    """Warm Ask's models with one real inference each, so the first question
    pays for neither the load nor anything the first call does lazily. Best
    effort: on failure Ask loads on demand, exactly as it would have."""
    try:
        log.info("preloading RAG models at API startup")
        embedder.embed_single("warm-up")
        reranker.rerank("warm-up", ["warm-up"])
        log.info("RAG models preloaded")
    except Exception:  # noqa: BLE001 — a preload must never take the API down
        log.exception("RAG model preload failed; falling back to lazy load")


def _warm_rag_models() -> None:
    if not settings.rag_preload_models:
        return
    # A daemon thread: this took over a minute on a cold container, and the
    # API, /healthz and the NATS consumer must not wait for it.
    threading.Thread(target=preload_rag_models, name="rag-model-preload", daemon=True).start()


@asynccontextmanager
async def lifespan(app: FastAPI):
    consumer = IntelligenceConsumer()
    task = asyncio.create_task(_run_consumer(consumer))
    app.state.consumer = consumer
    _warm_rag_models()
    try:
        yield
    finally:
        await consumer.stop()
        task.cancel()
        try:
            await task
        except (asyncio.CancelledError, Exception):
            pass
        await close_pool()


async def _run_consumer(consumer: IntelligenceConsumer):
    try:
        await consumer.start()
        while True:
            await asyncio.sleep(3600)
    except asyncio.CancelledError:
        raise
    except Exception as e:
        log.exception("nats consumer crashed: %s", e)


if not settings.gateway_secret:
    # DEC-4: require_identity refuses every API request without it.
    log.error("SEDOC_GATEWAY_SECRET is not set; every /api/v1 request will be rejected (401)")

app = FastAPI(title="SeDoc Intelligence", version=settings.service_version, lifespan=lifespan)
app.include_router(router)
app.include_router(internal_router)
app.include_router(admin_router)


@app.get("/healthz")
def healthz():
    return {"status": "ok", "service": settings.service_name}


@app.get("/metrics")
def metrics() -> Response:
    # Default registry; counters/histograms in app.metrics auto-register.
    return Response(content=generate_latest(), media_type=CONTENT_TYPE_LATEST)
