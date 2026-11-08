// Package middleware: CSRF double-submit validator (Wave 6 Prompt 6.2).
//
// Pattern: the server issues two cookies at login — the httpOnly
// session cookie and a JS-readable `dms_csrf` cookie. On every
// mutating request (POST / PUT / PATCH / DELETE), the frontend reads
// the CSRF cookie and echoes it back in the `X-CSRF-Token` header.
// The middleware rejects the request unless:
//
//   - the CSRF cookie is present AND non-empty, AND
//   - the header is present AND non-empty, AND
//   - they compare equal (constant-time).
//
// Safe methods (GET / HEAD / OPTIONS) are exempt.
//
// Bearer callers with no session cookie, API keys (`Bearer vdms_*`)
// among them, are ALSO exempt: they have no ambient credential to
// ride, and forging their request requires the bearer secret already.
// An API key that arrives with a session cookie is settled before this
// check: SessionOrAPIKey and SessionAuthOptional leave the cookie out.
//
// A rejection is a 403 with a stable JSON body:
//
//	{"type":"FORBIDDEN","code":"CSRF_FAILED","message":"csrf: missing header","correlation_id":"…"}
package middleware

import (
	"crypto/subtle"
	"net/http"
	"strings"

	"github.com/aieera/sedoc/pkg/auth"
)

const (
	// CSRFCookieName is the JS-readable sibling of the httpOnly
	// session cookie. Name pinned; the auth service writes it and
	// every service that enforces CSRF reads this same name.
	CSRFCookieName = "dms_csrf"

	// CSRFHeaderName is the echo header. Axios client interceptor
	// (web/src/api/client.ts) copies the cookie value in.
	CSRFHeaderName = "X-CSRF-Token"

	// CSRFErrorCode is the machine-readable `code` on the 403 JSON body.
	CSRFErrorCode = "CSRF_FAILED"
)

// CSRFDoubleSubmit returns middleware that rejects mutating requests
// without a matching CSRF cookie + header pair.
//
// Only the auth service wires this by hand, because its AuthMiddleware is its
// own. Everywhere else the check runs inside SessionAuth, SessionAuthOptional
// and SessionOrAPIKey (enforceSessionCSRF), so a service cannot forget it.
func CSRFDoubleSubmit() func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if reason := csrfViolation(r, defaultSessionCookie); reason != "" {
				writeCSRFFailure(w, r, reason)
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}

// enforceSessionCSRF is the check the shared session middlewares run once a
// session has resolved, the one point where a browser's ambient cookie
// becomes an identity. It sits there rather than at the edge because :3000
// (the Vite proxy) reaches the services without passing through Kong. A
// session that came from an Authorization header has no ambient credential
// to ride, so only cookie sessions are checked. Returns false after writing
// the 403.
func enforceSessionCSRF(w http.ResponseWriter, r *http.Request, sessionCookie string) bool {
	if c, err := r.Cookie(sessionCookie); err != nil || c.Value == "" {
		return true
	}
	if reason := csrfViolation(r, sessionCookie); reason != "" {
		writeCSRFFailure(w, r, reason)
		return false
	}
	return true
}

// csrfViolation returns why r fails the double-submit rule, or "" when it
// passes or the rule does not apply to it.
func csrfViolation(r *http.Request, sessionCookie string) string {
	if isSafeMethod(r.Method) {
		return ""
	}
	// Bearer callers with NO session cookie (API keys, the mobile app, add-ins,
	// ADR 0117) are exempt: CSRF rides ambient cookies, and a cookie-less
	// request authenticates only via the Authorization header the caller
	// attached explicitly (forms can't set it; cross-origin fetch needs a CORS
	// preflight). The no-cookie guard keeps the exemption from ever bypassing
	// the check for a browser that DOES hold a session cookie, whatever the
	// header says: a vdms_ prefix is a claim until APIKeyAuth has checked it.
	if strings.HasPrefix(r.Header.Get("Authorization"), "Bearer ") {
		if _, err := r.Cookie(sessionCookie); err != nil {
			return ""
		}
	}
	c, err := r.Cookie(CSRFCookieName)
	if err != nil || c == nil || c.Value == "" {
		return "csrf: missing cookie"
	}
	header := r.Header.Get(CSRFHeaderName)
	if header == "" {
		return "csrf: missing header"
	}
	if subtle.ConstantTimeCompare([]byte(header), []byte(c.Value)) != 1 {
		return "csrf: token mismatch"
	}
	return ""
}

// writeCSRFFailure answers 403. `type` is the shared error vocabulary the web
// client already humanizes; `code` is the stable value for a caller to branch
// on, and `message` names which half of the pair failed.
func writeCSRFFailure(w http.ResponseWriter, r *http.Request, reason string) {
	writeJSON(w, http.StatusForbidden, map[string]any{
		"type":           "FORBIDDEN",
		"code":           CSRFErrorCode,
		"message":        reason,
		"correlation_id": auth.GetCorrelationID(r.Context()),
	})
}

func isSafeMethod(m string) bool {
	switch m {
	case http.MethodGet, http.MethodHead, http.MethodOptions:
		return true
	}
	return false
}
