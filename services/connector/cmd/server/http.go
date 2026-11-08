package main

import (
	"net/http"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/aieera/sedoc/pkg/middleware"
)

// documentBodyPrefix is the only route family that carries document bytes
// (scan-capture bundles); everything else is small JSON.
const documentBodyPrefix = "/api/v1/connectors/capture/"

// withBodyLimits applies the DEC-19 body caps: 64 MiB on the capture routes,
// 1 MiB on every other route. A declared Content-Length over the cap is
// refused with 413 before the handler runs; a chunked body is cut off by
// http.MaxBytesReader.
func withBodyLimits(h http.Handler) http.Handler {
	jsonLimited := middleware.MaxBody(middleware.MaxJSONBody)(h)
	docLimited := middleware.MaxBody(middleware.MaxDocumentBody)(h)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, documentBodyPrefix) {
			docLimited.ServeHTTP(w, r)
			return
		}
		jsonLimited.ServeHTTP(w, r)
	})
}

// requireConnectorTenant answers 401 on the /api/v1/connectors routes when no
// session put a tenant on the context. Those handlers read the tenant from the
// session and nothing else. The other route families sit on the same mux but
// authenticate themselves: the OAuth callback by its HMAC-signed state, the
// webhooks by SessionOrAPIKey, the event poll by its stream token, the admin
// routes by adminOnly, and the /internal routes by the service key.
func requireConnectorTenant(pool *pgxpool.Pool) func(http.Handler) http.Handler {
	tenant := middleware.TenantHTTP(pool)
	return func(next http.Handler) http.Handler {
		gated := tenant(next)
		root := http.NewServeMux()
		root.Handle("/api/v1/connectors", gated)
		root.Handle("/api/v1/connectors/", gated)
		root.Handle("/api/v1/connectors/oauth/callback", next)
		root.Handle("/", next)
		return root
	}
}

// newHTTPServer sets the DEC-19 server timeouts. Handlers that legitimately
// write for longer (the SSE tail, Drive import, capture) extend their own
// write deadline with http.ResponseController — a per-route exemption, not
// a server-wide one.
func newHTTPServer(addr string, h http.Handler) *http.Server {
	return &http.Server{
		Addr:              addr,
		Handler:           h,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       60 * time.Second,
		WriteTimeout:      120 * time.Second,
		IdleTimeout:       120 * time.Second,
	}
}
