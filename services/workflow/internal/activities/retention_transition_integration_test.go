//go:build integration
// +build integration

// RetentionTransition against a REAL Postgres running the document
// service's migration chain (review finding I-3, the retention twin of
// DEF-02). The retention cron checked holds in one activity
// (DocumentOnLegalHold) and then ran RetentionTransition — a bare
// `UPDATE documents SET lifecycle_state = $1` — in another, seconds apart:
// a hold placed in between (binding or in-band) was archived or disposed
// over, and any state could be overwritten. RetentionTransition now locks
// the row, re-checks the hold after the lock in the same transaction and
// walks the document state machine. Reuses the lifecycle fixture
// (set_document_lifecycle_integration_test.go).
package activities

import (
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"
)

const subjectRetentionArchived = "dms.retention.archived.v1"

func TestRetentionTransition_HoldCommittedWhileWaitingOnLock_Refused(t *testing.T) {
	f := newLifecycleFixture(t)
	doc := f.seedDoc(t, "active")

	commitHold := f.openHoldTx(t, doc)

	done := make(chan error, 1)
	go func() {
		done <- f.a.RetentionTransition(f.ctx, f.tenant.String(), doc.String(), "archived", subjectRetentionArchived)
	}()

	f.waitForLockWaiter(t)
	commitHold()

	var err error
	select {
	case err = <-done:
	case <-time.After(30 * time.Second):
		t.Fatal("RetentionTransition did not finish after the hold committed")
	}

	requireNonRetryable(t, err, "LegalHold")
	require.Equal(t, "active", f.state(t, doc), "a hold committed while the transition waited must stop it")
	require.Empty(t, f.outbox(t, doc))
}

func TestRetentionTransition_Held_Unchanged(t *testing.T) {
	f := newLifecycleFixture(t)

	t.Run("binding", func(t *testing.T) {
		doc := f.seedDoc(t, "retained")
		f.bindHold(t, doc, "retained")
		err := f.a.RetentionTransition(f.ctx, f.tenant.String(), doc.String(), "archived", subjectRetentionArchived)
		requireNonRetryable(t, err, "LegalHold")
		require.Equal(t, "retained", f.state(t, doc))
		require.Empty(t, f.outbox(t, doc))
	})
	t.Run("in-band state", func(t *testing.T) {
		doc := f.seedDoc(t, "legal_hold")
		err := f.a.RetentionTransition(f.ctx, f.tenant.String(), doc.String(), "archived", subjectRetentionArchived)
		requireNonRetryable(t, err, "LegalHold")
		require.Equal(t, "legal_hold", f.state(t, doc))
		require.Empty(t, f.outbox(t, doc))
	})
}

func TestRetentionTransition_InvalidTransition_Unchanged(t *testing.T) {
	cases := []struct{ from, target string }{
		{"draft", "archived"},
		{"in_review", "archived"},
		{"active", "disposed"}, // dispose only from archived
		{"disposed", "archived"},
		{"active", "active"}, // not a retention target
	}
	f := newLifecycleFixture(t)
	for _, tc := range cases {
		t.Run(tc.from+"->"+tc.target, func(t *testing.T) {
			doc := f.seedDoc(t, tc.from)
			err := f.a.RetentionTransition(f.ctx, f.tenant.String(), doc.String(), tc.target, subjectRetentionArchived)
			requireNonRetryable(t, err, "InvalidLifecycleTransition")
			require.Equal(t, tc.from, f.state(t, doc))
			require.Empty(t, f.outbox(t, doc))
		})
	}
}

// Valid transitions still apply and still emit exactly the retention
// event the workflow names (no new event kinds on this path).
func TestRetentionTransition_Valid_OneRetentionEvent(t *testing.T) {
	f := newLifecycleFixture(t)
	for _, from := range []string{"active", "retained"} {
		t.Run(from, func(t *testing.T) {
			doc := f.seedDoc(t, from)
			require.NoError(t, f.a.RetentionTransition(f.ctx, f.tenant.String(), doc.String(), "archived", subjectRetentionArchived))
			require.Equal(t, "archived", f.state(t, doc))
			rows := f.outbox(t, doc)
			require.Len(t, rows, 1)
			require.Equal(t, subjectRetentionArchived, rows[0].EventType)
			data, _ := rows[0].Payload["data"].(map[string]any)
			require.Equal(t, "archived", data["new_state"])
		})
	}

	// Retry after a committed first attempt: already archived is a no-op.
	doc := f.seedDoc(t, "archived")
	require.NoError(t, f.a.RetentionTransition(f.ctx, f.tenant.String(), doc.String(), "archived", subjectRetentionArchived))
	require.Equal(t, "archived", f.state(t, doc))
	require.Empty(t, f.outbox(t, doc))
}

func TestRetentionTransition_NotFound(t *testing.T) {
	f := newLifecycleFixture(t)
	err := f.a.RetentionTransition(f.ctx, f.tenant.String(), uuid.Must(uuid.NewV7()).String(), "archived", subjectRetentionArchived)
	requireNonRetryable(t, err, "DocumentNotFound")
}

// Hand-back decision 8: the retention cron's dispose is a way a document
// reaches `disposed`, so it revokes the document's Protect & share copies in
// the same transaction, as the document service's dispose and purge do.

// protectedCopy seeds an IRM container of doc with one email licence.
func (f *lifecycleFixture) protectedCopy(t *testing.T, doc uuid.UUID) uuid.UUID {
	t.Helper()
	container := uuid.Must(uuid.NewV7())
	_, err := f.a.Pool.Exec(f.ctx, `
		INSERT INTO irm_containers (tenant_id, id, document_id, version_id, sealed_bucket, sealed_key,
		                            payload_nonce, payload_sha256, expires_at, created_by)
		VALUES ($1, $2, $3, $4, 'dms-us-east-1', 'irm/sealed', '\x00', '\x00', now() + interval '1 day', $5)`,
		f.tenant, container, doc, uuid.Must(uuid.NewV7()), f.user)
	require.NoError(t, err)
	_, err = f.a.Pool.Exec(f.ctx, `
		INSERT INTO irm_licenses (tenant_id, container_id, recipient_type, recipient_ref, token_hash,
		                          wrapped_dek, key_ref, created_by)
		VALUES ($1, $2, 'email', 'partner@example.com', '\x01', '\x02', 'local', $3)`,
		f.tenant, container, f.user)
	require.NoError(t, err)
	return container
}

func (f *lifecycleFixture) count(t *testing.T, q string, args ...any) int {
	t.Helper()
	var n int
	require.NoError(t, f.a.Pool.QueryRow(f.ctx, q, args...).Scan(&n))
	return n
}

func TestRetentionTransition_DisposeRevokesProtectedCopies(t *testing.T) {
	f := newLifecycleFixture(t)
	doc := f.seedDoc(t, "archived")
	container := f.protectedCopy(t, doc)

	require.NoError(t, f.a.RetentionTransition(f.ctx, f.tenant.String(), doc.String(), "disposed", "dms.retention.disposed.v1"))

	require.Equal(t, "disposed", f.state(t, doc))
	require.Equal(t, 1, f.count(t,
		`SELECT count(*) FROM irm_containers WHERE tenant_id = $1 AND id = $2 AND revoked_at IS NOT NULL`, f.tenant, container))
	require.Zero(t, f.count(t,
		`SELECT count(*) FROM irm_licenses WHERE tenant_id = $1 AND container_id = $2 AND length(wrapped_dek) > 0`, f.tenant, container))
	require.Equal(t, 1, f.count(t,
		`SELECT count(*) FROM irm_license_events WHERE tenant_id = $1 AND container_id = $2 AND event_type = 'revoked'
		    AND detail = $3`, f.tenant, container, "document_disposed_by:"+workflowActor))
	require.Equal(t, 1, f.count(t,
		`SELECT count(*) FROM outbox WHERE tenant_id = $1 AND event_type = 'dms.irm.revoked.v1' AND aggregate_id = $2
		    AND payload->>'reason' = 'document_disposed' AND payload->>'document_id' = $3`, f.tenant, container, doc.String()))

	// A retry after a committed first attempt revokes nothing twice.
	require.NoError(t, f.a.RetentionTransition(f.ctx, f.tenant.String(), doc.String(), "disposed", "dms.retention.disposed.v1"))
	require.Equal(t, 1, f.count(t,
		`SELECT count(*) FROM irm_license_events WHERE tenant_id = $1 AND container_id = $2 AND event_type = 'revoked'`, f.tenant, container))
}

func TestRetentionTransition_ArchiveKeepsProtectedCopies(t *testing.T) {
	f := newLifecycleFixture(t)
	doc := f.seedDoc(t, "retained")
	container := f.protectedCopy(t, doc)

	require.NoError(t, f.a.RetentionTransition(f.ctx, f.tenant.String(), doc.String(), "archived", subjectRetentionArchived))

	require.Zero(t, f.count(t,
		`SELECT count(*) FROM irm_containers WHERE tenant_id = $1 AND id = $2 AND revoked_at IS NOT NULL`, f.tenant, container))
	require.Equal(t, 1, f.count(t,
		`SELECT count(*) FROM irm_licenses WHERE tenant_id = $1 AND container_id = $2 AND length(wrapped_dek) > 0`, f.tenant, container))
}
