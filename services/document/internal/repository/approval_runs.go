package repository

import (
	"context"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// The workflow service's approval runs, as the document service reads and
// closes them (hand-back decision 4). workflow_instances and workflow_tasks
// are in this service's migration chain; the workflow service owns the runs
// and their Temporal executions.

// HasOpenApprovalRun reports whether an approval workflow run is deciding the
// document: a run of it still pending or running. Call it with the document's
// row locked.
func HasOpenApprovalRun(ctx context.Context, tx pgx.Tx, tenantID, docID uuid.UUID) (bool, error) {
	var open bool
	err := tx.QueryRow(ctx, `
		SELECT EXISTS (
		    SELECT 1 FROM workflow_instances
		     WHERE tenant_id = $1 AND document_id = $2 AND status IN ('pending', 'running'))`,
		tenantID, docID).Scan(&open)
	return open, mapPgError(err)
}

// CancelledApprovalRun is a run CancelOpenApprovalRunsTx closed.
type CancelledApprovalRun struct {
	ID        uuid.UUID
	StartedBy *uuid.UUID
}

// CancelOpenApprovalRunsTx closes every open approval run of the document
// because new content arrived during its review, in the version's own
// transaction (the caller holds the document's row lock): status cancelled,
// result {outcome: cancelled, reason: new_version, version_id}, why as the
// error_message, and the runs' open tasks skipped so they leave My tasks.
// The workflow service then ends the Temporal runs; a run's approval that was
// already on its way is refused because its row is closed
// (SetDocumentLifecycleForRun).
func CancelOpenApprovalRunsTx(ctx context.Context, tx pgx.Tx, tenantID, docID, versionID uuid.UUID, why string) ([]CancelledApprovalRun, error) {
	rows, err := tx.Query(ctx, `
		UPDATE workflow_instances
		   SET status = 'cancelled', completed_at = now(),
		       result = jsonb_build_object('outcome', 'cancelled', 'reason', 'new_version', 'version_id', $3::text),
		       error_message = $4
		 WHERE tenant_id = $1 AND document_id = $2 AND status IN ('pending', 'running')
		RETURNING id, started_by`, tenantID, docID, versionID.String(), why)
	if err != nil {
		return nil, mapPgError(err)
	}
	var out []CancelledApprovalRun
	ids := []uuid.UUID{}
	for rows.Next() {
		var r CancelledApprovalRun
		if err := rows.Scan(&r.ID, &r.StartedBy); err != nil {
			rows.Close()
			return nil, mapPgError(err)
		}
		out = append(out, r)
		ids = append(ids, r.ID)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, mapPgError(err)
	}
	if len(out) == 0 {
		return nil, nil
	}
	if _, err := tx.Exec(ctx, `
		UPDATE workflow_tasks
		   SET status = 'skipped', outcome = 'skipped', notes = $3, completed_at = now()
		 WHERE tenant_id = $1 AND instance_id = ANY($2) AND status IN ('pending', 'in_progress')`,
		tenantID, ids, why); err != nil {
		return nil, mapPgError(err)
	}
	return out, nil
}
