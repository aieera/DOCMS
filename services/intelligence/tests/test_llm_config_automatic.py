"""tenant_llm_config.automatic_llm_allowed (migration document/000134) is
read for the gateway and the admin view, and written by the admin PUT."""
from __future__ import annotations

import asyncio
from datetime import datetime, timezone
from unittest import mock

from app import tenant_llm_config_repo as repo

ROW = {
    "provider": "openai", "model": "openai/gpt-4o", "fallback_model": "",
    "api_key_encrypted": "ct", "api_key_set_at": datetime(2026, 11, 1, tzinfo=timezone.utc),
    "base_url": None, "rate_limit_rpm": 60, "daily_budget_usd": 0,
    "air_gapped": False, "automatic_llm_allowed": False,
    "updated_at": datetime(2026, 11, 2, tzinfo=timezone.utc),
}


class _Conn:
    def __init__(self, row, log):
        self.row, self.log = row, log

    async def execute(self, sql, *args):
        self.log.append((sql, args))

    async def fetchrow(self, sql, *args):
        self.log.append((sql, args))
        return self.row

    def transaction(self):
        return _Ctx(self)


class _Ctx:
    def __init__(self, v):
        self.v = v

    async def __aenter__(self):
        return self.v

    async def __aexit__(self, *a):
        return False


def _pool(row, log):
    class _Pool:
        def acquire(self):
            return _Ctx(_Conn(row, log))

    async def _get_pool():
        return _Pool()
    return _get_pool


class _NoRedis:
    def get(self, k):
        return None

    def setex(self, *a):
        pass

    def delete(self, k):
        pass


def _run(coro_fn, row):
    log: list = []
    with mock.patch("app.llm_gateway._get_redis", return_value=_NoRedis()), \
         mock.patch.object(repo, "get_pool", new=_pool(row, log)), \
         mock.patch.object(repo, "decrypt_tenant_secret", return_value="sk"), \
         mock.patch.object(repo, "encrypt_tenant_secret", return_value="ct"):
        return asyncio.run(coro_fn()), log


def test_gateway_view_carries_the_switch():
    view, log = _run(lambda: repo.load_for_gateway("t1"), ROW)
    assert view["automatic_llm_allowed"] is False
    assert any("automatic_llm_allowed" in sql for sql, _ in log)


def test_gateway_view_defaults_on_without_a_row():
    view, _ = _run(lambda: repo.load_for_gateway("t1"), None)
    assert view["automatic_llm_allowed"] is True


def test_admin_view_carries_the_switch():
    view, _ = _run(lambda: repo.get_full_config("t1"), ROW)
    assert view["automatic_llm_allowed"] is False
    view, _ = _run(lambda: repo.get_full_config("t1"), None)
    assert view["automatic_llm_allowed"] is True


def test_upsert_writes_the_switch():
    _, log = _run(lambda: repo.upsert_config(tenant_id="t1", automatic_llm_allowed=False), ROW)
    writes = [(sql, args) for sql, args in log if "INSERT INTO tenant_llm_config" in sql]
    assert len(writes) == 1
    sql, args = writes[0]
    assert "automatic_llm_allowed" in sql
    assert args[-1] is False


def test_upsert_leaves_the_switch_alone_when_not_given():
    _, log = _run(lambda: repo.upsert_config(tenant_id="t1", model="openai/gpt-4o"), ROW)
    sql, args = [(s, a) for s, a in log if "INSERT INTO tenant_llm_config" in s][0]
    assert args[-1] is None          # COALESCE keeps the stored value
