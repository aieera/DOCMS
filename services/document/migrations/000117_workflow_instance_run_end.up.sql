-- Close the workflow runs that ended before the workflow service recorded it.
--
-- Nothing wrote workflow_instances when a run ended (only a cancel did), so
-- every approved, rejected or recalled run still says 'running', and its
-- document shows it as In progress for good. The FinishInstance activity
-- closes runs from now on; this closes the ones already over, as far as the
-- data proves it:
--
--   - last task rejected: the run ended rejected
--   - last task skipped: only a recall (or a cancel, which wrote the row
--     itself) skips a task
--   - last task completed AND the document active: the final approval landed
--
-- Anything else stays 'running': a pending task, a run with no task yet, or a
-- completed task on a document that is not active, which can be a run between
-- two steps. The data cannot tell a live one of those from one already over.
-- A live run ends through the activity. One already over (an SLA that expired
-- with nobody to escalate to, no task created, or approved and then superseded,
-- retained, archived or held) will never run the activity: the workflow
-- service's RunReconciler closes it, if Temporal still holds the run.
-- completed_at is the last task's.
--
-- Data only, idempotent. Like every data backfill in this chain, it assumes
-- the migration role bypasses RLS (superuser / table owner with BYPASSRLS).
UPDATE workflow_instances i
   SET status = CASE l.status WHEN 'skipped' THEN 'cancelled' ELSE 'completed' END,
       completed_at = COALESCE(l.completed_at, now()),
       result = jsonb_build_object('outcome', CASE l.status
                                                  WHEN 'completed' THEN 'approved'
                                                  WHEN 'rejected'  THEN 'rejected'
                                                  ELSE 'recalled'
                                              END)
  FROM (
        SELECT DISTINCT ON (t.tenant_id, t.instance_id)
               t.tenant_id, t.instance_id, t.status, t.completed_at
          FROM workflow_tasks t
      ORDER BY t.tenant_id, t.instance_id, t.created_at DESC
       ) l
 WHERE l.tenant_id = i.tenant_id
   AND l.instance_id = i.id
   AND i.status = 'running'
   AND (l.status IN ('rejected', 'skipped')
        OR (l.status = 'completed' AND EXISTS (
                SELECT 1 FROM documents d
                 WHERE d.tenant_id = i.tenant_id
                   AND d.id = i.document_id
                   AND d.lifecycle_state = 'active')));
