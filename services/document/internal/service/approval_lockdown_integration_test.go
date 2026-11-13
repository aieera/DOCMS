//go:build integration
// +build integration

// Hand-back decision 4, the document side.
//
// While an approval workflow run is deciding a document, the lifecycle API
// refuses a direct way out of review (approve, reject) with 409
// WORKFLOW_ACTIVE: the run's approvers decide through their approval task.
// The run applies its own decision without this API (the workflow service's
// SetDocumentLifecycleForRun writes the row itself), so nothing a client
// sends can stand in for it.
//
// New content arriving while a run is deciding cancels the run in the
// version's own transaction: the run's row and its open tasks close, a
// document In review goes back to Draft saying why, the workflow service is
// told to end the Temporal run (dms.document.approval_cancelled.v1), and the
// run's initiator gets an in-app notification. A signed copy of the head and
// identical bytes are not new content.
package service_test

import (
	"context"
	"encoding/json"
	"errors"
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"

	vdmserr "github.com/aieera/sedoc/pkg/errors"
	"github.com/aieera/sedoc/services/document/internal/model"
	"github.com/aieera/sedoc/services/document/internal/service"
)

type approvalRun struct {
	id        uuid.UUID
	initiator uuid.UUID
	approver  uuid.UUID
}

// startRun writes an approval run of the document in status, waiting on an
// approver with a pending task, as StartInstance and CreateTask leave it.
func (f *approvedDoc) startRun(t *testing.T, status string) approvalRun {
	t.Helper()
	ctx := context.Background()
	approver := uuid.Must(uuid.NewV7())
	_, err := f.pool.Exec(ctx, `
		INSERT INTO users (tenant_id, id, email, display_name, role)
		VALUES ($1, $2, $3, 'Approver', 'member')`, f.tenant, approver, "approver-"+approver.String()+"@test.local")
	require.NoError(t, err)
	def, inst := uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7())
	_, err = f.pool.Exec(ctx, `
		INSERT INTO workflow_definitions (tenant_id, id, name, definition, created_by)
		VALUES ($1, $2, $3, '{"steps":[]}', $4)`, f.tenant, def, "tpl-"+def.String(), f.user)
	require.NoError(t, err)
	_, err = f.pool.Exec(ctx, `
		INSERT INTO workflow_instances (tenant_id, id, definition_id, document_id, status, current_step_id,
		                                started_by, temporal_workflow_id)
		VALUES ($1, $2, $3, $4, $5, '0', $6, 'run-1')`, f.tenant, inst, def, f.id, status, f.user)
	require.NoError(t, err)
	_, err = f.pool.Exec(ctx, `
		INSERT INTO workflow_tasks (tenant_id, instance_id, document_id, step_name, assignee_id, status)
		VALUES ($1, $2, $3, 'Legal', $4, 'pending')`, f.tenant, inst, f.id, approver)
	require.NoError(t, err)
	return approvalRun{id: inst, initiator: f.user, approver: approver}
}

type runRow struct {
	status, outcome, reason, errMsg string
	openTasks                       int
}

func (f *approvedDoc) run(t *testing.T, r approvalRun) runRow {
	t.Helper()
	var row runRow
	require.NoError(t, f.pool.QueryRow(context.Background(), `
		SELECT status, COALESCE(result->>'outcome', ''), COALESCE(result->>'reason', ''), COALESCE(error_message, ''),
		       (SELECT count(*) FROM workflow_tasks t
		         WHERE t.tenant_id = i.tenant_id AND t.instance_id = i.id AND t.status IN ('pending', 'in_progress'))
		  FROM workflow_instances i WHERE tenant_id = $1 AND id = $2`, f.tenant, r.id).
		Scan(&row.status, &row.outcome, &row.reason, &row.errMsg, &row.openTasks))
	return row
}

// events is every outbox payload of eventType this test's tenant produced.
func (f *approvedDoc) events(t *testing.T, eventType string) []map[string]any {
	t.Helper()
	rows, err := f.pool.Query(context.Background(), `
		SELECT payload FROM outbox WHERE tenant_id = $1 AND event_type = $2 ORDER BY created_at`, f.tenant, eventType)
	require.NoError(t, err)
	defer rows.Close()
	var out []map[string]any
	for rows.Next() {
		var raw []byte
		require.NoError(t, rows.Scan(&raw))
		var m map[string]any
		require.NoError(t, json.Unmarshal(raw, &m))
		out = append(out, m)
	}
	require.NoError(t, rows.Err())
	return out
}

func (f *approvedDoc) transition(action model.LifecycleAction, reason string) error {
	_, err := f.svc.UpdateLifecycle(f.callCtx, &service.UpdateLifecycleInput{
		DocumentID: f.id, Action: action, Reason: reason, HoldName: "Matter 42",
	})
	return err
}

// ---- the lifecycle API while a run decides ---------------------------------

func TestApprovalLockdown_NoDirectDecisionWhileARunDecides(t *testing.T) {
	for _, status := range []string{"running", "pending"} {
		for _, action := range []model.LifecycleAction{model.ActionApprove, model.ActionReject} {
			t.Run(status+"/"+string(action), func(t *testing.T) {
				f := newApprovedDoc(t, "in_review")
				r := f.startRun(t, status)

				err := f.transition(action, "looks fine to me")

				require.Truef(t, errors.Is(err, vdmserr.ErrWorkflowActive), "err = %v", err)
				require.Equal(t, "in_review", f.state(t))
				require.Empty(t, f.stateChanges(t))
				require.Equal(t, status, f.run(t, r).status, "the run is untouched")
			})
		}
	}
}

// A legal hold is not a decision on the content: it freezes the document, and
// the run's own write then refuses while it is held.
func TestApprovalLockdown_AHoldIsStillPlacedWhileARunDecides(t *testing.T) {
	f := newApprovedDoc(t, "in_review")
	f.startRun(t, "running")

	require.NoError(t, f.transition(model.ActionApplyHold, "litigation"))

	require.Equal(t, "legal_hold", f.state(t))
}

// The viewer's Withdraw (reject with nothing running) keeps working, and so
// does a decision once the run has ended.
func TestApprovalLockdown_WithNothingRunningTheLifecycleAPIDecides(t *testing.T) {
	for _, ended := range []string{"", "completed", "failed", "cancelled"} {
		t.Run("withdraw after "+ended, func(t *testing.T) {
			f := newApprovedDoc(t, "in_review")
			if ended != "" {
				f.startRun(t, ended)
			}
			require.NoError(t, f.transition(model.ActionReject, "Withdrawn by the submitter"))
			require.Equal(t, "draft", f.state(t))
		})
	}
	t.Run("approve with no run", func(t *testing.T) {
		f := newApprovedDoc(t, "in_review")
		require.NoError(t, f.transition(model.ActionApprove, ""))
		require.Equal(t, "active", f.state(t))
	})
}

// ---- new content while a run decides ---------------------------------------

func requireReviewCancelled(t *testing.T, f *approvedDoc, r approvalRun, versionNumber string, fromState string) {
	t.Helper()
	require.Equal(t, "draft", f.state(t), "content nobody reviewed goes back to draft")

	row := f.run(t, r)
	require.Equal(t, "cancelled", row.status)
	require.Equal(t, "cancelled", row.outcome)
	require.Equal(t, "new_version", row.reason)
	require.Contains(t, row.errMsg, "Version "+versionNumber)
	require.Zero(t, row.openTasks, "the approver's task leaves My tasks")

	changes := f.stateChanges(t)
	if fromState == "in_review" {
		require.Len(t, changes, 1)
		require.Equal(t, "in_review", changes[0]["from_state"])
		require.Equal(t, "draft", changes[0]["to_state"])
		require.Equal(t, "revise", changes[0]["action"])
		require.Contains(t, changes[0]["reason"], "v"+versionNumber)
		require.Contains(t, changes[0]["reason"], "cancelled")
	} else {
		require.Empty(t, changes, "a draft stays a draft")
	}

	cancels := f.events(t, "dms.document.approval_cancelled.v1")
	require.Len(t, cancels, 1, "the workflow service is told to end the run")
	require.Equal(t, r.id.String(), cancels[0]["instance_id"])
	require.Equal(t, f.id.String(), cancels[0]["document_id"])
	require.Equal(t, "new_version", cancels[0]["reason"])

	notes := f.events(t, "dms.notify.workflow_cancelled.v1")
	require.Len(t, notes, 1)
	require.Equal(t, []any{r.initiator.String()}, notes[0]["user_ids"], "the initiator hears of it in-app")
	require.Equal(t, "workflow.cancelled", notes[0]["type"])
	require.Equal(t, "document", notes[0]["resource_type"])
	require.Equal(t, f.id.String(), notes[0]["resource_id"])
	require.Contains(t, notes[0]["body"], "v"+versionNumber)
}

func TestApprovalLockdown_NewVersionDuringReviewCancelsTheRun(t *testing.T) {
	t.Run("upload", func(t *testing.T) {
		f := newApprovedDoc(t, "in_review")
		r := f.startRun(t, "running")
		_, err := f.svc.CreateVersion(f.callCtx, &service.CreateVersionInput{DocumentID: f.id, ContentBlobID: f.newBlob})
		require.NoError(t, err)
		requireReviewCancelled(t, f, r, "2", "in_review")
	})
	t.Run("erp push", func(t *testing.T) {
		f := newApprovedDoc(t, "in_review")
		r := f.startRun(t, "running")
		require.True(t, f.push(t, newerSHA).VersionCreated)
		requireReviewCancelled(t, f, r, "2", "in_review")
	})
	t.Run("restore", func(t *testing.T) {
		f := newApprovedDoc(t, "draft")
		_, err := f.svc.CreateVersion(f.callCtx, &service.CreateVersionInput{DocumentID: f.id, ContentBlobID: f.newBlob})
		require.NoError(t, err)
		_, err = f.pool.Exec(context.Background(),
			`UPDATE documents SET lifecycle_state = 'in_review' WHERE tenant_id = $1 AND id = $2`, f.tenant, f.id)
		require.NoError(t, err)
		r := f.startRun(t, "running")

		_, err = f.svc.RestoreVersion(f.callCtx, f.id, f.first, "")
		require.NoError(t, err)
		requireReviewCancelled(t, f, r, "3", "in_review")
	})
}

// A run started on a draft (the Workflow tab's Start) is reviewing it all the
// same: new content cancels it, and the draft stays a draft.
func TestApprovalLockdown_NewVersionOnADraftUnderReviewCancelsTheRun(t *testing.T) {
	f := newApprovedDoc(t, "draft")
	r := f.startRun(t, "running")

	_, err := f.svc.CreateVersion(f.callCtx, &service.CreateVersionInput{DocumentID: f.id, ContentBlobID: f.newBlob})

	require.NoError(t, err)
	requireReviewCancelled(t, f, r, "2", "draft")
}

func requireRunUntouched(t *testing.T, f *approvedDoc, r approvalRun, state string) {
	t.Helper()
	require.Equal(t, state, f.state(t))
	row := f.run(t, r)
	require.Equal(t, "running", row.status)
	require.Equal(t, 1, row.openTasks)
	require.Empty(t, f.events(t, "dms.document.approval_cancelled.v1"))
	require.Empty(t, f.events(t, "dms.notify.workflow_cancelled.v1"))
}

func TestApprovalLockdown_NotNewContentLeavesTheRunAlone(t *testing.T) {
	t.Run("identical bytes", func(t *testing.T) {
		f := newApprovedDoc(t, "in_review")
		r := f.startRun(t, "running")
		_, err := f.svc.CreateVersion(f.callCtx, &service.CreateVersionInput{DocumentID: f.id, ContentBlobID: f.sameBlobOfTheHead(t)})
		require.NoError(t, err)
		requireRunUntouched(t, f, r, "in_review")
	})
	t.Run("erp push of the same bytes", func(t *testing.T) {
		f := newApprovedDoc(t, "in_review")
		r := f.startRun(t, "running")
		require.False(t, f.push(t, approvedSHA).VersionCreated)
		requireRunUntouched(t, f, r, "in_review")
	})
	t.Run("signed copy of the head", func(t *testing.T) {
		f := newApprovedDoc(t, "in_review")
		r := f.startRun(t, "running")
		f.seal(t, f.first, f.newBlob)
		requireRunUntouched(t, f, r, "in_review")
	})
}

// The version's gates run first: a refused upload leaves the review alone.
func TestApprovalLockdown_ARefusedUploadLeavesTheRunAlone(t *testing.T) {
	f := newApprovedDoc(t, "in_review")
	r := f.startRun(t, "running")
	_, err := f.pool.Exec(context.Background(),
		`UPDATE documents SET worm_retain_until = now() + interval '1 day' WHERE tenant_id = $1 AND id = $2`, f.tenant, f.id)
	require.NoError(t, err)

	_, err = f.svc.CreateVersion(f.callCtx, &service.CreateVersionInput{DocumentID: f.id, ContentBlobID: f.newBlob})

	require.Error(t, err)
	requireRunUntouched(t, f, r, "in_review")
}

// In review with nothing running is the Start-or-Withdraw state: a new version
// changes nothing there, and the next run reviews the newest content.
func TestApprovalLockdown_NewVersionInReviewWithNothingRunning(t *testing.T) {
	f := newApprovedDoc(t, "in_review")
	ended := f.startRun(t, "cancelled")

	_, err := f.svc.CreateVersion(f.callCtx, &service.CreateVersionInput{DocumentID: f.id, ContentBlobID: f.newBlob})

	require.NoError(t, err)
	require.Equal(t, "in_review", f.state(t))
	require.Equal(t, "cancelled", f.run(t, ended).status)
	require.Empty(t, f.events(t, "dms.document.approval_cancelled.v1"))
}
