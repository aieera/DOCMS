"""QA wave 3 (hand-back decision 2) — the tenant switch "Automatic AI may
send document text to the provider" (tenant_llm_config.automatic_llm_allowed).

Default ON (no behaviour change). When OFF, the tasks that run on their own
for every document — classification's LLM tier, the field-extraction
fallback, the opt-in NER LLM tier — must not call an EXTERNAL provider.
They keep the local result and say so. User-started features (Ask, document
Q&A, Translate, Summarise) are unaffected unless air-gapped.

The gate sits in llm_routing, where the provider call is made, and every
test here mocks litellm.completion and asserts it was never reached.
"""
from __future__ import annotations

from unittest import mock

import litellm
import pytest

from app import llm_gateway
from app.llm_routing import (
    AllProvidersDownError,
    AutomaticLLMDisabledError,
    _breaker_state,
    route_completion,
)

MSG = [{"role": "user", "content": "x"}]
JSON_REPLY = '{"class": "Invoice", "confidence": 0.93, "reasoning": "r"}'


def _cfg(**kw):
    base = {
        "provider": "openai", "model": "openai/gpt-4o", "fallback_model": "",
        "api_key": "sk-tenant", "base_url": None, "rate_limit_rpm": 60,
        "daily_budget_usd": 0.0, "air_gapped": False,
        "automatic_llm_allowed": True,
    }
    base.update(kw)
    return base


def _reply(content=JSON_REPLY):
    msg = mock.Mock()
    msg.content = content
    choice = mock.Mock()
    choice.message = msg
    resp = mock.Mock()
    resp.choices = [choice]
    resp.usage = mock.Mock(prompt_tokens=5, completion_tokens=3)
    return resp


@pytest.fixture(autouse=True)
def _quiet_gateway():
    """No breaker, meter or billing side effects reach Redis/NATS/Postgres."""
    _breaker_state.clear()
    with mock.patch("app.llm_routing._persist_breaker", new_callable=mock.AsyncMock), \
         mock.patch.object(llm_gateway, "_meter_usage"), \
         mock.patch.object(llm_gateway, "_emit_billing_usage"):
        yield
    _breaker_state.clear()


def _with_config(config):
    async def _load(_tenant):
        return config
    return mock.patch("app.tenant_llm_config_repo.load_for_gateway", new=_load)


# ---- the gate in route_completion ---------------------------------------

def test_automatic_call_refused_before_provider_when_switch_off():
    provider = mock.Mock(return_value=_reply())
    with _with_config(_cfg(automatic_llm_allowed=False)), \
         mock.patch("app.llm_routing.litellm.completion", provider):
        with pytest.raises(AutomaticLLMDisabledError):
            route_completion(tenant_id="t", messages=MSG, automatic=True)
    provider.assert_not_called()


def test_user_started_call_unaffected_by_switch():
    provider = mock.Mock(return_value=_reply("hi"))
    with _with_config(_cfg(automatic_llm_allowed=False)), \
         mock.patch("app.llm_routing.litellm.completion", provider):
        out = route_completion(tenant_id="t", messages=MSG)
    assert out.content == "hi"
    provider.assert_called_once()


def test_automatic_call_allowed_when_switch_on():
    provider = mock.Mock(return_value=_reply("hi"))
    with _with_config(_cfg()), \
         mock.patch("app.llm_routing.litellm.completion", provider):
        route_completion(tenant_id="t", messages=MSG, automatic=True)
    provider.assert_called_once()


def test_missing_flag_means_on():
    """A cached config written before the column existed has no key: the
    migration default (TRUE) applies, so nothing changes until an admin
    turns the switch off."""
    config = _cfg()
    del config["automatic_llm_allowed"]
    provider = mock.Mock(return_value=_reply("hi"))
    with _with_config(config), \
         mock.patch("app.llm_routing.litellm.completion", provider):
        route_completion(tenant_id="t", messages=MSG, automatic=True)
    provider.assert_called_once()


def test_switch_off_still_allows_a_local_model():
    """The switch is about text leaving the server: an on-prem vLLM model
    keeps working for automatic tasks."""
    config = _cfg(provider="vllm_local", model="vllm/llama-3.1",
                  api_key="local", automatic_llm_allowed=False)
    provider = mock.Mock(return_value=_reply("hi"))
    with _with_config(config), \
         mock.patch("app.llm_routing.litellm.completion", provider):
        route_completion(tenant_id="t", messages=MSG, automatic=True)
    provider.assert_called_once()
    assert provider.call_args.kwargs["model"] == "vllm/llama-3.1"


def test_switch_off_skips_an_external_fallback():
    config = _cfg(provider="vllm_local", model="vllm/llama-3.1", api_key="local",
                  fallback_model="openai/gpt-4o", automatic_llm_allowed=False)
    down = litellm.APIConnectionError(message="down", llm_provider="vllm",
                                      model="vllm/llama-3.1")
    provider = mock.Mock(side_effect=down)
    with _with_config(config), \
         mock.patch("app.llm_routing.litellm.completion", provider):
        with pytest.raises(AllProvidersDownError):
            route_completion(tenant_id="t", messages=MSG, automatic=True)
    assert [c.kwargs["model"] for c in provider.call_args_list] == ["vllm/llama-3.1"]


def test_gateway_completion_passes_automatic_through():
    provider = mock.Mock(return_value=_reply())
    with _with_config(_cfg(automatic_llm_allowed=False)), \
         mock.patch("app.llm_routing.litellm.completion", provider):
        with pytest.raises(AutomaticLLMDisabledError):
            llm_gateway.completion(tenant_id="t", messages=MSG, automatic=True)
    provider.assert_not_called()


# ---- classification -----------------------------------------------------

class _Recorder:
    def __init__(self):
        self.upserts: list[dict] = []
        self.events: list[dict] = []

    async def upsert(self, **kw):
        self.upserts.append(kw)

    async def apply(self, **kw):
        return True

    async def publish(self, subject, envelope, **kw):
        self.events.append(envelope)


def _classify(rec, config, provider):
    from app.tasks.classify import classify_document
    with _with_config(config), \
         mock.patch("app.llm_routing.litellm.completion", provider), \
         mock.patch("app.tasks.classify.mark_enqueued", new=mock.AsyncMock()), \
         mock.patch("app.tasks.classify.mark_completed", new=mock.AsyncMock()), \
         mock.patch("app.tasks.classify.publish_cloudevent", new=rec.publish), \
         mock.patch("app.tasks.classify._tier1_rules", return_value=("invoice", 0.3, [])), \
         mock.patch("app.tasks.classify._tier2_ml", return_value=None), \
         mock.patch("app.tasks.classify.upsert_classification", new=rec.upsert), \
         mock.patch("app.tasks.classify.apply_document_class", new=rec.apply):
        return classify_document.apply(args=["t1", "doc-1", "ver-1", "Invoice text"]).get()


def test_classify_keeps_the_local_result_and_sends_nothing_when_off():
    rec = _Recorder()
    provider = mock.Mock(return_value=_reply())
    out = _classify(rec, _cfg(automatic_llm_allowed=False), provider)

    provider.assert_not_called()
    assert out["status"] == "completed"
    assert out["method"] == "rules"
    assert out["confidence"] == pytest.approx(0.3)
    assert out["auto_applied"] is False            # stays a suggestion for review
    assert out["llm_skipped"] == "automatic_llm_off"
    assert rec.upserts[0]["method"] == "rules"
    assert rec.events[0]["data"]["llm_skipped"] == "automatic_llm_off"


def test_classify_uses_the_provider_when_on():
    rec = _Recorder()
    provider = mock.Mock(return_value=_reply())
    out = _classify(rec, _cfg(), provider)

    provider.assert_called_once()
    assert out["method"] == "llm"
    assert out["llm_skipped"] is None


# ---- field extraction fallback ------------------------------------------

def _invoice_specs():
    from app.extraction_profiles import DEFAULT_PROFILES
    return DEFAULT_PROFILES["invoice"]


def test_extract_fallback_sends_nothing_when_off():
    from app.tasks.extract import _extract_fields_for
    provider = mock.Mock(return_value=_reply('{"total": "5"}'))
    with _with_config(_cfg(automatic_llm_allowed=False)), \
         mock.patch("app.llm_routing.litellm.completion", provider):
        fields, method, skipped = _extract_fields_for(
            "Invoice Number: ABC123.", _invoice_specs(), "invoice", "t1")
    provider.assert_not_called()
    assert [f["field_key"] for f in fields] == ["invoice_number"]
    assert method == "regex"
    assert skipped == "automatic_llm_off"


def test_extract_fallback_uses_the_provider_when_on():
    from app.tasks.extract import _extract_fields_for
    provider = mock.Mock(return_value=_reply('{"total": "5"}'))
    with _with_config(_cfg()), \
         mock.patch("app.llm_routing.litellm.completion", provider):
        fields, method, skipped = _extract_fields_for(
            "Invoice Number: ABC123.", _invoice_specs(), "invoice", "t1")
    provider.assert_called_once()
    assert method == "hybrid"
    assert skipped is None


# ---- NER LLM tier (opt-in, but automatic once on) -------------------------

@pytest.mark.asyncio
async def test_ner_llm_tier_sends_nothing_when_off():
    from app.tasks import ner_llm
    from app.tasks.ner_llm import DEFAULT_NER_CONFIG, NERConfig
    cfg = NERConfig.from_dict({**DEFAULT_NER_CONFIG, "llm_enabled": True,
                               "llm_model": "openai/gpt-4o"})
    provider = mock.Mock(return_value=_reply('{"entities": []}'))
    with _with_config(_cfg(automatic_llm_allowed=False)), \
         mock.patch("app.llm_routing.litellm.completion", provider):
        out = await ner_llm.extract_via_llm("Governing law: Delaware.", cfg, tenant_id="t1")
    assert out == []
    provider.assert_not_called()
