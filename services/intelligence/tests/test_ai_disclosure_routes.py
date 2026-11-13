"""QA wave 3 (hand-back decision 2) — the AI data disclosure and its admin
switches.

- GET /api/v1/intelligence/ai-disclosure: any signed-in user. Where each AI
  feature sends text: provider, model, whether it leaves the server, and
  the switch states. Never a key, a key status or a base URL.
- PUT /api/v1/admin/tenant/llm-config takes automatic_llm_allowed (admin).
- GET/PUT /api/v1/admin/tenant/translation-config: translation_config.enabled
  had no API at all (admin).
- POST /api/v1/intelligence/translate refuses at the request when
  translation is off, instead of queueing a job that fails later.
"""
from __future__ import annotations

from unittest import mock

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.identity import Identity, require_identity

FULL_CONFIG = {
    "provider": "openai", "model": "openai/gpt-4o", "fallback_model": "",
    "key_set": True, "key_set_at": "2026-11-01T00:00:00+00:00",
    "base_url": "https://secret-proxy.example/v1",
    "rate_limit_rpm": 60, "daily_budget_usd": 0.0, "air_gapped": False,
    "automatic_llm_allowed": True, "updated_at": None,
}
TRANSLATION_ON = {"enabled": True, "available_languages": ["en", "ar"],
                  "default_target": "en", "max_chars_per_doc": 100_000,
                  "model_override": None}


def _client(role: str) -> TestClient:
    from app.api.routes import admin_router, router
    app = FastAPI()
    app.include_router(router)
    app.include_router(admin_router)
    app.dependency_overrides[require_identity] = lambda: Identity(
        tenant_id="t1", user_id="u1", role=role)
    return TestClient(app)


def _ner(enabled=False, model="claude-haiku-4-5"):
    from app.tasks.ner_llm import DEFAULT_NER_CONFIG, NERConfig
    return NERConfig.from_dict({**DEFAULT_NER_CONFIG, "llm_enabled": enabled,
                                "llm_model": model})


def _sources(config=None, translation=None, ner=None):
    async def full(_t):
        return dict(config or FULL_CONFIG)

    async def tr(_t):
        return dict(translation or TRANSLATION_ON)

    async def nr(_t):
        return ner or _ner()

    return (mock.patch("app.tenant_llm_config_repo.get_full_config", new=full),
            mock.patch("app.tasks.translate._load_config", new=tr),
            mock.patch("app.tasks.ner_llm.load_ner_config", new=nr))


def _get_disclosure(role="member", **kw):
    a, b, c = _sources(**kw)
    with a, b, c:
        return _client(role).get("/api/v1/intelligence/ai-disclosure")


# ---- disclosure -----------------------------------------------------------

def test_any_user_reads_where_text_goes():
    r = _get_disclosure()
    assert r.status_code == 200
    assert r.json() == {
        "air_gapped": False,
        "automatic_llm_allowed": True,
        "default": {"provider": "openai", "model": "openai/gpt-4o", "external": True},
        "translation": {"enabled": True, "provider": "openai",
                        "model": "openai/gpt-4o", "external": True},
        "ner_llm": {"enabled": False, "provider": "anthropic",
                    "model": "claude-haiku-4-5", "external": True},
    }


def test_disclosure_never_carries_keys_or_urls():
    r = _get_disclosure()
    assert r.status_code == 200
    assert "secret-proxy" not in r.text
    assert "key" not in r.text.replace("automatic", "")   # no key_set, api_key, key_set_at
    assert "base_url" not in r.text


def test_disclosure_names_a_per_feature_model():
    """A translation model override or the NER tier's own model route
    elsewhere than the tenant default: the disclosure names them."""
    r = _get_disclosure(
        translation={**TRANSLATION_ON, "model_override": "anthropic/claude-sonnet-4-6"},
        ner=_ner(enabled=True, model="vllm/llama-3.1"))
    body = r.json()
    assert body["translation"] == {"enabled": True, "provider": "anthropic",
                                   "model": "anthropic/claude-sonnet-4-6", "external": True}
    assert body["ner_llm"] == {"enabled": True, "provider": "vllm_local",
                               "model": "vllm/llama-3.1", "external": False}


def test_disclosure_reports_air_gapped_and_the_switch():
    r = _get_disclosure(config={**FULL_CONFIG, "air_gapped": True,
                                "automatic_llm_allowed": False})
    body = r.json()
    assert body["air_gapped"] is True
    assert body["automatic_llm_allowed"] is False


def test_disclosure_reports_deploy_wide_air_gap(monkeypatch):
    monkeypatch.setenv("SEDOC_AIR_GAPPED", "true")
    assert _get_disclosure().json()["air_gapped"] is True


def test_disclosure_falls_back_to_the_deploy_default_model():
    from app.config import settings
    r = _get_disclosure(config={**FULL_CONFIG, "provider": "anthropic", "model": ""})
    assert r.json()["default"]["model"] == settings.default_llm_model


# ---- the automatic switch on the admin PUT --------------------------------

def test_member_cannot_change_the_automatic_switch():
    with mock.patch("app.tenant_llm_config_repo.upsert_config") as upsert:
        r = _client("member").put("/api/v1/admin/tenant/llm-config",
                                  json={"automatic_llm_allowed": False})
    assert r.status_code == 403
    upsert.assert_not_called()


def test_admin_turns_the_automatic_switch_off():
    seen = {}

    async def upsert(**kw):
        seen.update(kw)
        return {**FULL_CONFIG, "automatic_llm_allowed": False}

    with mock.patch("app.tenant_llm_config_repo.upsert_config", new=upsert):
        r = _client("admin").put("/api/v1/admin/tenant/llm-config",
                                 json={"automatic_llm_allowed": False})
    assert r.status_code == 200
    assert seen["automatic_llm_allowed"] is False
    assert r.json()["automatic_llm_allowed"] is False


# ---- translation_config.enabled -------------------------------------------

@pytest.mark.parametrize("method", ["get", "put"])
def test_member_cannot_use_translation_config(method):
    with mock.patch("app.tasks.translate.set_enabled") as setter:
        r = getattr(_client("member"), method)(
            "/api/v1/admin/tenant/translation-config",
            **({"json": {"enabled": False}} if method == "put" else {}))
    assert r.status_code == 403
    setter.assert_not_called()


def test_admin_reads_translation_config():
    _, tr, _ = _sources()
    with tr:
        r = _client("owner").get("/api/v1/admin/tenant/translation-config")
    assert r.status_code == 200
    assert r.json() == {"enabled": True}


def test_admin_turns_translation_off():
    seen = {}

    async def set_enabled(tenant_id, enabled):
        seen.update(tenant_id=tenant_id, enabled=enabled)
        return {**TRANSLATION_ON, "enabled": enabled}

    with mock.patch("app.tasks.translate.set_enabled", new=set_enabled):
        r = _client("admin").put("/api/v1/admin/tenant/translation-config",
                                 json={"enabled": False})
    assert r.status_code == 200
    assert r.json() == {"enabled": False}
    assert seen == {"tenant_id": "t1", "enabled": False}


def test_translation_config_put_needs_a_boolean():
    with mock.patch("app.tasks.translate.set_enabled") as setter:
        r = _client("admin").put("/api/v1/admin/tenant/translation-config", json={})
    assert r.status_code == 422
    setter.assert_not_called()


# ---- the translate request when translation is off ------------------------

def test_translate_request_refused_when_translation_is_off():
    async def readable(**_kw):
        return True

    async def off(_t):
        return {**TRANSLATION_ON, "enabled": False}

    no_db = mock.Mock(side_effect=AssertionError("no translation row may be written"))
    with mock.patch("app.rag_persist.document_readable", new=readable), \
         mock.patch("app.tasks.translate._load_config", new=off), \
         mock.patch("app.db.pool.get_pool", new=no_db), \
         mock.patch("app.api.routes.translate_task") as task:
        r = _client("member").post("/api/v1/intelligence/translate", json={
            "document_id": "d1", "version_id": "v1", "target_language": "ar"})
    assert r.status_code == 403
    assert "turned off" in r.json()["detail"]
    task.apply_async.assert_not_called()
