package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"

	"github.com/aieera/sedoc/pkg/auth"
)

// No session means 401, not the handlers' old "400 no tenant on session". The
// published signing key stays open so outside parties can verify checkpoints.
func TestHTTPHandler_AnonymousGets401(t *testing.T) {
	t.Setenv("SEDOC_GATEWAY_SECRET", "gw-anon")
	reached := false
	stub := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		reached = true
		w.WriteHeader(http.StatusOK)
	})
	send := func(method, path string) int {
		r := httptest.NewRequestWithContext(context.Background(), method, path, nil)
		r.Header.Set("X-Gateway-Signature", "gw-anon")
		w := httptest.NewRecorder()
		newHTTPHandler(nil, stub).ServeHTTP(w, r)
		return w.Code
	}

	for _, rt := range [][2]string{
		{http.MethodGet, "/api/v1/audit/events"},
		{http.MethodGet, "/api/v1/audit/export"},
		{http.MethodGet, "/api/v1/audit/checkpoints"},
		{http.MethodPost, "/api/v1/audit/verify-integrity"},
		{http.MethodPost, "/api/v1/audit/data-subject/export"},
		{http.MethodGet, "/api/v1/admin/siem/sinks"},
		{http.MethodDelete, "/api/v1/admin/siem/sinks/1"},
	} {
		require.Equal(t, http.StatusUnauthorized, send(rt[0], rt[1]), "%s %s", rt[0], rt[1])
	}
	require.False(t, reached, "an anonymous request reached a handler")

	require.Equal(t, http.StatusOK, send(http.MethodGet, "/api/v1/audit/signing-key"))
	require.True(t, reached, "the public signing key must stay reachable")
}

// A resolved session keeps reaching the handlers.
func TestHTTPHandler_SessionPasses(t *testing.T) {
	t.Setenv("SEDOC_GATEWAY_SECRET", "gw-anon")
	stub := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusOK) })
	r := httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/api/v1/audit/events", nil)
	r.Header.Set("X-Gateway-Signature", "gw-anon")
	r = r.WithContext(auth.WithUser(r.Context(), auth.UserInfo{ID: uuid.New(), TenantID: uuid.New(), Role: "admin"}))
	w := httptest.NewRecorder()
	newHTTPHandler(nil, stub).ServeHTTP(w, r)
	require.Equal(t, http.StatusOK, w.Code)
}
