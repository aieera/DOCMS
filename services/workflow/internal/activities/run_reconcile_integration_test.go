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
	namespacepb "go.temporal.io/api/namespace/v1"
	"go.temporal.io/api/serviceerror"
	workflowpb "go.temporal.io/api/workflow/v1"
	"go.temporal.io/api/workflowservice/v1"
	"go.temporal.io/sdk/client"
	"google.golang.org/protobuf/types/known/durationpb"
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
// Temporal does for a run past its namespace retention. Its namespace keeps
// closed runs for retention; nsErr is a namespace that cannot be described.
type fakeTemporal struct {
	runs      map[string]fakeRun
	asked     []string
	retention time.Duration
	nsErr     error
}

func (f *fakeTemporal) DescribeNamespace(context.Context) (*workflowservice.DescribeNamespaceResponse, error) {
	if f.nsErr != nil {
		return nil, f.nsErr
	}
	cfg := &namespacepb.NamespaceConfig{}
	if f.retention > 0 {
		cfg.WorkflowExecutionRetentionTtl = durationpb.New(f.retention)
	}
	return &workflowservice.DescribeNamespaceResponse{
		NamespaceInfo: &namespacepb.NamespaceInfo{Name: "default"},
		Config:        cfg,
	}, nil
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
	temporal := &fakeTemporal{runs: map[string]fakeRun{}, retention: 24 * time.Hour}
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

// ---- runs Temporal has purged (hand-back decision 10) ----------------------
//
// NotFound is what a run past the namespace's retention answers, and also what
// every run answers from a wrong address or namespace. A row closes as expired
// only when all three hold: Temporal answered NotFound for it, the same pass
// proved this Temporal holds this deployment's runs, and the row started longer
// ago than the retention Temporal reports plus a margin.

// startedAgo backdates a row, as a run that began that long ago.
func (f *reconcileFixture) startedAgo(t *testing.T, tenant, inst uuid.UUID, ago time.Duration) {
	t.Helper()
	_, err := f.db.Super.Exec(f.ctx, `
		UPDATE workflow_instances SET started_at = now() - make_interval(secs => $3)
		 WHERE tenant_id = $1 AND id = $2`, tenant, inst, ago.Seconds())
	require.NoError(t, err)
}

// endedRecently is a row closed two hours ago, well inside the retention.
func (f *reconcileFixture) endedRecently(t *testing.T, tenant, user uuid.UUID, runID string) uuid.UUID {
	t.Helper()
	inst := f.seedRun(t, tenant, user, "completed", runID)
	_, err := f.db.Super.Exec(f.ctx, `
		UPDATE workflow_instances SET completed_at = now() - interval '2 hours'
		 WHERE tenant_id = $1 AND id = $2`, tenant, inst)
	require.NoError(t, err)
	return inst
}

// liveRun is a run Temporal still holds: what proves the address is right.
func (f *reconcileFixture) liveRun(t *testing.T, tenant, user uuid.UUID) uuid.UUID {
	t.Helper()
	inst := f.seedRun(t, tenant, user, "running", "run-live-"+uuid.NewString()[:8])
	f.temporal.runs[workflowIDOf(inst)] = fakeRun{status: enumspb.WORKFLOW_EXECUTION_STATUS_RUNNING}
	return inst
}

func requireExpired(t *testing.T, got reconciledRow) {
	t.Helper()
	require.Equal(t, "failed", got.status, "an ending nobody recorded is not a success")
	require.NotNil(t, got.outcome)
	require.Equal(t, "expired", *got.outcome)
	require.NotNil(t, got.errMsg)
	require.Contains(t, *got.errMsg, "purged")
	require.NotNil(t, got.completedAt)
	require.Zero(t, got.openTasks, "nobody can act on it any more")
}

func requireStillRunning(t *testing.T, got reconciledRow) {
	t.Helper()
	require.Equal(t, "running", got.status)
	require.Nil(t, got.outcome)
	require.Nil(t, got.completedAt)
	require.Equal(t, 1, got.openTasks)
}

func TestReconcileRuns_ExpiresARunTemporalPurged(t *testing.T) {
	f := newReconcileFixture(t)
	tenant, user := f.tenant(t)
	live := f.liveRun(t, tenant, user)
	f.startedAgo(t, tenant, live, 30*24*time.Hour) // a live run is never old enough to close
	purged := f.seedRun(t, tenant, user, "running", "run-purged")
	f.startedAgo(t, tenant, purged, 10*24*time.Hour)

	res, err := f.r.Reconcile(f.ctx)

	require.NoError(t, err)
	require.Equal(t, 1, res.Expired)
	require.Zero(t, res.Unknown)
	requireExpired(t, f.row(t, tenant, purged))
	requireStillRunning(t, f.row(t, tenant, live))

	res, err = f.r.Reconcile(f.ctx)
	require.NoError(t, err)
	require.Zero(t, res.Expired, "the pass is idempotent")
}

// The guard against a wrong address: nothing in the pass resolved, so NotFound
// proves nothing about the run.
func TestReconcileRuns_PurgedLookingRunStaysWhenNothingProvesTheAddress(t *testing.T) {
	f := newReconcileFixture(t)
	tenant, user := f.tenant(t)
	a := f.seedRun(t, tenant, user, "running", "run-a")
	b := f.seedRun(t, tenant, user, "running", "run-b")
	f.startedAgo(t, tenant, a, 10*24*time.Hour)
	f.startedAgo(t, tenant, b, 40*24*time.Hour)

	res, err := f.r.Reconcile(f.ctx)

	require.NoError(t, err)
	require.Zero(t, res.Expired)
	require.Equal(t, 2, res.Unknown)
	requireStillRunning(t, f.row(t, tenant, a))
	requireStillRunning(t, f.row(t, tenant, b))
}

// A run whose row says it ended recently is one Temporal must still hold. Its
// answer proves the address when no open run is live.
func TestReconcileRuns_ARecentlyEndedRunProvesTheAddress(t *testing.T) {
	f := newReconcileFixture(t)
	tenant, user := f.tenant(t)
	purged := f.seedRun(t, tenant, user, "running", "run-purged")
	f.startedAgo(t, tenant, purged, 10*24*time.Hour)
	ended := f.endedRecently(t, tenant, user, "run-ended")
	f.temporal.runs[workflowIDOf(ended)] = fakeRun{status: enumspb.WORKFLOW_EXECUTION_STATUS_COMPLETED, result: "approved"}

	res, err := f.r.Reconcile(f.ctx)

	require.NoError(t, err)
	require.Equal(t, 1, res.Expired)
	requireExpired(t, f.row(t, tenant, purged))
	require.Equal(t, "completed", f.row(t, tenant, ended).status, "the probe only reads")
}

// A probe only counts when Temporal holds it: an ended row Temporal does not
// know proves nothing either.
func TestReconcileRuns_AProbeTemporalDoesNotKnowProvesNothing(t *testing.T) {
	f := newReconcileFixture(t)
	tenant, user := f.tenant(t)
	purged := f.seedRun(t, tenant, user, "running", "run-purged")
	f.startedAgo(t, tenant, purged, 10*24*time.Hour)
	f.endedRecently(t, tenant, user, "run-ended-unknown")

	res, err := f.r.Reconcile(f.ctx)

	require.NoError(t, err)
	require.Zero(t, res.Expired)
	requireStillRunning(t, f.row(t, tenant, purged))
}

// Without the namespace's retention there is no age that proves a purge.
func TestReconcileRuns_PurgedLookingRunStaysWhenTheNamespaceCannotBeRead(t *testing.T) {
	for name, set := range map[string]func(*fakeTemporal){
		"describe fails": func(ft *fakeTemporal) { ft.nsErr = serviceerror.NewUnavailable("frontend down") },
		"no retention":   func(ft *fakeTemporal) { ft.retention = 0 },
	} {
		t.Run(name, func(t *testing.T) {
			f := newReconcileFixture(t)
			set(f.temporal)
			tenant, user := f.tenant(t)
			f.liveRun(t, tenant, user)
			purged := f.seedRun(t, tenant, user, "running", "run-purged")
			f.startedAgo(t, tenant, purged, 365*24*time.Hour)

			res, err := f.r.Reconcile(f.ctx)

			require.NoError(t, err)
			require.Zero(t, res.Expired)
			require.Equal(t, 1, res.Unknown)
			requireStillRunning(t, f.row(t, tenant, purged))
		})
	}
}

// The retention is Temporal's, not a constant here: with 30 days a 10-day-old
// row is too young, and a 40-day-old one is not.
func TestReconcileRuns_AgeIsMeasuredAgainstTheNamespaceRetention(t *testing.T) {
	f := newReconcileFixture(t)
	f.temporal.retention = 30 * 24 * time.Hour
	tenant, user := f.tenant(t)
	f.liveRun(t, tenant, user)
	young := f.seedRun(t, tenant, user, "running", "run-young")
	f.startedAgo(t, tenant, young, 10*24*time.Hour)
	inMargin := f.seedRun(t, tenant, user, "running", "run-margin")
	f.startedAgo(t, tenant, inMargin, 30*24*time.Hour+time.Hour) // past retention, not past the margin
	old := f.seedRun(t, tenant, user, "running", "run-old")
	f.startedAgo(t, tenant, old, 40*24*time.Hour)

	res, err := f.r.Reconcile(f.ctx)

	require.NoError(t, err)
	require.Equal(t, 1, res.Expired)
	require.Equal(t, 2, res.Unknown)
	requireStillRunning(t, f.row(t, tenant, young))
	requireStillRunning(t, f.row(t, tenant, inMargin))
	requireExpired(t, f.row(t, tenant, old))
}

// Only NotFound expires a row: a run Temporal could not be asked about, however
// old, stays as it is.
func TestReconcileRuns_AnUnreadableOldRunIsNotExpired(t *testing.T) {
	f := newReconcileFixture(t)
	tenant, user := f.tenant(t)
	f.liveRun(t, tenant, user)
	unreadable := f.seedRun(t, tenant, user, "running", "run-unreadable")
	f.startedAgo(t, tenant, unreadable, 365*24*time.Hour)
	f.temporal.runs[workflowIDOf(unreadable)] = fakeRun{askErr: serviceerror.NewUnavailable("shard busy")}

	res, err := f.r.Reconcile(f.ctx)

	require.NoError(t, err)
	require.Zero(t, res.Expired)
	require.Equal(t, 1, res.Errors)
	requireStillRunning(t, f.row(t, tenant, unreadable))
}
