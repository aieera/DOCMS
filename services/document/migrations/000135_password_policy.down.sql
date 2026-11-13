-- Undo 000135. Roll the auth image back BEFORE this: it reads both.
ALTER TABLE users DROP COLUMN IF EXISTS password_must_change;
DROP TABLE IF EXISTS tenant_password_policy;
