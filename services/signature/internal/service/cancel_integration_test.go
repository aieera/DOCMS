//go:build integration

// QA 2026-11-07: cancelling a signature request wrote no event, so the cancel
// was missing from the audit trail and nobody was told.
package service

import (
	"context"
	"errors"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/aieera/sedoc/services/signature/internal/model"
)

const (
	subjCancelled       = "dms.signature.cancelled.v1"
	subjNotifyCancelled = "dms.notify.signature_cancelled.v1"
)

func TestCancel_RecordedOnTheDocumentAndEveryoneAskedIsTold(t *testing.T) {
	f := newSvcFixture(t)
	adminID, _ := seedUserRole(t, f, "admin")
	req := f.createRequest(t, "",
		model.Signer{Email: f.tenant.MemberEmail, Name: "Member", Role: "signer", Order: 1},
		model.Signer{Email: "b@test.local", Name: "B", Role: "signer", Order: 1},
		model.Signer{Email: "d@test.local", Name: "D", Role: "signer", Order: 1},
		model.Signer{Email: "c@test.local", Name: "C", Role: "witness", Order: 2},
		model.Signer{Email: "cc@test.local", Name: "CC", Role: "cc", Order: 3})
	require.NoError(t, f.sign(req, 1))

	require.NoError(t, f.svc.CancelRequest(context.Background(), f.tenant.ID.String(), req.ID, adminID, true))
	require.Equal(t, "cancelled", f.status(t, req.ID))

	got := f.outboxPayloads(t, subjCancelled)
	require.Len(t, got, 1)
	require.Equal(t, "document", got[0]["resource_type"])
	require.Equal(t, f.doc.String(), got[0]["resource_id"])
	require.Equal(t, req.ID, got[0]["request_id"])
	require.Equal(t, adminID, got[0]["cancelled_by"])
	require.Equal(t, "pending", got[0]["previous_status"])

	told := f.outboxPayloads(t, subjNotifyCancelled)
	require.Len(t, told, 1)
	require.Equal(t, []any{f.tenant.Owner.String(), f.tenant.Member.String(), "d@test.local"}, told[0]["user_ids"],
		"the requester and the pending signer with an account in-app; the one without, by mail")
	require.Equal(t, "signature.cancelled", told[0]["type"])
	require.Equal(t, "document", told[0]["resource_type"])
	require.Equal(t, f.doc.String(), told[0]["resource_id"])
	require.Equal(t, `The signature request for "Contract" was cancelled.`, told[0]["body"])
	// b has signed, c was never asked, and a cc is not a signer.
}

// A refused cancel writes nothing; a cancel whose events cannot be written
// does not happen: the status and the events share one transaction.
func TestCancel_AllOrNothing(t *testing.T) {
	f := newSvcFixture(t)
	req := f.createRequest(t, "", model.Signer{Email: f.tenant.MemberEmail, Name: "Member", Role: "signer", Order: 1})

	err := f.svc.CancelRequest(context.Background(), f.tenant.ID.String(), req.ID, f.tenant.Member.String(), false)
	require.True(t, errors.Is(err, ErrForbidden), "got %v", err)
	require.Zero(t, f.outboxCount(t, subjCancelled))

	_, err = f.db.Super.Exec(context.Background(), `REVOKE INSERT ON outbox FROM dms_app`)
	require.NoError(t, err)
	require.Error(t, f.svc.CancelRequest(context.Background(), f.tenant.ID.String(), req.ID, f.tenant.Owner.String(), false))
	require.Equal(t, "pending", f.status(t, req.ID), "no event, no cancel")
	_, err = f.db.Super.Exec(context.Background(), `GRANT INSERT ON outbox TO dms_app`)
	require.NoError(t, err)

	require.NoError(t, f.svc.CancelRequest(context.Background(), f.tenant.ID.String(), req.ID, f.tenant.Owner.String(), false))
	require.Equal(t, 1, f.outboxCount(t, subjCancelled))
	err = f.svc.CancelRequest(context.Background(), f.tenant.ID.String(), req.ID, f.tenant.Owner.String(), false)
	require.True(t, errors.Is(err, ErrRequestNotSignable), "a second cancel is refused, got %v", err)
	require.Equal(t, 1, f.outboxCount(t, subjCancelled), "and records nothing")
}
