"""The permission rule behind Ask retrieval and the Ask document catalogue
(`rag_persist.list_allowed_doc_ids`), QA-B2 review I1.

The document service hides a document from `view` when (policy.rego):
  1. the caller is not a member of its workspace (and has no grant);
  2. it is soft-deleted;
  3. its lifecycle_state is 'disposed' and the caller's org role is not
     owner/admin;
  4. classification gating is on for the tenant and the caller's clearance
     is below the document's required clearance.

`list_allowed_doc_ids` mirrors 1-3. Rule 4 is a KNOWN GAP (backlog P1):
`test_known_gap_*` pins today's membership-only behaviour on that axis so
whoever closes the gap has to update it deliberately.

No database: the asyncpg pool is a fake that records the SQL and params.
"""
from __future__ import annotations

import asyncio
from unittest import mock

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app import rag_persist
from app.identity import Identity, require_identity

TENANT = "11111111-1111-1111-1111-111111111111"
USER = "22222222-2222-2222-2222-222222222222"
WS = "33333333-3333-3333-3333-333333333333"
DOC = "44444444-4444-4444-4444-444444444444"


class _Tx:
    async def __aenter__(self):
        return self

    async def __aexit__(self, *_exc):
        return False


class _Conn:
    def __init__(self):
        self.calls: list[tuple[str, str, tuple]] = []

    def transaction(self):
        return _Tx()

    async def execute(self, sql, *args):
        self.calls.append(("execute", sql, args))

    async def fetchrow(self, sql, *args):
        self.calls.append(("fetchrow", sql, args))
        return {"?column?": 1}  # the caller is a workspace member

    async def fetch(self, sql, *args):
        self.calls.append(("fetch", sql, args))
        return [{"id": DOC}]


class _Acquire:
    def __init__(self, conn):
        self.conn = conn

    async def __aenter__(self):
        return self.conn

    async def __aexit__(self, *_exc):
        return False


def _run(coro_fn, **kw):
    conn = _Conn()

    class _Pool:
        def acquire(self):
            return _Acquire(conn)

    async def get_pool():
        return _Pool()

    with mock.patch("app.rag_persist.get_pool", new=get_pool):
        result = asyncio.run(coro_fn(**kw))
    return result, conn


def _doc_query(conn) -> tuple[str, tuple]:
    sql, args = [(s, a) for k, s, a in conn.calls if k == "fetch"][0]
    return sql, args


@pytest.mark.parametrize("workspace_id", [WS, None], ids=["workspace", "global"])
def test_disposed_documents_are_hidden_from_members(workspace_id):
    _, conn = _run(rag_persist.list_allowed_doc_ids, tenant_id=TENANT,
                   user_id=USER, workspace_id=workspace_id, user_role="member")
    sql, args = _doc_query(conn)
    assert "lifecycle_state <> 'disposed'" in sql
    assert args[-1] is False


@pytest.mark.parametrize("workspace_id", [WS, None], ids=["workspace", "global"])
@pytest.mark.parametrize("role", ["owner", "admin", "Admin"])
def test_owner_and_admin_still_see_disposed_documents(workspace_id, role):
    _, conn = _run(rag_persist.list_allowed_doc_ids, tenant_id=TENANT,
                   user_id=USER, workspace_id=workspace_id, user_role=role)
    _, args = _doc_query(conn)
    assert args[-1] is True


@pytest.mark.parametrize("role", [None, "", "viewer", "member", "superuser"])
def test_unknown_or_missing_role_fails_closed(role):
    assert rag_persist.can_see_disposed(role) is False


def test_rule_still_requires_membership_and_not_deleted():
    _, conn = _run(rag_persist.list_allowed_doc_ids, tenant_id=TENANT,
                   user_id=USER, workspace_id=None, user_role="member")
    sql, args = _doc_query(conn)
    assert "JOIN workspace_members wm" in sql and "wm.user_id  = $2" in sql
    assert "deleted_at IS NULL" in sql
    assert args[:2] == (TENANT, USER)
    # Workspace scope: the membership gate runs first.
    _, conn = _run(rag_persist.list_allowed_doc_ids, tenant_id=TENANT,
                   user_id=USER, workspace_id=WS)
    kinds = [k for k, _s, _a in conn.calls]
    assert kinds == ["execute", "fetchrow", "fetch"]
    assert "workspace_members" in conn.calls[1][1]


def test_document_readable_applies_the_same_rule():
    readable, conn = _run(rag_persist.document_readable, tenant_id=TENANT,
                          user_id=USER, document_id=DOC, user_role="member")
    sql, args = _doc_query(conn)
    assert readable is True
    assert "lifecycle_state <> 'disposed'" in sql
    assert args[2] == DOC and args[-1] is False


def test_known_gap_classification_clearance_is_not_applied():
    """KNOWN GAP (backlog P1, QA-B2 review I1): the document service also
    denies `view` when classification gating is on and the caller lacks
    the clearance (policy.rego CLASSIFICATION / CLEARANCE GATE). This rule
    is membership-only on that axis today: nothing in the query looks at
    classification or clearance. Close the gap (mirror the gate or call
    policy BatchCheckPermission) before any tenant enables gating, then
    replace this test with one that proves the gate."""
    for workspace_id in (WS, None):
        _, conn = _run(rag_persist.list_allowed_doc_ids, tenant_id=TENANT,
                       user_id=USER, workspace_id=workspace_id, user_role="member")
        sql = " ".join(s for _k, s, _a in conn.calls).lower()
        for word in ("classification", "clearance", "has_phi"):
            assert word not in sql


# ---- every route passes the caller's org role -----------------------------

@pytest.fixture()
def admin_client():
    from app.api.routes import router
    app = FastAPI()
    app.include_router(router)
    app.dependency_overrides[require_identity] = lambda: Identity(
        tenant_id=TENANT, user_id=USER, role="admin", groups=())
    return TestClient(app)


def _recording_allowed(calls: list[dict]):
    async def fake(**kw):
        calls.append(kw)
        return [DOC]
    return fake


async def _conv(**_kw):
    return "conv-1"


async def _noop(**_kw):
    return []


async def _no_catalogue(**_kw):
    return None


def _stream(**_kw):
    yield "done", {"full_text": "ok", "citations": []}


@pytest.mark.parametrize("body", [
    {"question": "q", "scope": "global"},
    {"question": "q", "scope": "workspace", "workspace_id": WS},
    {"question": "q", "scope": "document", "document_id": DOC},
], ids=["global", "workspace", "document"])
def test_qa_passes_the_role(admin_client, body):
    calls: list[dict] = []
    with mock.patch("app.rag_persist.list_allowed_doc_ids", new=_recording_allowed(calls)), \
         mock.patch("app.rag_persist.list_document_catalogue", new=_no_catalogue), \
         mock.patch("app.api.routes.ensure_conversation", new=_conv), \
         mock.patch("app.api.routes.list_messages", new=_noop), \
         mock.patch("app.api.routes.append_message", new=_noop), \
         mock.patch("app.api.routes.stream_ask", new=_stream):
        r = admin_client.post("/api/v1/intelligence/qa/sync", json=body)
    assert r.status_code == 200, r.text
    assert calls and all(c["user_role"] == "admin" for c in calls)


def test_ask_passes_the_role(admin_client):
    calls: list[dict] = []
    with mock.patch("app.rag_persist.list_allowed_doc_ids", new=_recording_allowed(calls)), \
         mock.patch("app.api.routes.ask", return_value={"answer": "x", "citations": []}):
        r = admin_client.post("/api/v1/intelligence/ask", json={"question": "q"})
    assert r.status_code == 200, r.text
    assert calls[0]["user_role"] == "admin"


def test_translations_listing_passes_the_role(admin_client):
    calls: list[dict] = []

    async def _deny(**kw):
        calls.append(kw)
        return []

    with mock.patch("app.rag_persist.list_allowed_doc_ids", new=_deny):
        r = admin_client.get(f"/api/v1/intelligence/translations/{DOC}")
    assert r.status_code == 404
    assert calls[0]["user_role"] == "admin"


# ---- GET /language/{document_id} (review round 2) ---------------------------

def _language_client(role: str = "member") -> TestClient:
    from app.api.routes import router
    app = FastAPI()
    app.include_router(router)
    app.dependency_overrides[require_identity] = lambda: Identity(
        tenant_id=TENANT, user_id=USER, role=role, groups=())
    return TestClient(app)


def _language_pool(queries: list):
    import datetime as dt

    class _LangConn:
        def transaction(self):
            return _Tx()

        async def execute(self, sql, *args):
            queries.append(sql)

        async def fetchrow(self, sql, *args):
            queries.append(sql)
            return {"detected_language": "ar", "confidence": 0.97, "secondary": [],
                    "detected_at": dt.datetime(2026, 11, 4, tzinfo=dt.timezone.utc),
                    "version_id": "v1"}

    class _Pool:
        def acquire(self):
            return _Acquire(_LangConn())

    async def get_pool():
        return _Pool()

    return get_pool


def test_language_requires_a_readable_document():
    calls: list[dict] = []
    queries: list[str] = []

    async def _deny(**kw):
        calls.append(kw)
        return []

    with mock.patch("app.rag_persist.list_allowed_doc_ids", new=_deny), \
         mock.patch("app.db.pool.get_pool", new=_language_pool(queries)):
        r = _language_client().get(f"/api/v1/intelligence/language/{DOC}")
    assert r.status_code == 404
    assert queries == []  # nothing read about an unreadable document
    assert calls[0]["document_id"] == DOC and calls[0]["user_role"] == "member"


def test_language_for_a_readable_document():
    queries: list[str] = []
    with mock.patch("app.rag_persist.list_allowed_doc_ids",
                    new=_recording_allowed([])), \
         mock.patch("app.db.pool.get_pool", new=_language_pool(queries)):
        r = _language_client().get(f"/api/v1/intelligence/language/{DOC}")
    assert r.status_code == 200, r.text
    assert r.json()["detected_language"] == "ar"
    assert any("document_languages" in q for q in queries)


def test_language_rejects_a_malformed_id_without_a_db_call():
    async def boom(**_kw):
        raise AssertionError("must not touch the DB")

    with mock.patch("app.rag_persist.list_allowed_doc_ids", new=boom):
        r = _language_client().get("/api/v1/intelligence/language/not-a-uuid")
    assert r.status_code == 404


@pytest.mark.parametrize("role,expected", [("member", 404), ("admin", 200)])
def test_language_on_a_disposed_document_follows_the_disposed_rule(role, expected):
    """The fake mirrors the SQL: a disposed document is in the allowed set
    only when the caller may see disposed documents."""
    queries: list[str] = []

    async def _allowed(**kw):
        return [DOC] if rag_persist.can_see_disposed(kw.get("user_role")) else []

    with mock.patch("app.rag_persist.list_allowed_doc_ids", new=_allowed), \
         mock.patch("app.db.pool.get_pool", new=_language_pool(queries)):
        r = _language_client(role).get(f"/api/v1/intelligence/language/{DOC}")
    assert r.status_code == expected
