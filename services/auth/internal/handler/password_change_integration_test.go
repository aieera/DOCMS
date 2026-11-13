//go:build integration

// POST /api/v1/auth/password/change-required over HTTP (spec §6), through
// the real router: success signs the browser in exactly like /login, every
// bad token gets one identical 401, and no answer from the route is cached.
package handler

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"
)

const (
	changeRequiredPath = "/api/v1/auth/password/change-required"
	// changedTestPassword passes the default policy and differs from the
	// temporary principalTestPassword.
	changedTestPassword = "Chosen-Passw0rd!x"
)

// changeFrom posts a change-required submission from its own client IP, so
// the route's per-IP limiter stays out of tests that submit more often
// than its burst.
func (f *gateFixture) changeFrom(ip, token, pw string) *httptest.ResponseRecorder {
	f.t.Helper()
	raw, err := json.Marshal(map[string]string{"token": token, "new_password": pw})
	require.NoError(f.t, err)
	return f.rawChangeFrom(ip, raw)
}

func (f *gateFixture) rawChangeFrom(ip string, body []byte) *httptest.ResponseRecorder {
	f.t.Helper()
	req := httptest.NewRequestWithContext(f.ctx, http.MethodPost, changeRequiredPath, bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.RemoteAddr = ip + ":40000"
	rec := httptest.NewRecorder()
	f.router.ServeHTTP(rec, req)
	return rec
}

// ipSeq hands out a fresh documentation-range client IP per call.
func ipSeq() func() string {
	n := 0
	return func() string {
		n++
		return fmt.Sprintf("203.0.113.%d", n)
	}
}

func (f *gateFixture) changeTokenKey(token string) string {
	sum := sha256.Sum256([]byte(token))
	return "pwchange:" + f.tenant.String() + ":" + hex.EncodeToString(sum[:])
}

func (f *gateFixture) sessionCount(user uuid.UUID) int {
	f.t.Helper()
	var n int
	require.NoError(f.t, f.env.Pool.QueryRow(f.ctx,
		`SELECT count(*) FROM sessions WHERE tenant_id = $1 AND user_id = $2`, f.tenant, user).Scan(&n))
	return n
}

// requireUncachedFailure asserts a failure answer with status code that sets
// no cookie and must not be cached.
func requireUncachedFailure(t *testing.T, rec *httptest.ResponseRecorder, code int) {
	t.Helper()
	require.Equal(t, code, rec.Code, rec.Body.String())
	require.Equal(t, "no-store", rec.Header().Get("Cache-Control"))
	require.Empty(t, rec.Header().Values("Set-Cookie"), "a failed change signs nobody in")
}

func TestChangeRequiredHandler_SuccessSignsInLikeLogin(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	t.Cleanup(cancel)
	f, _ := newGateFixture(t, ctx)
	email := "chghttp-" + uuid.NewString()[:8] + "@example.com"
	user := f.seedMustChange(email)
	token := requireChangeResponse(t, f.login(email))

	rec := f.changeFrom("203.0.113.1", token, changedTestPassword)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.Equal(t, "no-store", rec.Header().Get("Cache-Control"))

	var body struct {
		SessionToken           string     `json:"session_token"`
		ExpiresAt              *time.Time `json:"expires_at"`
		User                   struct{ ID uuid.UUID }
		PasswordChangeRequired bool `json:"password_change_required"`
	}
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &body))
	require.NotEmpty(t, body.SessionToken)
	require.NotNil(t, body.ExpiresAt)
	require.Equal(t, user, body.User.ID)
	require.False(t, body.PasswordChangeRequired)
	require.NotContains(t, rec.Body.String(), token, "the change token is not echoed")

	cookies := map[string]*http.Cookie{}
	for _, c := range rec.Result().Cookies() {
		cookies[c.Name] = c
	}
	require.Contains(t, cookies, "dms_session")
	require.Equal(t, body.SessionToken, cookies["dms_session"].Value)
	require.True(t, cookies["dms_session"].HttpOnly)
	require.Contains(t, cookies, CSRFCookieName, "the CSRF cookie ships with the session, as on /login")
	require.NotEmpty(t, cookies[CSRFCookieName].Value)

	require.Equal(t, 1, f.sessionCount(user))

	// Sign-in now goes straight to a session with the new password.
	rec = f.post("/api/v1/auth/login", map[string]string{
		"email": email, "password": changedTestPassword, "tenant_slug": f.slug,
	})
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.NotContains(t, rec.Body.String(), "password_change_required")
}

// (RF 3) A garbage, expired, burned or already-used token: one 401 body,
// byte for byte, never cached. Refusals and malformed bodies are not cached
// either.
func TestChangeRequiredHandler_BadTokensShareOne401(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Minute)
	t.Cleanup(cancel)
	f, _ := newGateFixture(t, ctx)
	email := "chghttp401-" + uuid.NewString()[:8] + "@example.com"
	user := f.seedMustChange(email)
	nextIP := ipSeq()

	expired := requireChangeResponse(t, f.login(email))
	burned := requireChangeResponse(t, f.login(email))
	used := requireChangeResponse(t, f.login(email))

	var bodies []string
	unauthorized := func(name string, rec *httptest.ResponseRecorder) {
		t.Helper()
		requireUncachedFailure(t, rec, http.StatusUnauthorized)
		bodies = append(bodies, rec.Body.String())
		require.Equal(t, bodies[0], rec.Body.String(), "%s: every bad token answers the same body", name)
	}

	unauthorized("garbage", f.changeFrom(nextIP(), "garbage", changedTestPassword))
	unauthorized("unknown", f.changeFrom(nextIP(), f.tenant.String()+"."+strings.Repeat("ab", 32), changedTestPassword))

	// PExpire, not Expire: go-redis rounds an Expire under 1 s up to 1 s.
	require.NoError(t, f.env.Redis.PExpire(ctx, f.changeTokenKey(expired), time.Millisecond).Err())
	time.Sleep(20 * time.Millisecond)
	unauthorized("expired", f.changeFrom(nextIP(), expired, changedTestPassword))

	for i := 0; i < 5; i++ {
		requireUncachedFailure(t, f.changeFrom(nextIP(), burned, "short"), http.StatusBadRequest)
	}
	unauthorized("burned", f.changeFrom(nextIP(), burned, changedTestPassword))

	// A malformed body is refused before any token is looked at.
	requireUncachedFailure(t, f.rawChangeFrom(nextIP(), []byte(`{"token":`)), http.StatusBadRequest)

	rec := f.changeFrom(nextIP(), used, changedTestPassword)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	unauthorized("already used", f.changeFrom(nextIP(), used, "Another-Passw0rd!y"))

	require.Len(t, bodies, 5)
	require.Equal(t, 1, f.sessionCount(user), "only the one good submission signed in")
}

// The route has its own per-IP limiter, like /login.
func TestChangeRequiredHandler_RateLimitedPerIP(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	t.Cleanup(cancel)
	f, _ := newGateFixture(t, ctx)

	for i := 0; i < 5; i++ {
		require.Equal(t, http.StatusUnauthorized, f.changeFrom("203.0.113.200", "garbage", changedTestPassword).Code)
	}
	require.Equal(t, http.StatusTooManyRequests, f.changeFrom("203.0.113.200", "garbage", changedTestPassword).Code)
}
