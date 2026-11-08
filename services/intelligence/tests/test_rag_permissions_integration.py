"""Opt-in integration test: the Ask permission rule and document catalogue
against the REAL schema (QA-B2 review M9).

Applies scripts/init-db.sql and the real migrations, in
scripts/migrate-all.sh order (document 000001, intelligence, rest of
document), to an EMPTY disposable Postgres, seeds two tenants, then runs
`list_allowed_doc_ids`, `document_readable` and `list_document_catalogue`
as the NOBYPASSRLS `dms_app` role — the role the service uses in prod.

Skipped unless SEDOC_RAG_IT_DSN is set. Run it against a throwaway
container, never a real database (the test refuses a database that
already has a `documents` table):

    docker run -d --rm --name rag-it --network none \
        -e POSTGRES_PASSWORD=x postgres:16-alpine
    docker run --rm --network container:rag-it \
        -v "$PWD:/repo:ro" -v "$PWD/services/intelligence:/app" -w /app \
        -e SEDOC_RAG_IT_DSN=postgresql://postgres:x@127.0.0.1:5432/postgres \
        -e SEDOC_RAG_IT_REPO_ROOT=/repo -e PYTHONDONTWRITEBYTECODE=1 \
        sedoc-dev-intelligence:latest \
        python -m pytest -p no:cacheprovider -m integration \
            tests/test_rag_permissions_integration.py
    docker stop rag-it

SEDOC_RAG_IT_REPO_ROOT defaults to the checkout this file lives in.
"""
from __future__ import annotations

import asyncio
import os
import re
from pathlib import Path
from unittest import mock
from urllib.parse import urlsplit, urlunsplit

import pytest

DSN = os.getenv("SEDOC_RAG_IT_DSN", "")

pytestmark = [
    pytest.mark.integration,
    pytest.mark.skipif(not DSN, reason="SEDOC_RAG_IT_DSN not set (opt-in integration test)"),
]

APP_PASSWORD = "rag-it-only"

T1 = "11111111-1111-1111-1111-111111111111"
T2 = "22222222-2222-2222-2222-222222222222"
U_MEMBER = "a0000000-0000-0000-0000-000000000001"
U_ADMIN = "a0000000-0000-0000-0000-000000000002"
WS1 = "b0000000-0000-0000-0000-000000000001"
WS2 = "b0000000-0000-0000-0000-000000000002"
WS_T2 = "b0000000-0000-0000-0000-0000000000f2"
F1 = "c0000000-0000-0000-0000-000000000001"
F2 = "c0000000-0000-0000-0000-000000000002"
F_T2 = "c0000000-0000-0000-0000-0000000000f2"

# document id -> (tenant, workspace, folder, title, documents.mime_type,
#                 version mime, created, lifecycle, deleted, classification,
#                 indexed)
DOCS = {
    "d0000000-0000-0000-0000-000000000001": (T1, WS1, F1, "Manu_task3.pdf", "application/pdf",
                                             "application/pdf", "2026-11-01", "active", False, "", True),
    "d0000000-0000-0000-0000-000000000002": (T1, WS1, F1, "The Midnight Library.pdf", None,
                                             "application/pdf", "2026-11-03", "active", False, "", False),
    "d0000000-0000-0000-0000-000000000003": (T1, WS1, F1, "old-contract.pdf", "application/pdf",
                                             "application/pdf", "2026-10-01", "disposed", False, "", True),
    "d0000000-0000-0000-0000-000000000004": (T1, WS1, F1, "trashed.pdf", "application/pdf",
                                             "application/pdf", "2026-10-02", "active", True, "", True),
    "d0000000-0000-0000-0000-000000000005": (T1, WS1, F1, "salaries.xlsx",
                                             "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                                             None, "2026-10-03", "active", False, "restricted", False),
    "d0000000-0000-0000-0000-000000000006": (T1, WS2, F2, "other-workspace.pdf", "application/pdf",
                                             "application/pdf", "2026-10-04", "active", False, "", True),
    "d0000000-0000-0000-0000-0000000000f1": (T2, WS_T2, F_T2, "other-tenant.pdf", "application/pdf",
                                             "application/pdf", "2026-11-04", "active", False, "", True),
}
ACTIVE, UNINDEXED, DISPOSED, TRASHED, RESTRICTED, OTHER_WS, OTHER_TENANT = DOCS


def _repo_root() -> Path:
    env = os.getenv("SEDOC_RAG_IT_REPO_ROOT")
    if env:
        return Path(env)
    here = Path(__file__).resolve()
    return here.parents[3] if len(here.parents) > 3 else here.parent


def _migrations(service: str) -> list[Path]:
    path = _repo_root() / "services" / service / "migrations"
    files = sorted(path.glob("*.up.sql"), key=lambda p: int(re.match(r"\d+", p.name).group()))
    if not files:
        pytest.skip(f"no migrations under {path} (set SEDOC_RAG_IT_REPO_ROOT)")
    return files


def _app_dsn() -> str:
    parts = urlsplit(DSN)
    host = parts.hostname or "127.0.0.1"
    netloc = f"dms_app:{APP_PASSWORD}@{host}" + (f":{parts.port}" if parts.port else "")
    return urlunsplit((parts.scheme, netloc, parts.path, parts.query, parts.fragment))


SEED = f"""
INSERT INTO organizations (id, name, slug) VALUES
  ('{T1}', 'Tenant One', 'rag-it-t1'), ('{T2}', 'Tenant Two', 'rag-it-t2');
INSERT INTO users (tenant_id, id, email, display_name) VALUES
  ('{T1}', '{U_MEMBER}', 'member@t1.test', 'Member'),
  ('{T1}', '{U_ADMIN}', 'admin@t1.test', 'Admin');
INSERT INTO workspaces (tenant_id, id, name) VALUES
  ('{T1}', '{WS1}', 'Main'), ('{T1}', '{WS2}', 'Board'), ('{T2}', '{WS_T2}', 'Theirs');
INSERT INTO workspace_members (tenant_id, workspace_id, user_id) VALUES
  ('{T1}', '{WS1}', '{U_MEMBER}'), ('{T1}', '{WS1}', '{U_ADMIN}');
INSERT INTO folders (tenant_id, id, workspace_id, name, path, depth) VALUES
  ('{T1}', '{F1}', '{WS1}', 'Books', 'f1', 0),
  ('{T1}', '{F2}', '{WS2}', 'Minutes', 'f2', 0),
  ('{T2}', '{F_T2}', '{WS_T2}', 'Theirs', 'ft2', 0);
INSERT INTO classification_gate_config (tenant_id, enabled) VALUES ('{T1}', true);
"""


async def _migrate_and_seed() -> None:
    import asyncpg

    conn = await asyncpg.connect(DSN)
    try:
        if await conn.fetchval("SELECT to_regclass('public.documents') IS NOT NULL"):
            pytest.skip("SEDOC_RAG_IT_DSN must point at an EMPTY, disposable database")
        await conn.execute((_repo_root() / "scripts" / "init-db.sql").read_text())
        document = _migrations("document")
        for f in [document[0], *_migrations("intelligence"), *document[1:]]:
            try:
                await conn.execute(f.read_text())
            except Exception as exc:  # pragma: no cover - diagnostic
                raise AssertionError(f"migration {f.name} failed: {exc}") from exc
        # The migrations create dms_app NOLOGIN (O-6); every deployment path
        # grants LOGIN + a password afterwards. Keep it NOBYPASSRLS.
        await conn.execute(
            f"ALTER ROLE dms_app LOGIN PASSWORD '{APP_PASSWORD}' NOBYPASSRLS")
        await conn.execute(SEED)
        for doc_id, (tenant, ws, folder, title, mime, vmime, created, life, deleted,
                     klass, indexed) in DOCS.items():
            await conn.execute(
                """INSERT INTO documents (tenant_id, id, workspace_id, folder_id, title,
                       mime_type, created_at, lifecycle_state, deleted_at,
                       security_classification)
                   VALUES ($1, $2, $3, $4, $5, $6, $7::date::timestamptz, $8,
                           CASE WHEN $9 THEN now() END, $10)""",
                tenant, doc_id, ws, folder, title, mime, created_d(created), life,
                deleted, klass)
            if vmime is None and not indexed:
                continue
            blob = await conn.fetchval(
                """INSERT INTO content_blobs (tenant_id, sha256_hash, storage_bucket,
                       storage_key, size_bytes, mime_type)
                   VALUES ($1, $2, 'b', $2, 10, $3) RETURNING id""",
                tenant, f"sha-{doc_id}", vmime)
            version = await conn.fetchval(
                """INSERT INTO document_versions (tenant_id, document_id, version_number,
                       content_blob_id, size_bytes, sha256_hash, mime_type)
                   VALUES ($1, $2, 1, $3, 10, $4, $5) RETURNING id""",
                tenant, doc_id, blob, f"sha-{doc_id}", vmime)
            await conn.execute(
                "UPDATE documents SET current_version_id = $3 WHERE tenant_id = $1 AND id = $2",
                tenant, doc_id, version)
            if indexed:
                await conn.execute(
                    """INSERT INTO document_chunks (tenant_id, document_id, version_id,
                           chunk_index, text_content)
                       VALUES ($1, $2, $3, 0, 'text')""",
                    tenant, doc_id, version)
    finally:
        await conn.close()


def created_d(day: str):
    import datetime as dt
    return dt.date.fromisoformat(day)


@pytest.fixture(scope="module")
def database():
    asyncio.run(_migrate_and_seed())
    return _app_dsn()


def _as_app(database, coro_fn, **kw):
    """Run a rag_persist coroutine on a pool of the NOBYPASSRLS app role."""
    import asyncpg

    async def run():
        pool = await asyncpg.create_pool(database, min_size=1, max_size=2)

        async def get_pool():
            return pool

        try:
            with mock.patch("app.rag_persist.get_pool", new=get_pool), \
                 mock.patch("app.qa_persist.get_pool", new=get_pool):
                return await coro_fn(**kw)
        finally:
            await pool.close()

    return asyncio.run(run())


def _allowed(database, role, workspace_id=None):
    from app import rag_persist
    return set(_as_app(database, rag_persist.list_allowed_doc_ids, tenant_id=T1,
                       user_id=U_MEMBER, workspace_id=workspace_id, user_role=role))


def test_app_role_cannot_bypass_rls(database):
    import asyncpg

    async def run():
        conn = await asyncpg.connect(database)
        try:
            assert await conn.fetchval(
                "SELECT rolbypassrls FROM pg_roles WHERE rolname = current_user") is False
            # RLS on its own, no tenant predicate: unset GUC -> nothing.
            assert await conn.fetchval("SELECT count(*) FROM documents") == 0
            async with conn.transaction():
                await conn.execute("SELECT set_config('app.current_tenant', $1, true)", T1)
                ids = {r["id"] for r in await conn.fetch("SELECT id::text AS id FROM documents")}
            assert OTHER_TENANT not in ids and ACTIVE in ids
        finally:
            await conn.close()

    asyncio.run(run())


@pytest.mark.parametrize("workspace_id", [None, WS1], ids=["global", "workspace"])
def test_member_sees_live_documents_of_their_workspaces_only(database, workspace_id):
    allowed = _allowed(database, "member", workspace_id)
    assert ACTIVE in allowed and UNINDEXED in allowed
    assert DISPOSED not in allowed      # review I1
    assert TRASHED not in allowed
    assert OTHER_WS not in allowed and OTHER_TENANT not in allowed


@pytest.mark.parametrize("role", ["owner", "admin"])
def test_owner_and_admin_still_see_disposed(database, role):
    assert DISPOSED in _allowed(database, role)
    assert TRASHED not in _allowed(database, role)


def test_document_readable_on_a_disposed_document(database):
    from app import rag_persist
    for role, expected in (("member", False), ("", False), ("admin", True)):
        assert _as_app(database, rag_persist.document_readable, tenant_id=T1,
                       user_id=U_MEMBER, document_id=DISPOSED, user_role=role) is expected


def test_known_gap_clearance_gated_document_is_still_returned(database):
    """KNOWN GAP (backlog P1, review I1): T1 has classification gating ON
    and `salaries.xlsx` is 'restricted'; the member has no clearance, so the
    document service would deny `view`. The Ask permission rule does not
    apply the gate yet and returns it. Replace with a denial assertion when
    the gate is mirrored."""
    assert RESTRICTED in _allowed(database, "member")


def test_catalogue_on_the_real_schema(database):
    from app import rag_persist
    allowed = sorted(_allowed(database, "member"))
    out = _as_app(database, rag_persist.list_document_catalogue,
                  tenant_id=T1, allowed_doc_ids=allowed + [OTHER_TENANT])
    assert out["total"] == 3                       # active, unindexed, restricted
    assert out["not_indexed"] == 2                 # Midnight + salaries.xlsx
    assert dict(out["by_type"]) == {"PDF": 2, "Excel spreadsheet (XLSX)": 1}
    titles = [d["title"] for d in out["documents"]]
    assert titles == ["The Midnight Library.pdf", "Manu_task3.pdf", "salaries.xlsx"]
    midnight = out["documents"][0]
    assert midnight["mime_type"] == "application/pdf"   # from the current version
    assert midnight["folder"] == "Books" and midnight["workspace"] == "Main"
    assert midnight["created_at"] == "2026-11-03" and midnight["indexed"] is False
    assert out["documents"][1]["indexed"] is True


def test_catalogue_under_another_tenant_context_is_empty(database):
    from app import rag_persist
    out = _as_app(database, rag_persist.list_document_catalogue,
                  tenant_id=T2, allowed_doc_ids=[ACTIVE, UNINDEXED])
    assert out["total"] == 0 and out["documents"] == []


def test_conversation_history_is_owner_only(database):
    """DEF-19 on the real schema: the thread the member creates is owned by
    the member only — not by another user of the tenant, not under another
    tenant's context."""
    from app import qa_persist
    conv = _as_app(database, qa_persist.ensure_conversation, tenant_id=T1,
                   user_id=U_MEMBER, conversation_id=None,
                   first_question="Which documents are PDFs?", scope="global")
    _as_app(database, qa_persist.append_message, tenant_id=T1,
            conversation_id=conv, role="user", content="Which documents are PDFs?")
    owned = qa_persist.conversation_owned_by
    assert _as_app(database, owned, tenant_id=T1, user_id=U_MEMBER, conversation_id=conv)
    assert not _as_app(database, owned, tenant_id=T1, user_id=U_ADMIN, conversation_id=conv)
    assert not _as_app(database, owned, tenant_id=T2, user_id=U_MEMBER, conversation_id=conv)
    msgs = _as_app(database, qa_persist.list_messages, tenant_id=T1,
                   user_id=U_MEMBER, conversation_id=conv)
    assert [m["content"] for m in msgs] == ["Which documents are PDFs?"]
    # list_messages is owner-scoped in SQL (JOIN qa_conversations on the
    # caller): the same thread is empty for another user and under another
    # tenant's context, even without the separate ownership check.
    assert _as_app(database, qa_persist.list_messages, tenant_id=T1,
                   user_id=U_ADMIN, conversation_id=conv) == []
    assert _as_app(database, qa_persist.list_messages, tenant_id=T2,
                   user_id=U_MEMBER, conversation_id=conv) == []
    # Unusual spellings of the id are canonicalised, not a driver error.
    for odd in ("{" + conv + "}", "urn:uuid:" + conv, conv.upper()):
        assert _as_app(database, owned, tenant_id=T1, user_id=U_MEMBER,
                       conversation_id=odd)
        got = _as_app(database, qa_persist.list_messages, tenant_id=T1,
                      user_id=U_MEMBER, conversation_id=odd)
        assert [m["content"] for m in got] == ["Which documents are PDFs?"]
