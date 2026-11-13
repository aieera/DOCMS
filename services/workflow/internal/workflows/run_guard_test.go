// Hand-back decision 4: a run's approval applies to its document only while
// the run's own row is open. When new content arrives during review the
// document service closes the row in the version's transaction and moves the
// document back to draft; an approval that was already on its way must then
// end the run as cancelled, not promote content nobody approved.
// SetDocumentLifecycleForRun carries the run's id for that check. A history
// recorded before it keeps the old activity.
package workflows

import (
	"testing"

	"github.com/stretchr/testify/require"
	"go.temporal.io/sdk/temporal"
	"go.temporal.io/sdk/workflow"
)

func runClosedErr() error {
	return temporal.NewNonRetryableApplicationError("the run was closed", "RunClosed", nil)
}

func TestRunGuard_TheApprovalNamesItsRun(t *testing.T) {
	rec := newEndRecorder()
	env := newLifecycleEnv(rec)
	signalAt(env, approve("legal"))

	env.ExecuteWorkflow(ApprovalWorkflow, approvalInput(step("s1", "legal")))

	require.Equal(t, "approved", resultOf(t, env))
	require.Equal(t, []string{"active"}, rec.lifecycle)
	require.Equal(t, []string{"i"}, rec.lifecycleRuns, "the write carries the run, so it can refuse a closed one")
}

func TestRunGuard_AClosedRunEndsCancelledNotApproved(t *testing.T) {
	rec := newEndRecorder()
	rec.lifecycleErr = runClosedErr()
	env := newLifecycleEnv(rec)
	signalAt(env, approve("legal"))

	env.ExecuteWorkflow(ApprovalWorkflow, approvalInput(step("s1", "legal")))

	require.True(t, env.IsWorkflowCompleted())
	require.True(t, temporal.IsCanceledError(env.GetWorkflowError()), "got %v", env.GetWorkflowError())
	require.Equal(t, []string{"active"}, rec.lifecycle, "one attempt: the refusal is final")
	require.Equal(t, []string{"cancelled"}, rec.finished)
	_, ok := rec.find("dms.workflow.completed.v1")
	require.False(t, ok, "nothing was approved; got %v", rec.subjects())
}

// A rejection still goes back to draft through the guard: draft approves nothing.
func TestRunGuard_ARejectionStillReturnsToDraft(t *testing.T) {
	rec := newEndRecorder()
	env := newLifecycleEnv(rec)
	signalAt(env, reject("legal"))

	env.ExecuteWorkflow(ApprovalWorkflow, approvalInput(step("s1", "legal")))

	require.Equal(t, "rejected", resultOf(t, env))
	require.Equal(t, []string{"draft"}, rec.lifecycle)
	require.Equal(t, []string{"i"}, rec.lifecycleRuns)
}

func TestRunGuard_PreChangeHistoryKeepsTheOldActivity(t *testing.T) {
	rec := newEndRecorder()
	env := newLifecycleEnv(rec)
	env.OnGetVersion(runGuardChangeID, workflow.DefaultVersion, 1).Return(workflow.DefaultVersion)
	signalAt(env, approve("legal"))

	env.ExecuteWorkflow(ApprovalWorkflow, approvalInput(step("s1", "legal")))

	require.Equal(t, "approved", resultOf(t, env))
	require.Equal(t, []string{"active"}, rec.lifecycle)
	require.Empty(t, rec.lifecycleRuns, "a history recorded before the guard replays with SetDocumentLifecycle")
}
