//go:build integration

// QA 2026-11-07: the QES return persisted the certificate and the QTSP's
// signed hash but never marked the signer signed, never completed the
// request, and its audit events were filed off the document. A QES signature
// now completes like any other.
package service

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"testing"

	"github.com/stretchr/testify/require"

	tsplib "github.com/aieera/sedoc/pkg/signing/tsp"
	"github.com/aieera/sedoc/services/signature/internal/model"
)

func (f *svcFixture) qesSign(t *testing.T, req *model.SignatureRequest, i int) *HandleReturnResult {
	t.Helper()
	ctx := context.Background()
	actor := f.memberActor()
	actor.Email = req.Signers[i].Email
	out, err := f.svc.StartQES(ctx, actor, &StartQESInput{
		RequestID: req.ID, SignerID: req.Signers[i].ID, Provider: tsplib.ProviderSwisscom,
	})
	require.NoError(t, err)
	res, err := f.svc.HandleReturn(ctx, f.tenant.ID.String(), returnParams(t, out.RedirectURL))
	require.NoError(t, err)
	return res
}

func (f *svcFixture) signerRow(t *testing.T, id string) (status string, signed bool, hash string) {
	t.Helper()
	var h *string
	require.NoError(t, f.db.Super.QueryRow(context.Background(),
		`SELECT status, signed_at IS NOT NULL, signed_doc_hash_sha256 FROM signature_signers WHERE tenant_id = $1 AND id = $2`,
		f.tenant.ID, id).Scan(&status, &signed, &h))
	if h != nil {
		hash = *h
	}
	return status, signed, hash
}

func TestQESReturn_CompletesTheRequestLikeAnyOtherSignature(t *testing.T) {
	f := newSvcFixture(t)
	f.wireQES(t, tsplib.NewMock())
	req := f.qesRequest(t)

	res := f.qesSign(t, req, 0)
	require.Equal(t, "completed", res.Status)

	sum := sha256.Sum256([]byte(storedPDF))
	stored := hex.EncodeToString(sum[:])
	status, signed, hash := f.signerRow(t, req.Signers[0].ID)
	require.Equal(t, "signed", status, "the QES signer is marked signed")
	require.True(t, signed)
	require.Equal(t, stored, hash, "the hash the QTSP signed is the signer's evidence")
	require.Equal(t, "completed", f.status(t, req.ID), "the last signature completes the request")

	signedEvt := f.outboxPayloads(t, "dms.signature.signed.v1")
	require.Len(t, signedEvt, 1)
	require.Equal(t, f.doc.String(), signedEvt[0]["resource_id"])
	completed := f.outboxPayloads(t, "dms.signature.completed.v1")
	require.Len(t, completed, 1)
	// What the seal consumer needs to seal the version, as on the other paths.
	require.Equal(t, f.ver.String(), completed[0]["version_id"])
	require.Equal(t, f.tenant.Owner.String(), completed[0]["initiated_by"])
	require.Equal(t, f.doc.String(), completed[0]["resource_id"])
	require.Equal(t, 1, f.outboxCount(t, "dms.notify.signature_completed.v1"), "the requester is told")

	for _, subject := range []string{"dms.audit.qes.started.v1", "dms.audit.qes.signed.v1"} {
		got := f.outboxPayloads(t, subject)
		require.Len(t, got, 1, subject)
		require.Equal(t, "document", got[0]["resource_type"], "%s is filed on the document", subject)
		require.Equal(t, f.doc.String(), got[0]["resource_id"], subject)
		require.Equal(t, req.ID, got[0]["request_id"], subject)
		require.NotContains(t, got[0], "data", "%s is a flat payload: the outbox publisher adds the envelope", subject)
	}
}

func TestQESReturn_FirstOfTwoAsksTheNext(t *testing.T) {
	f := newSvcFixture(t)
	f.wireQES(t, tsplib.NewMock())
	req := f.createRequest(t, "",
		model.Signer{Email: f.tenant.MemberEmail, Name: "Member", Role: "signer", Order: 1},
		model.Signer{Email: f.tenant.OwnerEmail, Name: "Owner", Role: "signer", Order: 2})

	// The second signer's turn has not come: no QTSP ceremony is started.
	owner := f.ownerActor()
	_, err := f.svc.StartQES(context.Background(), owner, &StartQESInput{
		RequestID: req.ID, SignerID: req.Signers[1].ID, Provider: tsplib.ProviderSwisscom,
	})
	require.True(t, errors.Is(err, ErrNotYourTurn), "got %v", err)

	require.Equal(t, "completed", f.qesSign(t, req, 0).Status)
	require.Equal(t, "pending", f.status(t, req.ID))
	require.Equal(t, [][]any{{f.tenant.Member.String()}, {f.tenant.Owner.String()}}, f.invites(t))

	require.Equal(t, "completed", f.qesSign(t, req, 1).Status)
	require.Equal(t, "completed", f.status(t, req.ID))
}

// The request was cancelled while the signer was at the QTSP: the session
// fails, and nothing is signed or completed.
func TestQESReturn_RequestClosedMeanwhile(t *testing.T) {
	f := newSvcFixture(t)
	f.wireQES(t, tsplib.NewMock())
	req := f.qesRequest(t)
	ctx := context.Background()
	out, err := f.svc.StartQES(ctx, f.memberActor(), &StartQESInput{
		RequestID: req.ID, SignerID: req.Signers[0].ID, Provider: tsplib.ProviderSwisscom,
	})
	require.NoError(t, err)
	require.NoError(t, f.svc.CancelRequest(ctx, f.tenant.ID.String(), req.ID, f.tenant.Owner.String(), false))

	res, err := f.svc.HandleReturn(ctx, f.tenant.ID.String(), returnParams(t, out.RedirectURL))
	require.NoError(t, err)
	require.Equal(t, "failed", res.Status)
	require.Equal(t, "request_closed", res.FailureReason)
	require.Equal(t, "failed", f.sessionStatus(t, out.SessionID))
	status, _, _ := f.signerRow(t, req.Signers[0].ID)
	require.Equal(t, "pending", status)
	require.Equal(t, "cancelled", f.status(t, req.ID))
	require.Zero(t, f.outboxCount(t, "dms.signature.signed.v1"))
	require.Zero(t, f.outboxCount(t, "dms.audit.qes.signed.v1"))
}
