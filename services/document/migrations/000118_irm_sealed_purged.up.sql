-- A purge has to reach a document's protected exports. It revokes the containers
-- and wipes their wrapped keys in its own transaction, then deletes the sealed
-- objects. sealed_purged_at records that the object is gone, so a container whose
-- document no longer exists and whose column is still NULL is a durable delete
-- queue: a delete that failed is retried by the sweep, the way a content_blobs
-- row at reference_count 0 is by the storage blob reaper. The sweep also picks up
-- the containers of documents purged before this column existed.
ALTER TABLE irm_containers ADD COLUMN IF NOT EXISTS sealed_purged_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_irm_containers_document
    ON irm_containers (tenant_id, document_id) WHERE sealed_purged_at IS NULL;
