package handler

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/rs/zerolog"

	"github.com/aieera/sedoc/pkg/auth"
	"github.com/aieera/sedoc/services/workflow/internal/model"
	"github.com/aieera/sedoc/services/workflow/internal/service"
)

func newMux(t *testing.T) *http.ServeMux {
	t.Helper()
	h := &Handler{}
	mux := http.NewServeMux()
	h.Register(mux)
	return mux
}

func TestListDefinitions_RequiresTenant(t *testing.T) {
	mux := newMux(t)
	req := httptest.NewRequest(http.MethodGet, "/api/v1/workflows/definitions", nil)
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, req)
	if w.Code != http.StatusBadRequest {
		t.Fatalf("want 400, got %d", w.Code)
	}
}

func TestCreateDefinition_HeaderAndBodyValidation(t *testing.T) {
	cases := []struct {
		name     string
		tenantID string
		userID   string
		body     string
		want     int
	}{
		{"no tenant", "", "u1", `{"name":"x"}`, http.StatusBadRequest},
		{"no user", "t1", "", `{"name":"x"}`, http.StatusBadRequest},
		{"empty name", "t1", "u1", `{"name":""}`, http.StatusBadRequest},
		{"missing name field", "t1", "u1", `{}`, http.StatusBadRequest},
		{"malformed json", "t1", "u1", `{{{`, http.StatusBadRequest},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			mux := newMux(t)
			req := httptest.NewRequest(http.MethodPost, "/api/v1/workflows/definitions", bytes.NewBufferString(tc.body))
			if tc.tenantID != "" {
				req.Header.Set("X-Tenant-ID", tc.tenantID)
			}
			if tc.userID != "" {
				req.Header.Set("X-User-ID", tc.userID)
			}
			w := httptest.NewRecorder()
			mux.ServeHTTP(w, req)
			if w.Code != tc.want {
				t.Errorf("want %d, got %d (body: %s)", tc.want, w.Code, w.Body.String())
			}
		})
	}
}

// The seam of QA finding 1: the body the template editor really sends (pinned
// from the web side by editorPayload.test.tsx) goes through the same decoder
// the handler uses, and every step comes out with its approver. The editor
// used to send `assignee: {type, value}`, which this decoder drops without a
// word, so every saved step had nobody to ask.
func TestEditorPayload_KeepsTheApproverThroughTheDecoder(t *testing.T) {
	raw, err := os.ReadFile("../../../../docs/api/workflow-examples/editor-save-payload.json")
	if err != nil {
		t.Fatal(err)
	}
	var body createDefBody
	if err := json.Unmarshal(raw, &body); err != nil {
		t.Fatalf("the backend cannot decode what the editor sends: %v", err)
	}
	want := map[string]string{
		"step-legal": "486d4442-32cc-4820-b1b4-a9c04f87abd2",
		"step-sign":  "0193f0f6-7a11-7c3e-8a55-3f7f1a2b4c5d",
	}
	if len(body.Steps) != len(want) {
		t.Fatalf("got %d steps, want %d", len(body.Steps), len(want))
	}
	for _, s := range body.Steps {
		if s.AssigneeID != want[s.ID] {
			t.Errorf("step %s: assignee_id = %q, want %q", s.ID, s.AssigneeID, want[s.ID])
		}
	}
	if err := model.ValidateSteps(body.Steps); err != nil {
		t.Errorf("the editor's payload must pass the server's validation: %v", err)
	}
}

func postDefinition(t *testing.T, body string) *httptest.ResponseRecorder {
	t.Helper()
	h := New(service.New(service.Config{}), zerolog.Nop())
	mux := http.NewServeMux()
	h.Register(mux)
	tenant, user := uuid.New(), uuid.New()
	req := httptest.NewRequestWithContext(t.Context(), http.MethodPost, "/api/v1/workflows/definitions", bytes.NewBufferString(body))
	ctx := auth.WithUser(req.Context(), auth.UserInfo{ID: user, TenantID: tenant, Role: "member"})
	req = req.WithContext(auth.SetTenantID(ctx, tenant))
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, req)
	return w
}

func TestCreateDefinition_RefusesAStepWithNoApprover(t *testing.T) {
	// What an out-of-date client (or the ADR's `assignee` object) sends: the
	// decoder drops the field, so the step has no approver and is refused
	// here rather than stored.
	w := postDefinition(t, `{"name":"x","steps":[{"id":"s1","type":"approval","name":"Legal",`+
		`"assignee":{"type":"user","value":"486d4442-32cc-4820-b1b4-a9c04f87abd2"}}]}`)
	if w.Code != http.StatusUnprocessableEntity {
		t.Fatalf("want 422, got %d (body: %s)", w.Code, w.Body.String())
	}
	if !strings.Contains(w.Body.String(), `step \"Legal\" has no approver`) {
		t.Errorf("the refusal must name the step: %s", w.Body.String())
	}
}

func TestCreateDefinition_SaysWhatIsWrongWithUndecodableSteps(t *testing.T) {
	// on_true holds step ids in the editor and nested steps in the engine, so
	// this body does not decode. It used to answer "name required".
	w := postDefinition(t, `{"name":"x","steps":[{"id":"c","type":"conditional","condition_rego":"true","on_true":["s2"]}]}`)
	if w.Code != http.StatusBadRequest {
		t.Fatalf("want 400, got %d", w.Code)
	}
	if strings.Contains(w.Body.String(), "name required") {
		t.Errorf("a template with a name must not be told it needs one: %s", w.Body.String())
	}
}

func TestStartInstance_RejectsInvalidJSON(t *testing.T) {
	mux := newMux(t)
	req := httptest.NewRequest(http.MethodPost, "/api/v1/workflows/instances", bytes.NewBufferString("not json"))
	req.Header.Set("X-Tenant-ID", "t1")
	req.Header.Set("X-User-ID", "u1")
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, req)
	if w.Code != http.StatusBadRequest {
		t.Fatalf("want 400, got %d", w.Code)
	}
}

func TestSignalStep_RejectsInvalidJSON(t *testing.T) {
	mux := newMux(t)
	req := httptest.NewRequest(http.MethodPost, "/api/v1/workflows/instances/i1/signal", bytes.NewBufferString("{bad"))
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, req)
	if w.Code != http.StatusBadRequest {
		t.Fatalf("want 400, got %d", w.Code)
	}
}

func TestWriteJSON_Shape(t *testing.T) {
	w := httptest.NewRecorder()
	writeJSON(w, http.StatusCreated, map[string]string{"status": "ok"})
	if w.Code != http.StatusCreated {
		t.Fatalf("status: %d", w.Code)
	}
	var body map[string]string
	_ = json.Unmarshal(w.Body.Bytes(), &body)
	if body["status"] != "ok" {
		t.Errorf("body: %v", body)
	}
}

func TestListTasks_RequiresHeaders(t *testing.T) {
	mux := newMux(t)
	req := httptest.NewRequest(http.MethodGet, "/api/v1/workflows/tasks", nil)
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, req)
	if w.Code != http.StatusBadRequest {
		t.Fatalf("want 400, got %d", w.Code)
	}
}

func TestListTasks_InvalidStatus(t *testing.T) {
	mux := newMux(t)
	req := httptest.NewRequest(http.MethodGet, "/api/v1/workflows/tasks?status=bogus", nil)
	req.Header.Set("X-Tenant-ID", "t1")
	req.Header.Set("X-User-ID", "u1")
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, req)
	if w.Code != http.StatusBadRequest {
		t.Fatalf("want 400, got %d", w.Code)
	}
}

func TestCreateDefBody_Binding(t *testing.T) {
	raw := `{"name":"Invoice Approval","description":"2-step","steps":[{"name":"review","type":"approval","assignee_id":"u1"}]}`
	var body createDefBody
	if err := json.Unmarshal([]byte(raw), &body); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	if body.Name != "Invoice Approval" {
		t.Errorf("name: %q", body.Name)
	}
	if len(body.Steps) != 1 {
		t.Fatalf("steps: %d", len(body.Steps))
	}
}

// H-10: the template write gates map to 404 (missing or unreadable private
// template — no existence leak) and 403 (visible but not manageable);
// anything else is a 500 that does not echo internals.
func TestDefinitionWriteErrorMapping(t *testing.T) {
	h := &Handler{log: zerolog.Nop()}
	cases := []struct {
		err  error
		want int
	}{
		{service.ErrNotFound, http.StatusNotFound},
		{fmt.Errorf("wrapped: %w", service.ErrForbidden), http.StatusForbidden},
		{errors.New("pq: connection refused at 10.0.0.5"), http.StatusInternalServerError},
	}
	for _, tc := range cases {
		w := httptest.NewRecorder()
		h.writeDefinitionWriteError(w, tc.err, "update")
		if w.Code != tc.want {
			t.Errorf("%v: got %d, want %d", tc.err, w.Code, tc.want)
		}
		if strings.Contains(w.Body.String(), "10.0.0.5") {
			t.Errorf("%v: response leaks internals: %s", tc.err, w.Body.String())
		}
	}
}

// A refused step decision says why with its own status: not the current
// approver 403, a closed run 409, not a decision 400, an unknown run 404.
func TestSignalStepErrorMapping(t *testing.T) {
	h := &Handler{log: zerolog.Nop()}
	cases := []struct {
		err  error
		want int
	}{
		{service.ErrNotCurrentApprover, http.StatusForbidden},
		{service.ErrRunEnded, http.StatusConflict},
		{service.ErrInvalidDecision, http.StatusBadRequest},
		{service.ErrNotFound, http.StatusNotFound},
		{errors.New("temporal: dial tcp 10.0.0.5:7233"), http.StatusInternalServerError},
	}
	for _, tc := range cases {
		w := httptest.NewRecorder()
		h.writeSignalError(w, tc.err)
		if w.Code != tc.want {
			t.Errorf("%v: got %d, want %d", tc.err, w.Code, tc.want)
		}
		if strings.Contains(w.Body.String(), "10.0.0.5") {
			t.Errorf("%v: response leaks internals: %s", tc.err, w.Body.String())
		}
	}
}
