package middleware

// The double-submit check lives inside the shared session middlewares, the
// one place a dms_session cookie turns into an identity, so every service
// that resolves a session gets it without wiring anything. The auth service
// used to be the only one enforcing it: POST /api/v1/tasks with a valid
// cookie and no X-CSRF-Token answered 201.

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/aieera/sedoc/pkg/auth"
)

const (
	liveSession = "live-session-token"
	csrfToken   = "csrf-token-value"
)

// sessionChains are the three ways a service turns a session into an
// identity. Each entry reports what a request that fails nothing should do
// when it carries no usable identity.
var sessionChains = map[string]func(http.Handler) http.Handler{
	"SessionAuth":         SessionAuth(SessionAuthConfig{}),
	"SessionAuthOptional": SessionAuthOptional(SessionAuthConfig{}),
	"SessionOrAPIKey":     SessionOrAPIKey(SessionAuthConfig{}, "documents:write"),
}

func stubLiveSession(t *testing.T) {
	t.Helper()
	alice := auth.UserInfo{ID: uuid.New(), TenantID: uuid.New(), Role: "member"}
	stubSessionResolver(t, func(_ context.Context, token string) (auth.UserInfo, error) {
		if token == liveSession {
			return alice, nil
		}
		return auth.UserInfo{}, pgx.ErrNoRows
	})
}

func runChain(chain func(http.Handler) http.Handler, r *http.Request) (*httptest.ResponseRecorder, bool) {
	ran := false
	h := chain(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		ran = true
		w.WriteHeader(http.StatusOK)
	}))
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, r)
	return rec, ran
}

func withSessionCookie(r *http.Request) {
	r.AddCookie(&http.Cookie{Name: "dms_session", Value: liveSession})
}

func withCSRFPair(cookie, header string) func(r *http.Request) {
	return func(r *http.Request) {
		if cookie != "" {
			r.AddCookie(&http.Cookie{Name: CSRFCookieName, Value: cookie})
		}
		if header != "" {
			r.Header.Set(CSRFHeaderName, header)
		}
	}
}

func TestSessionChains_CookieMutationWithoutCSRFIs403(t *testing.T) {
	stubLiveSession(t)
	bad := map[string]func(r *http.Request){
		"no csrf cookie or header": func(*http.Request) {},
		"fake header only":         withCSRFPair("", "made-up"),
		"cookie but no header":     withCSRFPair(csrfToken, ""),
		"mismatched pair":          withCSRFPair(csrfToken, "made-up"),
	}
	for chainName, chain := range sessionChains {
		for _, method := range []string{http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete} {
			for name, attach := range bad {
				t.Run(chainName+"/"+method+"/"+name, func(t *testing.T) {
					r := httptest.NewRequestWithContext(t.Context(), method, "/api/v1/tasks", nil)
					withSessionCookie(r)
					attach(r)
					rec, ran := runChain(chain, r)
					if rec.Code != http.StatusForbidden || ran {
						t.Fatalf("got %d, handler ran=%v; want 403 and no handler", rec.Code, ran)
					}
					var body map[string]any
					if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
						t.Fatalf("body is not JSON: %q", rec.Body.String())
					}
					if body["code"] != CSRFErrorCode || body["type"] != "FORBIDDEN" {
						t.Fatalf("unstable error shape: %v", body)
					}
				})
			}
		}
	}
}

func TestSessionChains_CookieMutationWithMatchingPairPasses(t *testing.T) {
	stubLiveSession(t)
	for chainName, chain := range sessionChains {
		t.Run(chainName, func(t *testing.T) {
			r := httptest.NewRequestWithContext(t.Context(), http.MethodPost, "/api/v1/tasks", nil)
			withSessionCookie(r)
			withCSRFPair(csrfToken, csrfToken)(r)
			if rec, ran := runChain(chain, r); rec.Code != http.StatusOK || !ran {
				t.Fatalf("got %d, handler ran=%v", rec.Code, ran)
			}
		})
	}
}

func TestSessionChains_SafeMethodsNeedNoCSRF(t *testing.T) {
	stubLiveSession(t)
	for chainName, chain := range sessionChains {
		for _, method := range []string{http.MethodGet, http.MethodHead, http.MethodOptions} {
			t.Run(chainName+"/"+method, func(t *testing.T) {
				r := httptest.NewRequestWithContext(t.Context(), method, "/api/v1/tasks", nil)
				withSessionCookie(r)
				if rec, ran := runChain(chain, r); rec.Code != http.StatusOK || !ran {
					t.Fatalf("got %d, handler ran=%v", rec.Code, ran)
				}
			})
		}
	}
}

// A cookie-less Bearer session (mobile, add-ins, extension, ADR 0117) has no
// ambient credential for a forged request to ride.
func TestSessionChains_BearerSessionWithoutCookieNeedsNoCSRF(t *testing.T) {
	stubLiveSession(t)
	for chainName, chain := range sessionChains {
		t.Run(chainName, func(t *testing.T) {
			r := httptest.NewRequestWithContext(t.Context(), http.MethodPost, "/api/v1/tasks", nil)
			r.Header.Set("Authorization", "Bearer "+liveSession)
			if rec, ran := runChain(chain, r); rec.Code != http.StatusOK || !ran {
				t.Fatalf("got %d, handler ran=%v", rec.Code, ran)
			}
		})
	}
}

// A browser that holds the cookie stays checked even if it also sends a
// Bearer: the cookie is the credential SessionAuth uses (cookie wins).
func TestSessionChains_CookieBeatsBearerAndStaysChecked(t *testing.T) {
	stubLiveSession(t)
	for chainName, chain := range sessionChains {
		t.Run(chainName, func(t *testing.T) {
			r := httptest.NewRequestWithContext(t.Context(), http.MethodPost, "/api/v1/tasks", nil)
			withSessionCookie(r)
			r.Header.Set("Authorization", "Bearer "+liveSession)
			if rec, ran := runChain(chain, r); rec.Code != http.StatusForbidden || ran {
				t.Fatalf("got %d, handler ran=%v; want 403", rec.Code, ran)
			}
		})
	}
}

// A dead cookie is not an identity, so the verdict stays "who are you"
// rather than "bad token": the SPA signs a stale session out on 401 only.
func TestSessionChains_DeadCookieIsNotACSRFFailure(t *testing.T) {
	stubLiveSession(t)
	want := map[string]int{
		"SessionAuth":         http.StatusUnauthorized,
		"SessionAuthOptional": http.StatusOK, // passes through anonymous; the route decides
		"SessionOrAPIKey":     http.StatusUnauthorized,
	}
	for chainName, chain := range sessionChains {
		t.Run(chainName, func(t *testing.T) {
			r := httptest.NewRequestWithContext(t.Context(), http.MethodPost, "/api/v1/tasks", nil)
			r.AddCookie(&http.Cookie{Name: "dms_session", Value: "expired"})
			if rec, _ := runChain(chain, r); rec.Code != want[chainName] {
				t.Fatalf("got %d, want %d", rec.Code, want[chainName])
			}
		})
	}
}

// Optional binding sits in front of API-key routes in the document service,
// so an API key that happens to arrive with a cookie must not be turned away
// by the outer layer.
func TestSessionAuthOptional_APIKeyIsNotCSRFChecked(t *testing.T) {
	stubLiveSession(t)
	r := httptest.NewRequestWithContext(t.Context(), http.MethodPost, "/api/v1/storage/uploads/initiate", nil)
	withSessionCookie(r)
	r.Header.Set("Authorization", "Bearer vdms_abc")
	if rec, ran := runChain(sessionChains["SessionAuthOptional"], r); rec.Code != http.StatusOK || !ran {
		t.Fatalf("got %d, handler ran=%v", rec.Code, ran)
	}
}

// The API-key route behind that outer layer authenticates the key and ignores
// the cookie, so the outer layer must not bind the session either. If it did,
// a junk vdms_ value would buy a cookie session on any route with no API-key
// step, which is the CSRF bypass the exemption used to allow.
func TestSessionAuthOptional_APIKeyLeavesTheSessionUnbound(t *testing.T) {
	stubLiveSession(t)
	var bound bool
	h := SessionAuthOptional(SessionAuthConfig{})(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, err := auth.User(r.Context())
		bound = err == nil
		w.WriteHeader(http.StatusOK)
	}))
	r := httptest.NewRequestWithContext(t.Context(), http.MethodPost, "/api/v1/tasks", nil)
	withSessionCookie(r)
	r.Header.Set("Authorization", "Bearer vdms_abc")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, r)
	if rec.Code != http.StatusOK || bound {
		t.Fatalf("got %d, session bound=%v; want it left to the API-key step", rec.Code, bound)
	}
}

// SessionAuth has no API-key step: the cookie is the identity, so the check
// stands whatever the Authorization header claims.
func TestSessionAuth_APIKeyValueDoesNotExcuseTheCookie(t *testing.T) {
	stubLiveSession(t)
	r := httptest.NewRequestWithContext(t.Context(), http.MethodPost, "/api/v1/tasks", nil)
	withSessionCookie(r)
	r.Header.Set("Authorization", "Bearer vdms_abc")
	if rec, ran := runChain(sessionChains["SessionAuth"], r); rec.Code != http.StatusForbidden || ran {
		t.Fatalf("got %d, handler ran=%v; want 403", rec.Code, ran)
	}
}

// No credential at all: nothing to protect, and the anonymous public routes
// behind the optional chain (share links, ZT telemetry) keep working.
func TestSessionAuthOptional_AnonymousMutationPasses(t *testing.T) {
	stubLiveSession(t)
	r := httptest.NewRequestWithContext(t.Context(), http.MethodPost, "/api/v1/shared/tok", nil)
	if rec, ran := runChain(sessionChains["SessionAuthOptional"], r); rec.Code != http.StatusOK || !ran {
		t.Fatalf("got %d, handler ran=%v", rec.Code, ran)
	}
}
