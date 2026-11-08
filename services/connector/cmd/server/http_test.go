package main

import (
	"bytes"
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/aieera/sedoc/pkg/auth"
)

// DEC-19: JSON routes take at most 1 MiB, the capture routes (document
// bytes) 64 MiB; anything declared larger is refused with 413 before the
// handler runs.
func TestConnectorAPI_413OverLimit(t *testing.T) {
	reached := 0
	h := withBodyLimits(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		reached++
		w.WriteHeader(http.StatusNoContent)
	}))
	send := func(path string, size int, declared int64) int {
		req := httptest.NewRequestWithContext(context.Background(), http.MethodPost, path, bytes.NewReader(make([]byte, size)))
		if declared > 0 {
			req.ContentLength = declared
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, req)
		return w.Code
	}
	for _, p := range []string{"/api/v1/webhooks", "/api/v1/admin/email-configs", "/api/v1/admin/intake/folders", "/api/v1/connectors/google/config"} {
		if code := send(p, 2<<20, 0); code != http.StatusRequestEntityTooLarge {
			t.Errorf("%s with 2 MiB: got %d, want 413", p, code)
		}
	}
	if reached != 0 {
		t.Fatalf("over-limit JSON bodies reached the handler %d times", reached)
	}
	if code := send("/api/v1/connectors/capture/commit", 2<<20, 0); code != http.StatusNoContent {
		t.Errorf("capture with 2 MiB: got %d, want it accepted", code)
	}
	if code := send("/api/v1/connectors/capture/analyze", 16, 65<<20); code != http.StatusRequestEntityTooLarge {
		t.Errorf("capture declaring 65 MiB: got %d, want 413", code)
	}
}

func TestConnectorAPI_ServerTimeouts(t *testing.T) {
	srv := newHTTPServer(":0", http.NotFoundHandler())
	if srv.ReadHeaderTimeout != 5*time.Second || srv.ReadTimeout != 60*time.Second ||
		srv.WriteTimeout != 120*time.Second || srv.IdleTimeout != 120*time.Second {
		t.Fatalf("timeouts = header %v read %v write %v idle %v", srv.ReadHeaderTimeout, srv.ReadTimeout, srv.WriteTimeout, srv.IdleTimeout)
	}
}

// The connector routes read the tenant from the session, so without one they
// answered 400 "tenant required", or 500 on the list route, which passed the
// empty tenant to the database. Every other route family answers for itself.
func TestConnectorAPI_AnonymousConnectorRoutesAre401(t *testing.T) {
	reached := ""
	stub := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		reached = r.URL.Path
		w.WriteHeader(http.StatusNoContent)
	})
	send := func(method, path string) int {
		reached = ""
		req := httptest.NewRequestWithContext(context.Background(), method, path, nil)
		w := httptest.NewRecorder()
		requireConnectorTenant(nil)(stub).ServeHTTP(w, req)
		return w.Code
	}
	for _, rt := range [][2]string{
		{http.MethodGet, "/api/v1/connectors"},
		{http.MethodGet, "/api/v1/connectors/google"},
		{http.MethodGet, "/api/v1/connectors/google/auth-url"},
		{http.MethodPut, "/api/v1/connectors/google/config"},
		{http.MethodPost, "/api/v1/connectors/google/disconnect"},
		{http.MethodPost, "/api/v1/connectors/google/drive/import"},
		{http.MethodPut, "/api/v1/connectors/m365/config"},
		{http.MethodGet, "/api/v1/connectors/m365/sites"},
		{http.MethodGet, "/api/v1/connectors/m365/drives/d/items"},
		{http.MethodPost, "/api/v1/connectors/capture/commit"},
	} {
		if code := send(rt[0], rt[1]); code != http.StatusUnauthorized || reached != "" {
			t.Errorf("%s %s: got %d, reached %q; want 401 and no handler", rt[0], rt[1], code, reached)
		}
	}
	for _, rt := range [][2]string{
		{http.MethodGet, "/api/v1/connectors/oauth/callback"}, // the vendor's redirect, HMAC-signed state
		{http.MethodPost, "/api/v1/webhooks"},                 // SessionOrAPIKey on the route
		{http.MethodGet, "/api/v1/events"},                    // event-stream token
		{http.MethodGet, "/api/v1/admin/email-configs"},       // adminOnly answers 401
		{http.MethodPost, "/internal/v1/connectors/purge-subject"},
	} {
		if code := send(rt[0], rt[1]); code != http.StatusNoContent || reached != rt[1] {
			t.Errorf("%s %s: got %d, reached %q; want it left to the route", rt[0], rt[1], code, reached)
		}
	}
}

// A resolved session keeps reaching the connector handlers.
func TestConnectorAPI_SessionReachesConnectorRoutes(t *testing.T) {
	h := requireConnectorTenant(nil)(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	}))
	req := httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/api/v1/connectors", nil)
	req = req.WithContext(auth.WithUser(req.Context(), auth.UserInfo{ID: uuid.New(), TenantID: uuid.New(), Role: "admin"}))
	w := httptest.NewRecorder()
	h.ServeHTTP(w, req)
	if w.Code != http.StatusNoContent {
		t.Fatalf("got %d, want the session through", w.Code)
	}
}
