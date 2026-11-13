//go:build integration
// +build integration

// Hand-back decision 4: only the current step's approver decides a run's step,
// and only while the run is open. The engine already ignores a signal from
// anyone else, but the endpoint answered 200 "signaled" to it, so a caller who
// was not the approver was told it had worked. CompleteStep now refuses before
// it signals: the run must be open and the caller must hold the run's pending
// task (the engine assigns every task to the approver it waits for, after
// delegation and escalation). Steps are assigned to users only; the engine
// never assigns from a group (model.ValidateSteps).
package service

import (
	"errors"
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"

	"github.com/aieera/sedoc/services/workflow/internal/model"
)

// seedApproval writes a run of status started by initiator whose step waits on
// approver with a task in taskStatus.
func seedApproval(t *testing.T, tenant, initiator, approver uuid.UUID, status, taskStatus string) string {
	t.Helper()
	inst := uuid.Must(uuid.NewV7())
	_, err := testPool.Exec(t.Context(), `
		INSERT INTO workflow_instances (tenant_id, id, definition_id, status, current_step_id, temporal_workflow_id, started_by)
		VALUES ($1, $2, $3, $4, '0', 'run-1', $5)`,
		tenant, inst, uuid.Must(uuid.NewV7()), status, initiator)
	require.NoError(t, err)
	_, err = testPool.Exec(t.Context(), `
		INSERT INTO workflow_tasks (tenant_id, instance_id, step_name, assignee_id, status)
		VALUES ($1, $2, 'Legal', $3, $4)`, tenant, inst, approver, taskStatus)
	require.NoError(t, err)
	return inst.String()
}

func decide(outcome string, actor uuid.UUID) model.StepSignal {
	return model.StepSignal{Outcome: outcome, ActorID: actor.String()}
}

func TestCompleteStep_TheCurrentApproverDecides(t *testing.T) {
	for _, outcome := range []string{"approve", "reject", "delegate"} {
		t.Run(outcome, func(t *testing.T) {
			s, ft := newTestService(t)
			tenant, initiator, approver := newIDs()
			inst := seedApproval(t, tenant, initiator, approver, "running", "pending")

			require.NoError(t, s.CompleteStep(as(tenant, approver, "member"), tenant.String(), inst, decide(outcome, approver)))

			require.Len(t, ft.signals, 1)
			require.Equal(t, approver.String(), ft.signals[0].ActorID)
			require.Equal(t, outcome, ft.signals[0].Outcome)
		})
	}
}

func TestCompleteStep_NobodyElseDecides(t *testing.T) {
	tenant, initiator, approver := newIDs()
	other := uuid.Must(uuid.NewV7())
	for name, tc := range map[string]struct {
		actor uuid.UUID
		role  string
	}{
		"another member":   {other, "member"},
		"the initiator":    {initiator, "editor"},
		"an admin":         {other, "admin"},
		"the tenant owner": {other, "owner"},
	} {
		t.Run(name, func(t *testing.T) {
			s, ft := newTestService(t)
			inst := seedApproval(t, tenant, initiator, approver, "running", "pending")

			err := s.CompleteStep(as(tenant, tc.actor, tc.role), tenant.String(), inst, decide("approve", tc.actor))

			require.Truef(t, errors.Is(err, ErrNotCurrentApprover), "err = %v", err)
			require.Empty(t, ft.signals, "a refused decision must not reach the run")
		})
	}
}

// A task the approver already decided is not the current step's.
func TestCompleteStep_ADecidedTaskIsNotTheCurrentStep(t *testing.T) {
	s, ft := newTestService(t)
	tenant, initiator, approver := newIDs()
	inst := seedApproval(t, tenant, initiator, approver, "running", "completed")

	err := s.CompleteStep(as(tenant, approver, "member"), tenant.String(), inst, decide("approve", approver))

	require.Truef(t, errors.Is(err, ErrNotCurrentApprover), "err = %v", err)
	require.Empty(t, ft.signals)
}

func TestCompleteStep_AClosedRunTakesNoDecision(t *testing.T) {
	for _, status := range []string{"completed", "failed", "cancelled"} {
		t.Run(status, func(t *testing.T) {
			s, ft := newTestService(t)
			tenant, initiator, approver := newIDs()
			// The task left pending, as a run closed by a new version leaves no
			// task open but an older row might.
			inst := seedApproval(t, tenant, initiator, approver, status, "pending")

			err := s.CompleteStep(as(tenant, approver, "member"), tenant.String(), inst, decide("approve", approver))

			require.Truef(t, errors.Is(err, ErrRunEnded), "err = %v", err)
			require.Empty(t, ft.signals)
		})
	}
}

// Recall has its own gated endpoint; escalation is the SLA's. Neither is a
// decision a caller sends here.
func TestCompleteStep_OnlyAnApproversDecisionsComeThisWay(t *testing.T) {
	for _, outcome := range []string{"recall", "escalate", "", "approved"} {
		t.Run(outcome, func(t *testing.T) {
			s, ft := newTestService(t)
			tenant, initiator, approver := newIDs()
			inst := seedApproval(t, tenant, initiator, approver, "running", "pending")

			err := s.CompleteStep(as(tenant, initiator, "member"), tenant.String(), inst, decide(outcome, initiator))

			require.Truef(t, errors.Is(err, ErrInvalidDecision), "err = %v", err)
			require.Empty(t, ft.signals)
		})
	}
}

func TestCompleteStep_UnknownRun(t *testing.T) {
	s, ft := newTestService(t)
	tenant, _, approver := newIDs()

	err := s.CompleteStep(as(tenant, approver, "member"), tenant.String(), uuid.NewString(), decide("approve", approver))

	require.Truef(t, errors.Is(err, ErrNotFound), "err = %v", err)
	require.Empty(t, ft.signals)
}
