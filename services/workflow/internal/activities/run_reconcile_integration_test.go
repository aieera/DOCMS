//go:build integration
// +build integration

// A run can end without its row hearing of it: it ended before FinishInstance
// existed, or FinishInstance ran out of retries. These run the reconciler as
// dms_app (NOBYPASSRLS) over two tenants, so a query that leaves its tenant
// context finds nothing and the test fails.
package activities

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/rs/zerolog"
	"github.com/stretchr/testify/require"
	enumspb "go.temporal.io/api/enums/v1"
	"go.temporal.io/api/serviceerror"
	workflowpb "go.temporal.io/api/workflow/v1"
	"go.temporal.io/api/workflowservice/v1"
	"go.temporal.io/sdk/client"
	"google.golang.org/protobuf/types/known/timestamppb"

	"github.com/aieera/sedoc/pkg/database"
	"github.com/aieera/sedoc/pkg/testutil"
)

type fakeRun struct {
	status   enumspb.WorkflowExecutionStatus
	result   string
	runErr   error
	askErr   error
	closedAt time.Time
}

// fakeTemporal answers for the runs it holds and NotFound for the rest, as
// Temporal does for a run past its namespace retention.
type fakeTemporal struct {
	runs  map[string]fakeRun
	asked []string
}

func (f *fakeTemporal) DescribeWorkflowExecution(_ context.Context, workflowID, _ string) (*workflowservice.DescribeWorkflowExecutionResponse, error) {
	f.asked = append(f.asked, workflowID)
	r, ok := f.runs[workflowID]
	if !ok {
		return nil, serviceerror.NewNotFound("workflow execution not found")
	}
	if r.askErr != nil {
		return nil, r.askErr
	}
	info := &workflowpb.WorkflowExecutionInfo{Status: r.status}
	if !r.closedAt.IsZero() {
		info.CloseTime = timestamppb.New(r.closedAt)
	}
	return &workflowservice.DescribeWorkflowExecutionResponse{WorkflowExecutionInfo: info}, nil
}

func (f *fakeTemporal) GetWorkflow(_ context.Context, workflowID, _ string) client.WorkflowRun {
	return fakeWorkflowRun{run: f.runs[workflowID]}
}

type fakeWorkflowRun struct {
	client.WorkflowRun
	run fakeRun
}

func (r fakeWorkflowRun) Get(_ context.Context, valuePtr any) error {
	if r.run.runErr != nil {
		return r.run.runErr
	}
	if out, ok := valuePtr.(*string); ok {
		*out = r.run.result
	}
	return nil
}

type reconcileFixture struct {
	ctx      context.Context
	db       *testutil.ProdPostureDB
	temporal *fakeTemporal
	r        *RunReconciler
}

func newReconcileFixture(t *testing.T) *reconcileFixture {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 180*time.Second)
	t.Cleanup(cancel)
	db := testutil.NewProdPostureDB(ctx, t, documentMigrationsDir)
	temporal := &fakeTemporal{runs: map[string]fakeRun{}}
	return &reconcileFixture{ctx: ctx, db: db, temporal: temporal, r: &RunReconciler{
		Activities: &Activities{Pool: db.App, Outbox: database.NewOutboxRepository(), Log: zerolog.Nop()},
		Temporal:   temporal,
	}}
}

func (f *reconcileFixture) tenant(t *testing.T) (tenant, user uuid.UUID) {
	t.Helper()
	tenant, user = uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7())
	_, err := f.db.Super.Exec(f.ctx, `
		INSERT INTO organizations (id, name, slug, plan, primary_region)
		VALUES ($1, 'T', $2, 'standard', 'us-east-1')`, tenant, "t-"+tenant.String())
	require.NoError(t, err)
	_, err = f.db.Super.Exec(f.ctx, `
		INSERT INTO users (tenant_id, id, email, display_name, role, status)
		VALUES ($1, $2, $3, 'Admin', 'admin', 'active')`, tenant, user, "a-"+user.String()[:8]+"@test.local")
	require.NoError(t, err)
	return tenant, user
}

// seedRun writes an instance row with a pending task, as a run has while it
// waits for its approver. runID "" is a row with no Temporal run.
func (f *reconcileFixture) seedRun(t *testing.T, tenant, user uuid.UUID, status, runID string) uuid.UUID {
	t.Helper()
	def, inst := uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7())
	_, err := f.db.Super.Exec(f.ctx, `
		INSERT INTO workflow_definitions (tenant_id, id, name, definition, created_by)
		VALUES ($1, $2, $3, '{"steps":[]}', $4)`, tenant, def, "tpl-"+def.String(), user)
	require.NoError(t, err)
	_, err = f.db.Super.Exec(f.ctx, `
		INSERT INTO workflow_instances (tenant_id, id, definition_id, status, current_step_id, started_by, temporal_workflow_id)
		VALUES ($1, $2, $3, $4, '0', $5, NULLIF($6, ''))`, tenant, inst, def, status, user, runID)
	require.NoError(t, err)
	_, err = f.db.Super.Exec(f.ctx, `
		INSERT INTO workflow_tasks (tenant_id, id, instance_id, step_name, assignee_id, status)
		VALUES ($1, $2, $3, 'Legal', $4, 'pending')`, tenant, uuid.Must(uuid.NewV7()), inst, user)
	require.NoError(t, err)
	return inst
}

type reconciledRow struct {
	status      string
	outcome     *string
	errMsg      *string
	completedAt *time.Time
	openTasks   int
}

func (f *reconcileFixture) row(t *testing.T, tenant, inst uuid.UUID) reconciledRow {
	t.Helper()
	var r reconciledRow
	require.NoError(t, f.db.Super.QueryRow(f.ctx, `
		SELECT status, result->>'outcome', error_message, completed_at,
		       (SELECT count(*) FROM workflow_tasks t
		         WHERE t.tenant_id = i.tenant_id AND t.instance_id = i.id AND t.status = 'pending')
		  FROM workflow_instances i WHERE tenant_id = $1 AND id = $2`, tenant, inst).
		Scan(&r.status, &r.outcome, &r.errMsg, &r.completedAt, &r.openTasks))
	return r
}

func workflowIDOf(inst uuid.UUID) string { return "wf-" + inst.String() }

func TestReconcileRuns_ClosesARunTemporalSaysHasEnded(t *testing.T) {
	f := newReconcileFixture(t)
	tenant, user := f.tenant(t)
	closedAt := time.Date(2026, 11, 7, 14, 18, 27, 0, time.UTC)
	for _, tc := range []struct {
		name, wantStatus, wantOutcome, wantErr string
		run                                    fakeRun
	}{
		{name: "approved", wantStatus: "completed", wantOutcome: "approved",
			run: fakeRun{status: enumspb.WORKFLOW_EXECUTION_STATUS_COMPLETED, result: "approved"}},
		{name: "rejected", wantStatus: "completed", wantOutcome: "rejected",
			run: fakeRun{status: enumspb.WORKFLOW_EXECUTION_STATUS_COMPLETED, result: "rejected"}},
		{name: "recalled", wantStatus: "cancelled", wantOutcome: "recalled",
			run: fakeRun{status: enumspb.WORKFLOW_EXECUTION_STATUS_COMPLETED, result: "recalled"}},
		{name: "cancelled", wantStatus: "cancelled", wantOutcome: "cancelled",
			run: fakeRun{status: enumspb.WORKFLOW_EXECUTION_STATUS_CANCELED}},
		{name: "failed", wantStatus: "failed", wantOutcome: "failed", wantErr: "no task",
			run: fakeRun{status: enumspb.WORKFLOW_EXECUTION_STATUS_FAILED, runErr: errors.New("no task")}},
		{name: "terminated", wantStatus: "failed", wantOutcome: "failed", wantErr: "terminated",
			run: fakeRun{status: enumspb.WORKFLOW_EXECUTION_STATUS_TERMINATED}},
		{name: "timed out", wantStatus: "failed", wantOutcome: "failed", wantErr: "timed out",
			run: fakeRun{status: enumspb.WORKFLOW_EXECUTION_STATUS_TIMED_OUT}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			inst := f.seedRun(t, tenant, user, "running", "run-1")
			tc.run.closedAt = closedAt
			f.temporal.runs[workflowIDOf(inst)] = tc.run

			res, err := f.r.Reconcile(f.ctx)

			require.NoError(t, err)
			require.Equal(t, 1, res.Closed)
			got := f.row(t, tenant, inst)
			require.Equal(t, tc.wantStatus, got.status)
			require.NotNil(t, got.outcome)
			require.Equal(t, tc.wantOutcome, *got.outcome)
			require.NotNil(t, got.completedAt)
			require.True(t, closedAt.Equal(*got.completedAt), "when the run ended, not when it was noticed: %v", got.completedAt)
			require.Zero(t, got.openTasks, "a closed run leaves no task in My tasks")
			if tc.wantErr != "" {
				require.NotNil(t, got.errMsg)
				require.Contains(t, *got.errMsg, tc.wantErr)
			}
		})
	}
}

func TestReconcileRuns_LeavesEverythingElseAlone(t *testing.T) {
	f := newReconcileFixture(t)
	tenant, user := f.tenant(t)
	other, otherUser := f.tenant(t)

	live := f.seedRun(t, tenant, user, "running", "run-live")
	f.temporal.runs[workflowIDOf(live)] = fakeRun{status: enumspb.WORKFLOW_EXECUTION_STATUS_RUNNING}
	// Past retention, or never there: Temporal has not said the run closed.
	unknown := f.seedRun(t, tenant, user, "running", "run-unknown")
	unavailable := f.seedRun(t, tenant, user, "running", "run-unavailable")
	f.temporal.runs[workflowIDOf(unavailable)] = fakeRun{askErr: serviceerror.NewUnavailable("temporal is down")}
	noRun := f.seedRun(t, tenant, user, "running", "")
	alreadyClosed := f.seedRun(t, tenant, user, "completed", "run-closed")
	// One bad answer must not stop the pass.
	ended := f.seedRun(t, other, otherUser, "running", "run-ended")
	f.temporal.runs[workflowIDOf(ended)] = fakeRun{
		status: enumspb.WORKFLOW_EXECUTION_STATUS_COMPLETED, result: "approved", closedAt: time.Now(),
	}

	res, err := f.r.Reconcile(f.ctx)

	require.NoError(t, err)
	require.Equal(t, ReconcileResult{Open: 4, Closed: 1, Unknown: 1, Errors: 1}, res)
	for _, inst := range []uuid.UUID{live, unknown, unavailable, noRun} {
		got := f.row(t, tenant, inst)
		require.Equal(t, "running", got.status)
		require.Nil(t, got.completedAt)
		require.Equal(t, 1, got.openTasks, "a live run's task is not touched")
	}
	require.NotContains(t, f.temporal.asked, workflowIDOf(noRun))
	require.NotContains(t, f.temporal.asked, workflowIDOf(alreadyClosed))
	require.Equal(t, "completed", f.row(t, other, ended).status, "the second tenant is reached")

	res, err = f.r.Reconcile(f.ctx)
	require.NoError(t, err)
	require.Zero(t, res.Closed, "the pass is idempotent")
}
