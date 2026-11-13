// How an approval run ends. The QA run's Temporal execution closed as
// Completed while its workflow_instances row said 'running' for good: nothing
// wrote the row. Each test here drives one way a run can end and pins both
// sides of it: the document's state and the run's record.
package workflows

import (
	"errors"
	"testing"
	"time"

	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"
	"go.temporal.io/sdk/temporal"
	"go.temporal.io/sdk/testsuite"
	"go.temporal.io/sdk/workflow"

	"github.com/aieera/sedoc/services/workflow/internal/model"
)

func newEndRecorder() *lifecycleRecorder {
	return &lifecycleRecorder{recordingActivities: newRecorder()}
}

// signalAt sends each signal one second after the last.
func signalAt(env *testsuite.TestWorkflowEnvironment, signals ...model.StepSignal) {
	for i, s := range signals {
		env.RegisterDelayedCallback(func() {
			env.SignalWorkflow(StepCompletedSignal, s)
		}, time.Duration(i+1)*time.Second)
	}
}

func approvalInput(steps ...model.Step) model.ApprovalInput {
	return model.ApprovalInput{TenantID: "t", InstanceID: "i", DocumentID: "d", InitiatedBy: "initiator", Steps: steps}
}

func step(id, assignee string) model.Step {
	return model.Step{ID: id, Name: id, Type: "approval", AssigneeID: assignee, SLAHours: 24}
}

func approve(actor string) model.StepSignal {
	return model.StepSignal{Outcome: "approve", ActorID: actor}
}
func reject(actor string) model.StepSignal {
	return model.StepSignal{Outcome: "reject", ActorID: actor}
}

func resultOf(t *testing.T, env *testsuite.TestWorkflowEnvironment) string {
	t.Helper()
	require.True(t, env.IsWorkflowCompleted())
	require.NoError(t, env.GetWorkflowError())
	var out string
	require.NoError(t, env.GetWorkflowResult(&out))
	return out
}

func TestRunEnd_SingleStepApproved(t *testing.T) {
	rec := newEndRecorder()
	env := newLifecycleEnv(rec)
	signalAt(env, approve("legal"))

	env.ExecuteWorkflow(ApprovalWorkflow, approvalInput(step("s1", "legal")))

	require.Equal(t, "approved", resultOf(t, env))
	require.Equal(t, []string{"active"}, rec.lifecycle)
	require.Equal(t, []string{"approved"}, rec.finished, "the run's record must close, not stay 'running'")
}

func TestRunEnd_MultiStepClosesOnceAfterTheLastStep(t *testing.T) {
	rec := newEndRecorder()
	env := newLifecycleEnv(rec)
	signalAt(env, approve("legal"), approve("cfo"), approve("ceo"))

	env.ExecuteWorkflow(ApprovalWorkflow, approvalInput(step("s1", "legal"), step("s2", "cfo"), step("s3", "ceo")))

	require.Equal(t, "approved", resultOf(t, env))
	require.Equal(t, []string{"legal", "cfo", "ceo"}, rec.tasksCreated)
	require.Equal(t, []string{"active"}, rec.lifecycle, "one state change, at the end")
	require.Equal(t, []string{"approved"}, rec.finished)
}

func TestRunEnd_RejectedAtTheSecondStep(t *testing.T) {
	rec := newEndRecorder()
	env := newLifecycleEnv(rec)
	signalAt(env, approve("legal"), reject("cfo"))

	env.ExecuteWorkflow(ApprovalWorkflow, approvalInput(step("s1", "legal"), step("s2", "cfo"), step("s3", "ceo")))

	require.Equal(t, "rejected", resultOf(t, env))
	require.Equal(t, []string{"legal", "cfo"}, rec.tasksCreated, "the third step never starts")
	require.Equal(t, []string{"draft"}, rec.lifecycle)
	require.Equal(t, []string{"rejected"}, rec.finished)
	completed, ok := rec.find("dms.workflow.completed.v1")
	require.True(t, ok, "a rejected run ends too; got %v", rec.subjects())
	require.Equal(t, "rejected", completed.data["outcome"])
}

func TestRunEnd_RecalledByTheInitiator(t *testing.T) {
	rec := newEndRecorder()
	env := newLifecycleEnv(rec)
	signalAt(env, model.StepSignal{Outcome: "recall", ActorID: "initiator"})

	env.ExecuteWorkflow(ApprovalWorkflow, approvalInput(step("s1", "legal")))

	require.Equal(t, "recalled", resultOf(t, env))
	require.Equal(t, []string{"draft"}, rec.lifecycle)
	require.Equal(t, []string{"recalled"}, rec.finished)
	_, ok := rec.find("dms.workflow.recalled.v1")
	require.True(t, ok, "got %v", rec.subjects())
}

// A branch's rejection used to return without touching the document, which
// stayed In review for good.
func TestRunEnd_RejectedInsideAConditionalBranch(t *testing.T) {
	rec := newEndRecorder()
	rec.regoResponses["true"] = true
	env := newLifecycleEnv(rec)
	signalAt(env, reject("vp"))

	env.ExecuteWorkflow(ApprovalWorkflow, approvalInput(model.Step{
		ID: "gate", Type: "conditional", ConditionRego: "true",
		OnTrue: []model.Step{step("vp-approval", "vp")},
	}))

	require.Equal(t, "rejected", resultOf(t, env))
	require.Equal(t, []string{"draft"}, rec.lifecycle)
	require.Equal(t, []string{"rejected"}, rec.finished)
}

func TestRunEnd_RecalledInsideAConditionalBranch(t *testing.T) {
	rec := newEndRecorder()
	rec.regoResponses["true"] = true
	env := newLifecycleEnv(rec)
	signalAt(env, model.StepSignal{Outcome: "recall", ActorID: "initiator"})

	env.ExecuteWorkflow(ApprovalWorkflow, approvalInput(model.Step{
		ID: "gate", Type: "conditional", ConditionRego: "true",
		OnTrue: []model.Step{step("vp-approval", "vp")},
	}))

	require.Equal(t, "recalled", resultOf(t, env))
	require.Equal(t, []string{"draft"}, rec.lifecycle)
	require.Equal(t, []string{"recalled"}, rec.finished)
}

// An SLA that expires with nobody to escalate to is a rejection.
func TestRunEnd_ExpiredWithNoEscalationTarget(t *testing.T) {
	rec := newEndRecorder()
	env := newLifecycleEnv(rec)

	env.ExecuteWorkflow(ApprovalWorkflow, approvalInput(step("s1", "legal")))

	require.Equal(t, "rejected", resultOf(t, env))
	require.Equal(t, []string{"draft"}, rec.lifecycle)
	require.Equal(t, []string{"rejected"}, rec.finished)
	require.Equal(t, []string{"expired"}, rec.completed, "the task must not outlive the run in My tasks")
}

// The approver the SLA ran out on is done: their task closes before the next
// one opens. CompleteTask closes the oldest pending task, so a task left open
// here would take the escalated approver's decision and leave theirs pending.
func TestRunEnd_EscalationClosesTheExpiredTask(t *testing.T) {
	rec := newEndRecorder()
	env := newLifecycleEnv(rec)
	s := step("s1", "legal")
	s.EscalateToID = "boss"
	env.RegisterDelayedCallback(func() {
		env.SignalWorkflow(StepCompletedSignal, approve("boss"))
	}, 25*time.Hour)

	env.ExecuteWorkflow(ApprovalWorkflow, approvalInput(s))

	require.Equal(t, "approved", resultOf(t, env))
	require.Equal(t, []string{"legal", "boss"}, rec.tasksCreated)
	require.Equal(t, []string{"escalated", "approved"}, rec.completed)
}

// A run started before the change replays its expiry without the new command.
func TestRunEnd_PreChangeHistoryKeepsItsExpiredTaskOpen(t *testing.T) {
	rec := newEndRecorder()
	env := newLifecycleEnv(rec)
	env.OnGetVersion(taskExpiryChangeID, workflow.DefaultVersion, 1).Return(workflow.DefaultVersion)

	env.ExecuteWorkflow(ApprovalWorkflow, approvalInput(step("s1", "legal")))

	require.Equal(t, "rejected", resultOf(t, env))
	require.Empty(t, rec.completed)
}

// A cancelled run used to take the timer's cancellation for an SLA expiry,
// then fail every activity on the cancelled context: the task stayed in the
// approver's inbox and the document stayed In review.
func TestRunEnd_CancelledWhileWaitingForTheApprover(t *testing.T) {
	rec := newEndRecorder()
	env := newLifecycleEnv(rec)
	env.RegisterDelayedCallback(env.CancelWorkflow, time.Second)

	env.ExecuteWorkflow(ApprovalWorkflow, approvalInput(step("s1", "legal")))

	require.True(t, env.IsWorkflowCompleted())
	var canceled *temporal.CanceledError
	require.Truef(t, errors.As(env.GetWorkflowError(), &canceled), "err = %v", env.GetWorkflowError())
	require.Equal(t, []string{"cancelled"}, rec.completed, "the pending task must close")
	require.Equal(t, []string{"draft"}, rec.lifecycle)
	require.Equal(t, []string{"cancelled"}, rec.finished)
}

func TestRunEnd_NoTaskCouldBeCreated(t *testing.T) {
	rec := newEndRecorder()
	rec.createTaskErr = temporal.NewNonRetryableApplicationError("no such user", "FK", nil)
	env := newLifecycleEnv(rec)

	env.ExecuteWorkflow(ApprovalWorkflow, approvalInput(step("s1", "ghost"), step("s2", "cfo")))

	require.True(t, env.IsWorkflowCompleted())
	require.Error(t, env.GetWorkflowError(), "the run failed; it must not read as a success")
	require.Equal(t, []string{"ghost"}, rec.tasksCreated, "no waiting on a task nobody can see, and no next step")
	require.Equal(t, []string{"draft"}, rec.lifecycle)
	require.Equal(t, []string{"failed"}, rec.finished)
	require.Contains(t, rec.finishDetail[0], "s1")
}

func TestRunEnd_ConditionThatCannotBeEvaluated(t *testing.T) {
	rec := newEndRecorder()
	env := newLifecycleEnv(rec)
	env.OnActivity("EvaluateCondition", mock.Anything, mock.Anything, mock.Anything, mock.Anything).
		Return(false, temporal.NewNonRetryableApplicationError("bad expression", "Expr", nil))

	env.ExecuteWorkflow(ApprovalWorkflow, approvalInput(model.Step{ID: "gate", Type: "condition", Condition: "nonsense("}))

	require.True(t, env.IsWorkflowCompleted())
	require.Error(t, env.GetWorkflowError())
	require.Equal(t, []string{"draft"}, rec.lifecycle)
	require.Equal(t, []string{"failed"}, rec.finished)
}

// A run started before this change and still open replays without the new
// commands: no version marker, so the old path.
func TestRunEnd_PreChangeHistoryKeepsTheOldCommands(t *testing.T) {
	rec := newEndRecorder()
	env := newLifecycleEnv(rec)
	env.OnGetVersion(runEndChangeID, workflow.DefaultVersion, 1).Return(workflow.DefaultVersion)
	signalAt(env, reject("legal"))

	env.ExecuteWorkflow(ApprovalWorkflow, approvalInput(step("s1", "legal")))

	require.Equal(t, "rejected", resultOf(t, env))
	require.Equal(t, []string{"draft"}, rec.lifecycle)
	require.Empty(t, rec.finished)
	require.Empty(t, rec.subjects(), "the old path publishes nothing on a rejection")
}

// A pre-change run whose CreateTask failed reads DefaultVersion at that site on
// replay. The SDK caches a version per change id, so with one id shared the end
// of the run read the same cached value: no FinishInstance, and the row said
// running for good. Each site now has its own id.
func TestRunEnd_PreChangeRunWhoseTaskFailed_StillClosesItsRecord(t *testing.T) {
	rec := newEndRecorder()
	rec.createTaskErr = temporal.NewNonRetryableApplicationError("no such user", "FK", nil)
	env := newLifecycleEnv(rec)
	env.OnGetVersion(noTaskChangeID, workflow.DefaultVersion, 1).Return(workflow.DefaultVersion)

	env.ExecuteWorkflow(ApprovalWorkflow, approvalInput(step("s1", "ghost")))

	require.Equal(t, "rejected", resultOf(t, env), "the old path waits out the SLA")
	require.Equal(t, []string{"draft"}, rec.lifecycle)
	require.Equal(t, []string{"rejected"}, rec.finished)
}

// A database outage must not cost the document its decision: the write is
// retried well past what three attempts covered.
func TestRunEnd_LifecycleWriteOutlastsAnOutage(t *testing.T) {
	rec := newEndRecorder()
	rec.lifecycleFailures = 20
	env := newLifecycleEnv(rec)
	signalAt(env, approve("legal"))

	env.ExecuteWorkflow(ApprovalWorkflow, approvalInput(step("s1", "legal")))

	require.Equal(t, "approved", resultOf(t, env))
	require.Len(t, rec.lifecycle, 21)
	require.Equal(t, []string{"approved"}, rec.finished)
}

// When the write never lands, the run must not read as a success while the
// document sits In review: it fails, says why, and the audit trail hears of it.
func TestRunEnd_LifecycleWriteThatNeverLands_FailsTheRun(t *testing.T) {
	rec := newEndRecorder()
	rec.lifecycleErr = errors.New("connection refused")
	env := newLifecycleEnv(rec)
	signalAt(env, approve("legal"))

	env.ExecuteWorkflow(ApprovalWorkflow, approvalInput(step("s1", "legal")))

	require.True(t, env.IsWorkflowCompleted())
	require.Error(t, env.GetWorkflowError())
	require.Equal(t, []string{"failed"}, rec.finished)
	require.Contains(t, rec.finishDetail[0], "active", "the record says what did not happen")
	failed, ok := rec.find(SubjectWorkflowLifecycleFailed)
	require.True(t, ok, "got %v", rec.subjects())
	require.Equal(t, "d", failed.data["document_id"])
	require.Equal(t, "active", failed.data["target_state"])
}

func TestRunEnd_PreChangeHistoryWithAFailedWriteKeepsTheOldEnd(t *testing.T) {
	rec := newEndRecorder()
	rec.lifecycleErr = errors.New("connection refused")
	env := newLifecycleEnv(rec)
	env.OnGetVersion(runEndChangeID, workflow.DefaultVersion, 1).Return(workflow.DefaultVersion)
	env.OnGetVersion(lifecycleFailedChangeID, workflow.DefaultVersion, 1).Return(workflow.DefaultVersion)
	signalAt(env, approve("legal"))

	env.ExecuteWorkflow(ApprovalWorkflow, approvalInput(step("s1", "legal")))

	require.Equal(t, "approved", resultOf(t, env))
	_, ok := rec.find(SubjectWorkflowLifecycleFailed)
	require.False(t, ok)
	require.Empty(t, rec.finished)
}

// A cancel can land after the run has decided, while it is applying the
// outcome. On a context still connected to the run that refuses every activity
// left, and the record never closes.
func TestRunEnd_CancelLandingWhileTheOutcomeIsApplied(t *testing.T) {
	rec := newEndRecorder()
	env := newLifecycleEnv(rec)
	env.OnActivity("SetDocumentLifecycleForRun", mock.Anything, mock.Anything, mock.Anything, mock.Anything, mock.Anything).
		After(time.Minute).Return(nil)
	signalAt(env, approve("legal"))
	env.RegisterDelayedCallback(env.CancelWorkflow, 30*time.Second)

	env.ExecuteWorkflow(ApprovalWorkflow, approvalInput(step("s1", "legal")))

	require.Equal(t, "approved", resultOf(t, env))
	require.Equal(t, []string{"approved"}, rec.finished)
	_, ok := rec.find("dms.workflow.completed.v1")
	require.True(t, ok, "got %v", rec.subjects())
}

// The audit row hangs off the document, or it never reaches the document's
// trail, and it names the step (QA finding 5).
func TestStepTransition_NamesTheDocumentAndTheStep(t *testing.T) {
	for _, tc := range []struct {
		signal model.StepSignal
		want   string
	}{{approve("legal"), "approve"}, {reject("legal"), "reject"}} {
		rec := newEndRecorder()
		env := newLifecycleEnv(rec)
		signalAt(env, tc.signal)

		env.ExecuteWorkflow(ApprovalWorkflow, approvalInput(step("s1", "legal")))

		require.True(t, env.IsWorkflowCompleted())
		require.Len(t, rec.transitions, 1)
		got := rec.transitions[0]
		require.Equal(t, tc.want, got["outcome"])
		require.Equal(t, "d", got["document_id"])
		require.Equal(t, "s1", got["step_name"])
		require.Equal(t, "legal", got["actor_id"])
	}
}
