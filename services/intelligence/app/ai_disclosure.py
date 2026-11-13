"""Where each AI feature sends document text, for any signed-in user.

QA wave 3 (hand-back decision 2): the UI names the provider before a user
starts Ask, document Q&A, Translate or Summarise, and the AI settings page
lists what every feature sends. This view resolves each feature's model the
way the gateway will (llm_routing.resolve_provider), so the line the user
reads is the route the call takes:

- default: the tenant's model (tenant_llm_config.model, else the deploy
  default). Ask, document Q&A, Summarise, classification and the
  extraction fallback use it.
- translation: translation_config.model_override when set, else the default.
- ner_llm: the NER tier's own model (ner_config.llm_model), which can name
  another provider than the tenant's.

Only provider, model, whether it leaves the server, and the switch states.
Never a key, a key status or a base URL.
"""
from __future__ import annotations

from typing import Any

from app.config import settings
from app.llm_routing import (
    _air_gapped_globally,
    automatic_llm_allowed,
    is_external,
    resolve_provider,
)


def _route(model: str) -> dict[str, Any]:
    provider = resolve_provider(model)
    return {"provider": provider, "model": model, "external": is_external(provider)}


async def ai_disclosure(tenant_id: str) -> dict[str, Any]:
    from app import tenant_llm_config_repo
    from app.tasks import ner_llm, translate

    config = await tenant_llm_config_repo.get_full_config(tenant_id)
    translation = await translate._load_config(tenant_id)
    ner = await ner_llm.load_ner_config(tenant_id)

    default_model = config.get("model") or settings.default_llm_model
    return {
        "air_gapped": bool(config.get("air_gapped")) or _air_gapped_globally(),
        "automatic_llm_allowed": automatic_llm_allowed(config),
        "default": _route(default_model),
        "translation": {
            "enabled": bool(translation.get("enabled", True)),
            **_route(translation.get("model_override") or default_model),
        },
        "ner_llm": {"enabled": bool(ner.enabled), **_route(ner.model or default_model)},
    }
