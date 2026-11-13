package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/google/uuid"
	"github.com/rs/zerolog"

	"github.com/aieera/sedoc/pkg/auth"
	"github.com/aieera/sedoc/services/signature/internal/service"
)

// Owner decision 6: a signature request (in-person, remote, e-sign vendor or
// QES: they all start here) for a version that is not a PDF is refused with a
// clear 422 before anything is created. PAdES exists only for PDFs, so the
// request could only ever end as a ceremony with no seal in the file.
func TestCreateRequest_NonPDFVersionIsRefused(t *testing.T) {
	tenant, user := uuid.New(), uuid.New()
	doc, ver := uuid.NewString(), uuid.NewString()
	for _, provider := range []string{"internal", "docusign", "adobe_sign", "qes_swisscom"} {
		t.Run(provider, func(t *testing.T) {
			var asked []string
			// No service: reaching CreateRequest would panic.
			h := &Handler{log: zerolog.Nop(), pdfCheck: func(_ context.Context, tn, d, v string) error {
				asked = append(asked, tn, d, v)
				return fmt.Errorf("%w; this version is image/jpeg", service.ErrNotPDF)
			}}
			mux := http.NewServeMux()
			h.Register(mux)
			body := fmt.Sprintf(`{"document_id":%q,"version_id":%q,"provider":%q,"signing_mode":"in_person",
				"signers":[{"email":"a@example.com","name":"A","role":"signer","order":1}]}`, doc, ver, provider)
			r := httptest.NewRequestWithContext(context.Background(), http.MethodPost, "/api/v1/signatures/requests", bytes.NewBufferString(body))
			r = r.WithContext(auth.WithUser(r.Context(), auth.UserInfo{ID: user, TenantID: tenant, Role: "editor"}))
			w := httptest.NewRecorder()
			mux.ServeHTTP(w, r)

			if w.Code != http.StatusUnprocessableEntity {
				t.Fatalf("status = %d, want 422; body %s", w.Code, w.Body.String())
			}
			if want := []string{tenant.String(), doc, ver}; fmt.Sprint(asked) != fmt.Sprint(want) {
				t.Fatalf("checked %v, want %v", asked, want)
			}
			var got map[string]string
			if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil {
				t.Fatal(err)
			}
			if got["code"] != "SIGNATURE_NOT_PDF" || got["error"] == "" {
				t.Errorf("body = %v", got)
			}
			if got["message"] != notPDFMessageEN || got["message_ar"] != notPDFMessageAR {
				t.Errorf("messages = %q / %q", got["message"], got["message_ar"])
			}
		})
	}
}

// A version that is not one of the named document's is a malformed request.
func TestCreateRequest_VersionOfAnotherDocumentIs400(t *testing.T) {
	h := &Handler{log: zerolog.Nop(), pdfCheck: func(context.Context, string, string, string) error {
		return fmt.Errorf("%w: version_id is not a version of document_id", service.ErrInvalidRequest)
	}}
	mux := http.NewServeMux()
	h.Register(mux)
	body := fmt.Sprintf(`{"document_id":%q,"version_id":%q,"signers":[{"email":"a@example.com","name":"A"}]}`, uuid.NewString(), uuid.NewString())
	r := httptest.NewRequestWithContext(context.Background(), http.MethodPost, "/api/v1/signatures/requests", bytes.NewBufferString(body))
	r = r.WithContext(auth.WithUser(r.Context(), auth.UserInfo{ID: uuid.New(), TenantID: uuid.New(), Role: "editor"}))
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, r)
	if w.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want 400; body %s", w.Code, w.Body.String())
	}
}
