"""Every tenant-scoped DB access sets app.current_tenant inside a transaction.

``set_config('app.current_tenant', $1, true)`` is transaction-local. Ten
helpers ran it on a bare pooled connection, so the setting expired before
their next statement; under the NOBYPASSRLS app role (FORCE ROW LEVEL
SECURITY on every tenant table) the reads came back empty or raised
``invalid input syntax for type uuid: ""`` and the writes matched nothing.
With the OCR-completed event now a reference, every large document goes
through these paths (embed's workspace/title lookups, the NER config, the
extraction profile, the ingestion status), so they are pinned here:

* a static guard: no ``set_config('app.current_tenant', ...)`` anywhere in
  ``app/`` outside an ``async with ... .transaction()`` block;
* each fixed helper, run against a recording pool, sets the GUC and runs its
  statements inside one transaction.
"""
from __future__ import annotations

import ast
import asyncio
import importlib
import json
from pathlib import Path
from unittest import mock

import pytest

from tests.fake_pg import FakePool, assert_tenant_scoped

TENANT = "762ff59c-e171-4b08-ae31-8abc41c25c87"
DOC = "c4665ae8-b0e9-4025-ae26-369a098dd317"
APP = Path(__file__).resolve().parents[1] / "app"


# ---------------------------------------------------------------------------
# Static guard over the whole service
# ---------------------------------------------------------------------------

def _guc_calls_outside_a_transaction() -> list[str]:
    def opens_tx(node) -> bool:
        return isinstance(node, (ast.With, ast.AsyncWith)) and any(
            isinstance(i.context_expr, ast.Call)
            and isinstance(i.context_expr.func, ast.Attribute)
            and i.context_expr.func.attr == "transaction"
            for i in node.items
        )

    offenders = []
    for path in sorted(APP.rglob("*.py")):
        src = path.read_text()
        if "app.current_tenant" not in src:
            continue
        tree = ast.parse(src)
        parents = {c: n for n in ast.walk(tree) for c in ast.iter_child_nodes(n)}
        for node in ast.walk(tree):
            if not isinstance(node, ast.Call):
                continue
            if not any(isinstance(a, ast.Constant) and isinstance(a.value, str)
                       and "set_config" in a.value and "app.current_tenant" in a.value
                       for a in node.args):
                continue
            p, in_tx = node, False
            while p in parents and not in_tx:
                p = parents[p]
                in_tx = opens_tx(p)
            if not in_tx:
                offenders.append(f"{path.relative_to(APP.parent)}:{node.lineno}")
    return offenders


def test_no_tenant_guc_is_set_outside_a_transaction():
    assert _guc_calls_outside_a_transaction() == []


# ---------------------------------------------------------------------------
# Each helper the sweep fixed
# ---------------------------------------------------------------------------

_ROW_NER = {"llm_enabled": True, "llm_model": "m", "llm_entity_types": ["person"],
            "llm_batch_size": 4, "llm_min_confidence": 0.5}

# (helper, module whose get_pool the helper uses, fetchrow result, kwargs, check)
CASES = [
    ("app.extraction_profiles._load_tenant_override", "app.extraction_profiles",
     {"fields": ["total"], "enabled": True},
     {"tenant_id": TENANT, "normalized_class": "invoice"},
     lambda r: r == {"fields": ["total"], "enabled": True}),
    ("app.persist.get_ingestion_status", "app.persist", {"status": "processed"},
     {"tenant_id": TENANT, "ingestion_item_id": "item-1"},
     lambda r: r == "processed"),
    ("app.persist.mark_ingestion_status", "app.persist", None,
     {"tenant_id": TENANT, "ingestion_item_id": "item-1", "status": "ocr_running"},
     lambda r: r is None),
    ("app.persist.merge_custom_metadata", "app.persist", None,
     {"tenant_id": TENANT, "document_id": DOC, "values": {"document_number": "INV-1"}},
     lambda r: r is None),
    ("app.tasks.embed._load_workspace_id", "app.persist", {"wid": "ws-1"},
     {"tenant_id": TENANT, "document_id": DOC},
     lambda r: r == "ws-1"),
    ("app.tasks.embed._load_document_title", "app.persist", {"title": "Midnight.pdf"},
     {"tenant_id": TENANT, "document_id": DOC},
     lambda r: r == "Midnight.pdf"),
    ("app.tasks.ner_llm.load_ner_config", "app.persist", _ROW_NER,
     {"tenant_id": TENANT},
     lambda r: r.enabled is True),  # the tenant row was read, not the default
    ("app.tasks.redact._mark_job_failed", "app.persist", None,
     {"tenant_id": TENANT, "job_id": "job-1", "error": "boom"},
     lambda r: r is None),
    ("app.tasks.redact._mark_redaction_failed", "app.persist", None,
     {"tenant_id": TENANT, "redaction_id": "red-1", "error": "boom"},
     lambda r: r is None),
]


@pytest.mark.parametrize("helper, pool_module, row, kwargs, check", CASES,
                         ids=[c[0].removeprefix("app.") for c in CASES])
def test_helper_sets_the_tenant_inside_its_transaction(helper, pool_module, row, kwargs, check):
    module_name, func_name = helper.rsplit(".", 1)
    func = getattr(importlib.import_module(module_name), func_name)
    pool = FakePool(fetchrow=row)
    with mock.patch(f"{pool_module}.get_pool", new=mock.AsyncMock(return_value=pool)):
        result = asyncio.run(func(**kwargs))
    assert_tenant_scoped(pool.conn, TENANT)
    assert pool.conn.events[0] == "begin" and pool.conn.events[-1] == "commit"
    assert check(result), result


# ---------------------------------------------------------------------------
# The redaction consumer: tenant transaction, and commit before ack
# ---------------------------------------------------------------------------

class _Msg:
    subject = "dms.document.redacted.v1"

    def __init__(self, conn):
        self.conn = conn
        self.data = json.dumps({"data": {
            "tenant_id": TENANT, "document_id": DOC, "redaction_id": "red-1",
        }}).encode()
        self.headers = {}

    async def ack(self):
        self.conn.events.append("ack")

    async def term(self):
        self.conn.events.append("term")

    async def nak(self, delay=None):
        self.conn.events.append("nak")


def _consume(row):
    from app import nats_consumer
    pool = FakePool(fetchrow=row)
    msg = _Msg(pool.conn)
    with mock.patch("app.db.pool.get_pool", new=mock.AsyncMock(return_value=pool)), \
         mock.patch.object(nats_consumer.apply_document_redaction, "apply_async") as dispatch:
        asyncio.run(nats_consumer.IntelligenceConsumer()._on_redaction_requested(msg))
    return pool.conn, dispatch


def test_redaction_consumer_reads_inside_the_tenant_transaction():
    row = {"regions": "[]", "entity_types": ["ssn"], "status": "queued",
           "version_id": "v-1", "applied_by": "u-1",
           "storage_bucket": "b", "storage_key": "k"}
    conn, dispatch = _consume(row)
    assert_tenant_scoped(conn, TENANT)
    dispatch.assert_called_once()
    assert dispatch.call_args.kwargs["kwargs"]["storage_key"] == "k"
    assert conn.events[-2:] == ["commit", "ack"]


def test_redaction_consumer_commits_the_failed_marker_before_acking():
    row = {"regions": [], "entity_types": [], "status": "queued", "version_id": "v-1",
           "applied_by": None, "storage_bucket": None, "storage_key": None}
    conn, dispatch = _consume(row)
    assert_tenant_scoped(conn, TENANT)
    assert [c[0] for c in conn.calls] == ["execute", "fetchrow", "execute"]
    assert "status = 'failed'" in conn.calls[2][1]
    assert conn.events[-2:] == ["commit", "ack"], "ack must follow the commit"
    dispatch.assert_not_called()


def test_redaction_consumer_terms_a_missing_row_after_the_transaction():
    conn, dispatch = _consume(None)
    assert conn.events[-2:] == ["commit", "term"]
    dispatch.assert_not_called()
