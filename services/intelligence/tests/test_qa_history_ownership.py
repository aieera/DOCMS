"""DEF-19 — a Q&A conversation's messages are readable only by its owner.

`GET /qa/history` and `GET /qa/history/{document_id}` with
`?conversation_id=` returned `list_messages(tenant, conversation_id)` with
no ownership check, so any member of the tenant holding another user's
conversation UUID could read that thread. They now apply the rule
`ensure_conversation` already applies before continuing a thread
(`qa_persist.conversation_owned_by`); everyone else gets 404.

Review round 3 adds: the id is canonicalised once (`{...}` / `urn:uuid:...`
spellings work for the owner and are 404 for everyone else, never a 500),
and `list_messages` is owner-scoped in SQL itself (JOIN qa_conversations on
the caller's user id), so a future caller cannot read a foreign thread by
forgetting the ownership check.

No database: the asyncpg pool and the persistence helpers are faked.
"""
from __future__ import annotations

import asyncio
import datetime as dt
import re
from unittest import mock

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app import qa_persist
from app.identity import Identity, require_identity

T1 = "11111111-1111-1111-1111-111111111111"
T2 = "22222222-2222-2222-2222-222222222222"
OWNER = "a0000000-0000-0000-0000-000000000001"
OTHER = "a0000000-0000-0000-0000-000000000002"
CONV = "c0000000-0000-0000-0000-000000000001"
DOC = "d0000000-0000-0000-0000-000000000001"

# The one conversation that exists: (tenant, owner, id).
_CONVERSATIONS = {(T1, OWNER, CONV)}
_MESSAGES = [{"id": "m1", "role": "user", "content": "secret question",
              "citations": [], "model_used": "", "tokens_used": 0,
              "created_at": "2026-11-04T19:37:19+00:00"}]


# ---- conversation_owned_by: the SQL ----------------------------------------

class _Tx:
    async def __aenter__(self):
        return self

    async def __aexit__(self, *_exc):
        return False


_CANONICAL_UUID = re.compile(
    r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")


def _uuid_param(value):
    """asyncpg's string codec for a uuid parameter raises ValueError for
    spellings such as "{...}" or "urn:uuid:..." — an unhandled 500. The fake
    is stricter still (canonical lower-case only) so that only a caller that
    canonicalises first gets through."""
    if not (isinstance(value, str) and _CANONICAL_UUID.match(value)):
        raise ValueError(f"invalid UUID {value!r}")


class _Conn:
    def __init__(self):
        self.calls: list[tuple[str, tuple]] = []

    def transaction(self):
        return _Tx()

    async def execute(self, sql, *args):
        self.calls.append((sql, args))

    async def fetchrow(self, sql, *args):
        self.calls.append((sql, args))
        tenant, conv, user = args
        _uuid_param(conv)
        return {"?column?": 1} if (tenant, user, conv) in _CONVERSATIONS else None

    async def fetch(self, sql, *args):
        """qa_messages JOIN qa_conversations: rows only for the owner."""
        self.calls.append((sql, args))
        tenant, conv, user = args
        _uuid_param(conv)
        if (tenant, user, conv) not in _CONVERSATIONS:
            return []
        return [{**m, "citations": "[]",
                 "created_at": dt.datetime(2026, 11, 4, 19, 37, 19, tzinfo=dt.timezone.utc)}
                for m in _MESSAGES]


def _fake_pool(conn):
    class _Acquire:
        async def __aenter__(self):
            return conn

        async def __aexit__(self, *_exc):
            return False

    class _Pool:
        def acquire(self):
            return _Acquire()

    async def get_pool():
        return _Pool()

    return mock.patch("app.qa_persist.get_pool", new=get_pool)


def _owned(tenant, user, conv):
    conn = _Conn()
    with _fake_pool(conn):
        result = asyncio.run(qa_persist.conversation_owned_by(
            tenant_id=tenant, user_id=user, conversation_id=conv))
    return result, conn


def _messages(tenant, user, conv):
    conn = _Conn()
    with _fake_pool(conn):
        result = asyncio.run(qa_persist.list_messages(
            tenant_id=tenant, user_id=user, conversation_id=conv))
    return result, conn


def test_owner_owns_the_conversation():
    owned, conn = _owned(T1, OWNER, CONV)
    assert owned is True
    assert conn.calls[0] == ("SELECT set_config('app.current_tenant', $1, true)", (T1,))
    sql, args = conn.calls[1]
    assert "FROM qa_conversations" in sql
    assert "tenant_id = $1" in sql and "id = $2::uuid" in sql and "user_id = $3" in sql
    assert args == (T1, CONV, OWNER)


def test_other_user_and_other_tenant_do_not():
    assert _owned(T1, OTHER, CONV)[0] is False
    assert _owned(T2, OWNER, CONV)[0] is False


@pytest.mark.parametrize("conv", ["", "not-a-uuid", "1; DROP TABLE x"])
def test_malformed_id_is_not_owned_and_skips_the_db(conv):
    async def boom():
        raise AssertionError("must not touch the DB")

    with mock.patch("app.qa_persist.get_pool", new=boom):
        assert asyncio.run(qa_persist.conversation_owned_by(
            tenant_id=T1, user_id=OWNER, conversation_id=conv)) is False


# ---- the history routes -----------------------------------------------------

def _client(tenant: str, user: str) -> TestClient:
    from app.api.routes import router
    app = FastAPI()
    app.include_router(router)
    app.dependency_overrides[require_identity] = lambda: Identity(
        tenant_id=tenant, user_id=user, role="member", groups=())
    return TestClient(app)


async def _fake_owned(*, tenant_id, user_id, conversation_id):
    return (tenant_id, user_id, conversation_id) in _CONVERSATIONS


async def _no_conversations(**_kw):
    return []


PATHS = [f"/api/v1/intelligence/qa/history?conversation_id={CONV}",
         f"/api/v1/intelligence/qa/history/{DOC}?conversation_id={CONV}"]


def _get(tenant, user, path):
    messages = mock.AsyncMock(return_value=_MESSAGES)
    with mock.patch("app.api.routes.conversation_owned_by", new=_fake_owned), \
         mock.patch("app.api.routes.list_conversations", new=_no_conversations), \
         mock.patch("app.api.routes.list_messages", new=messages):
        r = _client(tenant, user).get(path)
    return r, messages


@pytest.mark.parametrize("path", PATHS)
def test_owner_reads_their_thread(path):
    r, messages = _get(T1, OWNER, path)
    assert r.status_code == 200, r.text
    assert r.json()["messages"] == _MESSAGES
    messages.assert_awaited_once_with(tenant_id=T1, user_id=OWNER, conversation_id=CONV)


@pytest.mark.parametrize("path", PATHS)
def test_another_user_of_the_same_tenant_gets_404(path):
    r, messages = _get(T1, OTHER, path)
    assert r.status_code == 404
    assert "secret question" not in r.text
    messages.assert_not_awaited()


@pytest.mark.parametrize("path", PATHS)
def test_another_tenant_gets_404(path):
    r, messages = _get(T2, OWNER, path)
    assert r.status_code == 404
    messages.assert_not_awaited()


@pytest.mark.parametrize("path", [
    "/api/v1/intelligence/qa/history",
    f"/api/v1/intelligence/qa/history/{DOC}",
])
def test_listing_without_a_conversation_id_is_unchanged(path):
    r, messages = _get(T1, OTHER, path)
    assert r.status_code == 200
    assert "messages" not in r.json()
    messages.assert_not_awaited()


# ---- review round 3, item 4: list_messages is owner-scoped in SQL -----------

def test_list_messages_sql_joins_the_conversation_and_filters_on_the_user():
    msgs, conn = _messages(T1, OWNER, CONV)
    assert [m["content"] for m in msgs] == ["secret question"]
    assert conn.calls[0] == ("SELECT set_config('app.current_tenant', $1, true)", (T1,))
    sql, args = conn.calls[1]
    flat = " ".join(sql.split())
    assert "FROM qa_messages m JOIN qa_conversations c" in flat
    assert "c.tenant_id = m.tenant_id AND c.id = m.conversation_id" in flat
    assert "m.tenant_id = $1" in flat and "m.conversation_id = $2::uuid" in flat
    assert "c.user_id = $3" in flat
    assert args == (T1, CONV, OWNER)


def test_list_messages_returns_nothing_to_another_user_or_tenant():
    assert _messages(T1, OTHER, CONV)[0] == []
    assert _messages(T2, OWNER, CONV)[0] == []


def test_list_messages_requires_the_callers_user_id():
    """A future caller cannot forget it: there is no default."""
    with pytest.raises(TypeError):
        asyncio.run(qa_persist.list_messages(tenant_id=T1, conversation_id=CONV))


@pytest.mark.parametrize("conv", ["", "not-a-uuid", "1; DROP TABLE x"])
def test_list_messages_malformed_id_is_empty_and_skips_the_db(conv):
    async def boom():
        raise AssertionError("must not touch the DB")

    with mock.patch("app.qa_persist.get_pool", new=boom):
        assert asyncio.run(qa_persist.list_messages(
            tenant_id=T1, user_id=OWNER, conversation_id=conv)) == []


def test_list_messages_without_a_user_id_value_is_empty_and_skips_the_db():
    async def boom():
        raise AssertionError("must not touch the DB")

    with mock.patch("app.qa_persist.get_pool", new=boom):
        assert asyncio.run(qa_persist.list_messages(
            tenant_id=T1, user_id="", conversation_id=CONV)) == []


@pytest.mark.parametrize("path", ["qa", "qa/sync"])
def test_ask_routes_pass_the_caller_to_list_messages(path):
    """/qa and /qa/sync load history for the conversation `ensure_conversation`
    returned — now also scoped to the caller, as defence in depth."""
    calls: list[dict] = []

    async def _list(**kw):
        calls.append(kw)
        return []

    async def _conv(**_kw):
        return CONV

    async def _noop(**_kw):
        return None

    async def _catalogue(*_a, **_kw):
        return None

    async def _scope(*_a, **_kw):
        return ("global", None, [DOC])

    def _stream(**_kw):
        yield "done", {"full_text": "ok", "citations": []}

    with mock.patch("app.api.routes._resolve_qa_scope", new=_scope), \
         mock.patch("app.api.routes._load_qa_catalogue", new=_catalogue), \
         mock.patch("app.api.routes.ensure_conversation", new=_conv), \
         mock.patch("app.api.routes.list_messages", new=_list), \
         mock.patch("app.api.routes.append_message", new=_noop), \
         mock.patch("app.api.routes.stream_ask", new=_stream):
        r = _client(T1, OWNER).post(f"/api/v1/intelligence/{path}",
                                    json={"question": "q", "scope": "global"})
    assert r.status_code == 200, r.text
    assert calls == [{"tenant_id": T1, "user_id": OWNER, "conversation_id": CONV}]


# ---- review round 3, item 3: one canonical id, never a 500 -------------------

ODD_SPELLINGS = [
    pytest.param("{" + CONV + "}", id="braces"),
    pytest.param("urn:uuid:" + CONV, id="urn"),
    pytest.param(CONV.upper(), id="upper-case"),
    pytest.param(CONV.replace("-", ""), id="no-dashes"),
]


def _get_e2e(tenant, user, path, raw_id):
    """The real `conversation_owned_by` + `list_messages` over a fake pool
    that rejects non-canonical uuid parameters like asyncpg does. The test
    client re-raises an unhandled error, so a 500 fails the test."""
    conn = _Conn()
    with _fake_pool(conn), \
         mock.patch("app.api.routes.list_conversations", new=_no_conversations):
        r = _client(tenant, user).get(path, params={"conversation_id": raw_id})
    return r, conn


HISTORY_PATHS = ["/api/v1/intelligence/qa/history",
                 f"/api/v1/intelligence/qa/history/{DOC}"]


@pytest.mark.parametrize("path", HISTORY_PATHS)
@pytest.mark.parametrize("raw", ODD_SPELLINGS)
def test_odd_uuid_spellings_work_for_the_owner(path, raw):
    r, conn = _get_e2e(T1, OWNER, path, raw)
    assert r.status_code == 200, r.text
    assert [m["content"] for m in r.json()["messages"]] == ["secret question"]
    # Both queries received the canonical spelling.
    uuid_args = [a[1] for _sql, a in conn.calls if len(a) == 3]
    assert uuid_args == [CONV, CONV]


@pytest.mark.parametrize("path", HISTORY_PATHS)
@pytest.mark.parametrize("raw", ODD_SPELLINGS)
def test_odd_uuid_spellings_are_404_for_everyone_else(path, raw):
    for tenant, user in ((T1, OTHER), (T2, OWNER)):
        r, _conn = _get_e2e(tenant, user, path, raw)
        assert r.status_code == 404, (tenant, user, r.text)
        assert "secret question" not in r.text


@pytest.mark.parametrize("path", HISTORY_PATHS)
@pytest.mark.parametrize("raw", ["not-a-uuid", "{not-a-uuid}", "urn:uuid:zzz", "1; DROP TABLE x"])
def test_malformed_ids_are_404_end_to_end(path, raw):
    r, conn = _get_e2e(T1, OWNER, path, raw)
    assert r.status_code == 404
    assert conn.calls == []


@pytest.mark.parametrize("raw", ODD_SPELLINGS)
def test_ownership_check_and_message_load_get_the_same_canonical_id(raw):
    seen: list[tuple[str, str]] = []

    async def owned(*, tenant_id, user_id, conversation_id):
        seen.append(("owned", conversation_id))
        return True

    async def load(*, tenant_id, user_id, conversation_id):
        seen.append(("load", conversation_id))
        return _MESSAGES

    with mock.patch("app.api.routes.conversation_owned_by", new=owned), \
         mock.patch("app.api.routes.list_conversations", new=_no_conversations), \
         mock.patch("app.api.routes.list_messages", new=load):
        r = _client(T1, OWNER).get(HISTORY_PATHS[0], params={"conversation_id": raw})
    assert r.status_code == 200, r.text
    assert seen == [("owned", CONV), ("load", CONV)]


@pytest.mark.parametrize("raw", ODD_SPELLINGS)
def test_conversation_owned_by_canonicalises_for_direct_callers(raw):
    owned, conn = _owned(T1, OWNER, raw)
    assert owned is True
    assert conn.calls[1][1] == (T1, CONV, OWNER)
