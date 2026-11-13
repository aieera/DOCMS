//go:build integration
// +build integration

// Hand-back decision 4: new content arriving during review closes the run's
// row in the document's own transaction and tells this service, with
// dms.document.approval_cancelled.v1, to end the run. EndRunForNewContent is
// the cancel path for that message: the row (closed already, or closed now)
// and the Temporal run both end.
package service

import (
	"context"
	"errors"
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"
	"go.temporal.io/api/serviceerror"
)

type cancelRecorder struct {
	fakeTemporal
	cancelled []string
	err       error
}

func (c *cancelRecorder) CancelWorkflow(_ context.Context, workflowID, runID string) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.cancelled = append(c.cancelled, workflowID+"/"+runID)
	return c.err
}

func newCancelService(t *testing.T) (*Service, *cancelRecorder) {
	t.Helper()
	ct := &cancelRecorder{}
	s, _ := newTestService(t)
	s.temporal = ct
	return s, ct
}

func statusOf(t *testing.T, tenant uuid.UUID, inst string) string {
	t.Helper()
	var st string
	require.NoError(t, testPool.QueryRow(t.Context(),
		`SELECT status FROM workflow_instances WHERE tenant_id = $1 AND id = $2`, tenant, inst).Scan(&st))
	return st
}

func TestEndRunForNewContent_EndsTheTemporalRunOfARowTheDocumentClosed(t *testing.T) {
	s, ct := newCancelService(t)
	tenant, initiator, approver := newIDs()
	inst := seedApproval(t, tenant, initiator, approver, "cancelled", "skipped")

	require.NoError(t, s.EndRunForNewContent(context.Background(), tenant.String(), inst))

	require.Equal(t, []string{"wf-" + inst + "/run-1"}, ct.cancelled)
	require.Equal(t, "cancelled", statusOf(t, tenant, inst))
}

func TestEndRunForNewContent_ClosesARowStillOpen(t *testing.T) {
	s, ct := newCancelService(t)
	tenant, initiator, approver := newIDs()
	inst := seedApproval(t, tenant, initiator, approver, "running", "pending")

	require.NoError(t, s.EndRunForNewContent(context.Background(), tenant.String(), inst))

	require.Equal(t, "cancelled", statusOf(t, tenant, inst))
	require.Len(t, ct.cancelled, 1)
}

// A run Temporal no longer has (it ended, or was purged) is already over.
func TestEndRunForNewContent_ARunTemporalNoLongerHasIsOver(t *testing.T) {
	s, ct := newCancelService(t)
	ct.err = serviceerror.NewNotFound("workflow execution already completed")
	tenant, initiator, approver := newIDs()
	inst := seedApproval(t, tenant, initiator, approver, "cancelled", "skipped")

	require.NoError(t, s.EndRunForNewContent(context.Background(), tenant.String(), inst))
}

// Temporal being down is worth a redelivery: the run would otherwise keep
// its timers and could escalate to a new approver.
func TestEndRunForNewContent_TemporalDownIsRetried(t *testing.T) {
	s, ct := newCancelService(t)
	ct.err = serviceerror.NewUnavailable("frontend down")
	tenant, initiator, approver := newIDs()
	inst := seedApproval(t, tenant, initiator, approver, "cancelled", "skipped")

	err := s.EndRunForNewContent(context.Background(), tenant.String(), inst)

	require.Error(t, err)
	require.False(t, errors.Is(err, ErrNotFound))
}

func TestEndRunForNewContent_UnknownRun(t *testing.T) {
	s, ct := newCancelService(t)
	tenant, _, _ := newIDs()

	err := s.EndRunForNewContent(context.Background(), tenant.String(), uuid.NewString())

	require.Truef(t, errors.Is(err, ErrNotFound), "err = %v", err)
	require.Empty(t, ct.cancelled)
}
