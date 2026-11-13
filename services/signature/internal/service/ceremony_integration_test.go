//go:build integration

// QA 2026-11-07, signature ceremony: only the first signer was ever told, a
// signer with an account got no in-app notice, and nothing reached a signer
// through a link that worked. These run the ceremony on real Postgres under
// the production RLS posture and read what the outbox would deliver.
package service

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/aieera/sedoc/services/signature/internal/model"
)

const subjInvite = "dms.notify.signature_requested.v1"

// invites returns the recipients of each signing invitation, in order.
func (f *svcFixture) invites(t *testing.T) [][]any {
	t.Helper()
	var out [][]any
	for _, p := range f.outboxPayloads(t, subjInvite) {
		ids, _ := p["user_ids"].([]any)
		out = append(out, ids)
	}
	return out
}

func TestInvite_SequentialSignersAreAskedInTurn(t *testing.T) {
	f := newSvcFixture(t)
	req := f.createRequest(t, "",
		model.Signer{Email: "a@test.local", Name: "A", Role: "signer", Order: 1},
		model.Signer{Email: "b@test.local", Name: "B", Role: "witness", Order: 2},
		model.Signer{Email: "c@test.local", Name: "C", Role: "signer", Order: 3})
	require.Equal(t, [][]any{{"a@test.local"}}, f.invites(t), "only the first in order is asked at creation")

	require.NoError(t, f.sign(req, 0))
	require.Equal(t, [][]any{{"a@test.local"}, {"b@test.local"}}, f.invites(t), "the next signer is asked when the previous one signs")

	require.NoError(t, f.sign(req, 1))
	require.Equal(t, [][]any{{"a@test.local"}, {"b@test.local"}, {"c@test.local"}}, f.invites(t))

	require.NoError(t, f.sign(req, 2))
	require.Len(t, f.invites(t), 3, "completion asks nobody else")
	require.Equal(t, "completed", f.status(t, req.ID))
}

func TestInvite_ParallelSignersAreAllAskedAtOnce(t *testing.T) {
	f := newSvcFixture(t)
	req := f.createRequest(t, "",
		model.Signer{Email: "a@test.local", Name: "A", Role: "signer", Order: 1},
		model.Signer{Email: "b@test.local", Name: "B", Role: "signer", Order: 1},
		model.Signer{Email: "w@test.local", Name: "W", Role: "witness", Order: 2})
	require.Equal(t, [][]any{{"a@test.local", "b@test.local"}}, f.invites(t), "signers sharing an order are asked together")

	require.NoError(t, f.sign(req, 1))
	require.Len(t, f.invites(t), 1, "the witness waits until both have signed")
	require.NoError(t, f.sign(req, 0))
	require.Equal(t, []any{"w@test.local"}, f.invites(t)[1])
}

// A signer with an account in the tenant is addressed by user id, so the
// notification service writes an in-app row (and mails the account address);
// the notice links to the request, and says which document.
func TestInvite_AccountHolderGetsAnInAppNotice(t *testing.T) {
	f := newSvcFixture(t)
	f.createRequest(t, "",
		model.Signer{Email: strings.ToUpper(f.tenant.MemberEmail), Name: "Member", Role: "signer", Order: 1},
		model.Signer{Email: "x@test.local", Name: "X", Role: "signer", Order: 1})
	got := f.outboxPayloads(t, subjInvite)
	require.Len(t, got, 1)
	require.Equal(t, []any{f.tenant.Member.String(), "x@test.local"}, got[0]["user_ids"],
		"the account holder by id (any case), the outsider by address")
	require.Equal(t, "signature.requested", got[0]["type"])
	require.Equal(t, "signature_request", got[0]["resource_type"])
	require.NotEmpty(t, got[0]["resource_id"])
	require.Equal(t, `Please sign "Contract".`, got[0]["body"])
	require.NotContains(t, got[0], "signing_url", "no signing token travels in an event: the audit log keeps every event")
}

func TestInvite_CCAndClosedAccountsAreNotAsked(t *testing.T) {
	f := newSvcFixture(t)
	_, err := f.db.Super.Exec(context.Background(),
		`UPDATE users SET status = 'deactivated' WHERE tenant_id = $1 AND id = $2`, f.tenant.ID, f.tenant.Member)
	require.NoError(t, err)
	f.createRequest(t, "",
		model.Signer{Email: "cc@test.local", Name: "CC", Role: "cc", Order: 1},
		model.Signer{Email: f.tenant.MemberEmail, Name: "Member", Role: "signer", Order: 1})
	require.Equal(t, [][]any{{f.tenant.MemberEmail}}, f.invites(t),
		"a cc is not asked to sign; a deactivated account is reached by address only")
}

// The vendor invites its own signers, and an in-person ceremony happens on
// the operator's device: SeDoc sends neither a link.
func TestInvite_NoneForVendorOrInPersonRequests(t *testing.T) {
	f := newSvcFixture(t)
	f.createRequest(t, "docusign", model.Signer{Email: "a@test.local", Name: "A", Role: "signer", Order: 1})
	_, err := f.svc.CreateRequest(context.Background(), f.tenant.ID.String(), f.doc.String(), f.ver.String(),
		f.tenant.Owner.String(), "internal", "in_person",
		[]model.Signer{{Email: "a@test.local", Name: "A", Role: "signer", Order: 1}})
	require.NoError(t, err)
	require.Empty(t, f.invites(t))
}

// The in-app link opens the signing page without the magic-link token, so the
// signed-in signer is authorized by who they are, as QES start already does.
func TestSign_SignedInSignerNeedsNoToken(t *testing.T) {
	f := newSvcFixture(t)
	req := f.createRequest(t, "", model.Signer{Email: f.tenant.MemberEmail, Name: "Member", Role: "signer", Order: 1})
	in := RecordSignatureInput{TenantID: f.tenant.ID.String(), RequestID: req.ID, SignerID: req.Signers[0].ID}

	in.ActorEmail = f.tenant.OwnerEmail
	err := f.svc.RecordSignature(context.Background(), in)
	require.True(t, errors.Is(err, ErrInvalidSigningToken), "another user may not sign for the member, got %v", err)
	require.Zero(t, f.outboxCount(t, "dms.signature.signed.v1"))

	in.ActorEmail = strings.ToUpper(f.tenant.MemberEmail)
	require.NoError(t, f.svc.RecordSignature(context.Background(), in))
	require.Equal(t, "completed", f.status(t, req.ID))
}

func TestSign_SignedInPathIsOnlyForInAppRequests(t *testing.T) {
	f := newSvcFixture(t)
	for _, provider := range []string{"docusign", "qes_swisscom"} {
		req := f.createRequest(t, provider, model.Signer{Email: f.tenant.MemberEmail, Name: "Member", Role: "signer", Order: 1})
		err := f.svc.RecordSignature(context.Background(), RecordSignatureInput{
			TenantID: f.tenant.ID.String(), RequestID: req.ID, SignerID: req.Signers[0].ID,
			ActorEmail: f.tenant.MemberEmail,
		})
		require.True(t, errors.Is(err, ErrInvalidSigningToken), "%s: signed at the vendor or by QES, got %v", provider, err)
	}
	require.Zero(t, f.outboxCount(t, "dms.signature.signed.v1"))
}

// Sequential means sequential: a later signer cannot sign before their turn,
// by token or by session, so the invitations above tell the truth.
func TestSign_LaterSignerWaitsForTheirTurn(t *testing.T) {
	f := newSvcFixture(t)
	req := f.createRequest(t, "", twoSigners()...)
	err := f.sign(req, 1)
	require.True(t, errors.Is(err, ErrNotYourTurn), "got %v", err)
	require.Zero(t, f.outboxCount(t, "dms.signature.signed.v1"))
	require.Len(t, f.invites(t), 1)

	require.NoError(t, f.sign(req, 0))
	require.NoError(t, f.sign(req, 1))
	require.Equal(t, "completed", f.status(t, req.ID))
}
