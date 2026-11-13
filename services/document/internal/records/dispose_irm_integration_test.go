//go:build integration

// Hand-back decision 8: the certified disposition is a way a document reaches
// `disposed`, so it revokes the document's Protect & share copies in its own
// transaction, the same way a purge does: containers revoked, wrapped keys
// wiped, one revoked event and one dms.irm.revoked.v1 per container.
package records_test

import (
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"

	"github.com/aieera/sedoc/services/document/internal/records"
)

// protectedCopy seeds an IRM container of docID with one email licence.
func (f *recFixture) protectedCopy(t *testing.T, docID uuid.UUID) uuid.UUID {
	t.Helper()
	container := uuid.Must(uuid.NewV7())
	_, err := f.pool.Exec(f.ctx, `
		INSERT INTO irm_containers (tenant_id, id, document_id, version_id, sealed_bucket, sealed_key,
		                            payload_nonce, payload_sha256, expires_at, created_by)
		VALUES ($1, $2, $3, $4, 'dms-us-east-1', 'irm/sealed', '\x00', '\x00', now() + interval '1 day', $5)`,
		f.tenant, container, docID, uuid.Must(uuid.NewV7()), f.user)
	require.NoError(t, err)
	_, err = f.pool.Exec(f.ctx, `
		INSERT INTO irm_licenses (tenant_id, container_id, recipient_type, recipient_ref, token_hash,
		                          wrapped_dek, key_ref, created_by)
		VALUES ($1, $2, 'email', 'partner@example.com', '\x01', '\x02', 'local', $3)`,
		f.tenant, container, f.user)
	require.NoError(t, err)
	return container
}

func (f *recFixture) count(t *testing.T, q string, args ...any) int {
	t.Helper()
	var n int
	require.NoError(t, f.pool.QueryRow(f.ctx, q, args...).Scan(&n))
	return n
}

func TestDispose_RevokesTheDocumentsProtectedCopies(t *testing.T) {
	for _, action := range []string{"destroy", "transfer"} {
		t.Run(action, func(t *testing.T) {
			f := newRecFixture(t)
			doc := f.doc(t, 400)
			rec := f.declareUnder(t, doc, "creation", 365)
			_, err := f.pool.Exec(f.ctx,
				`UPDATE records SET disposition_action = $3 WHERE tenant_id = $1 AND id = $2`, f.tenant, rec.ID, action)
			require.NoError(t, err)
			container := f.protectedCopy(t, doc)

			require.NoError(t, f.dispose(rec.ID))

			require.Equal(t, 1, f.count(t,
				`SELECT count(*) FROM irm_containers WHERE tenant_id = $1 AND id = $2 AND revoked_at IS NOT NULL`, f.tenant, container))
			require.Zero(t, f.count(t,
				`SELECT count(*) FROM irm_licenses WHERE tenant_id = $1 AND container_id = $2 AND length(wrapped_dek) > 0`, f.tenant, container))
			require.Equal(t, 1, f.count(t,
				`SELECT count(*) FROM irm_license_events WHERE tenant_id = $1 AND container_id = $2 AND event_type = 'revoked'
				    AND detail = $3`, f.tenant, container, "document_disposed_by:"+f.user.String()))
			require.Equal(t, 1, f.count(t,
				`SELECT count(*) FROM outbox WHERE tenant_id = $1 AND event_type = 'dms.irm.revoked.v1' AND aggregate_id = $2
				    AND payload->>'reason' = 'document_disposed'`, f.tenant, container))
		})
	}
}

// A refused disposition (still inside its retention period) revokes nothing.
func TestDispose_RefusedLeavesTheProtectedCopies(t *testing.T) {
	f := newRecFixture(t)
	doc := f.doc(t, 10)
	rec := f.declareUnder(t, doc, "creation", 365)
	container := f.protectedCopy(t, doc)

	_, err := f.svc.Dispose(f.ctx, f.tenant, f.user, rec.ID, records.DisposeInput{Certify: true, Reason: "early"})
	require.Error(t, err)

	require.Zero(t, f.count(t,
		`SELECT count(*) FROM irm_containers WHERE tenant_id = $1 AND id = $2 AND revoked_at IS NOT NULL`, f.tenant, container))
}
