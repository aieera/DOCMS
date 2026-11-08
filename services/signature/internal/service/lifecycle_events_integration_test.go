//go:build integration

package service

import (
	"context"
	"encoding/json"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/aieera/sedoc/services/signature/internal/model"
)

func (f *svcFixture) outboxPayloads(t *testing.T, eventType string) []map[string]any {
	t.Helper()
	rows, err := f.db.Super.Query(context.Background(),
		`SELECT payload FROM outbox WHERE tenant_id = $1 AND event_type = $2 ORDER BY created_at`, f.tenant.ID, eventType)
	require.NoError(t, err)
	defer rows.Close()
	var out []map[string]any
	for rows.Next() {
		var raw []byte
		require.NoError(t, rows.Scan(&raw))
		var p map[string]any
		require.NoError(t, json.Unmarshal(raw, &p))
		out = append(out, p)
	}
	require.NoError(t, rows.Err())
	return out
}

// The events commit with the writes they report: the request, each signature,
// and only on the last signature the completion and the requester's notice.
func TestSigningLifecycle_RecordsEveryStep(t *testing.T) {
	f := newSvcFixture(t)
	req := f.createRequest(t, "", twoSigners()...)

	requested := f.outboxPayloads(t, "dms.signature.requested.v1")
	require.Len(t, requested, 1)
	require.Equal(t, f.doc.String(), requested[0]["resource_id"])

	require.NoError(t, f.sign(req, 0))
	require.Len(t, f.outboxPayloads(t, "dms.signature.signed.v1"), 1, "the first of two signers must be recorded")
	require.Zero(t, f.outboxCount(t, "dms.signature.completed.v1"))
	require.Zero(t, f.outboxCount(t, "dms.notify.signature_completed.v1"), "nothing is complete yet")

	require.NoError(t, f.sign(req, 1))
	signed := f.outboxPayloads(t, "dms.signature.signed.v1")
	require.Len(t, signed, 2)
	require.Equal(t, "b@test.local", signed[1]["signer_email"])
	require.Equal(t, "10.0.0.1", signed[1]["ip_address"])

	completed := f.outboxPayloads(t, "dms.signature.completed.v1")
	require.Len(t, completed, 1)
	require.Equal(t, f.doc.String(), completed[0]["resource_id"])

	notified := f.outboxPayloads(t, "dms.notify.signature_completed.v1")
	require.Len(t, notified, 1, "completion must notify the requester exactly once")
	require.Equal(t, []any{f.tenant.Owner.String()}, notified[0]["user_ids"])
	require.Equal(t, "signature.completed", notified[0]["type"])
	require.Equal(t, f.doc.String(), notified[0]["resource_id"])
	require.Contains(t, notified[0]["body"], "All signers have signed")
}

func TestSigningLifecycle_RefusedSignatureRecordsNothing(t *testing.T) {
	f := newSvcFixture(t)
	req := f.createRequest(t, "", twoSigners()...)
	require.NoError(t, f.sign(req, 0))
	require.Error(t, f.sign(req, 0), "a second signature by the same signer is refused")
	require.Equal(t, 1, f.outboxCount(t, "dms.signature.signed.v1"))
}

func TestSigningLifecycle_CCDoesNotBlockTheRequesterNotice(t *testing.T) {
	f := newSvcFixture(t)
	req := f.createRequest(t, "",
		model.Signer{Email: "a@test.local", Name: "A", Role: "signer", Order: 1},
		model.Signer{Email: "c@test.local", Name: "C", Role: "cc", Order: 2})
	require.NoError(t, f.sign(req, 0))
	require.Equal(t, 1, f.outboxCount(t, "dms.notify.signature_completed.v1"))
}
