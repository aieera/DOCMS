DROP INDEX IF EXISTS idx_irm_containers_document;
ALTER TABLE irm_containers DROP COLUMN IF EXISTS sealed_purged_at;
