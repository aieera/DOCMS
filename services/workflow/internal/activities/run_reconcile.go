// RunReconciler closes workflow_instances rows whose Temporal run is over.
//
// A run writes its own end (FinishInstance), and nothing else ever will: a run
// that ended before that activity existed, or that used up its retries, says
// 'running' for good and its document shows In progress. Migration 000117
// closed the ones the data could prove; only Temporal knows the rest.
//
// It is read-mostly and safe to run at any time, on any number of replicas: a
// row closes only when Temporal says the run is closed, closeRun leaves a closed
// row alone, and a live run is not touched.
//
// A run Temporal no longer holds (NotFound) is the hard case: retention forgets
// a closed run, but NotFound is also what a wrong address or namespace gives for
// every live run. Such a row closes, as outcome 'expired', only when all three
// hold (expirePurged):
//
//   - Temporal answered NotFound for it;
//   - the same pass proved this Temporal holds this deployment's runs: it
//     answered for one of our run ids, an open run's or a recently ended one's
//     (a run our rows say ended well inside the retention must still be there);
//   - the row started longer ago than the namespace's retention, read from
//     Temporal, plus purgedRunMargin. A run is purged no sooner than retention
//     after it closed, and it closed after it started.
//
// Anything short of that is left and counted as Unknown.
package activities

import (
	"context"
	"errors"
	"fmt"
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

// purgedRunMargin is how far past the namespace's retention a row must have
// started before a NotFound closes it: room for clock skew and for a run that
// took a while to close.
const purgedRunMargin = 72 * time.Hour

// maxAddressProbes bounds how many recently ended runs a pass asks about when
// no open run proved the address.
const maxAddressProbes = 5

// OutcomeExpired is the outcome of a run whose history Temporal purged before
// the row heard how it ended. Not approved, not rejected: unknown.
const OutcomeExpired = "expired"

// TemporalRunsFor reads the runs of namespace through c, the client the runs
// were started with.
func TemporalRunsFor(c client.Client, namespace string) TemporalRuns {
	return clientRuns{Client: c, namespace: namespace}
}

type clientRuns struct {
	client.Client
	namespace string
}

func (c clientRuns) DescribeNamespace(ctx context.Context) (*workflowservice.DescribeNamespaceResponse, error) {
	return c.WorkflowService().DescribeNamespace(ctx, &workflowservice.DescribeNamespaceRequest{Namespace: c.namespace})
}

// TemporalRuns is what the reconciler reads from Temporal: the runs, and the
// namespace they live in (for its retention).
type TemporalRuns interface {
	DescribeWorkflowExecution(ctx context.Context, workflowID, runID string) (*workflowservice.DescribeWorkflowExecutionResponse, error)
	GetWorkflow(ctx context.Context, workflowID, runID string) client.WorkflowRun
	DescribeNamespace(ctx context.Context) (*workflowservice.DescribeNamespaceResponse, error)
}

// RunReconciler is a separate type, not an Activities method: the worker
// registers every exported method of Activities as an activity.
type RunReconciler struct {
	Activities *Activities
	Temporal   TemporalRuns
}

// ReconcileResult counts one pass. Open is every row checked; Unknown is those
// Temporal no longer holds; Errors is those that could not be read or closed.
type ReconcileResult struct{ Open, Closed, Expired, Unknown, Errors int }

// Run reconciles now, then every interval, until ctx ends.
func (r *RunReconciler) Run(ctx context.Context, every time.Duration) {
	log := r.Activities.Log
	for {
		res, err := r.Reconcile(ctx)
		if err != nil && ctx.Err() == nil {
			log.Error().Err(err).Msg("run reconcile failed")
		}
		if res.Closed > 0 || res.Expired > 0 || res.Unknown > 0 || res.Errors > 0 {
			log.Warn().Int("open", res.Open).Int("closed", res.Closed).Int("expired", res.Expired).
				Int("unknown_to_temporal", res.Unknown).Int("errors", res.Errors).Msg("run reconcile")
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
	var pass reconcilePass
	for _, tenant := range tenants {
		runs, err := r.openRuns(ctx, tenant)
		if err != nil {
			r.Activities.Log.Error().Err(err).Str("tenant", tenant.String()).Msg("run reconcile: list open runs")
			res.Errors++
			continue
		}
		for _, run := range runs {
			res.Open++
			r.reconcileRun(ctx, tenant.String(), run, &res, &pass)
		}
	}
	r.expirePurged(ctx, tenants, &pass, &res)
	return res, nil
}

type openRun struct {
	instanceID, runID string
	startedAt         time.Time
}

// goneRun is an open row whose run Temporal answered NotFound for.
type goneRun struct {
	tenantID string
	run      openRun
}

// reconcilePass is what one pass learned about Temporal.
type reconcilePass struct {
	// answered: Temporal described one of this deployment's runs, so it is
	// the Temporal those runs were started on.
	answered bool
	gone     []goneRun
}

// openRuns lists the rows that say a run is open and name its Temporal run.
// temporal_workflow_id holds the run id; the workflow id is "wf-" + the row's.
func (r *RunReconciler) openRuns(ctx context.Context, tenant uuid.UUID) ([]openRun, error) {
	var out []openRun
	err := database.WithTenantTx(ctx, r.Activities.Pool, tenant, func(tx pgx.Tx) error {
		rows, err := tx.Query(ctx, `
			SELECT id::text, temporal_workflow_id, started_at FROM workflow_instances
			 WHERE tenant_id = $1 AND temporal_workflow_id IS NOT NULL
			   AND status NOT IN ('completed', 'failed', 'cancelled')`, tenant)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var run openRun
			if err := rows.Scan(&run.instanceID, &run.runID, &run.startedAt); err != nil {
				return err
			}
			out = append(out, run)
		}
		return rows.Err()
	})
	return out, err
}

func (r *RunReconciler) reconcileRun(ctx context.Context, tenantID string, run openRun, res *ReconcileResult, pass *reconcilePass) {
	log := r.Activities.Log
	callCtx, cancel := context.WithTimeout(ctx, reconcileCallTimeout)
	defer cancel()
	end, err := r.endOf(callCtx, "wf-"+run.instanceID, run.runID)
	var gone *serviceerror.NotFound
	switch {
	case errors.As(err, &gone):
		pass.gone = append(pass.gone, goneRun{tenantID: tenantID, run: run})
	case err != nil:
		log.Warn().Err(err).Str("instance", run.instanceID).Msg("run reconcile: read run")
		res.Errors++
	case end == nil: // live
		pass.answered = true
	default:
		pass.answered = true
		if err := r.Activities.closeRun(ctx, tenantID, run.instanceID, end.outcome, end.detail, end.at); err != nil {
			log.Warn().Err(err).Str("instance", run.instanceID).Msg("run reconcile: close run")
			res.Errors++
			return
		}
		res.Closed++
	}
}

// expirePurged closes, as OutcomeExpired, the rows of the pass's NotFound runs
// that the three rules in the package comment prove are purged, and counts the
// rest as Unknown. It never reaches a run Temporal answered for.
func (r *RunReconciler) expirePurged(ctx context.Context, tenants []uuid.UUID, pass *reconcilePass, res *ReconcileResult) {
	if len(pass.gone) == 0 {
		return
	}
	log := r.Activities.Log
	retention, err := r.namespaceRetention(ctx)
	if err != nil || retention <= 0 {
		log.Warn().Err(err).Int("runs", len(pass.gone)).
			Msg("run reconcile: namespace retention unknown; runs Temporal does not hold are left open")
		res.Unknown += len(pass.gone)
		return
	}
	if !pass.answered && !r.probeAddress(ctx, tenants, retention) {
		log.Warn().Int("runs", len(pass.gone)).
			Msg("run reconcile: Temporal answered for none of this deployment's runs; runs it does not hold are left open")
		res.Unknown += len(pass.gone)
		return
	}
	now := time.Now().UTC()
	cutoff := now.Add(-(retention + purgedRunMargin))
	detail := fmt.Sprintf("Temporal no longer holds this run: its history was purged after the namespace's %s retention, "+
		"so how it ended was never recorded", retention)
	for _, g := range pass.gone {
		if !g.run.startedAt.Before(cutoff) {
			res.Unknown++
			continue
		}
		if err := r.Activities.closeRun(ctx, g.tenantID, g.run.instanceID, OutcomeExpired, detail, now); err != nil {
			log.Warn().Err(err).Str("instance", g.run.instanceID).Msg("run reconcile: close expired run")
			res.Errors++
			continue
		}
		res.Expired++
	}
}

// namespaceRetention is how long the namespace keeps a closed run, as
// Temporal reports it.
func (r *RunReconciler) namespaceRetention(ctx context.Context) (time.Duration, error) {
	callCtx, cancel := context.WithTimeout(ctx, reconcileCallTimeout)
	defer cancel()
	desc, err := r.Temporal.DescribeNamespace(callCtx)
	if err != nil {
		return 0, err
	}
	ttl := desc.GetConfig().GetWorkflowExecutionRetentionTtl()
	if ttl == nil {
		return 0, nil
	}
	return ttl.AsDuration(), nil
}

// probeAddress asks Temporal about runs whose rows ended within the last half
// of the retention, which it must still hold, and reports whether it described
// one. A probe it does not know proves nothing either way.
func (r *RunReconciler) probeAddress(ctx context.Context, tenants []uuid.UUID, retention time.Duration) bool {
	since := time.Now().UTC().Add(-retention / 2)
	asked := 0
	for _, tenant := range tenants {
		if asked >= maxAddressProbes {
			return false
		}
		var probes []openRun
		err := database.WithTenantTx(ctx, r.Activities.Pool, tenant, func(tx pgx.Tx) error {
			rows, err := tx.Query(ctx, `
				SELECT id::text, temporal_workflow_id FROM workflow_instances
				 WHERE tenant_id = $1 AND temporal_workflow_id IS NOT NULL
				   AND status IN ('completed', 'failed', 'cancelled')
				   AND completed_at > $2
				 ORDER BY completed_at DESC
				 LIMIT $3`, tenant, since, maxAddressProbes-asked)
			if err != nil {
				return err
			}
			defer rows.Close()
			for rows.Next() {
				var p openRun
				if err := rows.Scan(&p.instanceID, &p.runID); err != nil {
					return err
				}
				probes = append(probes, p)
			}
			return rows.Err()
		})
		if err != nil {
			r.Activities.Log.Warn().Err(err).Str("tenant", tenant.String()).Msg("run reconcile: list address probes")
			continue
		}
		for _, p := range probes {
			asked++
			callCtx, cancel := context.WithTimeout(ctx, reconcileCallTimeout)
			_, err := r.Temporal.DescribeWorkflowExecution(callCtx, "wf-"+p.instanceID, p.runID)
			cancel()
			if err == nil {
				return true
			}
		}
	}
	return false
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
