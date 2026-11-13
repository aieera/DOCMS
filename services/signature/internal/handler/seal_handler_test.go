package handler

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/rs/zerolog"

	"github.com/aieera/sedoc/pkg/auth"
	"github.com/aieera/sedoc/services/signature/internal/service"
	"github.com/aieera/sedoc/services/signature/internal/signer"
)

// unusedIngest never runs: these requests stop before the sealed bytes exist.
type unusedIngest struct{}

func (unusedIngest) PutSignedBlob(context.Context, service.PutSignedBlobInput) (*service.PutSignedBlobResult, error) {
	panic("nothing was sealed")
}

func (unusedIngest) CreateVersionFromBlob(context.Context, service.CreateVersionFromBlobInput) (string, error) {
	panic("nothing was sealed")
}

func sealMux(t *testing.T, document http.HandlerFunc) *http.ServeMux {
	t.Helper()
	docSrv := httptest.NewServer(document)
	t.Cleanup(docSrv.Close)
	svc := service.New(service.Config{Logger: zerolog.Nop()})
	svc.AddIngest(unusedIngest{})
	svc.AddSealer(signer.NewMockSigner(), docSrv.URL, "internal-key", "", "", signer.LevelBB)
	mux := http.NewServeMux()
	New(svc, zerolog.Nop()).RegisterSeal(mux)
	return mux
}

func postSeal(mux *http.ServeMux, path string) *httptest.ResponseRecorder {
	body := `{"document_id":"` + uuid.NewString() + `","version_id":"` + uuid.NewString() + `"}`
	r := httptest.NewRequestWithContext(context.Background(), http.MethodPost, path, strings.NewReader(body))
	r = r.WithContext(auth.WithUser(r.Context(), auth.UserInfo{ID: uuid.New(), TenantID: uuid.New(), Role: "admin"}))
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, r)
	return w
}

var sealRoutes = []string{"/api/v1/signatures/internal/seal", "/api/v1/signatures/internal/seal-ceremony"}

// A version that is not a PDF is the request's problem and retrying cannot
// help, so it must not read as a server failure on either route.
func TestSeal_NonPDFIsNotAServerError(t *testing.T) {
	mux := sealMux(t, func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte("\xff\xd8\xff\xe0 a jpeg"))
	})
	for _, path := range sealRoutes {
		t.Run(path, func(t *testing.T) {
			w := postSeal(mux, path)
			if w.Code != http.StatusUnprocessableEntity || !strings.Contains(w.Body.String(), service.ErrNotSealable.Error()) {
				t.Fatalf("status = %d, body = %s; want 422 with the reason", w.Code, w.Body.String())
			}
		})
	}
}

func TestSeal_OtherFailuresStayServerErrors(t *testing.T) {
	mux := sealMux(t, func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusBadGateway)
	})
	for _, path := range sealRoutes {
		t.Run(path, func(t *testing.T) {
			if w := postSeal(mux, path); w.Code != http.StatusInternalServerError {
				t.Fatalf("status = %d, want 500", w.Code)
			}
		})
	}
}
