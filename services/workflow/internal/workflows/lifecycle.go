package workflows

import (
	"errors"
	"fmt"
	"time"

	"go.temporal.io/sdk/temporal"
	"go.temporal.io/sdk/workflow"

	"github.com/aieera/sedoc/services/workflow/internal/activities"
)

// SubjectWorkflowLifecycleHeld records that a workflow's decision could
// not be applied to its document because the document is under legal
// hold. The workflow-domain counterpart of the retention cron's
// dms.retention.held.v1: in the WORKFLOW_EVENTS stream (dms.workflow.>)
// and therefore in the audit hash chain, which subscribes to
// dms.workflow.>.
const SubjectWorkflowLifecycleHeld = "dms.workflow.lifecycle_held.v1"

// lifecycleHeldChangeID versions the lifecycle_held command (review M-2).
// See applyDocumentLifecycle.
const lifecycleHeldChangeID = "def02-lifecycle-held"

// SubjectWorkflowLifecycleFailed records that a workflow's decision never
// reached its document: the write ran out of retries. Same stream and audit
// chain as SubjectWorkflowLifecycleHeld.
const SubjectWorkflowLifecycleFailed = "dms.workflow.lifecycle_failed.v1"

// lifecycleFailedChangeID versions the lifecycle_failed command.
const lifecycleFailedChangeID = "lifecycle-failed"

// runGuardChangeID versions applying the outcome through
// SetDocumentLifecycleForRun, which a pre-change history never scheduled.
const runGuardChangeID = "run-outcome-guard"

// errRunClosed is applyDocumentLifecycle's answer when the run's own row was
// closed before its approval could apply (activities.ErrTypeRunClosed): new
// content arrived during review, or the run was cancelled. The document is
// left as it is and the run ends cancelled.
var errRunClosed = errors.New("the run was closed before its approval applied")

// lifecycleWriteAttempts is about a day at the 5-minute cap. The write is what
// takes a document out of In review, so an outage has to be waited out: only a
// refusal the document service would give is final, and those are not retried.
const lifecycleWriteAttempts = 300

// applyDocumentLifecycle runs SetDocumentLifecycleForRun (SetDocumentLifecycle
// on a history recorded before runGuardChangeID) for a decided approval/review
// and handles its refusals so the workflow still completes with the reviewers'
// decision:
//
//   - RunClosed (non-retryable, only for an approval): the run's row was
//     closed first, so nothing is applied and errRunClosed is returned;
//   - LegalHold (non-retryable): the document is left unchanged and the
//     hold is recorded with a lifecycle_held event naming the document and
//     the state it was not moved to — as the retention cron records a held
//     document;
//   - InvalidLifecycleTransition / DocumentNotFound (non-retryable): the
//     document is left unchanged and the workflow logs it;
//   - anything else, once a day of retries is used up: recorded with a
//     lifecycle_failed event and returned, so the run ends failed rather
//     than as a success with the document stuck in its old state.
//
// The returned error is only ever errRunClosed or that last case.
//
// The lifecycle_held PublishEvent is a command the pre-DEF-02 code never
// issued (it discarded the activity's error), so it is gated with
// workflow.GetVersion(lifecycleHeldChangeID) (review M-2): a history
// recorded before this change has no version marker and replays with
// DefaultVersion on the old path — no extra command — instead of failing
// as nondeterministic (reject: the old history completes the workflow
// there) or matching the held event against the old "completed"
// PublishEvent (approve). GetVersion cannot make an OLD worker replay a
// NEW history; a rolling deploy still has to drain old workflow workers.
// lifecycle_failed is gated the same way, on lifecycleFailedChangeID. The
// retry policy is no command, so it needs no gate.
func applyDocumentLifecycle(ctx workflow.Context, tenantID, instanceID, documentID, target string) error {
	writeCtx := workflow.WithActivityOptions(ctx, workflow.ActivityOptions{
		StartToCloseTimeout: 30 * time.Second,
		RetryPolicy: &temporal.RetryPolicy{
			InitialInterval: time.Second, BackoffCoefficient: 2,
			MaximumInterval: 5 * time.Minute, MaximumAttempts: lifecycleWriteAttempts,
		},
	})
	var err error
	if workflow.GetVersion(ctx, runGuardChangeID, workflow.DefaultVersion, 1) == workflow.DefaultVersion {
		err = workflow.ExecuteActivity(writeCtx, "SetDocumentLifecycle", tenantID, documentID, target).Get(ctx, nil)
	} else {
		err = workflow.ExecuteActivity(writeCtx, "SetDocumentLifecycleForRun", tenantID, instanceID, documentID, target).Get(ctx, nil)
	}
	if err == nil {
		return nil
	}
	logger := workflow.GetLogger(ctx)
	var appErr *temporal.ApplicationError
	if errors.As(err, &appErr) {
		switch appErr.Type() {
		case activities.ErrTypeLegalHold:
			logger.Warn("document under legal hold; lifecycle unchanged",
				"document", documentID, "target_state", target)
			if workflow.GetVersion(ctx, lifecycleHeldChangeID, workflow.DefaultVersion, 1) == workflow.DefaultVersion {
				return nil // pre-change history: no held event
			}
			_ = workflow.ExecuteActivity(ctx, "PublishEvent", tenantID, SubjectWorkflowLifecycleHeld, map[string]string{
				"instance_id":  instanceID,
				"document_id":  documentID,
				"target_state": target,
				"reason":       "workflow outcome not applied: document is under an active legal hold",
			}).Get(ctx, nil)
			return nil
		case activities.ErrTypeRunClosed:
			logger.Info("run closed before its approval applied; document left as it is",
				"instance", instanceID, "document", documentID)
			return errRunClosed
		case activities.ErrTypeInvalidLifecycleTransition, activities.ErrTypeDocumentNotFound:
			logger.Warn("workflow outcome not applied to document",
				"document", documentID, "target_state", target, "reason", appErr.Error())
			return nil
		}
	}
	logger.Error("set document lifecycle failed", "document", documentID, "target_state", target, "error", err)
	if workflow.GetVersion(ctx, lifecycleFailedChangeID, workflow.DefaultVersion, 1) == workflow.DefaultVersion {
		return nil // pre-change history: it ended here with a log line
	}
	_ = workflow.ExecuteActivity(ctx, "PublishEvent", tenantID, SubjectWorkflowLifecycleFailed, map[string]string{
		"instance_id":  instanceID,
		"document_id":  documentID,
		"target_state": target,
		"reason":       "workflow outcome not applied: the document could not be updated",
	}).Get(ctx, nil)
	return fmt.Errorf("document %s was not moved to %s: %w", documentID, target, err)
}
