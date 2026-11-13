-- QA wave 3 (hand-back decision 2) — "Automatic AI may send document text to
-- the provider", per tenant.
--
-- When FALSE, the intelligence tasks no user started (classification's LLM
-- tier, the field-extraction fallback, the opt-in NER LLM tier) make no call
-- to an external provider: they keep their local result. Ask, document Q&A,
-- Translate and Summarise are not affected (air_gapped still blocks them).
-- Default TRUE, so nothing changes until an admin turns it off in
-- Admin -> AI & Models.
--
-- MUST run before the new intelligence image rolls out: it reads the column
-- on every LLM call (tenant_llm_config_repo), and a missing column would fail
-- them all. ADD COLUMN with a constant default is metadata only (no rewrite).
ALTER TABLE tenant_llm_config
    ADD COLUMN IF NOT EXISTS automatic_llm_allowed BOOLEAN NOT NULL DEFAULT TRUE;
