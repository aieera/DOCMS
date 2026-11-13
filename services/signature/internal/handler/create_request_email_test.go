package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/rs/zerolog"

	"github.com/aieera/sedoc/pkg/auth"
	"github.com/aieera/sedoc/services/signature/internal/service"
)

// QA 2026-11-07: "kk" was accepted as a signer. It is a client error, said in
// words, and refused before anything is written (the service has no pool here).
func TestCreateRequest_BadSignerEmailIs400(t *testing.T) {
	h := New(service.New(service.Config{}), zerolog.Nop())
	mux := http.NewServeMux()
	h.Register(mux)
	body := `{"document_id":"d","version_id":"v","provider":"internal",
		"signers":[{"email":"kk","name":"K","role":"signer","order":1}]}`
	req := httptest.NewRequest(http.MethodPost, "/api/v1/signatures/requests", bytes.NewBufferString(body))
	req = req.WithContext(auth.WithUser(context.Background(), auth.UserInfo{
		TenantID: uuid.New(), ID: uuid.New(), Role: "member",
	}))
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, req)
	if w.Code != http.StatusBadRequest {
		t.Fatalf("want 400, got %d: %s", w.Code, w.Body.String())
	}
	var out map[string]string
	_ = json.Unmarshal(w.Body.Bytes(), &out)
	if !strings.Contains(out["error"], `"kk" is not a valid email address`) {
		t.Errorf("the error must name the address: %q", out["error"])
	}
}
