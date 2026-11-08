// RunReconciler closes workflow_instances rows whose Temporal run is over.
//
// A run writes its own end (FinishInstance), and nothing else ever will: a run
// that ended before that activity existed, or that used up its retries, says
// 'running' for good and its document shows In progress. Migration 000117
// closed the ones the data could prove; only Temporal knows the rest.
//
// It is read-mostly and safe to run at any time, on any number of replicas: a
// row closes only when Temporal says the run is closed, closeRun leaves a closed
// row alone, and a live run is not touched. A run Temporal no longer holds
// (NotFound) is left too, and counted: retention forgets a closed run, but that
// answer is also what a wrong address or namespace gives for every live run.
package activities

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	enumspb "go.temporal.io/api/enums/v1"
	"go.temporal.io/api/serviceerror"
	"go.temporal.io/api/workflowservice/v1"
	"go.temporal.io/sdk/client"

	"github.com/aieera/sedoc/pkg/database"
)

// reconcileCallTimeout bounds what one run may cost a pass.
const reconcileCallTimeout = 30 * time.Second

// TemporalRuns is the slice of client.Client the reconciler reads.
type TemporalRuns interface {
	DescribeWorkflowExecution(ctx context.Context, workflowID, runID string) (*workflowservice.DescribeWorkflowExecutionResponse, error)
	GetWorkflow(ctx context.Context, workflowID, runID string) client.WorkflowRun
}

// RunReconciler is a separate type, not an Activities method: the worker
// registers every exported method of Activities as an activity.
type RunReconciler struct {
	Activities *Activities
	Temporal   TemporalRuns
}

// ReconcileResult counts one pass. Open is every row checked; Unknown is those
// Temporal no longer holds; Errors is those that could not be read or closed.
type ReconcileResult struct{ Open, Closed, Unknown, Errors int }

// Run reconciles now, then every interval, until ctx ends.
func (r *RunReconciler) Run(ctx context.Context, every time.Duration) {
	log := r.Activities.Log
	for {
		res, err := r.Reconcile(ctx)
		if err != nil && ctx.Err() == nil {
			log.Error().Err(err).Msg("run reconcile failed")
		}
		if res.Closed > 0 || res.Unknown > 0 || res.Errors > 0 {
			log.Warn().Int("open", res.Open).Int("closed", res.Closed).Int("unknown_to_temporal", res.Unknown).
				Int("errors", res.Errors).Msg("run reconcile")
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(every):
		}
	}
}

// Reconcile checks every tenant's open runs once. One tenant or run failing
// does not stop the pass. Tenants come from the organizations registry and each
// is read under its own app.current_tenant, so this works as dms_app; no
// transaction stays open across a Temporal call.
func (r *RunReconciler) Reconcile(ctx context.Context) (ReconcileResult, error) {
	var res ReconcileResult
	tenants, err := database.ListTenantIDs(ctx, r.Activities.Pool)
	if err != nil {
		return res, err
	}
	for _, tenant := range tenants {
		runs, err := r.openRuns(ctx, tenant)
		if err != nil {
			r.Activities.Log.Error().Err(err).Str("tenant", tenant.String()).Msg("run reconcile: list open runs")
			res.Errors++
			continue
		}
		for _, run := range runs {
			res.Open++
			r.reconcileRun(ctx, tenant.String(), run, &res)
		}
	}
	return res, nil
}

type openRun struct{ instanceID, runID string }

// openRuns lists the rows that say a run is open and name its Temporal run.
// temporal_workflow_id holds the run id; the workflow id is "wf-" + the row's.
func (r *RunReconciler) openRuns(ctx context.Context, tenant uuid.UUID) ([]openRun, error) {
	var out []openRun
	err := database.WithTenantTx(ctx, r.Activities.Pool, tenant, func(tx pgx.Tx) error {
		rows, err := tx.Query(ctx, `
			SELECT id::text, temporal_workflow_id FROM workflow_instances
			 WHERE tenant_id = $1 AND temporal_workflow_id IS NOT NULL
			   AND status NOT IN ('completed', 'failed', 'cancelled')`, tenant)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var run openRun
			if err := rows.Scan(&run.instanceID, &run.runID); err != nil {
				return err
			}
			out = append(out, run)
		}
		return rows.Err()
	})
	return out, err
}

func (r *RunReconciler) reconcileRun(ctx context.Context, tenantID string, run openRun, res *ReconcileResult) {
	log := r.Activities.Log
	callCtx, cancel := context.WithTimeout(ctx, reconcileCallTimeout)
	defer cancel()
	end, err := r.endOf(callCtx, "wf-"+run.instanceID, run.runID)
	var gone *serviceerror.NotFound
	switch {
	case errors.As(err, &gone):
		res.Unknown++
	case err != nil:
		log.Warn().Err(err).Str("instance", run.instanceID).Msg("run reconcile: read run")
		res.Errors++
	case end == nil: // live
	default:
		if err := r.Activities.closeRun(ctx, tenantID, run.instanceID, end.outcome, end.detail, end.at); err != nil {
			log.Warn().Err(err).Str("instance", run.instanceID).Msg("run reconcile: close run")
			res.Errors++
			return
		}
		res.Closed++
	}
}

type runEnd struct {
	outcome, detail string
	at              time.Time
}

// endOf is how the run ended, or nil if Temporal does not say it has.
func (r *RunReconciler) endOf(ctx context.Context, workflowID, runID string) (*runEnd, error) {
	desc, err := r.Temporal.DescribeWorkflowExecution(ctx, workflowID, runID)
	if err != nil {
		return nil, err
	}
	info := desc.GetWorkflowExecutionInfo()
	end := &runEnd{at: time.Now().UTC()}
	if closed := info.GetCloseTime(); closed != nil {
		end.at = closed.AsTime()
	}
	switch info.GetStatus() {
	case enumspb.WORKFLOW_EXECUTION_STATUS_COMPLETED:
		// The workflow's return value is the outcome FinishInstance records.
		if err := r.Temporal.GetWorkflow(ctx, workflowID, runID).Get(ctx, &end.outcome); err != nil {
			return nil, err
		}
	case enumspb.WORKFLOW_EXECUTION_STATUS_CANCELED:
		end.outcome = "cancelled"
	case enumspb.WORKFLOW_EXECUTION_STATUS_FAILED:
		end.outcome = "failed"
		if err := r.Temporal.GetWorkflow(ctx, workflowID, runID).Get(ctx, nil); err != nil {
			end.detail = err.Error()
		}
	case enumspb.WORKFLOW_EXECUTION_STATUS_TERMINATED:
		end.outcome, end.detail = "failed", "terminated in Temporal"
	case enumspb.WORKFLOW_EXECUTION_STATUS_TIMED_OUT:
		end.outcome, end.detail = "failed", "timed out in Temporal"
	default:
		return nil, nil
	}
	return end, nil
}
