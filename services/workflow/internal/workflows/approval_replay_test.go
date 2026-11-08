// Replays of histories recorded before the run-end change, through the real
// SDK replayer: a new command with no version gate fails these as
// nondeterministic, which is how an open run dies at deploy. The replayer stays
// in replay to the last event, so it cannot show a run going live after replay;
// TestRunEnd_PreChangeRunWhoseTaskFailed_StillClosesItsRecord covers that.
package workflows

import (
	"strconv"
	"testing"

	"github.com/stretchr/testify/require"
	commonpb "go.temporal.io/api/common/v1"
	enumspb "go.temporal.io/api/enums/v1"
	failurepb "go.temporal.io/api/failure/v1"
	historypb "go.temporal.io/api/history/v1"
	taskqueuepb "go.temporal.io/api/taskqueue/v1"
	"go.temporal.io/sdk/converter"
	"go.temporal.io/sdk/worker"

	"github.com/aieera/sedoc/services/workflow/internal/model"
)

func newApprovalReplayer() worker.WorkflowReplayer {
	replayer := worker.NewWorkflowReplayer()
	replayer.RegisterWorkflow(ApprovalWorkflow)
	return replayer
}

// A real approved run, recorded by the build before this change (ids scrubbed).
func TestReplay_ARealApprovedRunFromBeforeTheChange(t *testing.T) {
	require.NoError(t, newApprovalReplayer().ReplayWorkflowHistoryFromJSONFile(nil, "testdata/approval_pre_run_end_approved.json"))
}

// historyBuilder writes what the old build recorded, command by command. Event
// ids are what the SDK derives activity and timer ids from.
type historyBuilder struct {
	t      *testing.T
	events []*historypb.HistoryEvent
}

func (b *historyBuilder) add(kind enumspb.EventType, set func(e *historypb.HistoryEvent)) int64 {
	e := &historypb.HistoryEvent{EventId: int64(len(b.events) + 1), EventType: kind}
	if set != nil {
		set(e)
	}
	b.events = append(b.events, e)
	return e.EventId
}

func (b *historyBuilder) workflowTask() {
	scheduled := b.add(enumspb.EVENT_TYPE_WORKFLOW_TASK_SCHEDULED, nil)
	started := b.add(enumspb.EVENT_TYPE_WORKFLOW_TASK_STARTED, func(e *historypb.HistoryEvent) {
		e.Attributes = &historypb.HistoryEvent_WorkflowTaskStartedEventAttributes{
			WorkflowTaskStartedEventAttributes: &historypb.WorkflowTaskStartedEventAttributes{ScheduledEventId: scheduled},
		}
	})
	b.add(enumspb.EVENT_TYPE_WORKFLOW_TASK_COMPLETED, func(e *historypb.HistoryEvent) {
		e.Attributes = &historypb.HistoryEvent_WorkflowTaskCompletedEventAttributes{
			WorkflowTaskCompletedEventAttributes: &historypb.WorkflowTaskCompletedEventAttributes{
				ScheduledEventId: scheduled, StartedEventId: started,
			},
		}
	})
}

// activity records name running to its end, then the task that saw it end.
func (b *historyBuilder) activity(name string, failure *failurepb.Failure) {
	completed := int64(len(b.events))
	scheduled := b.add(enumspb.EVENT_TYPE_ACTIVITY_TASK_SCHEDULED, func(e *historypb.HistoryEvent) {
		e.Attributes = &historypb.HistoryEvent_ActivityTaskScheduledEventAttributes{
			ActivityTaskScheduledEventAttributes: &historypb.ActivityTaskScheduledEventAttributes{
				ActivityId:                   strconv.FormatInt(int64(len(b.events)+1), 10),
				ActivityType:                 &commonpb.ActivityType{Name: name},
				TaskQueue:                    &taskqueuepb.TaskQueue{Name: "vaultdms-workflow"},
				WorkflowTaskCompletedEventId: completed,
			},
		}
	})
	started := b.add(enumspb.EVENT_TYPE_ACTIVITY_TASK_STARTED, func(e *historypb.HistoryEvent) {
		e.Attributes = &historypb.HistoryEvent_ActivityTaskStartedEventAttributes{
			ActivityTaskStartedEventAttributes: &historypb.ActivityTaskStartedEventAttributes{ScheduledEventId: scheduled},
		}
	})
	if failure != nil {
		b.add(enumspb.EVENT_TYPE_ACTIVITY_TASK_FAILED, func(e *historypb.HistoryEvent) {
			e.Attributes = &historypb.HistoryEvent_ActivityTaskFailedEventAttributes{
				ActivityTaskFailedEventAttributes: &historypb.ActivityTaskFailedEventAttributes{
					Failure: failure, ScheduledEventId: scheduled, StartedEventId: started,
				},
			}
		})
	} else {
		b.add(enumspb.EVENT_TYPE_ACTIVITY_TASK_COMPLETED, func(e *historypb.HistoryEvent) {
			e.Attributes = &historypb.HistoryEvent_ActivityTaskCompletedEventAttributes{
				ActivityTaskCompletedEventAttributes: &historypb.ActivityTaskCompletedEventAttributes{
					ScheduledEventId: scheduled, StartedEventId: started,
				},
			}
		})
	}
	b.workflowTask()
}

// timerFires records the step's SLA running out.
func (b *historyBuilder) timerFires() {
	completed := int64(len(b.events))
	id := strconv.FormatInt(completed+1, 10)
	started := b.add(enumspb.EVENT_TYPE_TIMER_STARTED, func(e *historypb.HistoryEvent) {
		e.Attributes = &historypb.HistoryEvent_TimerStartedEventAttributes{
			TimerStartedEventAttributes: &historypb.TimerStartedEventAttributes{TimerId: id, WorkflowTaskCompletedEventId: completed},
		}
	})
	b.add(enumspb.EVENT_TYPE_TIMER_FIRED, func(e *historypb.HistoryEvent) {
		e.Attributes = &historypb.HistoryEvent_TimerFiredEventAttributes{
			TimerFiredEventAttributes: &historypb.TimerFiredEventAttributes{TimerId: id, StartedEventId: started},
		}
	})
	b.workflowTask()
}

func (b *historyBuilder) completed(result string) {
	payloads, err := converter.GetDefaultDataConverter().ToPayloads(result)
	require.NoError(b.t, err)
	b.add(enumspb.EVENT_TYPE_WORKFLOW_EXECUTION_COMPLETED, func(e *historypb.HistoryEvent) {
		e.Attributes = &historypb.HistoryEvent_WorkflowExecutionCompletedEventAttributes{
			WorkflowExecutionCompletedEventAttributes: &historypb.WorkflowExecutionCompletedEventAttributes{
				Result: payloads, WorkflowTaskCompletedEventId: int64(len(b.events)),
			},
		}
	})
}

func startedHistory(t *testing.T, input model.ApprovalInput) *historyBuilder {
	t.Helper()
	payloads, err := converter.GetDefaultDataConverter().ToPayloads(input)
	require.NoError(t, err)
	b := &historyBuilder{t: t}
	b.add(enumspb.EVENT_TYPE_WORKFLOW_EXECUTION_STARTED, func(e *historypb.HistoryEvent) {
		e.Attributes = &historypb.HistoryEvent_WorkflowExecutionStartedEventAttributes{
			WorkflowExecutionStartedEventAttributes: &historypb.WorkflowExecutionStartedEventAttributes{
				WorkflowType: &commonpb.WorkflowType{Name: "ApprovalWorkflow"},
				TaskQueue:    &taskqueuepb.TaskQueue{Name: "vaultdms-workflow"},
				Input:        payloads,
			},
		}
	})
	b.workflowTask()
	return b
}

// The population finding 2 is about: CreateTask failed, the old build waited
// out the SLA regardless, and with nobody to escalate to the run rejected.
func TestReplay_ARunWhoseTaskFailedBeforeTheChange(t *testing.T) {
	b := startedHistory(t, approvalInput(step("s1", "ghost")))
	b.activity("ResolveAssignee", nil)
	b.activity("CreateTask", &failurepb.Failure{Message: "no such user"})
	b.activity("NotifyAssignee", nil)
	b.timerFires()
	b.activity("EmitStepTransition", nil)
	b.activity("SetDocumentLifecycle", nil)
	b.completed("rejected")

	require.NoError(t, newApprovalReplayer().ReplayWorkflowHistory(nil, &historypb.History{Events: b.events}))
}

// An escalated run from before the change: the old build opened the next task
// with the expired one still pending.
func TestReplay_AnEscalatedRunFromBeforeTheChange(t *testing.T) {
	s := step("s1", "legal")
	s.EscalateToID = "boss"
	b := startedHistory(t, approvalInput(s))
	b.activity("ResolveAssignee", nil)
	b.activity("CreateTask", nil)
	b.activity("NotifyAssignee", nil)
	b.timerFires()
	b.activity("NotifyAssignee", nil)
	b.activity("EmitStepTransition", nil)
	b.activity("ResolveAssignee", nil)
	b.activity("CreateTask", nil)
	b.activity("NotifyAssignee", nil)
	b.timerFires()
	b.activity("EmitStepTransition", nil)
	b.activity("SetDocumentLifecycle", nil)
	b.completed("rejected")

	require.NoError(t, newApprovalReplayer().ReplayWorkflowHistory(nil, &historypb.History{Events: b.events}))
}
