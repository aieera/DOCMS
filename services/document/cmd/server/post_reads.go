package main

import "net/http"

// mountPostReads mounts the POST routes that are reads outside
// LicenseWriteGate, behind chain, the auth chain the gated routes use. They must
// stay available during license grace ("reads stay open so a tenant can export +
// wind down"):
//
//   - ADR 0119, analytics: the JSON query spec needs a body. Saved-report CRUD
//     stays inside the gate, as any other write does.
//   - The IRM license check: the online callback a recipient's viewer makes to
//     open a file. Its only writes are the open count and the open log. Issuing a
//     license (POST /api/v1/irm/export) stays inside the gate.
func mountPostReads(mux *http.ServeMux, chain func(http.Handler) http.Handler, analytics, irm http.Handler) {
	analyticsRead := chain(analytics)
	mux.Handle("POST /api/v1/analytics/query", analyticsRead)
	mux.Handle("POST /api/v1/analytics/reports/{id}/run", analyticsRead)
	mux.Handle("POST /api/v1/irm/licenses/check", chain(irm))
}
