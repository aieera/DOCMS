"""replace_entities stores what the producer knows, including nothing."""
from __future__ import annotations

from unittest import mock

import pytest

from app import persist
from tests.fake_pg import FakePool, assert_tenant_scoped


@pytest.mark.asyncio
async def test_entity_without_a_confidence_is_stored_as_null():
    pool = FakePool()
    entity = {
        "entity_type": "party_name", "entity_value": "Acme",
        "start_offset": 0, "end_offset": 4, "confidence": None,
        "is_pii": False, "source": "spacy",
    }
    with mock.patch.object(persist, "get_pool", new=mock.AsyncMock(return_value=pool)):
        await persist.replace_entities(
            tenant_id="t1", document_id="d1", version_id="v1", entities=[entity])
    conn = pool.conn
    assert_tenant_scoped(conn, "t1")
    [insert] = [c for c in conn.calls if "INSERT INTO document_entities" in c[1]]
    assert None in insert[2]
