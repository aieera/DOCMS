package main

import (
	"context"
	"encoding/json"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/protobuf/types/known/emptypb"

	vdmserr "github.com/aieera/sedoc/pkg/errors"
	sedocv1 "github.com/aieera/sedoc/proto/gen/go/sedoc/v1"
)

// refusingServer answers every write it is asked with one domain error, the
// way the handlers do: through vdmserr.ToGRPCError.
type refusingServer struct {
	sedocv1.UnimplementedDocumentServiceServer
	err error
}

func (s *refusingServer) DeleteDocument(context.Context, *sedocv1.DeleteDocumentRequest) (*emptypb.Empty, error) {
	return nil, vdmserr.ToGRPCError(s.err)
}

func (s *refusingServer) CreateVersion(context.Context, *sedocv1.CreateVersionRequest) (*sedocv1.Version, error) {
	return nil, vdmserr.ToGRPCError(s.err)
}

func (s *refusingServer) RestoreVersion(context.Context, *sedocv1.RestoreVersionRequest) (*sedocv1.Version, error) {
	return nil, vdmserr.ToGRPCError(s.err)
}

func (s *refusingServer) UpdateLifecycle(context.Context, *sedocv1.UpdateLifecycleRequest) (*sedocv1.Document, error) {
	return nil, vdmserr.ToGRPCError(s.err)
}

// gatewayOver serves newGatewayMux over a real gRPC connection to srv, so the
// status crosses the wire the way it does in production.
func gatewayOver(t *testing.T, srv sedocv1.DocumentServiceServer) http.Handler {
	t.Helper()
	lis, err := (&net.ListenConfig{}).Listen(t.Context(), "tcp", "127.0.0.1:0")
	require.NoError(t, err)
	grpcSrv := grpc.NewServer()
	sedocv1.RegisterDocumentServiceServer(grpcSrv, srv)
	go func() { _ = grpcSrv.Serve(lis) }()
	t.Cleanup(grpcSrv.Stop)

	conn, err := grpc.NewClient(lis.Addr().String(), grpc.WithTransportCredentials(insecure.NewCredentials()))
	require.NoError(t, err)
	t.Cleanup(func() { _ = conn.Close() })

	mux := newGatewayMux()
	require.NoError(t, sedocv1.RegisterDocumentServiceHandler(context.Background(), mux, conn))
	return mux
}

const gatewayDoc = "01a1b640-5d62-70ad-869c-228c82332f14"

var heldRoutes = []struct{ name, method, path, body string }{
	{"delete", http.MethodDelete, "/api/v1/documents/" + gatewayDoc, ""},
	{"new version", http.MethodPost, "/api/v1/documents/" + gatewayDoc + "/versions", `{"content_blob_id":"` + gatewayDoc + `"}`},
	{"restore version", http.MethodPost, "/api/v1/documents/" + gatewayDoc + "/versions/" + gatewayDoc + "/restore", `{}`},
	{"lifecycle", http.MethodPost, "/api/v1/documents/" + gatewayDoc + "/lifecycle", `{"action":"LIFECYCLE_ACTION_DISPOSE"}`},
}

// Every held refusal answers 423 on the gateway routes, with the same body the
// hand-written REST routes give. grpc-gateway alone turns these into a 400.
func TestGateway_HeldRefusalsAre423(t *testing.T) {
	for _, held := range []*vdmserr.Error{vdmserr.ErrWORMLocked, vdmserr.ErrLegalHold, vdmserr.ErrRecordDeclared} {
		mux := gatewayOver(t, &refusingServer{err: held})
		for _, route := range heldRoutes {
			t.Run(held.Code+"/"+route.name, func(t *testing.T) {
				rec := httptest.NewRecorder()
				mux.ServeHTTP(rec, httptest.NewRequestWithContext(t.Context(), route.method, route.path, strings.NewReader(route.body)))

				require.Equal(t, http.StatusLocked, rec.Code, rec.Body.String())
				require.Contains(t, rec.Header().Get("Content-Type"), "application/json")
				var body vdmserr.HTTPError
				require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &body))
				require.Equal(t, held.Code, body.Type)
				require.Equal(t, held.Message, body.Message)
			})
		}
	}
}

func TestGateway_OtherRefusalsKeepTheirStatus(t *testing.T) {
	for _, tc := range []struct {
		name string
		err  error
		want int
	}{
		{"region violation", vdmserr.ErrRegionViolation, http.StatusBadRequest},
		{"a real concurrency conflict", vdmserr.Conflict("stale base version"), http.StatusConflict},
		{"validation", vdmserr.Validation("title", "required"), http.StatusBadRequest},
		{"not found", vdmserr.ErrNotFound, http.StatusNotFound},
	} {
		t.Run(tc.name, func(t *testing.T) {
			mux := gatewayOver(t, &refusingServer{err: tc.err})
			rec := httptest.NewRecorder()
			mux.ServeHTTP(rec, httptest.NewRequestWithContext(t.Context(), http.MethodDelete, "/api/v1/documents/"+gatewayDoc, nil))
			require.Equal(t, tc.want, rec.Code, rec.Body.String())
		})
	}
}

// Hand-back decision 4: a direct decision on a document a workflow run is
// deciding answers 409 with the code WORKFLOW_ACTIVE on the lifecycle route,
// so the web can point the user to the approval task.
func TestGateway_WorkflowActiveIs409WithItsCode(t *testing.T) {
	mux := gatewayOver(t, &refusingServer{err: vdmserr.ErrWorkflowActive})
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/v1/documents/"+gatewayDoc+"/lifecycle",
		strings.NewReader(`{"action":"LIFECYCLE_ACTION_APPROVE"}`)))

	require.Equal(t, http.StatusConflict, rec.Code, rec.Body.String())
	var body vdmserr.HTTPError
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &body))
	require.Equal(t, "WORKFLOW_ACTIVE", body.Type)
	require.Equal(t, vdmserr.ErrWorkflowActive.Message, body.Message)
}
