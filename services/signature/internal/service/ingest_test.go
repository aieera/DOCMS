package service

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"

	"github.com/google/uuid"
	"google.golang.org/grpc"
	"google.golang.org/grpc/metadata"

	"github.com/aieera/sedoc/pkg/middleware"
	sedocv1 "github.com/aieera/sedoc/proto/gen/go/sedoc/v1"
)

// fakeIngestClient is the in-process double the test uses. Records
// what it was asked to do so assertions can verify call shape +
// arg propagation without standing up real gRPC servers.
type fakeIngestClient struct {
	putCalls           int32
	createVersionCalls int32
	lastPut            PutSignedBlobInput
	lastCreate         CreateVersionFromBlobInput
	putErr             error
	createErr          error
}

func (f *fakeIngestClient) PutSignedBlob(_ context.Context, in PutSignedBlobInput) (*PutSignedBlobResult, error) {
	atomic.AddInt32(&f.putCalls, 1)
	f.lastPut = in
	if f.putErr != nil {
		return nil, f.putErr
	}
	return &PutSignedBlobResult{
		ContentBlobID: "blob-" + hashBytes(in.Bytes)[:8],
		SHA256:        hashBytes(in.Bytes),
		SizeBytes:     int64(len(in.Bytes)),
	}, nil
}

func (f *fakeIngestClient) CreateVersionFromBlob(_ context.Context, in CreateVersionFromBlobInput) (string, error) {
	atomic.AddInt32(&f.createVersionCalls, 1)
	f.lastCreate = in
	if f.createErr != nil {
		return "", f.createErr
	}
	return "version-1", nil
}

func TestIngestPipeline_PutAndCreateVersion(t *testing.T) {
	fake := &fakeIngestClient{}
	p := &ingestPipeline{client: fake}
	versionID, blobID, err := p.PutAndCreateVersion(context.Background(),
		PutSignedBlobInput{
			TenantID: "t-1", UserID: "u-1",
			Filename: "signed.pdf", MimeType: "application/pdf",
			Bytes: []byte("%PDF-fake-signed-bytes"),
			RegionPin: "us-east-1",
		},
		"doc-7", "u-1", "signed via vendor X")
	if err != nil {
		t.Fatalf("pipeline: %v", err)
	}
	if versionID != "version-1" {
		t.Fatalf("version_id = %q", versionID)
	}
	if blobID == "" {
		t.Fatal("blob_id empty")
	}
	// PutSignedBlob received the right tenant + bytes.
	if fake.lastPut.TenantID != "t-1" {
		t.Fatalf("tenant on put = %q", fake.lastPut.TenantID)
	}
	if string(fake.lastPut.Bytes) != "%PDF-fake-signed-bytes" {
		t.Fatalf("bytes on put corrupted")
	}
	// CreateVersionFromBlob received the resolved blob id + change summary.
	if fake.lastCreate.DocumentID != "doc-7" {
		t.Fatalf("doc on create = %q", fake.lastCreate.DocumentID)
	}
	if fake.lastCreate.ContentBlobID != blobID {
		t.Fatalf("blob_id mismatch: create=%q put-resolved=%q", fake.lastCreate.ContentBlobID, blobID)
	}
	if fake.lastCreate.ChangeSummary != "signed via vendor X" {
		t.Fatalf("change summary = %q", fake.lastCreate.ChangeSummary)
	}
}

// The document service keeps an approval only for a signed copy of the head, so
// the version the bytes were sealed from has to reach it.
func TestIngestPipeline_PassesTheSealedVersionOn(t *testing.T) {
	fake := &fakeIngestClient{}
	p := &ingestPipeline{client: fake}
	_, _, err := p.PutAndCreateVersion(context.Background(),
		PutSignedBlobInput{
			TenantID: "t-1", UserID: "u-1", Bytes: []byte("%PDF"), RegionPin: "us-east-1", SourceVersionID: "ver-1",
		}, "doc-7", "u-1", "sealed")
	if err != nil {
		t.Fatalf("pipeline: %v", err)
	}
	if fake.lastCreate.SignedFromVersionID != "ver-1" {
		t.Fatalf("signed from = %q", fake.lastCreate.SignedFromVersionID)
	}
}

func TestIngestPipeline_PutFailsAborts(t *testing.T) {
	// When PutSignedBlob errors, we never reach CreateVersionFromBlob.
	// Important: half-uploaded bytes must NOT result in a version row
	// pointing at a blob that doesn't exist.
	fake := &fakeIngestClient{putErr: errors.New("storage 503")}
	p := &ingestPipeline{client: fake}
	_, _, err := p.PutAndCreateVersion(context.Background(),
		PutSignedBlobInput{TenantID: "t-1", Bytes: []byte("x"), RegionPin: "us-east-1"},
		"doc-7", "u-1", "summary")
	if err == nil {
		t.Fatal("expected error")
	}
	if fake.createVersionCalls != 0 {
		t.Fatalf("create_version was called %d times after put failed; expected 0", fake.createVersionCalls)
	}
}

func TestIngestPipeline_CreateVersionFails(t *testing.T) {
	fake := &fakeIngestClient{createErr: errors.New("doc service 503")}
	p := &ingestPipeline{client: fake}
	_, _, err := p.PutAndCreateVersion(context.Background(),
		PutSignedBlobInput{TenantID: "t-1", Bytes: []byte("x"), RegionPin: "us-east-1"},
		"doc-7", "u-1", "summary")
	if err == nil {
		t.Fatal("expected error")
	}
	// Put still ran — that's fine. The orphaned blob is reachable
	// via the next ingest attempt (idempotency on SHA-256), not a
	// permanent leak.
	if fake.putCalls != 1 {
		t.Fatalf("put_calls = %d", fake.putCalls)
	}
}

func TestIngestPipeline_NoClientErrors(t *testing.T) {
	p := &ingestPipeline{}
	_, _, err := p.PutAndCreateVersion(context.Background(),
		PutSignedBlobInput{Bytes: []byte("x")}, "doc-7", "u-1", "")
	if err == nil {
		t.Fatal("expected ingest-not-configured error")
	}
}

func TestIngestPipeline_EmptyBytesRejected(t *testing.T) {
	fake := &fakeIngestClient{}
	p := &ingestPipeline{client: fake}
	_, _, err := p.PutAndCreateVersion(context.Background(),
		PutSignedBlobInput{TenantID: "t-1", Bytes: nil}, "doc-7", "u-1", "")
	if err == nil {
		t.Fatal("expected error for empty bytes")
	}
	if fake.putCalls != 0 {
		t.Fatal("must not call upstream when bytes empty")
	}
}

// ----- httpPutWithRetry -------------------------------------------

func TestHTTPPutWithRetry_HappyPath(t *testing.T) {
	calls := int32(0)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		atomic.AddInt32(&calls, 1)
		if r.Method != "PUT" {
			t.Errorf("method = %q", r.Method)
		}
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()
	if err := httpPutWithRetry(context.Background(), srv.Client(), srv.URL, []byte("x"), nil); err != nil {
		t.Fatal(err)
	}
	if calls != 1 {
		t.Fatalf("calls = %d, want 1", calls)
	}
}

func TestHTTPPutWithRetry_RetriesOnce(t *testing.T) {
	// First call fails (server closes); second succeeds. Verifies
	// the retry loop covers transient transport errors.
	calls := int32(0)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n := atomic.AddInt32(&calls, 1)
		if n == 1 {
			// Hijack to force a connection error on the first call.
			hj, ok := w.(http.Hijacker)
			if !ok {
				w.WriteHeader(http.StatusInternalServerError)
				return
			}
			conn, _, _ := hj.Hijack()
			_ = conn.Close()
			return
		}
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()
	if err := httpPutWithRetry(context.Background(), srv.Client(), srv.URL, []byte("x"), nil); err != nil {
		t.Fatalf("expected retry to succeed: %v", err)
	}
	if calls != 2 {
		t.Fatalf("calls = %d, want 2", calls)
	}
}

func TestHTTPPutWithRetry_5xxNotRetried(t *testing.T) {
	// 5xx is treated as a permanent failure here (S3 doesn't
	// typically issue them on PUT once the presigned URL is valid).
	calls := int32(0)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		atomic.AddInt32(&calls, 1)
		w.WriteHeader(http.StatusInternalServerError)
	}))
	defer srv.Close()
	err := httpPutWithRetry(context.Background(), srv.Client(), srv.URL, []byte("x"), nil)
	if err == nil {
		t.Fatal("expected error on 500")
	}
	if calls != 1 {
		t.Fatalf("calls = %d, want 1 (no retry on 5xx)", calls)
	}
}

func TestHashBytes_Stable(t *testing.T) {
	a := hashBytes([]byte("hello"))
	b := hashBytes([]byte("hello"))
	if a != b {
		t.Fatalf("hash not stable: %q vs %q", a, b)
	}
	if len(a) != 64 {
		t.Fatalf("hash len = %d, want 64 (sha256 hex)", len(a))
	}
	c := hashBytes([]byte("world"))
	if a == c {
		t.Fatal("collision on different input")
	}
}

// recordingDocumentClient captures the outgoing metadata of CreateVersion;
// any other call panics through the nil embedded client.
type recordingDocumentClient struct {
	sedocv1.DocumentServiceClient
	md metadata.MD
}

func (c *recordingDocumentClient) CreateVersion(ctx context.Context, _ *sedocv1.CreateVersionRequest, _ ...grpc.CallOption) (*sedocv1.Version, error) {
	c.md, _ = metadata.FromOutgoingContext(ctx)
	return &sedocv1.Version{Id: "v2"}, nil
}

// A sealed PDF is a signed copy of the content: the document service keeps an
// approved document approved only because this says so.
func TestCreateVersionFromBlob_MarksTheVersionAsASignedCopy(t *testing.T) {
	doc := &recordingDocumentClient{}
	c := &GRPCIngestClient{document: doc}

	_, err := c.CreateVersionFromBlob(context.Background(), CreateVersionFromBlobInput{
		TenantID: "t", UserID: "u", DocumentID: "d", ContentBlobID: "b", SignedFromVersionID: "v1",
	})
	if err != nil {
		t.Fatal(err)
	}
	if got := doc.md.Get(middleware.VersionOriginMetadataKey); len(got) != 1 || got[0] != middleware.VersionOriginSignature {
		t.Fatalf("version origin = %v", got)
	}
	if got := doc.md.Get(middleware.VersionSignedFromMetadataKey); len(got) != 1 || got[0] != "v1" {
		t.Fatalf("the sealed version must travel with the call: %v", got)
	}
	if got := doc.md.Get("x-tenant-id"); len(got) != 1 || got[0] != "t" {
		t.Fatalf("the tenant metadata must survive: %v", got)
	}
}

// See the same test in services/connector/internal/ingest.
func TestPresignedPUT_HTTPSPublicBaseGoesInternal(t *testing.T) {
	var host string
	internal := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		host = r.Host
		w.WriteHeader(http.StatusOK)
	}))
	defer internal.Close()
	t.Setenv("SEDOC_S3_PUBLIC_BASE", "https://s3.example.com")
	t.Setenv("SEDOC_S3_ENDPOINT", internal.URL)

	err := httpPutWithRetry(context.Background(), newPresignedPUTClient(), "https://s3.example.com/b/k", []byte("x"), nil)
	if err != nil {
		t.Fatalf("put: %v", err)
	}
	if host != "s3.example.com" {
		t.Fatalf("Host = %q, want the signed public host", host)
	}
}

// originStorage records the metadata of the two storage calls.
type originStorage struct {
	sedocv1.StorageServiceClient
	putURL string
	md     []metadata.MD
}

func (s *originStorage) InitiateUpload(ctx context.Context, _ *sedocv1.InitiateUploadRequest, _ ...grpc.CallOption) (*sedocv1.InitiateUploadResponse, error) {
	md, _ := metadata.FromOutgoingContext(ctx)
	s.md = append(s.md, md)
	return &sedocv1.InitiateUploadResponse{UploadId: "u", PresignedPutUrl: s.putURL}, nil
}

func (s *originStorage) CompleteUpload(ctx context.Context, _ *sedocv1.CompleteUploadRequest, _ ...grpc.CallOption) (*sedocv1.CompleteUploadResponse, error) {
	md, _ := metadata.FromOutgoingContext(ctx)
	s.md = append(s.md, md)
	return &sedocv1.CompleteUploadResponse{}, nil
}

// Every signed write funnels through PutSignedBlob, the ceremony and e-sign
// copies and the certificate of completion alike. A seal adds bytes, so each
// must reach storage marked at BOTH calls or a file near the tenant's limit
// comes back unsealed.
func TestPutSignedBlob_MarksBothStorageCalls(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusOK) }))
	defer srv.Close()
	st := &originStorage{putURL: srv.URL}
	c := &GRPCIngestClient{storage: st, http: srv.Client()}

	// The nil pool stops it at the blob lookup, after both calls.
	_, _ = c.PutSignedBlob(context.Background(), PutSignedBlobInput{
		TenantID: uuid.NewString(), UserID: uuid.NewString(), Filename: "signed.pdf",
		MimeType: "application/pdf", Bytes: []byte("%PDF"), RegionPin: "us-east-1",
	})

	if len(st.md) != 2 {
		t.Fatalf("storage calls = %d, want 2", len(st.md))
	}
	for i, md := range st.md {
		got := md.Get(middleware.UploadOriginMetadataKey)
		if len(got) != 1 || got[0] != middleware.UploadOriginSignature {
			t.Fatalf("call %d: origin = %v", i, got)
		}
	}
}
