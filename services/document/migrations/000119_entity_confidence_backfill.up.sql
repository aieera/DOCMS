-- QA2 — clear the constant confidence from entities already written (see
-- 000115, which made the column nullable). A file of its own so the table is
-- not under the ALTER's lock meanwhile: readers carry on, and only a writer of
-- one of these rows waits for this commit.
--
-- Only source = 'spacy' is cleared: that wrapper is the only thing that ever
-- wrote those rows and it only ever wrote 0.9, so nothing measured is lost.
-- Regex, LLM and manual rows keep their scores. A relabelled entity has
-- source = 'manual' and is left alone.
--
-- Tenant by tenant under app.current_tenant, so it does not depend on the
-- migration role bypassing RLS: under FORCE RLS a role that does not, such as
-- the Aurora master user (deploy/regions/uae-central.yaml), would otherwise
-- update nothing and report success.
--
-- One statement per 5000 rows by ctid, which bounds statement size; row locks
-- are held until the file commits. Idempotent.
DO $$
DECLARE
    tenant uuid;
    n integer;
BEGIN
    FOR tenant IN SELECT id FROM organizations LOOP
        PERFORM set_config('app.current_tenant', tenant::text, true);
        LOOP
            UPDATE document_entities
               SET confidence = NULL
             WHERE ctid IN (
                     SELECT ctid
                       FROM document_entities
                      WHERE tenant_id = tenant
                        AND source = 'spacy'
                        AND confidence IS NOT NULL
                      LIMIT 5000);
            GET DIAGNOSTICS n = ROW_COUNT;
            EXIT WHEN n = 0;
        END LOOP;
    END LOOP;
END $$;
