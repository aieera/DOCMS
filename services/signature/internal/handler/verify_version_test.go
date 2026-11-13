package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"

	"github.com/google/uuid"
	"github.com/rs/zerolog"

	"github.com/aieera/sedoc/pkg/auth"
	"github.com/aieera/sedoc/services/signature/internal/pades"
	"github.com/aieera/sedoc/services/signature/internal/service"
)

// GET /signatures/documents/{documentId}/versions/{versionId}/verification
// validates a stored version on the server. The panel used to download the
// whole file and post it back to verify-bytes every time it opened. The bytes
// are read from the document service's decrypt path AS THE CALLER, so its
// view check decides: the signature service never validates a version the
// caller could not open.

type fakeDocService struct {
	mu      sync.Mutex
	status  int
	body    []byte
	paths   []string
	headers []http.Header
}

func (f *fakeDocService) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	f.paths = append(f.paths, r.URL.Path)
	f.headers = append(f.headers, r.Header.Clone())
	f.mu.Unlock()
	if f.status != http.StatusOK {
		w.WriteHeader(f.status)
		return
	}
	_, _ = w.Write(f.body)
}

func verifyHarness(t *testing.T, doc *fakeDocService, opts pades.VerifierOptions) http.Handler {
	t.Helper()
	srv := httptest.NewServer(doc)
	t.Cleanup(srv.Close)
	svc := service.New(service.Config{Logger: zerolog.Nop()})
	svc.AddDocumentFetcher(srv.URL, "internal-key", "")
	svc.ConfigurePAdES(opts)
	mux := http.NewServeMux()
	New(svc, zerolog.Nop()).Register(mux)
	return mux
}

func sealedFixture(t *testing.T) []byte {
	t.Helper()
	b, err := os.ReadFile("../pades/testdata/qa-sealed-2sig.pdf")
	if err != nil {
		t.Fatal(err)
	}
	return b
}

type caller struct {
	tenant, user uuid.UUID
	role         string
}

func getVerification(t *testing.T, h http.Handler, c caller, docID, verID string) *httptest.ResponseRecorder {
	t.Helper()
	r := httptest.NewRequestWithContext(context.Background(), http.MethodGet,
		"/api/v1/signatures/documents/"+docID+"/versions/"+verID+"/verification", http.NoBody)
	r = r.WithContext(auth.WithUser(r.Context(), auth.UserInfo{ID: c.user, TenantID: c.tenant, Role: c.role, Email: "v@example.com"}))
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w
}

func TestVerifyVersion_ValidatesTheStoredBytesAsTheCaller(t *testing.T) {
	doc := &fakeDocService{status: http.StatusOK, body: sealedFixture(t)}
	h := verifyHarness(t, doc, pades.VerifierOptions{SkipNetworkLookups: true})
	c := caller{uuid.New(), uuid.New(), "viewer"}
	docID, verID := uuid.NewString(), uuid.NewString()

	w := getVerification(t, h, c, docID, verID)
	if w.Code != http.StatusOK {
		t.Fatalf("status = %d; body %s", w.Code, w.Body.String())
	}
	var rep pades.Report
	if err := json.Unmarshal(w.Body.Bytes(), &rep); err != nil {
		t.Fatal(err)
	}
	if rep.SignatureCount != 2 || !rep.TamperEvident {
		t.Fatalf("report = %+v", rep)
	}
	if len(doc.paths) != 1 || doc.paths[0] != "/api/v1/documents/"+docID+"/versions/"+verID+"/decrypt-stream" {
		t.Fatalf("document service asked for %v", doc.paths)
	}
	got := doc.headers[0]
	if got.Get("X-User-ID") != c.user.String() || got.Get("X-User-Role") != "viewer" || got.Get("X-Auth-Tenant-ID") != c.tenant.String() {
		t.Fatalf("the read was not made as the caller: %v", got)
	}
	if cc := w.Header().Get("Cache-Control"); !strings.Contains(cc, "no-store") {
		t.Errorf("Cache-Control = %q: a per-user answer must not be cached by intermediaries", cc)
	}
}

func TestVerifyVersion_Refusals(t *testing.T) {
	c := caller{uuid.New(), uuid.New(), "viewer"}
	for name, tc := range map[string]struct {
		docStatus int
		want      int
	}{
		"the caller may not view the document": {http.StatusForbidden, http.StatusForbidden},
		"no such version":                      {http.StatusNotFound, http.StatusNotFound},
		"the document service fails":           {http.StatusInternalServerError, http.StatusBadGateway},
	} {
		t.Run(name, func(t *testing.T) {
			h := verifyHarness(t, &fakeDocService{status: tc.docStatus}, pades.VerifierOptions{SkipNetworkLookups: true})
			w := getVerification(t, h, c, uuid.NewString(), uuid.NewString())
			if w.Code != tc.want {
				t.Fatalf("status = %d, want %d; body %s", w.Code, tc.want, w.Body.String())
			}
			if strings.Contains(w.Body.String(), "status 500") {
				t.Errorf("internal detail echoed: %s", w.Body.String())
			}
		})
	}

	t.Run("ids that are not uuids are refused before any read", func(t *testing.T) {
		doc := &fakeDocService{status: http.StatusOK}
		h := verifyHarness(t, doc, pades.VerifierOptions{SkipNetworkLookups: true})
		for _, ids := range [][2]string{{"not-a-uuid", uuid.NewString()}, {uuid.NewString(), "x%2F..%2Fadmin"}} {
			if w := getVerification(t, h, c, ids[0], ids[1]); w.Code != http.StatusBadRequest {
				t.Errorf("%v: status = %d, want 400", ids, w.Code)
			}
		}
		if len(doc.paths) != 0 {
			t.Fatalf("document service was asked for %v", doc.paths)
		}
	})
}

// A version that is not a PDF answers 200 with the report that says so: it
// is a finding about the file, as on verify-bytes.
func TestVerifyVersion_NonPDFIsAReport(t *testing.T) {
	h := verifyHarness(t, &fakeDocService{status: http.StatusOK, body: []byte("\xff\xd8\xff\xe0 a jpeg")}, pades.VerifierOptions{SkipNetworkLookups: true})
	w := getVerification(t, h, caller{uuid.New(), uuid.New(), "viewer"}, uuid.NewString(), uuid.NewString())
	if w.Code != http.StatusOK || !strings.Contains(w.Body.String(), "not_a_pdf") {
		t.Fatalf("status = %d; body %s", w.Code, w.Body.String())
	}
}
