//go:build integration

package service

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/rs/zerolog"
	"github.com/stretchr/testify/require"

	"github.com/aieera/sedoc/services/audit/internal/model"
	"github.com/aieera/sedoc/services/audit/internal/repository"
)

// A workflow step decision, as the workflow service's outbox delivers it,
// lands in the hash chain filed under the document with its decision and its
// actor: what the document's Activity tab and the admin audit log read.
func TestIngest_WorkflowStepDecisionReachesTheDocumentsTrail(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()
	pool := newAuditPool(ctx, t)
	svc := New(Config{Repo: repository.New(pool), Logger: zerolog.Nop()})

	tenant, instance, document, actor := uuid.NewString(), uuid.NewString(), uuid.NewString(), uuid.NewString()
	for _, outcome := range []string{"approve", "reject"} {
		env, err := json.Marshal(map[string]any{
			"id": uuid.NewString(), "type": "dms.workflow.step_transition.v1", "source": "workflow",
			"subject": "workflow_instance/" + instance, "tenantid": tenant, "specversion": "1.0",
			"data": map[string]any{
				"instance_id": instance, "document_id": document, "step_id": "s1", "step_name": "Legal",
				"outcome": outcome, "actor_id": actor, "actor_name": "Lena Legal", "from_step": 0, "to_step": 0,
				"resource_type": "document", "resource_id": document,
			},
		})
		require.NoError(t, err)
		require.NoError(t, svc.IngestEvent(ctx, "dms.workflow.step_transition.v1", env))
	}

	events, _, err := svc.List(ctx, model.ListFilter{TenantID: tenant, ResourceID: document, PageSize: 10})
	require.NoError(t, err)
	require.Len(t, events, 2, "both decisions must be on the document")
	actions := map[string]*model.AuditEvent{}
	for _, e := range events {
		actions[e.Action] = e
	}
	for _, action := range []string{"dms.workflow.step_approved.v1", "dms.workflow.step_rejected.v1"} {
		e, ok := actions[action]
		require.Truef(t, ok, "no %s row; got %v", action, actions)
		require.Equal(t, "document", e.ResourceType)
		require.Equal(t, document, e.ResourceID)
		require.Equal(t, actor, e.Actor)
		require.Equal(t, "Lena Legal", e.ActorName)
		require.Equal(t, "dms.workflow.step_transition.v1", e.SourceEvent)
	}

	res, err := svc.VerifyIntegrity(ctx, tenant)
	require.NoError(t, err)
	require.True(t, res.Valid, "the chain must verify: %+v", res)
}
