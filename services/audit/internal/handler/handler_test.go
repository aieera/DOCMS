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
	"github.com/aieera/sedoc/services/audit/internal/service"
)

// Every handler here is tested at the validation layer only — we rely on the
// route-registration + header-parse code running before any svc call so a nil
// service is safe. If validation passes, reaching the nil svc.* method panics;
// all tests assert a 4xx short-circuit *before* that happens.

func newTestMux(t *testing.T) *http.ServeMux {
	t.Helper()
	h := &Handler{} // svc nil on purpose
	mux := http.NewServeMux()
	h.Register(mux)
	return mux
}

func TestAuditHandler_ListEvents_RejectsWithoutTenant(t *testing.T) {
	mux := newTestMux(t)
	req := httptest.NewRequest(http.MethodGet, "/api/v1/audit/events", nil)
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, req)
	if w.Code != http.StatusUnauthorized {
		t.Fatalf("want 401, got %d", w.Code)
	}
	var body map[string]string
	_ = json.Unmarshal(w.Body.Bytes(), &body)
	if !strings.Contains(body["error"], "tenant") {
		t.Errorf("error should mention tenant: %v", body)
	}
}

func TestAuditHandler_ExportCSV_RejectsWithoutTenant(t *testing.T) {
	mux := newTestMux(t)
	req := httptest.NewRequest(http.MethodGet, "/api/v1/audit/export", nil)
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, req)
	if w.Code != http.StatusUnauthorized {
		t.Fatalf("want 401, got %d", w.Code)
	}
}

func TestAuditHandler_VerifyIntegrity_RejectsWithoutTenant(t *testing.T) {
	mux := newTestMux(t)
	req := httptest.NewRequest(http.MethodPost, "/api/v1/audit/verify-integrity", nil)
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, req)
	if w.Code != http.StatusUnauthorized {
		t.Fatalf("want 401, got %d", w.Code)
	}
}

func TestAuditHandler_DataSubject_Validation(t *testing.T) {
	cases := []struct {
		name    string
		path    string
		session bool
		body    string
		want    int
	}{
		{"export: no session, no body", "/api/v1/audit/data-subject/export", false, "", http.StatusUnauthorized},
		{"export: session but empty body", "/api/v1/audit/data-subject/export", true, `{}`, http.StatusBadRequest},
		{"export: malformed JSON", "/api/v1/audit/data-subject/export", true, `{bad json`, http.StatusBadRequest},
		{"export: session + empty subject", "/api/v1/audit/data-subject/export", true, `{"subject_id":""}`, http.StatusBadRequest},
		{"anonymize: no session", "/api/v1/audit/data-subject/anonymize", false, `{"subject_id":"u1"}`, http.StatusUnauthorized},
		{"anonymize: empty subject", "/api/v1/audit/data-subject/anonymize", true, `{"subject_id":""}`, http.StatusBadRequest},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			mux := newTestMux(t)
			req := httptest.NewRequest(http.MethodPost, tc.path, bytes.NewBufferString(tc.body))
			if tc.session {
				req = req.WithContext(auth.WithUser(req.Context(), auth.UserInfo{TenantID: uuid.New(), Role: "admin"}))
			}
			w := httptest.NewRecorder()
			mux.ServeHTTP(w, req)
			if w.Code != tc.want {
				t.Errorf("want %d, got %d (body: %s)", tc.want, w.Code, w.Body.String())
			}
		})
	}
}

func TestAuditHandler_Writers_EmitJSON(t *testing.T) {
	w := httptest.NewRecorder()
	writeJSON(w, http.StatusTeapot, map[string]any{"ok": true, "n": 42})
	if w.Code != http.StatusTeapot {
		t.Fatalf("want 418, got %d", w.Code)
	}
	if ct := w.Header().Get("Content-Type"); ct != "application/json" {
		t.Errorf("content-type: %q", ct)
	}
	var got struct {
		OK bool    `json:"ok"`
		N  float64 `json:"n"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if !got.OK || got.N != 42 {
		t.Errorf("decoded: %+v", got)
	}
}

func TestAuditHandler_WriteError_ShapeIsConsistent(t *testing.T) {
	w := httptest.NewRecorder()
	writeError(w, http.StatusForbidden, "no access")
	if w.Code != http.StatusForbidden {
		t.Fatalf("want 403, got %d", w.Code)
	}
	var got map[string]string
	_ = json.Unmarshal(w.Body.Bytes(), &got)
	if got["error"] != "no access" {
		t.Errorf("want 'no access', got %q", got["error"])
	}
}

// H-12 follow-up 2: an admin session with no user id (e.g. an API-key
// principal without a user) cannot file an erasure: 400, not 500.
func TestAuditHandler_AnonymizeWithoutActor400(t *testing.T) {
	h := &Handler{svc: service.New(service.Config{Logger: zerolog.Nop()})}
	mux := http.NewServeMux()
	h.Register(mux)
	req := httptest.NewRequestWithContext(context.Background(), http.MethodPost, "/api/v1/audit/data-subject/anonymize",
		bytes.NewBufferString(`{"subject_id":"`+uuid.NewString()+`"}`))
	req = req.WithContext(auth.WithUser(req.Context(), auth.UserInfo{TenantID: uuid.New(), Role: "admin"}))
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, req)
	if w.Code != http.StatusBadRequest {
		t.Fatalf("want 400, got %d: %s", w.Code, w.Body.String())
	}
}
