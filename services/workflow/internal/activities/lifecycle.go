// Package activities — SetDocumentLifecycle, the approval/review
// workflows' document state change (DEF-02).
//
// It used to be a bare `UPDATE documents SET lifecycle_state = $1`: no
// legal-hold check (a held document could be flipped to active or draft —
// the §lifecycle invariant is that legal_hold freezes every transition),
// no state-machine check (any state could be overwritten), and no event
// (search, audit and webhooks never heard about the change). It now
// follows the document service's own UpdateLifecycle
// (services/document/internal/service/documents.go) inside one tenant
// transaction: row lock, hold check, state-machine check, compare-and-set
// UPDATE, dms.document.state_changed.v1 into the outbox.
package activities

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"go.temporal.io/sdk/temporal"

	"github.com/aieera/sedoc/pkg/database"
)

// Application error types SetDocumentLifecycle returns. All three are
// NON-retryable — a retry cannot lift a hold, legalize a transition or
// create the document — so Temporal fails the activity at once and the
// calling workflow branches on the type (workflows/lifecycle.go).
const (
	ErrTypeLegalHold                  = "LegalHold"
	ErrTypeInvalidLifecycleTransition = "InvalidLifecycleTransition"
	ErrTypeDocumentNotFound           = "DocumentNotFound"
	// ErrTypeRunClosed: SetDocumentLifecycleForRun was asked to approve for a
	// run whose own row is already closed.
	ErrTypeRunClosed = "RunClosed"
)

// SubjectDocumentStateChanged is the event the document service emits for
// every lifecycle change (UpdateLifecycle, documents.go). A workflow-driven
// change emits the same event with the same payload so consumers cannot
// tell the two paths apart.
const SubjectDocumentStateChanged = "dms.document.state_changed.v1"

// workflowActor is recorded as state_changed.changed_by: no user drives
// the final state change of a workflow. Same deterministic system id the
// document service's retention sweep records its transitions under
// (systemUser, services/document/internal/service/retention.go).
const workflowActor = "00000000-0000-0000-0000-000000000001"

// stateChangedPayload mirrors the document service's
// model.DocumentStateChangedPayload (services/document/internal/model/
// events.go), which this module cannot import. Pinned to the real
// declaration by TestStateChangedPayloadMirror_MatchesDocumentModel.
type stateChangedPayload struct {
	DocumentID string `json:"document_id"`
	FromState  string `json:"from_state"`
	ToState    string `json:"to_state"`
	Action     string `json:"action"`
	Reason     string `json:"reason,omitempty"`
	ChangedBy  string `json:"changed_by"`
}

type lifecycleKey struct{ from, action string }

// lifecycleHop is one applied row of the state machine.
type lifecycleHop struct{ from, action, to string }

// documentLifecycleTransitions is the subset of the document service's
// state machine (lifecycleTransitions, services/document/internal/model/
// lifecycle.go:17-38) that the workflow service drives:
//
//   - lifecycle.go:18-20 — the approval and review workflows
//     (SetDocumentLifecycle);
//   - lifecycle.go:22-24, 26 — the retention cron's archive and dispose
//     rows (RetentionTransition).
//
// Pinned to the source by
// TestLifecycleTransitionMirror_MatchesDocumentStateMachine.
//
// Deliberately absent: active --supersede--> superseded (a new version's
// side effect), retained --restore--> active (a records-management action,
// not a workflow outcome) and every hold row (holds are placed and released
// by the compliance/document APIs, never by a workflow).
var documentLifecycleTransitions = map[lifecycleKey]string{
	{"draft", "submit_for_review"}: "in_review",
	{"in_review", "approve"}:       "active",
	{"in_review", "reject"}:        "draft",

	{"active", "archive"}:     "retained",
	{"superseded", "archive"}: "retained",
	{"retained", "archive"}:   "archived",
	{"archived", "dispose"}:   "disposed",
}

// planLifecycle returns the state-machine hops that take a document from
// `from` to `target`, or ok=false when the workflows may not make that
// change. Targets are the two the workflows set: active (approved) and
// draft (rejected / recalled). Already in the target → no hops, ok.
//
// draft → active is two hops, submit_for_review then approve: the
// approval workflow is started on a draft document (StartInstance does
// not submit it for review), so the workflow itself is the review stage.
// Each hop is a row of the mirrored table and each is recorded.
func planLifecycle(from, target string) ([]lifecycleHop, bool) {
	var actions []string
	switch target {
	case "active":
		actions = []string{"approve"}
		if from == "draft" {
			actions = []string{"submit_for_review", "approve"}
		}
	case "draft":
		actions = []string{"reject"}
	default:
		return nil, false
	}
	if from == target {
		return nil, true
	}
	var hops []lifecycleHop
	state := from
	for _, a := range actions {
		to, ok := documentLifecycleTransitions[lifecycleKey{state, a}]
		if !ok {
			return nil, false
		}
		hops = append(hops, lifecycleHop{from: state, action: a, to: to})
		state = to
	}
	return hops, state == target
}

// planRetention returns the state-machine hops that take a document from
// `from` to a retention target, or ok=false when the state machine has no
// such path. archived is reached by repeating archive (active and
// superseded go through retained, lifecycle.go:22-24); disposed only by
// dispose from archived (lifecycle.go:26). Already in the target → no
// hops, ok (a retry after a lost completion).
func planRetention(from, target string) ([]lifecycleHop, bool) {
	var action string
	switch target {
	case "archived":
		action = "archive"
	case "disposed":
		action = "dispose"
	default:
		return nil, false
	}
	if from == target {
		return nil, true
	}
	var hops []lifecycleHop
	state := from
	// At most two hops: active|superseded -> retained -> archived.
	for i := 0; i < 2 && state != target; i++ {
		to, ok := documentLifecycleTransitions[lifecycleKey{state, action}]
		if !ok {
			return nil, false
		}
		hops = append(hops, lifecycleHop{from: state, action: action, to: to})
		state = to
	}
	return hops, state == target
}

// SetDocumentLifecycle moves the document to `state` (active or draft) the
// way the document service's UpdateLifecycle would, in one tenant
// transaction:
//
//  1. row-lock the live document (SELECT … FOR UPDATE) in a statement of
//     its own;
//  2. THEN read the hold state in a separate statement and refuse a held
//     document — the in-band legal_hold state or any active
//     legal_hold_documents binding — with ErrTypeLegalHold;
//  3. refuse a change the state machine does not allow with
//     ErrTypeInvalidLifecycleTransition;
//  4. compare-and-set the state (WHERE lifecycle_state = the state the
//     decision was made from), re-check the binding, and insert one
//     dms.document.state_changed.v1 outbox row per hop.
//
// Lock first, read the hold after (I-1): under READ COMMITTED a statement
// reads with the snapshot taken when it STARTED. The compliance hold path
// share-locks the document and inserts its binding in one transaction
// (compliance/holds.go); had the binding been read in the same statement
// that waited for the row lock, a hold committed during that wait would
// be invisible to it. The separate statement after the lock takes a fresh
// snapshot, so the hold either committed before it (and is seen) or is
// still waiting for this transaction's lock. Same order as the document
// service's UpdateLifecycle: LockDocument, then the hold check, then a
// re-check after the write (services/document/internal/service/
// documents.go).
//
// Already in the target state is a successful no-op, which also makes a
// retry after a lost completion idempotent. Signature unchanged so
// in-flight workflow histories still decode.
func (a *Activities) SetDocumentLifecycle(ctx context.Context, tenantID, documentID, state string) error {
	return a.setDocumentLifecycle(ctx, tenantID, "", documentID, state)
}

// SetDocumentLifecycleForRun is SetDocumentLifecycle for the run instanceID,
// with one more refusal (hand-back decision 4): an approval (state active)
// whose run's own workflow_instances row is already closed is refused with a
// non-retryable ErrTypeRunClosed and nothing is written. The document service
// closes the row, in the version's transaction, when new content arrives
// during review; the run's approval was given to content that is no longer
// the document's. The row is read after the document's row lock, in a
// statement of its own, so that transaction either committed first (and is
// seen) or waits behind this one. Going back to draft is never refused: it
// approves nothing, and a cancel closes the row before the run ends. No row
// yet is not a closed row (StartInstance writes it after the run starts).
func (a *Activities) SetDocumentLifecycleForRun(ctx context.Context, tenantID, instanceID, documentID, state string) error {
	return a.setDocumentLifecycle(ctx, tenantID, instanceID, documentID, state)
}

func (a *Activities) setDocumentLifecycle(ctx context.Context, tenantID, instanceID, documentID, state string) error {
	tenantUUID, err := uuid.Parse(tenantID)
	if err != nil {
		return fmt.Errorf("tenant_id: %w", err)
	}
	docUUID, err := uuid.Parse(documentID)
	if err != nil {
		return temporal.NewNonRetryableApplicationError(
			fmt.Sprintf("document_id %q is not a uuid", documentID), ErrTypeDocumentNotFound, err)
	}

	txErr := database.WithTenantTx(ctx, a.Pool, tenantUUID, func(tx pgx.Tx) error {
		current, err := lockDocumentState(ctx, tx, tenantUUID, docUUID, documentID)
		if err != nil {
			return err
		}
		if holdErr := refuseIfHeld(ctx, tx, tenantUUID, docUUID, current, documentID, state); holdErr != nil {
			return holdErr
		}
		if state == "active" && instanceID != "" {
			if closedErr := refuseIfRunClosed(ctx, tx, tenantUUID, instanceID, documentID); closedErr != nil {
				return closedErr
			}
		}

		hops, ok := planLifecycle(current, state)
		if !ok {
			return temporal.NewNonRetryableApplicationError(
				fmt.Sprintf("invalid lifecycle transition for document %s: %s -> %s", documentID, current, state),
				ErrTypeInvalidLifecycleTransition, nil)
		}
		if len(hops) == 0 {
			return nil // already in the target state
		}

		tag, err := tx.Exec(ctx, `
			UPDATE documents
			   SET lifecycle_state = $4,
			       under_legal_hold = false,
			       updated_at = $5
			 WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL
			   AND lifecycle_state = $3`,
			tenantUUID, docUUID, current, state, time.Now().UTC())
		if err != nil {
			return fmt.Errorf("update lifecycle: %w", err)
		}
		if tag.RowsAffected() == 0 {
			return documentNotFound(documentID)
		}
		// Defense in depth, as UpdateLifecycle does: re-check after the
		// write that no binding committed in between (the row lock already
		// orders the compliance path behind this transaction).
		if holdErr := refuseIfHeld(ctx, tx, tenantUUID, docUUID, state, documentID, state); holdErr != nil {
			return holdErr
		}

		for _, h := range hops {
			payload, err := json.Marshal(stateChangedPayload{
				DocumentID: documentID,
				FromState:  h.from,
				ToState:    h.to,
				Action:     h.action,
				Reason:     "workflow outcome",
				ChangedBy:  workflowActor,
			})
			if err != nil {
				return fmt.Errorf("marshal state_changed: %w", err)
			}
			evt := database.NewOutboxEvent(tenantUUID, SubjectDocumentStateChanged, "document", docUUID, payload)
			if err := a.Outbox.Insert(ctx, tx, evt); err != nil {
				return err
			}
		}
		return nil
	})
	// Hand an application error back UNWRAPPED: the SDK's failure
	// converter type-switches on the top-level error, so one wrapped by
	// WithTx's rollback annotation would lose its type and non-retryable
	// flag and be retried as a generic failure.
	var appErr *temporal.ApplicationError
	if errors.As(txErr, &appErr) {
		return appErr
	}
	return txErr
}

// lockDocumentState row-locks the live document (SELECT … FOR UPDATE) and
// returns its lifecycle_state. A statement of its own: the hold state is
// read AFTER this returns (refuseIfHeld), never in the locking statement —
// see SetDocumentLifecycle. FOR UPDATE re-reads the row if a concurrent
// writer changed it while this waited, so the returned state and the
// deleted_at predicate are current. DocumentNotFound for a missing or
// soft-deleted document.
func lockDocumentState(ctx context.Context, tx pgx.Tx, tenantID, docID uuid.UUID, documentID string) (string, error) {
	var current string
	err := tx.QueryRow(ctx, `
		SELECT lifecycle_state
		  FROM documents
		 WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL
		   FOR UPDATE`,
		tenantID, docID).Scan(&current)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", documentNotFound(documentID)
	}
	if err != nil {
		return "", fmt.Errorf("lock document: %w", err)
	}
	return current, nil
}

// refuseIfHeld returns a non-retryable ErrTypeLegalHold when the document
// is in the in-band legal_hold state or bound to any active legal hold
// (legal_hold_documents — the compliance API's holds, which leave
// lifecycle_state as it was). Mirrors the document service's assertNotHeld
// / DocumentHoldState (services/document/internal/repository/misc_repo.go).
// Call it only once the document row is locked, in its own statement, so
// it reads with a snapshot taken after the lock was granted.
func refuseIfHeld(ctx context.Context, tx pgx.Tx, tenantID, docID uuid.UUID, state, documentID, target string) error {
	var bound bool
	if err := tx.QueryRow(ctx, `
		SELECT EXISTS (
		    SELECT 1
		      FROM legal_hold_documents lhd
		      JOIN legal_holds lh
		        ON lh.tenant_id = lhd.tenant_id AND lh.id = lhd.hold_id
		     WHERE lhd.tenant_id = $1
		       AND lhd.document_id = $2
		       AND lh.is_active
		)`, tenantID, docID).Scan(&bound); err != nil {
		return fmt.Errorf("legal hold check: %w", err)
	}
	if bound || state == "legal_hold" {
		return temporal.NewNonRetryableApplicationError(
			fmt.Sprintf("document %s is under legal hold; lifecycle change to %s refused", documentID, target),
			ErrTypeLegalHold, nil)
	}
	return nil
}

// refuseIfRunClosed returns a non-retryable ErrTypeRunClosed when the run's
// workflow_instances row exists and is closed. An instance id that is not a
// uuid names no row.
func refuseIfRunClosed(ctx context.Context, tx pgx.Tx, tenantID uuid.UUID, instanceID, documentID string) error {
	inst, err := uuid.Parse(instanceID)
	if err != nil {
		return nil
	}
	var status, why string
	err = tx.QueryRow(ctx, `
		SELECT status, COALESCE(error_message, '') FROM workflow_instances
		 WHERE tenant_id = $1 AND id = $2`, tenantID, inst).Scan(&status, &why)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("read run: %w", err)
	}
	switch status {
	case "completed", "failed", "cancelled":
		msg := fmt.Sprintf("run %s for document %s is %s; its approval is not applied", instanceID, documentID, status)
		if why != "" {
			msg += ": " + why
		}
		return temporal.NewNonRetryableApplicationError(msg, ErrTypeRunClosed, nil)
	}
	return nil
}

func documentNotFound(documentID string) error {
	return temporal.NewNonRetryableApplicationError(
		fmt.Sprintf("document %s not found", documentID), ErrTypeDocumentNotFound, nil)
}
