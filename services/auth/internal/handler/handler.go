// Package handler exposes the auth service's HTTP surface (JSON over
// chi router). A session-validation middleware is also exported for every
// other SeDoc service to import.
package handler

import (
	cryptorand "crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/rs/zerolog"

	"github.com/aieera/sedoc/pkg/auth"
	vdmserr "github.com/aieera/sedoc/pkg/errors"
	vdmsmw "github.com/aieera/sedoc/pkg/middleware"
	"github.com/aieera/sedoc/services/auth/internal/service"
)

// Handler carries the service + logger + cookie settings.
type Handler struct {
	svc               *service.Service
	log               zerolog.Logger
	cookieName        string
	cookieSecure      bool
	integrationBFFURL string
	// integrationTransport carries the ERP proxy's requests to the BFF.
	integrationTransport http.RoundTripper
	// selfRegistration gates public POST /register (DEF-09). Off by default.
	selfRegistration bool
}

// Config is the handler's DI shape.
type Config struct {
	Service      *service.Service
	Logger       zerolog.Logger
	CookieName   string // default "dms_session"
	CookieSecure bool   // true in prod; false for local HTTP-only testing
	// IntegrationBFFURL is the base URL of the ERP integration Files BFF that
	// /api/v1/integrations/erp/* proxies to. Default http://localhost:8091.
	IntegrationBFFURL string
	// SelfRegistrationEnabled opens public POST /api/v1/auth/register
	// (env SEDOC_SELF_REGISTRATION_ENABLED). Default false: accounts come
	// only from invitations, SSO/SCIM provisioning or admins, and the route
	// answers 403 (DEF-09).
	SelfRegistrationEnabled bool
}

// New constructs a Handler.
func New(cfg Config) *Handler {
	name := cfg.CookieName
	if name == "" {
		name = "dms_session"
	}
	bffURL := cfg.IntegrationBFFURL
	if bffURL == "" {
		bffURL = "http://localhost:8091"
	}
	return &Handler{
		svc:                  cfg.Service,
		log:                  cfg.Logger,
		cookieName:           name,
		cookieSecure:         cfg.CookieSecure,
		integrationBFFURL:    strings.TrimRight(bffURL, "/"),
		integrationTransport: newIntegrationTransport((&net.Dialer{}).DialContext, integrationDialTimeout),
		selfRegistration:     cfg.SelfRegistrationEnabled,
	}
}

// ---- HTTP helpers ---------------------------------------------------------

// writeJSON marshals v, sets Content-Type, writes status. Errors on encode
// are logged; we don't try to recover (status already written).
func (h *Handler) writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	if v == nil {
		return
	}
	if err := json.NewEncoder(w).Encode(v); err != nil {
		h.log.Warn().Err(err).Msg("json encode")
	}
}

// writeError maps domain errors to HTTP. Never includes stack traces in the
// body. Correlation id pulled from the request context where available.
func (h *Handler) writeError(w http.ResponseWriter, r *http.Request, err error) {
	// Forced password change (spec §6) is not a failure: every sign-in path
	// that reaches finishLogin lands here with a change token instead of a
	// session. Handled before any logging or mapping so the token is never
	// logged; no cookie is set and the answer must not be cached.
	var pcr *service.PasswordChangeRequiredError
	if errors.As(err, &pcr) {
		w.Header().Set("Cache-Control", "no-store")
		h.writeJSON(w, http.StatusOK, loginResponse{
			PasswordChangeRequired: true,
			PasswordChangeToken:    pcr.Token,
		})
		return
	}

	corr := auth.GetCorrelationID(r.Context())
	body := vdmserr.ToHTTPError(err, corr)
	if body.Code >= 500 {
		h.log.Error().Str("correlation_id", corr).Err(err).Msg("auth 5xx")
	}

	// Special cases: login/MFA/API-key failures ALWAYS surface the same
	// generic message regardless of the underlying cause.
	if errors.Is(err, service.ErrInvalidCredentials) {
		body.Code = http.StatusUnauthorized
		body.Type = "UNAUTHORIZED"
		body.Message = "invalid credentials"
	} else if errors.Is(err, service.ErrAccountLocked) {
		body.Code = http.StatusTooManyRequests
		body.Type = "RATE_LIMITED"
		body.Message = "account temporarily locked"
	} else if errors.Is(err, service.ErrMethodUnavailable) {
		// ADR 0063 — method picker hit a path the deploy / tenant
		// hasn't enabled, or the user hasn't enrolled. 409 lets the
		// frontend hide the method without re-rendering an error.
		body.Code = http.StatusConflict
		body.Type = "METHOD_UNAVAILABLE"
		body.Message = err.Error()
	}

	h.writeJSON(w, body.Code, body)
}

// readJSON decodes the request body with a byte limit.
func (h *Handler) readJSON(r *http.Request, v any) error {
	if r.ContentLength > 64*1024 {
		return vdmserr.Validation("body", "request too large")
	}
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil {
		return vdmserr.Validation("body", "invalid JSON")
	}
	return nil
}

// ---- Token helpers --------------------------------------------------------

// extractBearer returns (token, isAPIKey). Checks Authorization: Bearer then
// the session cookie. API keys are recognized by the "vdms_" prefix.
func (h *Handler) extractBearer(r *http.Request) (string, bool) {
	if v := r.Header.Get("Authorization"); strings.HasPrefix(v, "Bearer ") {
		token := strings.TrimSpace(strings.TrimPrefix(v, "Bearer "))
		return token, strings.HasPrefix(token, "vdms_")
	}
	if c, err := r.Cookie(h.cookieName); err == nil {
		return c.Value, false
	}
	return "", false
}

// issueSessionCookies is the single choke point every browser login flow
// (password, MFA, WebAuthn, SAML, OIDC) must use to install a session in
// the browser. It always issues BOTH cookies:
//
//   - dms_session (HttpOnly) — the credential.
//   - dms_csrf (JS-readable) — the double-submit token AND the only
//     session signal the frontend can see. A login path that sets the
//     session cookie without this one strands the SPA in "no session"
//     mode: every 401 force-logs-out and every mutation fails CSRF
//     (this is exactly how the SAML/OIDC flows shipped broken).
//
// The cookie horizon is SessionMaxLifetime, NOT the session's initial
// expiry: the server slides expires_at on activity (ValidateSession), but
// a cookie pinned to the initial +24h vanished from the browser mid-task
// regardless of that sliding — a guaranteed daily forced logout. The
// server remains the sole authority on session validity; a lingering
// cookie after server-side expiry just yields a clean 401 → /login.
// sessionExpiresAt is accepted for call-site symmetry with the login
// responses (and future per-tenant policy) but deliberately does not
// bound the cookie.
func (h *Handler) issueSessionCookies(w http.ResponseWriter, token string, sessionExpiresAt time.Time) {
	horizon := time.Now().Add(service.SessionMaxLifetime)
	if sessionExpiresAt.After(horizon) {
		// Never issue a cookie that dies before its session can.
		horizon = sessionExpiresAt
	}
	h.setSessionCookie(w, token, horizon)
	h.setCSRFCookie(w, horizon)
}

// setSessionCookie issues the canonical cookie. Secure defaults to the
// handler's configured value (true in prod). Do not call from login
// flows — use issueSessionCookies so dms_csrf ships in lockstep.
func (h *Handler) setSessionCookie(w http.ResponseWriter, token string, expiresAt time.Time) {
	// Secure is h.cookieSecure: true in prod/staging (cmd/server/main.go), false only for the plain-HTTP local dev stack.
	// nosemgrep: cookie-missing-secure
	http.SetCookie(w, &http.Cookie{
		Name:     h.cookieName,
		Value:    token,
		Path:     "/",
		Expires:  expiresAt,
		MaxAge:   int(time.Until(expiresAt).Seconds()),
		HttpOnly: true,
		Secure:   h.cookieSecure,
		// Lax, not Strict: the session must survive a top-level inbound
		// redirect — notably the OAuth callbacks (DocuSign / Adobe Sign /
		// Google / M365) that bounce the browser back from the vendor's
		// site. With Strict the cookie is withheld on that cross-site
		// navigation, the SPA loads logged-out, and the user is bounced to
		// /login ("callback pending, only reloading"). Lax still withholds
		// the cookie on cross-site subresource/POST requests; CSRF on
		// mutating calls is covered separately by the dms_csrf
		// double-submit token.
		SameSite: http.SameSiteLaxMode,
	})
}

// clearSessionCookie issues a Max-Age=0 cookie with matching attributes.
func (h *Handler) clearSessionCookie(w http.ResponseWriter) {
	// Secure is h.cookieSecure: true in prod/staging (cmd/server/main.go), false only for the plain-HTTP local dev stack.
	// nosemgrep: cookie-missing-secure
	http.SetCookie(w, &http.Cookie{
		Name:     h.cookieName,
		Value:    "",
		Path:     "/",
		MaxAge:   -1,
		HttpOnly: true,
		Secure:   h.cookieSecure,
		SameSite: http.SameSiteLaxMode,
	})
}

// CSRFCookieName is the browser-readable token the frontend echoes
// back in the X-CSRF-Token header on mutating requests. Double-submit
// pattern: a cross-origin attacker can't read the cookie (SameSite)
// and can't write the matching header, so forged requests fail.
const CSRFCookieName = "dms_csrf"

// setCSRFCookie mints and issues a fresh double-submit token paired
// with the session. It is NOT httpOnly (the frontend axios
// interceptor must read and echo it) but IS Secure + SameSite=Strict
// so neither XSS-originated JS from another origin nor a cross-site
// POST can forge a valid pair.
func (h *Handler) setCSRFCookie(w http.ResponseWriter, expiresAt time.Time) string {
	// 32 random bytes → hex. Token is opaque to the server; the CSRF
	// middleware only compares string equality with the header.
	raw := make([]byte, 32)
	if _, err := cryptorand.Read(raw); err != nil {
		// Fall back to a time-seeded value rather than a zero cookie.
		// CSRF middleware will still enforce equality; this path is
		// only hit if the OS entropy source is broken.
		raw = []byte(time.Now().UTC().Format(time.RFC3339Nano))
	}
	token := hex.EncodeToString(raw)
	// dms_csrf is the double-submit token the SPA must read, so it cannot be HttpOnly; Secure is h.cookieSecure (true in prod/staging).
	// nosemgrep: cookie-missing-httponly, cookie-missing-secure
	http.SetCookie(w, &http.Cookie{
		Name:     CSRFCookieName,
		Value:    token,
		Path:     "/",
		Expires:  expiresAt,
		MaxAge:   int(time.Until(expiresAt).Seconds()),
		HttpOnly: false, // browser-readable on purpose
		Secure:   h.cookieSecure,
		SameSite: http.SameSiteStrictMode,
	})
	return token
}

// clearCSRFCookie pairs with clearSessionCookie on logout.
func (h *Handler) clearCSRFCookie(w http.ResponseWriter) {
	// Clears the JS-readable dms_csrf cookie with matching attributes; Secure is h.cookieSecure (true in prod/staging).
	// nosemgrep: cookie-missing-httponly, cookie-missing-secure
	http.SetCookie(w, &http.Cookie{
		Name:     CSRFCookieName,
		Value:    "",
		Path:     "/",
		MaxAge:   -1,
		HttpOnly: false,
		Secure:   h.cookieSecure,
		SameSite: http.SameSiteStrictMode,
	})
}

// clientIP is the ONE place the auth service derives a caller's IP (audit,
// session rows, login events). It is the shared trusted-proxy resolver
// (DEC-5): X-Forwarded-For counts only when the TCP peer is listed in
// SEDOC_TRUSTED_PROXIES, and then only its right-most untrusted hop;
// otherwise the peer address. The value is always a bare IP literal or
// "", so it round-trips into the INET columns (L-3), and it is the same
// key the per-IP rate limiters use (L-5).
func clientIP(r *http.Request) string {
	return vdmsmw.ClientIP(r)
}

// clientMeta returns (ip, user-agent) suitable for audit logging; the IP
// comes from clientIP.
func clientMeta(r *http.Request) (string, string) {
	return clientIP(r), r.UserAgent()
}

// requireUser pulls UserID/TenantID from ctx (set by AuthMiddleware).
// Returns ErrUnauthorized if not authenticated.
func requireUser(r *http.Request) (tenantID, userID uuid.UUID, role string, err error) {
	tenantID, err = auth.GetTenantID(r.Context())
	if err != nil {
		return uuid.Nil, uuid.Nil, "", vdmserr.ErrUnauthorized
	}
	userID, err = auth.GetUserID(r.Context())
	if err != nil {
		return uuid.Nil, uuid.Nil, "", vdmserr.ErrUnauthorized
	}
	return tenantID, userID, auth.GetUserRole(r.Context()), nil
}
