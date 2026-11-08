-- Undo 000115: put the constant back and restore NOT NULL. Roll the
-- intelligence and document binaries back first, or the next NER task's NULL
-- is refused. Same batching as the up migration.
DO $$
DECLARE
    n integer;
BEGIN
    LOOP
        UPDATE document_entities
           SET confidence = 0.9
         WHERE ctid IN (
                 SELECT ctid
                   FROM document_entities
                  WHERE confidence IS NULL
                  LIMIT 5000);
        GET DIAGNOSTICS n = ROW_COUNT;
        EXIT WHEN n = 0;
    END LOOP;
END $$;

ALTER TABLE document_entities ALTER COLUMN confidence SET NOT NULL;
