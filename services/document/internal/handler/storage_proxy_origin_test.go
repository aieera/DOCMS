package handler

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"
	"google.golang.org/grpc"
	"google.golang.org/grpc/metadata"

	"github.com/aieera/sedoc/pkg/auth"
	"github.com/aieera/sedoc/pkg/middleware"
	sedocv1 "github.com/aieera/sedoc/proto/gen/go/sedoc/v1"
)

// recordingStorage keeps the outgoing metadata of the calls the proxy makes.
type recordingStorage struct {
	sedocv1.StorageServiceClient
	md []metadata.MD
}

func (s *recordingStorage) keep(ctx context.Context) {
	md, _ := metadata.FromOutgoingContext(ctx)
	s.md = append(s.md, md)
}

func (s *recordingStorage) InitiateUpload(ctx context.Context, _ *sedocv1.InitiateUploadRequest, _ ...grpc.CallOption) (*sedocv1.InitiateUploadResponse, error) {
	s.keep(ctx)
	return &sedocv1.InitiateUploadResponse{}, nil
}

func (s *recordingStorage) CompleteUpload(ctx context.Context, _ *sedocv1.CompleteUploadRequest, _ ...grpc.CallOption) (*sedocv1.CompleteUploadResponse, error) {
	s.keep(ctx)
	return &sedocv1.CompleteUploadResponse{}, nil
}

// The upload origin lifts the tenant's file size limit, so a client must not be
// able to claim it through this proxy, on any field it controls.
func TestStorageProxy_ClientCannotClaimTheSigningOrigin(t *testing.T) {
	storage := &recordingStorage{}
	mux := http.NewServeMux()
	NewStorageProxy(storage, nil, nil).Register(mux)

	user := auth.UserInfo{ID: uuid.New(), TenantID: uuid.New(), Role: "member"}
	for _, path := range []string{"/api/v1/storage/uploads/initiate", "/api/v1/storage/uploads/" + uuid.NewString() + "/complete"} {
		body := `{"filename":"a.pdf","size_bytes":10,"x-upload-origin":"signature","upload_origin":"signature"}`
		r := httptest.NewRequestWithContext(t.Context(), http.MethodPost, path, strings.NewReader(body))
		r = r.WithContext(auth.WithUser(r.Context(), user))
		r.Header.Set("Grpc-Metadata-"+middleware.UploadOriginMetadataKey, middleware.UploadOriginSignature)
		r.Header.Set(middleware.UploadOriginMetadataKey, middleware.UploadOriginSignature)
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, r)
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	}

	require.Len(t, storage.md, 2)
	for _, md := range storage.md {
		require.NotEmpty(t, md.Get(middleware.TenantMetadataKey), "the proxy did send its own identity")
		require.Empty(t, md.Get(middleware.UploadOriginMetadataKey))
	}
}
