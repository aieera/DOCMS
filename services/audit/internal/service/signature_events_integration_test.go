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

// QA 2026-11-07: "the audit trail misses the signature request and the
// signing". The live rows were there, filed under signature_request and
// version, so nothing appeared on the document. This runs the real consumer
// over the signature service's subjects, in the envelope the outbox publisher
// writes, and reads the trail the way the document's history does.
func TestAuditConsumer_SignatureEventsLandOnTheDocument(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()
	_, js := auditTestBroker(ctx, t)
	pool := newAuditPool(ctx, t)
	svc := New(Config{Repo: repository.New(pool), Logger: zerolog.Nop()})
	require.NoError(t, svc.StartConsumer(ctx, js))

	tenant := uuid.Must(uuid.NewV7()).String()
	doc := uuid.Must(uuid.NewV7()).String()
	req := uuid.Must(uuid.NewV7()).String()
	actor := uuid.Must(uuid.NewV7()).String()

	subjects := []string{
		"dms.signature.requested.v1",
		"dms.signature.signed.v1",
		"dms.signature.completed.v1",
		"dms.signature.applied.v1",
		"dms.signature.cancelled.v1",
	}
	for _, subject := range subjects {
		env, err := json.Marshal(map[string]any{
			"specversion": "1.0", "id": uuid.Must(uuid.NewV7()).String(), "type": subject,
			"source": "vaultdms.signature", "subject": "signature_request/" + req,
			"tenantid": tenant, "vdmsactorid": actor,
			"data": map[string]any{
				"tenant_id": tenant, "document_id": doc, "request_id": req,
				"resource_type": "document", "resource_id": doc,
				"ip_address": "10.0.0.9",
			},
		})
		require.NoError(t, err)
		_, err = js.Publish(subject, env)
		require.NoError(t, err)
	}

	var rows []*model.AuditEvent
	require.Eventually(t, func() bool {
		var lerr error
		rows, _, lerr = svc.List(ctx, model.ListFilter{TenantID: tenant, ResourceType: "document", ResourceID: doc, PageSize: 10})
		return lerr == nil && len(rows) == len(subjects)
	}, 30*time.Second, 100*time.Millisecond, "every signature event must reach the document's trail")

	// The notice next to the completion is a row in the chain, on the request.
	notice, err := json.Marshal(map[string]any{
		"specversion": "1.0", "id": uuid.Must(uuid.NewV7()).String(), "type": "dms.notify.signature_completed.v1",
		"source": "vaultdms.signature", "subject": "signature_request/" + req, "tenantid": tenant,
		"data": map[string]any{
			"tenant_id": tenant, "user_ids": []string{actor}, "type": "signature.completed",
			"resource_type": "document", "resource_id": doc,
		},
	})
	require.NoError(t, err)
	_, err = js.Publish("dms.notify.signature_completed.v1", notice)
	require.NoError(t, err)
	require.Eventually(t, func() bool {
		held, _, lerr := svc.List(ctx, model.ListFilter{TenantID: tenant, ResourceType: "signature_request", ResourceID: req, PageSize: 10})
		return lerr == nil && len(held) == 1
	}, 30*time.Second, 100*time.Millisecond, "the notice must stay with the request")
	rows, _, err = svc.List(ctx, model.ListFilter{TenantID: tenant, ResourceType: "document", ResourceID: doc, PageSize: 10})
	require.NoError(t, err)
	require.Len(t, rows, len(subjects), "one row per event on the document, none for the notice")

	got := map[string]*model.AuditEvent{}
	for _, r := range rows {
		got[r.Action] = r
	}
	for _, subject := range subjects {
		r := got[subject]
		require.NotNil(t, r, "no audit row for %s", subject)
		require.Equal(t, actor, r.Actor)
		require.Equal(t, "10.0.0.9", r.IPAddress)
	}
}
