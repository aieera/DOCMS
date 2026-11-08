"""A recording stand-in for an asyncpg pool, to prove tenant scoping.

``set_config('app.current_tenant', $1, true)`` is transaction-local: run
outside an explicit transaction it expires before the next statement, and
under the NOBYPASSRLS app role the tenant tables then return no rows (or
raise on the empty GUC). The fake records, for every statement, whether a
transaction was open, so a test can assert the GUC was set *inside* the same
transaction as the reads and writes that follow it.
"""
from __future__ import annotations

from typing import Any


class _Tx:
    def __init__(self, conn: "FakeConn"):
        self.conn = conn

    async def __aenter__(self):
        self.conn.in_tx = True
        self.conn.events.append("begin")

    async def __aexit__(self, exc_type, *exc):
        self.conn.in_tx = False
        self.conn.events.append("rollback" if exc_type else "commit")


class FakeConn:
    def __init__(self, *, fetchrow: Any = None, fetch: list | None = None):
        self._fetchrow = fetchrow
        self._fetch = fetch or []
        self.in_tx = False
        self.calls: list[tuple[str, str, tuple, bool]] = []
        self.events: list[str] = []

    def transaction(self):
        return _Tx(self)

    def _record(self, kind: str, sql: str, args: tuple) -> None:
        self.calls.append((kind, sql, args, self.in_tx))
        self.events.append(kind)

    async def execute(self, sql, *args):
        self._record("execute", sql, args)

    async def fetch(self, sql, *args):
        self._record("fetch", sql, args)
        return self._fetch

    async def fetchrow(self, sql, *args):
        self._record("fetchrow", sql, args)
        return self._fetchrow

    async def fetchval(self, sql, *args):
        self._record("fetchval", sql, args)
        return None


class _Acquire:
    def __init__(self, conn: FakeConn):
        self.conn = conn

    async def __aenter__(self):
        return self.conn

    async def __aexit__(self, *exc):
        return None


class FakePool:
    def __init__(self, **conn_kwargs):
        self.conn = FakeConn(**conn_kwargs)

    def acquire(self):
        return _Acquire(self.conn)


def assert_tenant_scoped(conn: FakeConn, tenant_id: str) -> None:
    """The first statement sets the tenant GUC; it and every statement
    after it ran inside the transaction."""
    assert conn.calls, "no statements ran"
    kind, sql, args, in_tx = conn.calls[0]
    assert "set_config('app.current_tenant'" in sql, conn.calls[0]
    assert args == (tenant_id,)
    for call in conn.calls:
        assert call[3] is True, f"ran outside the tenant transaction: {call[:3]}"
    assert len(conn.calls) >= 2, "the GUC must be followed by the tenant-scoped statement"
