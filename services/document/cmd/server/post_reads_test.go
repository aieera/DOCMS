package main

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/stretchr/testify/require"
)

// During license grace the catch-all sits behind LicenseWriteGate and answers
// 423 to any POST. These POSTs are reads: an external recipient must still be
// able to open a protected file, and a tenant to export and wind down.
func TestPostReadsStayOutsideTheLicenseGate(t *testing.T) {
	ok := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusOK) })
	mux := http.NewServeMux()
	mux.Handle("/", http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusLocked) }))
	var chained int
	mountPostReads(mux, func(next http.Handler) http.Handler {
		chained++
		return next
	}, ok, ok)
	require.Equal(t, 2, chained, "each mux goes through the shared auth chain")

	status := func(method, path string) int {
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, httptest.NewRequestWithContext(t.Context(), method, path, nil))
		return rec.Code
	}
	for _, path := range []string{
		"/api/v1/irm/licenses/check",
		"/api/v1/analytics/query",
		"/api/v1/analytics/reports/r1/run",
	} {
		require.Equal(t, http.StatusOK, status(http.MethodPost, path), path)
	}
	// The real writes next to them stay behind the gate.
	require.Equal(t, http.StatusLocked, status(http.MethodPost, "/api/v1/irm/export"))
	require.Equal(t, http.StatusLocked, status(http.MethodPost, "/api/v1/analytics/reports"))
}
