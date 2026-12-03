//go:build integration

package service

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"

	"github.com/aieera/sedoc/pkg/auth"
	"github.com/aieera/sedoc/pkg/esign"
	"github.com/aieera/sedoc/services/signature/internal/model"
)

// completedVendor is a vendor whose envelope has completed.
type completedVendor struct{ fakeESignClient }

func (*completedVendor) GetSignedDocument(context.Context, esign.GetSignedReq) (*esign.GetSignedResp, error) {
	return &esign.GetSignedResp{SignedPDF: []byte(storedPDF), ContentType: "application/pdf"}, nil
}

// roleOnlyStorage answers as storage does for a requester whose edit right on
// the document is only their org role (no grant): an upload whose context
// carries no owner/admin role is refused.
type roleOnlyStorage struct {
	mu       sync.Mutex
	puts     []PutSignedBlobInput
	versions []CreateVersionFromBlobInput
}

func (s *roleOnlyStorage) PutSignedBlob(ctx context.Context, in PutSignedBlobInput) (*PutSignedBlobResult, error) {
	if role := auth.GetUserRole(ctx); role != "owner" && role != "admin" {
		return nil, errors.New("storage initiate: rpc error: code = PermissionDenied desc = permission denied")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.puts = append(s.puts, in)
	return &PutSignedBlobResult{ContentBlobID: uuid.NewString(), SHA256: hashBytes(in.Bytes), SizeBytes: int64(len(in.Bytes))}, nil
}

func (s *roleOnlyStorage) CreateVersionFromBlob(_ context.Context, in CreateVersionFromBlobInput) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.versions = append(s.versions, in)
	return uuid.NewString(), nil
}

// A completed DocuSign / Adobe Sign envelope is pulled by the reconciler's
// poll or a vendor webhook, neither of which carries a session. The signed
// PDF is written as the system (role admin, the requester acting), as the
// seal and certificate jobs write theirs. Before this, the upload carried no
// role: a requester whose edit right is only their org role (an owner with no
// grant on the document) was refused by storage, the request was closed as
// completed anyway, and the signed PDF never became a version.
func TestVendorCompletion_TheSignedPDFIsWrittenAsTheSystem(t *testing.T) {
	f := newSvcFixture(t)
	f.svc.esignClientFn = func(context.Context, string, esign.Provider) (esign.ESignClient, error) {
		return &completedVendor{}, nil
	}
	st := &roleOnlyStorage{}
	f.svc.AddIngest(st)
	req := f.createRequest(t, "docusign", model.Signer{Email: "a@test.local", Name: "A", Role: "signer", Order: 1})
	_, err := f.db.Super.Exec(context.Background(),
		`UPDATE signature_requests SET provider_envelope_id = 'env-1', status = 'in_progress' WHERE tenant_id = $1 AND id = $2`,
		f.tenant.ID, req.ID)
	require.NoError(t, err)

	// As the reconciler's poll delivers it: no session on the context.
	require.NoError(t, f.svc.IngestWebhook(context.Background(), f.tenant.ID.String(), &esign.WebhookEvent{
		Provider: esign.ProviderDocuSign, EnvelopeID: "env-1", EventType: "envelope.completed",
		ExternalID: "env-1:poll", OccurredAt: time.Now().UTC(), Status: "completed",
		RawPayload: []byte(`{"source":"reconciler"}`),
	}))

	require.Equal(t, "completed", f.status(t, req.ID))
	st.mu.Lock()
	defer st.mu.Unlock()
	require.Len(t, st.versions, 1, "the signed PDF became a version")
	require.Equal(t, req.CreatedBy, st.puts[0].UserID, "the requester is still the acting user")
	require.Equal(t, req.CreatedBy, st.versions[0].UserID)
}
