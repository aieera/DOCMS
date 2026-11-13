//go:build integration

// Hand-back decision 8: disposing a document cuts off its Protect & share
// copies. A disposed document is destroyed as a record, so a protected export
// of it must stop opening at once, not at its expiry. The dispose transaction
// revokes the containers and wipes their wrapped keys, as a purge does, and the
// licence check refuses any copy of a disposed document whatever disposed it.
package service_test

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/aieera/sedoc/services/document/internal/model"
	"github.com/aieera/sedoc/services/document/internal/service"
)

func setLifecycle(t *testing.T, h *harness, d exportedDoc, state string) {
	t.Helper()
	_, err := h.pool.Exec(h.ctx,
		`UPDATE documents SET lifecycle_state = $3 WHERE tenant_id = $1 AND id = $2`, h.tenant, d.id, state)
	require.NoError(t, err)
}

func TestIRMDispose_DisposingRevokesTheProtectedCopies(t *testing.T) {
	h := newHarness(t, true)
	ctx, cancel := context.WithTimeout(h.ctx, 240*time.Second)
	t.Cleanup(cancel)
	rt := newIRMRoundTrip(ctx, t, h.pool, h.repos, h.svc)
	h.svc.SetS3Client(rt.s3)
	d := rt.export(ctx, t, h, "Retired contract")
	setLifecycle(t, h, d, "archived")
	rt.requireOpen(t, d, model.LicenseOK)

	_, err := h.svc.UpdateLifecycle(h.ctx, &service.UpdateLifecycleInput{
		DocumentID: d.id, Action: model.ActionDispose, Reason: "retention schedule reached",
	})
	require.NoError(t, err)

	rt.requireOpen(t, d, model.LicenseRevoked)
	requireShredded(t, h, d)
	require.Equal(t, 1, countRows(t, h,
		`SELECT count(*) FROM irm_containers WHERE tenant_id = $1 AND id = $2 AND revoked_at IS NOT NULL`, h.tenant, d.container))
	require.Equal(t, 1, countRows(t, h,
		`SELECT count(*) FROM irm_license_events WHERE tenant_id = $1 AND container_id = $2 AND event_type = 'revoked'
		    AND detail LIKE 'document_disposed_by:%'`, h.tenant, d.container))
	var raw []byte
	require.NoError(t, h.pool.QueryRow(h.ctx, `
		SELECT payload FROM outbox
		 WHERE tenant_id = $1 AND event_type = 'dms.irm.revoked.v1' AND aggregate_id = $2`, h.tenant, d.container).Scan(&raw))
	var payload map[string]any
	require.NoError(t, json.Unmarshal(raw, &payload))
	require.Equal(t, "document_disposed", payload["reason"])
	require.Equal(t, d.id.String(), payload["document_id"])
}

// A refused disposal revokes nothing: the guards run in the same transaction.
func TestIRMDispose_RefusedDisposalLeavesTheCopyAlone(t *testing.T) {
	h := newHarness(t, true)
	ctx, cancel := context.WithTimeout(h.ctx, 240*time.Second)
	t.Cleanup(cancel)
	rt := newIRMRoundTrip(ctx, t, h.pool, h.repos, h.svc)
	h.svc.SetS3Client(rt.s3)
	d := rt.export(ctx, t, h, "Under a lock")
	setLifecycle(t, h, d, "archived")
	setWORM(t, h, d.id, time.Now().Add(24*time.Hour))

	_, err := h.svc.UpdateLifecycle(h.ctx, &service.UpdateLifecycleInput{
		DocumentID: d.id, Action: model.ActionDispose, Reason: "too early",
	})
	require.Error(t, err)

	rt.requireOpen(t, d, model.LicenseOK)
	require.Zero(t, countRows(t, h,
		`SELECT count(*) FROM irm_containers WHERE tenant_id = $1 AND id = $2 AND revoked_at IS NOT NULL`, h.tenant, d.container))
}

// Another service can set disposed too (the workflow service's retention cron
// writes the row itself). Whatever disposed it, the external check refuses the
// copy.
func TestIRMDispose_ACopyOfADisposedDocumentIsRefusedWhateverDisposedIt(t *testing.T) {
	h := newHarness(t, true)
	ctx, cancel := context.WithTimeout(h.ctx, 240*time.Second)
	t.Cleanup(cancel)
	rt := newIRMRoundTrip(ctx, t, h.pool, h.repos, h.svc)
	h.svc.SetS3Client(rt.s3)
	d := rt.export(ctx, t, h, "Disposed elsewhere")

	setLifecycle(t, h, d, "disposed")

	rt.requireOpen(t, d, model.LicenseRevoked)
}

// Every state short of disposed keeps the copy: archiving is not destruction.
func TestIRMDispose_ArchivingKeepsTheCopy(t *testing.T) {
	h := newHarness(t, true)
	ctx, cancel := context.WithTimeout(h.ctx, 240*time.Second)
	t.Cleanup(cancel)
	rt := newIRMRoundTrip(ctx, t, h.pool, h.repos, h.svc)
	h.svc.SetS3Client(rt.s3)
	d := rt.export(ctx, t, h, "Kept on file")
	setLifecycle(t, h, d, "retained")

	_, err := h.svc.UpdateLifecycle(h.ctx, &service.UpdateLifecycleInput{DocumentID: d.id, Action: model.ActionArchive})
	require.NoError(t, err)

	rt.requireOpen(t, d, model.LicenseOK)
}
