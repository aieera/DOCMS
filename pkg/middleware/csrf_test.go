package middleware

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

// helper: build a request + response recorder wired through the
// CSRF middleware to a noop OK handler.
func runCSRF(t *testing.T, method string, mutate func(r *http.Request)) *httptest.ResponseRecorder {
	t.Helper()
	h := CSRFDoubleSubmit()(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))
	r := httptest.NewRequest(method, "/x", nil)
	if mutate != nil {
		mutate(r)
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w
}

func TestCSRF_SafeMethodsBypass(t *testing.T) {
	for _, m := range []string{"GET", "HEAD", "OPTIONS"} {
		w := runCSRF(t, m, nil)
		if w.Code != http.StatusOK {
			t.Errorf("%s with no CSRF must pass; got %d", m, w.Code)
		}
	}
}

func TestCSRF_MissingCookieRejects(t *testing.T) {
	w := runCSRF(t, "POST", func(r *http.Request) {
		r.Header.Set(CSRFHeaderName, "anything")
	})
	if w.Code != http.StatusForbidden {
		t.Errorf("missing cookie must 403; got %d", w.Code)
	}
}

func TestCSRF_MissingHeaderRejects(t *testing.T) {
	w := runCSRF(t, "POST", func(r *http.Request) {
		r.AddCookie(&http.Cookie{Name: CSRFCookieName, Value: "abc"})
	})
	if w.Code != http.StatusForbidden {
		t.Errorf("missing header must 403; got %d", w.Code)
	}
}

func TestCSRF_MismatchRejects(t *testing.T) {
	w := runCSRF(t, "POST", func(r *http.Request) {
		r.AddCookie(&http.Cookie{Name: CSRFCookieName, Value: "cookie-val"})
		r.Header.Set(CSRFHeaderName, "different-val")
	})
	if w.Code != http.StatusForbidden {
		t.Errorf("mismatch must 403; got %d", w.Code)
	}
}

func TestCSRF_MatchPasses(t *testing.T) {
	w := runCSRF(t, "POST", func(r *http.Request) {
		r.AddCookie(&http.Cookie{Name: CSRFCookieName, Value: "same-val"})
		r.Header.Set(CSRFHeaderName, "same-val")
	})
	if w.Code != http.StatusOK {
		t.Errorf("match must pass; got %d body=%s", w.Code, w.Body.String())
	}
}

func TestCSRF_EmptyCookieRejects(t *testing.T) {
	// An empty cookie value + empty header would compare equal — but
	// the middleware must still reject it. Otherwise any request
	// without cookies would pass.
	w := runCSRF(t, "POST", func(r *http.Request) {
		r.AddCookie(&http.Cookie{Name: CSRFCookieName, Value: ""})
		r.Header.Set(CSRFHeaderName, "")
	})
	if w.Code != http.StatusForbidden {
		t.Errorf("empty cookie must 403 even if header also empty; got %d", w.Code)
	}
}

func TestCSRF_APIKeyBearerBypasses(t *testing.T) {
	// Bearer vdms_* = API key caller; never reaches the session
	// cookie + CSRF layer.
	w := runCSRF(t, "POST", func(r *http.Request) {
		r.Header.Set("Authorization", "Bearer vdms_testkey")
	})
	if w.Code != http.StatusOK {
		t.Errorf("api-key bearer must bypass CSRF; got %d", w.Code)
	}
}

// The prefix is a claim, not a credential: a browser that holds the session
// cookie stays checked whatever Authorization value comes with it.
func TestCSRF_APIKeyBearerWithSessionCookieIsChecked(t *testing.T) {
	w := runCSRF(t, "POST", func(r *http.Request) {
		r.Header.Set("Authorization", "Bearer vdms_testkey")
		r.AddCookie(&http.Cookie{Name: "dms_session", Value: "live"})
	})
	if w.Code != http.StatusForbidden {
		t.Errorf("an API-key value must not excuse a session cookie; got %d", w.Code)
	}
}

func TestCSRF_APIKeyBearerWithAnUnrelatedCookiePasses(t *testing.T) {
	w := runCSRF(t, "POST", func(r *http.Request) {
		r.Header.Set("Authorization", "Bearer vdms_testkey")
		r.AddCookie(&http.Cookie{Name: "lb_affinity", Value: "node-1"})
	})
	if w.Code != http.StatusOK {
		t.Errorf("an API-key client with no session cookie must pass; got %d", w.Code)
	}
}

func TestCSRF_CookielessSessionBearerBypasses(t *testing.T) {
	// ADR 0117 (mobile) — a Bearer-session caller with NO session
	// cookie is exempt: there is no ambient credential a cross-site
	// request could ride, and the Authorization header can only be
	// attached by code already holding the token.
	w := runCSRF(t, "POST", func(r *http.Request) {
		r.Header.Set("Authorization", "Bearer randomsessiontoken")
	})
	if w.Code != http.StatusOK {
		t.Errorf("cookie-less session bearer must bypass CSRF; got %d", w.Code)
	}
}

func TestCSRF_BearerWithSessionCookieStillEnforced(t *testing.T) {
	// The exemption must NOT fire when a dms_session cookie is present:
	// a browser holding the ambient cookie stays fully CSRF-checked
	// even if some header smuggling added an Authorization value.
	w := runCSRF(t, "POST", func(r *http.Request) {
		r.Header.Set("Authorization", "Bearer randomsessiontoken")
		r.AddCookie(&http.Cookie{Name: "dms_session", Value: "ambient"})
	})
	if w.Code != http.StatusForbidden {
		t.Errorf("bearer + session cookie must still enforce CSRF; got %d", w.Code)
	}
}

func TestCSRF_AllMutatingMethodsEnforce(t *testing.T) {
	for _, m := range []string{"POST", "PUT", "PATCH", "DELETE"} {
		// No cookie / header should 403 on every mutating method.
		if w := runCSRF(t, m, nil); w.Code != http.StatusForbidden {
			t.Errorf("%s must 403 without CSRF; got %d", m, w.Code)
		}
	}
}
