-- Roll the intelligence image back BEFORE this: it reads the column.
ALTER TABLE tenant_llm_config DROP COLUMN IF EXISTS automatic_llm_allowed;
