//go:build integration
// +build integration

// The record a run leaves behind, against the real document migration chain
// (the status CHECK on workflow_instances and the outbox columns are what
// these activities have to agree with).
package activities

import (
	"encoding/json"
	"os"
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"

	"github.com/aieera/sedoc/services/workflow/internal/repository"
)

func (f *lifecycleFixture) seedRun(t *testing.T, doc uuid.UUID, status string) uuid.UUID {
	t.Helper()
	def, inst := uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7())
	_, err := f.a.Pool.Exec(f.ctx, `
		INSERT INTO workflow_definitions (tenant_id, id, name, definition, created_by)
		VALUES ($1, $2, $3, '{"steps":[]}', $4)`, f.tenant, def, "tpl-"+def.String(), f.user)
	require.NoError(t, err)
	_, err = f.a.Pool.Exec(f.ctx, `
		INSERT INTO workflow_instances (tenant_id, id, definition_id, document_id, status, current_step_id, started_by)
		VALUES ($1, $2, $3, $4, $5, '0', $6)`, f.tenant, inst, def, doc, status, f.user)
	require.NoError(t, err)
	return inst
}

type runRow struct {
	status, step string
	outcome      *string
	errMsg       *string
	closed       bool
}

func (f *lifecycleFixture) run(t *testing.T, inst uuid.UUID) runRow {
	t.Helper()
	var r runRow
	require.NoError(t, f.a.Pool.QueryRow(f.ctx, `
		SELECT status, current_step_id, result->>'outcome', error_message, completed_at IS NOT NULL
		  FROM workflow_instances WHERE tenant_id = $1 AND id = $2`, f.tenant, inst).
		Scan(&r.status, &r.step, &r.outcome, &r.errMsg, &r.closed))
	return r
}

func TestFinishInstance_ClosesTheRun(t *testing.T) {
	f := newLifecycleFixture(t)
	for _, tc := range []struct{ outcome, wantStatus string }{
		{"approved", "completed"},
		{"rejected", "completed"},
		{"recalled", "cancelled"},
		{"cancelled", "cancelled"},
		{"failed", "failed"},
	} {
		t.Run(tc.outcome, func(t *testing.T) {
			inst := f.seedRun(t, f.seedDoc(t, "in_review"), "running")
			require.NoError(t, f.a.FinishInstance(f.ctx, f.tenant.String(), inst.String(), tc.outcome, ""))
			got := f.run(t, inst)
			require.Equal(t, tc.wantStatus, got.status)
			require.NotNil(t, got.outcome)
			require.Equal(t, tc.outcome, *got.outcome)
			require.True(t, got.closed, "completed_at must be stamped")
			require.Nil(t, got.errMsg)
		})
	}
}

func TestFinishInstance_KeepsWhyARunFailed(t *testing.T) {
	f := newLifecycleFixture(t)
	inst := f.seedRun(t, f.seedDoc(t, "in_review"), "running")
	require.NoError(t, f.a.FinishInstance(f.ctx, f.tenant.String(), inst.String(), "failed", "no task"))
	got := f.run(t, inst)
	require.NotNil(t, got.errMsg)
	require.Equal(t, "no task", *got.errMsg)
}

// CancelInstance writes 'cancelled' first and the run ends after it; a retry
// after a lost completion comes through here too. Neither may rewrite a
// closed run.
func TestFinishInstance_LeavesAClosedRunAlone(t *testing.T) {
	f := newLifecycleFixture(t)
	inst := f.seedRun(t, f.seedDoc(t, "in_review"), "cancelled")
	require.NoError(t, f.a.FinishInstance(f.ctx, f.tenant.String(), inst.String(), "approved", ""))
	require.Equal(t, "cancelled", f.run(t, inst).status)
}

func (f *lifecycleFixture) taskStatuses(t *testing.T, inst uuid.UUID) []string {
	t.Helper()
	rows, err := f.a.Pool.Query(f.ctx, `
		SELECT status FROM workflow_tasks WHERE tenant_id = $1 AND instance_id = $2 ORDER BY created_at`, f.tenant, inst)
	require.NoError(t, err)
	defer rows.Close()
	var out []string
	for rows.Next() {
		var s string
		require.NoError(t, rows.Scan(&s))
		out = append(out, s)
	}
	return out
}

// Nobody can act on a task once its run is over, so none stays in My tasks,
// whichever way the run got here: a run escalated before tasks closed on
// expiry reaches its end with one still open.
func TestFinishInstance_ClosesWhatTheRunLeftPending(t *testing.T) {
	f := newLifecycleFixture(t)
	doc := f.seedDoc(t, "in_review")
	inst := f.seedRun(t, doc, "running")
	require.NoError(t, f.a.CreateTask(f.ctx, f.tenant.String(), inst.String(), doc.String(), "Legal", f.user.String()))

	require.NoError(t, f.a.FinishInstance(f.ctx, f.tenant.String(), inst.String(), "rejected", ""))

	require.Equal(t, []string{"skipped"}, f.taskStatuses(t, inst))
}

// CancelInstance has already closed the row; its tasks still have to go.
func TestFinishInstance_ClosesTheTasksOfARunAlreadyCancelled(t *testing.T) {
	f := newLifecycleFixture(t)
	doc := f.seedDoc(t, "in_review")
	inst := f.seedRun(t, doc, "cancelled")
	require.NoError(t, f.a.CreateTask(f.ctx, f.tenant.String(), inst.String(), doc.String(), "Legal", f.user.String()))

	require.NoError(t, f.a.FinishInstance(f.ctx, f.tenant.String(), inst.String(), "cancelled", ""))

	require.Equal(t, []string{"skipped"}, f.taskStatuses(t, inst))
}

// An SLA that ran out is nobody's decision: the recall gate must not read it
// as one, and the run stays on its step.
func TestCompleteTask_AnExpiredTaskIsNoDecision(t *testing.T) {
	f := newLifecycleFixture(t)
	doc := f.seedDoc(t, "in_review")
	inst := f.seedRun(t, doc, "running")
	require.NoError(t, f.a.CreateTask(f.ctx, f.tenant.String(), inst.String(), doc.String(), "Legal", f.user.String()))

	require.NoError(t, f.a.CompleteTask(f.ctx, f.tenant.String(), inst.String(), 0, "expired", "SLA expired"))

	require.Equal(t, []string{"skipped"}, f.taskStatuses(t, inst))
	require.Equal(t, "0", f.run(t, inst).step)
}

// The cancel writes the row, and every later reader goes by it: outcome stayed
// empty on every cancelled run.
func TestMarkInstanceCancelled_RecordsTheOutcome(t *testing.T) {
	f := newLifecycleFixture(t)
	inst := f.seedRun(t, f.seedDoc(t, "in_review"), "running")

	require.NoError(t, repository.New(f.a.Pool).MarkInstanceCancelled(f.ctx, f.tenant.String(), inst.String(), f.user.String()))

	got := f.run(t, inst)
	require.Equal(t, "cancelled", got.status)
	require.NotNil(t, got.outcome)
	require.Equal(t, "cancelled", *got.outcome)
}

// Temporal's cancel carries no identity, so the workflow cannot say who
// cancelled: the audit row reads it from the row CancelInstance wrote.
func TestEmitStepTransition_ACancelNamesWhoCancelled(t *testing.T) {
	f := newLifecycleFixture(t)
	doc := f.seedDoc(t, "in_review")
	inst := f.seedRun(t, doc, "running")
	require.NoError(t, repository.New(f.a.Pool).MarkInstanceCancelled(f.ctx, f.tenant.String(), inst.String(), f.user.String()))

	require.NoError(t, f.a.EmitStepTransition(f.ctx, f.tenant.String(), StepTransition{
		InstanceID: inst.String(), DocumentID: doc.String(), StepID: "s1", Outcome: "cancel",
	}))

	var raw []byte
	require.NoError(t, f.a.Pool.QueryRow(f.ctx, `
		SELECT payload FROM outbox
		 WHERE tenant_id = $1 AND event_type = 'dms.workflow.step_transition.v1'`, f.tenant).Scan(&raw))
	var got map[string]any
	require.NoError(t, json.Unmarshal(raw, &got))
	require.Equal(t, f.user.String(), got["actor_id"])
	require.Equal(t, "Admin", got["actor_name"])
}

// StartInstance writes the row after Temporal accepts the run, so a run that
// fails at once can get here first. The error is what makes Temporal retry.
func TestFinishInstance_RetriesARunWithNoRowYet(t *testing.T) {
	f := newLifecycleFixture(t)
	err := f.a.FinishInstance(f.ctx, f.tenant.String(), uuid.Must(uuid.NewV7()).String(), "failed", "x")
	require.Error(t, err)
}

func TestCompleteTask_MovesTheRunToTheNextStep(t *testing.T) {
	f := newLifecycleFixture(t)
	doc := f.seedDoc(t, "in_review")
	inst := f.seedRun(t, doc, "running")
	require.NoError(t, f.a.CreateTask(f.ctx, f.tenant.String(), inst.String(), doc.String(), "Legal", f.user.String()))

	require.NoError(t, f.a.CompleteTask(f.ctx, f.tenant.String(), inst.String(), 0, "approved", ""))

	require.Equal(t, "1", f.run(t, inst).step, "the UI reads the current step from this row")
}

func TestCompleteTask_ARejectionStaysOnItsStep(t *testing.T) {
	f := newLifecycleFixture(t)
	doc := f.seedDoc(t, "in_review")
	inst := f.seedRun(t, doc, "running")
	require.NoError(t, f.a.CreateTask(f.ctx, f.tenant.String(), inst.String(), doc.String(), "Legal", f.user.String()))

	require.NoError(t, f.a.CompleteTask(f.ctx, f.tenant.String(), inst.String(), 0, "rejected", "no"))

	require.Equal(t, "0", f.run(t, inst).step)
}

// The event the audit service turns into the document's trail: it has to name
// the document as the resource (the Activity tab queries by document) and who
// decided, by name as well as by id.
func TestEmitStepTransition_NamesTheDocumentAndTheActor(t *testing.T) {
	f := newLifecycleFixture(t)
	doc := f.seedDoc(t, "in_review")
	inst := f.seedRun(t, doc, "running")

	require.NoError(t, f.a.EmitStepTransition(f.ctx, f.tenant.String(), StepTransition{
		InstanceID: inst.String(), DocumentID: doc.String(), StepID: "s1", StepName: "Legal",
		Outcome: "reject", ActorID: f.user.String(), FromStep: 0, ToStep: 0,
	}))

	var raw []byte
	require.NoError(t, f.a.Pool.QueryRow(f.ctx, `
		SELECT payload FROM outbox
		 WHERE tenant_id = $1 AND event_type = 'dms.workflow.step_transition.v1'`, f.tenant).Scan(&raw))
	var got map[string]any
	require.NoError(t, json.Unmarshal(raw, &got))
	require.Equal(t, "document", got["resource_type"])
	require.Equal(t, doc.String(), got["resource_id"])
	require.Equal(t, "reject", got["outcome"])
	require.Equal(t, "Legal", got["step_name"])
	require.Equal(t, f.user.String(), got["actor_id"])
	require.Equal(t, "Admin", got["actor_name"])
}

// A system outcome (SLA expiry) has no actor: nothing to look up, and it must
// still be recorded.
func TestEmitStepTransition_WithNoActor(t *testing.T) {
	f := newLifecycleFixture(t)
	doc := f.seedDoc(t, "in_review")
	inst := f.seedRun(t, doc, "running")

	require.NoError(t, f.a.EmitStepTransition(f.ctx, f.tenant.String(), StepTransition{
		InstanceID: inst.String(), DocumentID: doc.String(), StepID: "s1", Outcome: "expire",
	}))

	var n int
	require.NoError(t, f.a.Pool.QueryRow(f.ctx, `
		SELECT count(*) FROM outbox
		 WHERE tenant_id = $1 AND event_type = 'dms.workflow.step_transition.v1'`, f.tenant).Scan(&n))
	require.Equal(t, 1, n)
}

// Runs that ended before FinishInstance existed still say 'running'. The
// backfill closes those whose tasks and document prove the end, and nothing
// that could still be in flight.
func TestBackfillClosesRunsThatHadAlreadyEnded(t *testing.T) {
	f := newLifecycleFixture(t)
	sql, err := os.ReadFile("../../../document/migrations/000117_workflow_instance_run_end.up.sql")
	require.NoError(t, err)

	run := func(state string, taskStatuses ...string) uuid.UUID {
		doc := f.seedDoc(t, state)
		inst := f.seedRun(t, doc, "running")
		for i, status := range taskStatuses {
			_, err := f.a.Pool.Exec(f.ctx, `
				INSERT INTO workflow_tasks (tenant_id, instance_id, document_id, step_name, assignee_id, status, completed_at, created_at)
				VALUES ($1, $2, $3, 'step', $4, $5, CASE WHEN $5 = 'pending' THEN NULL ELSE now() END,
				        now() + make_interval(secs => $6))`,
				f.tenant, inst, doc, f.user, status, i)
			require.NoError(t, err)
		}
		return inst
	}

	approved := run("active", "completed")
	multiStep := run("active", "completed", "completed")
	rejected := run("draft", "completed", "rejected")
	recalled := run("draft", "skipped")
	waiting := run("in_review", "pending")
	betweenSteps := run("in_review", "completed", "pending")
	noTask := run("in_review")
	stepDoneDocNotActive := run("in_review", "completed")

	_, err = f.a.Pool.Exec(f.ctx, string(sql))
	require.NoError(t, err)

	closed := func(inst uuid.UUID, status, outcome string) {
		t.Helper()
		got := f.run(t, inst)
		require.Equal(t, status, got.status)
		require.NotNil(t, got.outcome)
		require.Equal(t, outcome, *got.outcome)
		require.True(t, got.closed)
	}
	closed(approved, "completed", "approved")
	closed(multiStep, "completed", "approved")
	closed(rejected, "completed", "rejected")
	closed(recalled, "cancelled", "recalled")
	for _, inst := range []uuid.UUID{waiting, betweenSteps, noTask, stepDoneDocNotActive} {
		require.Equal(t, "running", f.run(t, inst).status)
	}
}
