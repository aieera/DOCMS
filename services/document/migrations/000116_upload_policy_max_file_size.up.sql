-- Optional per-tenant ceiling on the size of one uploaded file, beside the
-- format allowlist of migration 000060. NULL = no tenant limit: only the plan's
-- ceiling applies, so tenants who have not opted in are unaffected.
--
-- The storage service reads this column on every upload and fails closed when
-- it cannot, so this migration must run before that service is deployed.

ALTER TABLE tenant_upload_policies
    ADD COLUMN IF NOT EXISTS max_file_size_bytes BIGINT
        CHECK (max_file_size_bytes IS NULL OR max_file_size_bytes > 0);
