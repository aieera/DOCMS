# workflow

Approval workflows on documents, backed by Temporal. Every approval
step is a durable activity; signals drive state transitions.

## Responsibilities

- Register `ApprovalWorkflow` + `ParallelApprovalWorkflow` on a
  Temporal worker.
- REST + Temporal activity pairs for task create / complete /
  delegate / notify / set-lifecycle / publish-event / evaluate-expr.
- Notify assignees through the outbox (see
  [03c remediation](../../docs/audit/remediation/03c-middleware-outbox.md)).
- Conditional branches via `expr-lang`.

## API surface

REST:

- `GET/POST /api/v1/workflows/definitions`
- `POST /api/v1/workflows/instances` — start
- `GET /api/v1/workflows/instances/{id}`
- `POST /api/v1/workflows/instances/{id}/signal` — approve/reject/delegate
- `POST /api/v1/workflows/instances/{id}/cancel`
- `GET /api/v1/workflows/tasks/mine`

Temporal task queue: `vaultdms-workflow`.

Outbox publishes:

- `dms.notify.workflow_assigned.v1`
- `dms.workflow.completed.v1` (`outcome`: approved or rejected)
- `dms.workflow.lifecycle_held.v1` (a decision a legal hold stopped)
- `dms.workflow.lifecycle_failed.v1` (a decision that never reached the
  document after a day of retries; the run ends `failed`)

A run writes its own end to `workflow_instances` (`FinishInstance`). A run that
ended without that is closed by `RunReconciler`, which checks open rows against
Temporal at start and every hour. It closes a row only when Temporal says the
run is closed, so it cannot reach a run past the namespace's retention.

## Dependencies

- **Temporal** server at `TEMPORAL_ADDR`.
- **Postgres** tables: `workflow_definitions`, `workflow_instances`,
  `workflow_tasks`, `outbox`.
- **NATS** stream `WORKFLOWS` (via outbox publisher).
- **document service** (activity calls `SetDocumentLifecycle`).

## Configuration

`SEDOC_DATABASE_URL`, `_NATS_URL`, `TEMPORAL_ADDR` (default
`temporal-frontend:7233`), `_HTTP_PORT`.

## Running locally

```bash
make up          # starts Temporal
( cd services/workflow && go run ./cmd/server )
```

## Testing

```bash
go test ./services/workflow/...
# Temporal-dependent workflow tests need testsuite.WorkflowTestSuite
# — deferred to a future remediation.
```

## Deployment

`deploy/helm/sedoc/templates/workflow/` — full 6-resource set.

## Metrics

- `http_requests_total{path=/api/v1/workflows*}`
- Temporal SDK's built-in metrics (workflow_started, activity_scheduled, etc.)
- `event_bus_published_total{topic=dms.workflow.*}`

## Troubleshooting

**Workflow instance stuck in running** — Temporal retries failed
activities forever by default; check the Temporal UI
(`http://localhost:8233`) for the instance's pending activities.

**Signal rejected: "signal not received by workflow"** — signal was
sent to a finished workflow id. Check the instance's state first.

**Outbox publisher errors: `nats: no response from stream`** — NATS
JetStream streams (the `WORKFLOWS` stream) aren't declared. On a
fresh stack, run `events.EnsureStreams` or let the service boot —
the `ConnectNATS` wrapper declares all defaults.
