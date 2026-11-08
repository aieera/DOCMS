package main

import (
	"net/http"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/aieera/sedoc/pkg/middleware"
)

// newHTTPHandler wraps the audit REST mux with the gateway-signature,
// body-size (DEC-19: 1 MiB, every audit route takes JSON or no body) and
// session middleware. Split out of main so the wiring is testable.
//
// TenantHTTP answers 401 for a request with no session, so no handler sees an
// anonymous caller. The signing key is public: outside parties fetch it to
// verify checkpoints, and it is platform-wide, not tenant data.
func newHTTPHandler(pool *pgxpool.Pool, mux http.Handler) http.Handler {
	root := http.NewServeMux()
	root.Handle("GET /api/v1/audit/signing-key", mux)
	root.Handle("/", middleware.TenantHTTP(pool)(mux))
	return middleware.RequireGatewaySignature()(
		middleware.MaxBody(middleware.MaxJSONBody)(
			middleware.SessionAuthOptional(middleware.SessionAuthConfig{Pool: pool})(root)))
}
