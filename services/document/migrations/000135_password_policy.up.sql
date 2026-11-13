-- Admin password management (spec 2026-11-08-admin-password-management).
--
--   tenant_password_policy       — per-tenant password rules an admin can
--                                  tighten; no row means the defaults
--                                  (min 12, all four classes required,
--                                  no forced change on admin-set).
--   users.password_must_change   — set when an admin creates a user with
--                                  a password and the "must choose a new
--                                  password" option is on (it starts as
--                                  the policy's require_change_on_admin_set);
--                                  cleared when the user sets their own
--                                  password (the forced change at first
--                                  sign-in, or a reset link).
--
-- The special-character set (!@#$%^&*) and the 72-byte maximum are not
-- configurable, so they have no column. Additive; no backfill needed.
--
-- Grants: none here. Like tenant_mfa_policy (000029), dms_app receives
-- DML through the default privileges scripts/db-bootstrap-roles.sql sets.

CREATE TABLE IF NOT EXISTS tenant_password_policy (
    tenant_id                   UUID         PRIMARY KEY REFERENCES organizations(id),
    min_length                  INT          NOT NULL DEFAULT 12 CHECK (min_length BETWEEN 8 AND 72),
    require_upper               BOOL         NOT NULL DEFAULT true,
    require_lower               BOOL         NOT NULL DEFAULT true,
    require_digit               BOOL         NOT NULL DEFAULT true,
    require_special             BOOL         NOT NULL DEFAULT true,
    require_change_on_admin_set BOOL         NOT NULL DEFAULT false,
    -- Operator who saved the policy last; surfaced in the audit log.
    updated_by                  UUID,
    updated_at                  TIMESTAMPTZ  NOT NULL DEFAULT now()
);

ALTER TABLE tenant_password_policy ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_password_policy FORCE  ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_password_policy_tenant_isolation        ON tenant_password_policy;
DROP POLICY IF EXISTS tenant_password_policy_tenant_isolation_insert ON tenant_password_policy;
CREATE POLICY tenant_password_policy_tenant_isolation ON tenant_password_policy
    USING (tenant_id = current_setting('app.current_tenant', true)::uuid);
CREATE POLICY tenant_password_policy_tenant_isolation_insert ON tenant_password_policy
    FOR INSERT WITH CHECK (tenant_id = current_setting('app.current_tenant', true)::uuid);

ALTER TABLE users ADD COLUMN IF NOT EXISTS password_must_change BOOL NOT NULL DEFAULT false;
