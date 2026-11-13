package handler

import (
	"context"
	"testing"

	"github.com/google/uuid"
	"google.golang.org/grpc"
	"google.golang.org/grpc/metadata"

	"github.com/aieera/sedoc/pkg/auth"
	"github.com/aieera/sedoc/pkg/middleware"
	sedocv1 "github.com/aieera/sedoc/proto/gen/go/sedoc/v1"
)

// identityRecordingStorage answers InitiateUpload with a dedup hit, so
// storeVersionBlob returns without touching S3, and keeps the metadata the
// call carried.
type identityRecordingStorage struct {
	sedocv1.StorageServiceClient
	md metadata.MD
}

func (s *identityRecordingStorage) InitiateUpload(ctx context.Context, _ *sedocv1.InitiateUploadRequest, _ ...grpc.CallOption) (*sedocv1.InitiateUploadResponse, error) {
	s.md, _ = metadata.FromOutgoingContext(ctx)
	return &sedocv1.InitiateUploadResponse{Deduplicated: true, ExistingBlobId: uuid.NewString()}, nil
}

// Storage asks the policy service whether the caller may write this document,
// and an owner or admin is allowed by role (Rule 6), not by a grant. Without
// the role on the call, an owner saving a note they created was refused
// "permission denied" (live, 2026-11-12).
func TestStoreVersionBlob_CarriesTheCallersRoleAndName(t *testing.T) {
	tenant, user, doc := uuid.New(), uuid.New(), uuid.New()
	ctx := auth.WithUser(context.Background(), auth.UserInfo{
		TenantID: tenant, ID: user, Role: "owner", Email: "owner@example.com",
	})
	st := &identityRecordingStorage{}
	if _, err := storeVersionBlob(ctx, blobStore{storage: st}, blobUpload{
		TenantID: tenant, UserID: user, DocumentID: doc,
		Filename: "note.md", MimeType: "text/markdown", SHA256: "00", Data: []byte("x"),
	}); err != nil {
		t.Fatalf("storeVersionBlob: %v", err)
	}
	want := map[string]string{
		middleware.TenantMetadataKey:   tenant.String(),
		"x-user-id":                    user.String(),
		"x-document-id":                doc.String(),
		middleware.UserRoleMetadataKey: "owner",
		middleware.UserNameMetadataKey: "owner@example.com",
	}
	for k, v := range want {
		if got := st.md.Get(k); len(got) != 1 || got[0] != v {
			t.Errorf("metadata %s = %v, want %q", k, got, v)
		}
	}
}

// A caller with no role on its context (an internal job) sends none, rather
// than an empty value the interceptor would read as a role.
func TestStoreVersionBlob_NoRoleSendsNoRole(t *testing.T) {
	tenant, user := uuid.New(), uuid.New()
	ctx := auth.WithUser(context.Background(), auth.UserInfo{TenantID: tenant, ID: user})
	st := &identityRecordingStorage{}
	if _, err := storeVersionBlob(ctx, blobStore{storage: st}, blobUpload{
		TenantID: tenant, UserID: user, DocumentID: uuid.New(),
		Filename: "n.md", MimeType: "text/markdown", SHA256: "00", Data: []byte("x"),
	}); err != nil {
		t.Fatalf("storeVersionBlob: %v", err)
	}
	if got := st.md.Get(middleware.UserRoleMetadataKey); len(got) != 0 {
		t.Errorf("a context without a role sent x-user-role %v", got)
	}
}
