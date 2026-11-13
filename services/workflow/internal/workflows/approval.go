// Package workflows contains Temporal workflow definitions.
package workflows

import (
	"errors"
	"fmt"
	"time"

	"go.temporal.io/sdk/temporal"
	"go.temporal.io/sdk/workflow"

	"github.com/aieera/sedoc/services/workflow/internal/model"
)

const StepCompletedSignal = "step_completed"

// Change ids for the commands a pre-change history never recorded. One id per
// site: the SDK caches an id's version for the whole run, so a site replaying
// at DefaultVersion would pin every later site sharing its id to the old path.
const (
	// runEndChangeID versions the commands that close a run.
	runEndChangeID = "run-end"
	// noTaskChangeID versions ending a run whose approver got no task.
	noTaskChangeID = "run-end-no-task"
	// taskExpiryChangeID versions closing the task an SLA ran out on.
	taskExpiryChangeID = "task-expiry"
)

// How an approval run ends. The workflow's return value, and the outcome
// FinishInstance records on the run.
const (
	outcomeApproved  = "approved"
	outcomeRejected  = "rejected"
	outcomeRecalled  = "recalled"
	outcomeCancelled = "cancelled"
	outcomeFailed    = "failed"
)

// ApprovalWorkflow executes sequential approval steps. Each step waits for
// a signal or timeout. On reject the document reverts to draft. On full
// approval the document transitions to active. However the run ends, the
// document leaves In review and workflow_instances records the end
// (endApproval). A run that ends without that is RunReconciler's to close.
func ApprovalWorkflow(ctx workflow.Context, input model.ApprovalInput) (string, error) {
	logger := workflow.GetLogger(ctx)
	logger.Info("approval workflow started", "document", input.DocumentID, "steps", len(input.Steps))

	ao := workflow.ActivityOptions{
		StartToCloseTimeout: 30 * time.Second,
		RetryPolicy:         &temporal.RetryPolicy{MaximumAttempts: 3},
	}
	ctx = workflow.WithActivityOptions(ctx, ao)

	outcome, err := runApprovalSteps(ctx, input)
	return endApproval(ctx, input, outcome, err)
}

// runApprovalSteps walks the steps until one of them ends the run.
func runApprovalSteps(ctx workflow.Context, input model.ApprovalInput) (string, error) { //nolint:gocritic // hugeParam: read-only workflow input; value semantics keep replay free of aliasing
	for i, step := range input.Steps {
		// ADR 0064 — both `condition` (legacy) and `conditional` (new
		// schema type) take the conditional branch. ConditionRego (new)
		// uses OPA Rego; legacy Condition uses expr-lang.
		if step.Type == "condition" || step.Type == "conditional" {
			condResult, err := evaluateCondition(ctx, input, step)
			if temporal.IsCanceledError(err) {
				return outcomeCancelled, nil
			}
			if err != nil {
				return outcomeFailed, err
			}
			branch := step.OnFalse
			if condResult {
				branch = step.OnTrue
			}
			for _, s := range branch {
				if outcome, err := executeStep(ctx, input, i, s); outcome != outcomeApproved {
					return outcome, err
				}
			}
			continue
		}

		if outcome, err := executeStep(ctx, input, i, step); outcome != outcomeApproved {
			return outcome, err
		}
	}
	return outcomeApproved, nil
}

// endApproval applies the run's outcome to the document, then closes the
// run's record. It works on a disconnected context: a cancel, already in or
// landing during this, refuses every activity on the run's own, and the
// document still has to leave In review.
//
// A document that cannot be moved fails the run, whatever was decided: the
// record must not read as a success with the document stuck In review.
//
// Everything a pre-change run never did is gated on runEndChangeID, so a
// history recorded before it replays with the commands it recorded.
// GetVersion cannot make an OLD worker replay a NEW history; a rolling deploy
// still has to drain old workflow workers (see applyDocumentLifecycle).
func endApproval(ctx workflow.Context, input model.ApprovalInput, outcome string, runErr error) (string, error) { //nolint:gocritic // hugeParam: read-only workflow input; value semantics keep replay free of aliasing
	ctx, _ = workflow.NewDisconnectedContext(ctx)
	closesRun := workflow.GetVersion(ctx, runEndChangeID, workflow.DefaultVersion, 1) != workflow.DefaultVersion

	publish := func(subject string, data map[string]string) {
		data["instance_id"], data["document_id"] = input.InstanceID, input.DocumentID
		_ = workflow.ExecuteActivity(ctx, "PublishEvent", input.TenantID, subject, data).Get(ctx, nil)
	}
	var lifecycleErr error
	switch outcome {
	case outcomeApproved:
		lifecycleErr = applyDocumentLifecycle(ctx, input.TenantID, input.InstanceID, input.DocumentID, "active")
		if errors.Is(lifecycleErr, errRunClosed) {
			// Closed under it (new content during review): nothing was approved.
			outcome, lifecycleErr = outcomeCancelled, nil
			break
		}
		publish("dms.workflow.completed.v1", map[string]string{"outcome": outcomeApproved})
	case outcomeRejected:
		lifecycleErr = applyDocumentLifecycle(ctx, input.TenantID, input.InstanceID, input.DocumentID, "draft")
		if closesRun {
			publish("dms.workflow.completed.v1", map[string]string{"outcome": outcomeRejected})
		}
	case outcomeRecalled:
		lifecycleErr = applyDocumentLifecycle(ctx, input.TenantID, input.InstanceID, input.DocumentID, "draft")
		publish("dms.workflow.recalled.v1", map[string]string{})
	default: // cancelled, failed
		if closesRun {
			lifecycleErr = applyDocumentLifecycle(ctx, input.TenantID, input.InstanceID, input.DocumentID, "draft")
		}
	}

	if lifecycleErr != nil {
		outcome, runErr = outcomeFailed, errors.Join(runErr, lifecycleErr)
	}
	if closesRun {
		detail := ""
		if runErr != nil {
			detail = runErr.Error()
		}
		finishInstance(ctx, input, outcome, detail)
	}
	switch outcome {
	case outcomeCancelled:
		return outcome, temporal.NewCanceledError()
	case outcomeFailed:
		return outcome, runErr
	}
	return outcome, nil
}

// finishInstance writes the run's end to workflow_instances, the row every
// reader goes by. It outlasts a database blip: a lost write leaves the run
// reading In progress for good.
func finishInstance(ctx workflow.Context, input model.ApprovalInput, outcome, detail string) { //nolint:gocritic // hugeParam: read-only workflow input; value semantics keep replay free of aliasing
	ctx = workflow.WithActivityOptions(ctx, workflow.ActivityOptions{
		StartToCloseTimeout: 30 * time.Second,
		RetryPolicy: &temporal.RetryPolicy{
			InitialInterval: time.Second, BackoffCoefficient: 2,
			MaximumInterval: 30 * time.Second, MaximumAttempts: 10,
		},
	})
	if err := workflow.ExecuteActivity(ctx, "FinishInstance", input.TenantID, input.InstanceID, outcome, detail).Get(ctx, nil); err != nil {
		workflow.GetLogger(ctx).Error("could not record the end of the run",
			"instance", input.InstanceID, "outcome", outcome, "error", err)
	}
}

func executeStep(ctx workflow.Context, input model.ApprovalInput, idx int, step model.Step) (string, error) { //nolint:gocritic // hugeParam: read-only workflow input; value semantics keep replay free of aliasing
	logger := workflow.GetLogger(ctx)

	// ADR 0064 — resolve tenant-wide forwarding before creating the
	// task. ResolveAssignee returns the original id unchanged when no
	// active workflow_delegations row applies; otherwise the
	// delegate's id, plus the original delegator id for audit.
	intended := step.AssigneeID
	effective := intended
	delegatorOnAssign := ""
	delegationKindOnAssign := ""
	if intended != "" {
		var res activitiesAssigneeResolution
		if err := workflow.ExecuteActivity(ctx, "ResolveAssignee", input.TenantID, intended).Get(ctx, &res); err == nil && res.EffectiveID != "" {
			effective = res.EffectiveID
			delegatorOnAssign = res.DelegatorID
			delegationKindOnAssign = res.DelegationKind
		}
	}

	// With no task nobody can act, and waiting would only hold the document
	// In review until the SLA. A pre-change history carries on as it did.
	if err := workflow.ExecuteActivity(ctx, "CreateTask", input.TenantID, input.InstanceID, input.DocumentID, step.Name, effective).Get(ctx, nil); err != nil {
		if temporal.IsCanceledError(err) {
			return outcomeCancelled, nil
		}
		if workflow.GetVersion(ctx, noTaskChangeID, workflow.DefaultVersion, 1) != workflow.DefaultVersion {
			return outcomeFailed, fmt.Errorf("step %q: no task could be created for its approver: %w", stepLabel(step), err)
		}
	}
	_ = workflow.ExecuteActivity(ctx, "NotifyAssignee", input.TenantID, effective, input.DocumentID, step.Name).Get(ctx, nil)

	// SLAHours is the ADR 0064 field; TimeoutHours is the legacy one.
	// Either populates the timer; SLAHours wins when both set.
	timeoutHours := step.SLAHours
	if timeoutHours == 0 {
		timeoutHours = step.TimeoutHours
	}
	timeout := time.Duration(timeoutHours) * time.Hour
	if timeout <= 0 {
		timeout = 72 * time.Hour
	}

	signalCh := workflow.GetSignalChannel(ctx, StepCompletedSignal)
	timerCtx, timerCancel := workflow.WithCancel(ctx)
	timerFuture := workflow.NewTimer(timerCtx, timeout)

	// Wait for an AUTHORIZED decision (Epic 10 #1/#6). CompleteStep/signalStep do
	// NOT check entitlement, so a human StepSignal is honored here ONLY when it
	// targets THIS step AND comes from the party entitled to that outcome:
	// approve/reject/delegate must come from the assigned approver/delegate
	// (`effective`); recall must come from the initiator. Any other signal is
	// ignored and we keep waiting — so a random tenant member can no longer
	// settle (or self-approve) someone else's pending approval. The timer path is
	// a system-generated SLA outcome (no human actor) and is always honored.
	var signal model.StepSignal
	for {
		var got model.StepSignal
		timedOut, cancelled := false, false
		sel := workflow.NewSelector(ctx)
		sel.AddReceive(signalCh, func(ch workflow.ReceiveChannel, _ bool) {
			ch.Receive(ctx, &got)
		})
		sel.AddFuture(timerFuture, func(f workflow.Future) {
			// The run being cancelled cancels this timer too. That is not
			// the SLA running out.
			if temporal.IsCanceledError(f.Get(ctx, nil)) {
				cancelled = true
				return
			}
			timedOut = true
		})
		sel.Select(ctx)

		if cancelled {
			dctx, _ := workflow.NewDisconnectedContext(ctx)
			_ = workflow.ExecuteActivity(dctx, "CompleteTask", input.TenantID, input.InstanceID, idx, outcomeCancelled, "workflow cancelled").Get(dctx, nil)
			emitTransition(dctx, input, step, "cancel", "", "", "", idx, idx)
			return outcomeCancelled, nil
		}

		if timedOut {
			logger.Info("step timeout", "step", step.Name)
			// Translate SLA expiry into the configured outcome. on_expire
			// auto_approve / auto_reject lets a tenant route around an
			// unresponsive approver without involving a human.
			outcome := "escalate"
			switch step.OnExpire {
			case "auto_approve":
				outcome = "approve"
			case "auto_reject":
				outcome = "reject"
			}
			signal = model.StepSignal{StepIndex: idx, Outcome: outcome}
			break
		}

		// Authorize by ACTOR, not step index: only one step blocks on the signal
		// channel at a time, and binding the outcome to the entitled actor already
		// prevents a signal meant for a different step/approver from settling this
		// one (their id won't match `effective`). StepIndex is advisory only and
		// not reliably set by clients, so it is not gated.
		authorized := false
		switch got.Outcome {
		case "approve", "reject", "delegate":
			authorized = got.ActorID != "" && got.ActorID == effective
		case "recall":
			authorized = got.ActorID != "" && got.ActorID == input.InitiatedBy
		}
		if !authorized {
			logger.Warn("ignoring unauthorized workflow signal",
				"step", idx, "outcome", got.Outcome, "actor", got.ActorID, "assignee", effective)
			continue
		}
		signal = got
		break
	}
	timerCancel()

	switch signal.Outcome {
	case "approve":
		_ = workflow.ExecuteActivity(ctx, "CompleteTask", input.TenantID, input.InstanceID, idx, "approved", signal.Notes).Get(ctx, nil)
		emitTransition(ctx, input, step, "approve", signal.ActorID, delegatorOnAssign, delegationKindOnAssign, idx, idx+1)
		return outcomeApproved, nil
	case "reject":
		_ = workflow.ExecuteActivity(ctx, "CompleteTask", input.TenantID, input.InstanceID, idx, "rejected", signal.Notes).Get(ctx, nil)
		emitTransition(ctx, input, step, "reject", signal.ActorID, delegatorOnAssign, delegationKindOnAssign, idx, idx)
		return outcomeRejected, nil
	case "delegate":
		_ = workflow.ExecuteActivity(ctx, "DelegateTask", input.TenantID, input.InstanceID, idx, signal.DelegateTo).Get(ctx, nil)
		// Per-instance delegation. Audit row carries actor (the
		// delegator who clicked) and delegate (the target). Both
		// identities are visible in the audit trail per ADR 0064.
		emitTransition(ctx, input, step, "delegate", signal.ActorID, signal.DelegateTo, "per_instance", idx, idx)
		return executeStep(ctx, input, idx, model.Step{
			ID: step.ID, Name: step.Name, Type: "approval",
			AssigneeID: signal.DelegateTo,
			SLAHours:   step.SLAHours, TimeoutHours: step.TimeoutHours,
			EscalateToID: step.EscalateToID, OnExpire: step.OnExpire,
			Escalation: step.Escalation,
		})
	case "escalate":
		// ADR 0064 — manager-strategy escalation walks users.manager_id.
		// Falls back to the legacy escalate_to_id / Escalation.FixedTo
		// when manager_id isn't populated.
		nextAssignee := resolveEscalationTarget(ctx, input.TenantID, effective, step)
		// The task the SLA ran out on closes here. Left pending it would stay
		// in My tasks, and CompleteTask, which takes the oldest pending task,
		// would give it the next approver's decision.
		if workflow.GetVersion(ctx, taskExpiryChangeID, workflow.DefaultVersion, 1) != workflow.DefaultVersion {
			closedAs := "escalated"
			if nextAssignee == "" {
				closedAs = "expired"
			}
			_ = workflow.ExecuteActivity(ctx, "CompleteTask", input.TenantID, input.InstanceID, idx, closedAs, "SLA expired").Get(ctx, nil)
		}
		if nextAssignee == "" {
			emitTransition(ctx, input, step, "expire", "", delegatorOnAssign, delegationKindOnAssign, idx, idx)
			return outcomeRejected, nil // no escalation target → reject by ADR 0064 default
		}
		_ = workflow.ExecuteActivity(ctx, "NotifyAssignee", input.TenantID, nextAssignee, input.DocumentID, fmt.Sprintf("Escalated: %s", step.Name)).Get(ctx, nil)
		emitTransition(ctx, input, step, "escalate", "", nextAssignee, "", idx, idx)
		return executeStep(ctx, input, idx, model.Step{
			ID: step.ID, Name: step.Name + " (escalated)", Type: "approval",
			AssigneeID: nextAssignee,
			SLAHours:   timeoutHours * 2, // bump the timer for the escalated assignee
			OnExpire:   step.OnExpire, Escalation: decrementMax(step.Escalation),
		})
	case "recall":
		// ADR 0064 — initiator recalled BEFORE this approver acted.
		// The service-side gate (Service.RecallInstance) ensures we
		// only see this signal when no prior step has settled.
		_ = workflow.ExecuteActivity(ctx, "CompleteTask", input.TenantID, input.InstanceID, idx, "cancelled", "recalled by initiator").Get(ctx, nil)
		emitTransition(ctx, input, step, "recall", signal.ActorID, "", "", idx, idx)
		return outcomeRecalled, nil
	default:
		return outcomeApproved, nil
	}
}

// stepLabel is what a person calls a step: its name, else its id.
func stepLabel(step model.Step) string { //nolint:gocritic // hugeParam: read-only workflow input; value semantics keep replay free of aliasing
	if step.Name != "" {
		return step.Name
	}
	return step.ID
}

// activitiesAssigneeResolution mirrors activities.AssigneeResolution.
// Duplicated here so the workflow package doesn't import activities
// (which would create a cycle).
type activitiesAssigneeResolution struct {
	EffectiveID    string `json:"effective_id"`
	DelegatorID    string `json:"delegator_id,omitempty"`
	DelegationKind string `json:"delegation_kind,omitempty"`
}

// emitTransition is a small wrapper around the EmitStepTransition
// activity that builds the dual-id audit payload.
func emitTransition(ctx workflow.Context, input model.ApprovalInput, step model.Step, outcome, actor, delegator, kind string, fromStep, toStep int) { //nolint:gocritic // hugeParam: read-only workflow input; value semantics keep replay free of aliasing
	stepID := step.ID
	if stepID == "" {
		stepID = step.Name
	}
	_ = workflow.ExecuteActivity(ctx, "EmitStepTransition", input.TenantID, struct {
		InstanceID     string `json:"instance_id"`
		DocumentID     string `json:"document_id,omitempty"`
		StepID         string `json:"step_id"`
		StepName       string `json:"step_name,omitempty"`
		Outcome        string `json:"outcome"`
		ActorID        string `json:"actor_id"`
		DelegatorID    string `json:"delegator_id,omitempty"`
		DelegationKind string `json:"delegation_kind,omitempty"`
		FromStep       int    `json:"from_step"`
		ToStep         int    `json:"to_step"`
		At             string `json:"at"`
	}{
		InstanceID: input.InstanceID, DocumentID: input.DocumentID,
		StepID: stepID, StepName: stepLabel(step), Outcome: outcome,
		ActorID: actor, DelegatorID: delegator, DelegationKind: kind,
		FromStep: fromStep, ToStep: toStep,
	}).Get(ctx, nil)
}

// resolveEscalationTarget picks the next assignee per the step's
// escalation config. Manager strategy walks users.manager_id;
// fixed/chain fall back to legacy `escalate_to_id` when unset.
func resolveEscalationTarget(ctx workflow.Context, tenantID, currentAssignee string, step model.Step) string {
	if step.Escalation != nil {
		switch step.Escalation.Strategy {
		case "manager":
			levels := step.Escalation.MaxSteps
			if levels <= 0 {
				levels = 1
			}
			var next string
			if err := workflow.ExecuteActivity(ctx, "EscalateToManager", tenantID, currentAssignee, levels).Get(ctx, &next); err == nil && next != "" {
				return next
			}
			// Fall through to legacy fixed_to / escalate_to_id.
		case "fixed":
			if step.Escalation.FixedTo != "" {
				return step.Escalation.FixedTo
			}
		case "chain":
			if len(step.Escalation.Chain) > 0 {
				return step.Escalation.Chain[0]
			}
		}
	}
	return step.EscalateToID
}

// decrementMax returns a cloned escalation with MaxSteps reduced by
// one — used so the recursive escalate loop terminates after the
// configured number of hops.
func decrementMax(e *model.Escalation) *model.Escalation {
	if e == nil {
		return nil
	}
	out := *e
	if out.MaxSteps > 0 {
		out.MaxSteps--
	}
	if len(out.Chain) > 0 {
		out.Chain = out.Chain[1:]
	}
	return &out
}

// ParallelApprovalWorkflow runs multiple approvers concurrently.
func ParallelApprovalWorkflow(ctx workflow.Context, input model.ApprovalInput) (string, error) {
	if len(input.Steps) == 0 {
		return "approved", nil
	}
	step := input.Steps[0]
	mode := step.Mode
	if mode == "" {
		mode = "require_all"
	}

	approvers := step.Approvers
	if len(approvers) == 0 && step.AssigneeID != "" {
		approvers = []string{step.AssigneeID}
	}

	signalCh := workflow.GetSignalChannel(ctx, StepCompletedSignal)
	logger := workflow.GetLogger(ctx)
	approved := 0
	rejected := 0
	needed := len(approvers)
	if mode == "require_any" {
		needed = 1
	}

	// Only an ASSIGNED approver counts, and each counts at most ONCE (Epic 10
	// #1). Without this, any tenant member could send N approve signals to
	// satisfy a require_all quorum, or one approver could vote repeatedly.
	approverSet := make(map[string]bool, len(approvers))
	for _, a := range approvers {
		approverSet[a] = true
	}
	voted := make(map[string]bool, len(approvers))

	for len(voted) < len(approvers) {
		var signal model.StepSignal
		signalCh.Receive(ctx, &signal)
		if signal.ActorID == "" || !approverSet[signal.ActorID] || voted[signal.ActorID] {
			logger.Warn("ignoring unauthorized or duplicate parallel-approval signal",
				"actor", signal.ActorID, "outcome", signal.Outcome)
			continue
		}
		voted[signal.ActorID] = true
		if signal.Outcome == "approve" {
			approved++
		} else {
			rejected++
		}
		if mode == "require_any" && approved >= 1 {
			return "approved", nil
		}
		if mode == "require_all" && rejected > 0 {
			return "rejected", nil
		}
	}
	if approved >= needed {
		return "approved", nil
	}
	return "rejected", nil
}

// evaluateCondition dispatches between the legacy expr-lang activity
// and the ADR 0064 Rego activity based on which expression field is
// populated. Definitions saved via the new designer use ConditionRego;
// older definitions still use Condition.
func evaluateCondition(ctx workflow.Context, input model.ApprovalInput, step model.Step) (bool, error) {
	var result bool
	if step.ConditionRego != "" {
		err := workflow.ExecuteActivity(ctx, "EvaluateConditionRego", input.TenantID, input.DocumentID, step.ConditionRego).Get(ctx, &result)
		return result, err
	}
	err := workflow.ExecuteActivity(ctx, "EvaluateCondition", input.TenantID, input.DocumentID, step.Condition).Get(ctx, &result)
	return result, err
}
