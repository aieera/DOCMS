"""The classification LLM tier reports what really happened.

Live, 2026-11-08: every LLM classification of tenant Artiflexit was stored
as category "other", confidence 0.3, model_version
"anthropic/claude-haiku-4-5" — while the worker log shows the call went to
openai/gpt-4o (the tenant's model). Two defects:

1. model_version was the deploy default (settings.default_llm_model), not
   the model the gateway used, so the record named the wrong provider.
2. gpt-4o wraps its JSON in a ``` fence; json.loads failed and the tier
   fell back to ("Other", 0.3), which then replaced the local result.
"""
from __future__ import annotations

from unittest import mock

import pytest

from app.tasks.classify import _tier3_llm


def _gateway_reply(content: str, model: str = "openai/gpt-4o"):
    return {"content": content, "model": model, "provider": "openai"}


def test_model_version_is_the_model_the_gateway_used():
    reply = _gateway_reply('{"class": "Invoice", "confidence": 0.9, "reasoning": "r"}')
    with mock.patch("app.llm_gateway.completion", return_value=reply):
        cls, conf, _, model = _tier3_llm("Invoice 1", "t1")
    assert (cls, conf) == ("Invoice", 0.9)
    assert model == "openai/gpt-4o"


def test_fenced_json_reply_is_read():
    reply = _gateway_reply(
        '```json\n{"class": "Contract", "confidence": 0.82, "reasoning": "r"}\n```')
    with mock.patch("app.llm_gateway.completion", return_value=reply):
        cls, conf, _, _ = _tier3_llm("Agreement", "t1")
    assert (cls, conf) == ("Contract", 0.82)


def test_unreadable_reply_is_a_tier_failure_not_a_classification():
    """An answer the tier cannot read must not be stored as an LLM verdict
    of "Other" at 0.3: classify_document keeps the local result instead."""
    reply = _gateway_reply("I think this is probably an invoice.")
    with mock.patch("app.llm_gateway.completion", return_value=reply):
        with pytest.raises(ValueError):
            _tier3_llm("Invoice 1", "t1")
