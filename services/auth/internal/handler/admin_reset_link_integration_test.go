//go:build integration

// Admin password management — POST /api/v1/admin/users/{id}/reset-link hands
// an admin a single-use, 30-minute reset token for another user. Requests go
// through the real router with a real session cookie and the CSRF
// double-submit pair, so the auth, CSRF and role gates are exercised, not
// bypassed. The target rules and the role matrix are the service's
// (service.IssueAdminResetLink); what is pinned here is the HTTP contract:
// the status each refusal maps to, the exact success body, that no answer may
// be cached, that identity comes from the session and never the request, and
// that a returned token really is a live reset token.
package handler

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"
	"golang.org/x/crypto/bcrypt"

	"github.com/aieera/sedoc/services/auth/internal/service"
	"github.com/aieera/sedoc/services/auth/internal/testenv"
)

const resetLinkNewPassword = "Reset-Passw0rd!http"

// resetLinkFixture is one seeded tenant with an owner, an admin and a member,
// each holding a live session, behind one router. The Service is kept so a
// minted token can be spent.
type resetLinkFixture struct {
	t        *testing.T
	ctx      context.Context
	env      *testenv.Env
	router   http.Handler
	svc      *service.Service
	tenant   uuid.UUID
	hash     string
	ids      map[string]uuid.UUID // role -> user id
	sessions map[string]string    // role -> session token
}

func newResetLinkFixture(t *testing.T) *resetLinkFixture {
	t.Helper()
	env := integrationEnv(t)
	// Generous: ResetPassword bcrypts at cost 12, slow under -race.
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Minute)
	t.Cleanup(cancel)

	h, svc := newIntegrationHandler(t, env)
	slug := testenv.UniqueSlug("rlhttp")
	f := &resetLinkFixture{
		t: t, ctx: ctx, env: env, svc: svc,
		router:   h.Router(nil, nil, nil, nil, nil, nil, nil, nil, nil),
		tenant:   testenv.SeedTenant(ctx, t, env.Pool, slug),
		ids:      map[string]uuid.UUID{},
		sessions: map[string]string{},
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(principalTestPassword), bcrypt.MinCost)
	require.NoError(t, err)
	f.hash = string(hash)

	for _, role := range []string{"owner", "admin", "member"} {
		email := "rlhttp-" + role + "-" + uuid.NewString()[:8] + "@example.com"
		f.ids[role] = testenv.SeedUser(ctx, t, env.Pool, f.tenant,
			testenv.UserSpec{Email: email, Role: role, PasswordHash: f.hash})
		res, err := svc.Login(ctx, service.LoginInput{
			Email: email, Password: principalTestPassword, TenantSlug: slug,
			IPAddress: "203.0.113.9", UserAgent: "test",
		})
		require.NoError(t, err)
		f.sessions[role] = res.Session.Token
	}
	return f
}

// seed adds a user to the fixture's tenant and returns its id.
func (f *resetLinkFixture) seed(spec testenv.UserSpec) uuid.UUID {
	f.t.Helper()
	return f.seedIn(f.tenant, spec)
}

func (f *resetLinkFixture) seedIn(tenant uuid.UUID, spec testenv.UserSpec) uuid.UUID {
	f.t.Helper()
	spec.Email = "rlhttp-t-" + uuid.NewString()[:8] + "@example.com"
	return testenv.SeedUser(f.ctx, f.t, f.env.Pool, tenant, spec)
}

// post sends POST /api/v1/admin/users/{id}/reset-link as role ("" = no
// session). A session caller carries the dms_session cookie, and the CSRF
// pair unless withCSRF is false.
func (f *resetLinkFixture) post(role, id, body string, withCSRF bool) *httptest.ResponseRecorder {
	f.t.Helper()
	return f.send(role, http.MethodPost, "/api/v1/admin/users/"+id+"/reset-link", body, withCSRF)
}

func (f *resetLinkFixture) send(role, method, path, body string, withCSRF bool) *httptest.ResponseRecorder {
	f.t.Helper()
	req := httptest.NewRequestWithContext(f.ctx, method, path, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	if role != "" {
		req.AddCookie(&http.Cookie{Name: "dms_session", Value: f.sessions[role]})
		if withCSRF {
			req.AddCookie(&http.Cookie{Name: "dms_csrf", Value: "csrf-token-for-test"})
			req.Header.Set("X-CSRF-Token", "csrf-token-for-test")
		}
	}
	rec := httptest.NewRecorder()
	f.router.ServeHTTP(rec, req)
	return rec
}

// tokens counts the user's reset-token rows, used or not.
func (f *resetLinkFixture) tokens(user uuid.UUID) int {
	f.t.Helper()
	var n int
	require.NoError(f.t, f.env.Pool.QueryRow(f.ctx,
		`SELECT count(*) FROM password_reset_tokens WHERE tenant_id = $1 AND user_id = $2`,
		f.tenant, user).Scan(&n))
	return n
}

// requireNoStore checks the response must not be cached.
func requireNoStore(t *testing.T, rec *httptest.ResponseRecorder) {
	t.Helper()
	require.Equal(t, "no-store", rec.Header().Get("Cache-Control"), "body: %s", rec.Body.String())
}

func TestResetLinkHandlerIssuesToken(t *testing.T) {
	t.Run("admin to member answers 200 with exactly the token and its expiry", func(t *testing.T) {
		f := newResetLinkFixture(t)
		target := f.ids["member"]

		before := time.Now()
		rec := f.post("admin", target.String(), "", true)
		after := time.Now()
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		requireNoStore(t, rec)
		require.Contains(t, rec.Header().Get("Content-Type"), "application/json")

		m := decodeMap(t, rec)
		require.Len(t, m, 2, "nothing but the token and its expiry: %s", rec.Body.String())
		token, ok := m["reset_token"].(string)
		require.True(t, ok, "reset_token is a string: %s", rec.Body.String())
		expiresAt, ok := m["expires_at"].(string)
		require.True(t, ok, "expires_at is a string: %s", rec.Body.String())

		// "<tenant_id>.<64 hex chars>", and no URL built server-side.
		require.Regexp(t, `^`+f.tenant.String()+`\.[0-9a-f]{64}$`, token)

		exp, err := time.Parse(time.RFC3339, expiresAt)
		require.NoError(t, err, "expires_at is RFC3339")
		require.True(t, strings.HasSuffix(expiresAt, "Z"), "expires_at is UTC: %s", expiresAt)
		require.WithinDuration(t, before.Add(30*time.Minute), exp, after.Sub(before)+time.Minute,
			"the link lives about 30 minutes")

		require.Equal(t, 1, f.tokens(target))
	})

	t.Run("the returned token is a live reset token", func(t *testing.T) {
		f := newResetLinkFixture(t)
		target := f.ids["member"]

		rec := f.post("admin", target.String(), "", true)
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		token, _ := decodeMap(t, rec)["reset_token"].(string)
		require.NotEmpty(t, token)

		require.NoError(t, f.svc.ResetPassword(f.ctx, token, resetLinkNewPassword))
		// The password it set is the one the user now signs in with.
		var email string
		require.NoError(t, f.env.Pool.QueryRow(f.ctx,
			`SELECT email FROM users WHERE tenant_id = $1 AND id = $2`, f.tenant, target).Scan(&email))
		var slug string
		require.NoError(t, f.env.Pool.QueryRow(f.ctx,
			`SELECT slug FROM organizations WHERE id = $1`, f.tenant).Scan(&slug))
		_, err := f.svc.Login(f.ctx, service.LoginInput{
			Email: email, Password: resetLinkNewPassword, TenantSlug: slug,
			IPAddress: "203.0.113.9", UserAgent: "test",
		})
		require.NoError(t, err)
		// Single use: spending it again is refused.
		require.Error(t, f.svc.ResetPassword(f.ctx, token, resetLinkNewPassword+"x"))
	})

	t.Run("an owner may target an admin and a member", func(t *testing.T) {
		f := newResetLinkFixture(t)
		for _, target := range []uuid.UUID{f.ids["admin"], f.ids["member"]} {
			rec := f.post("owner", target.String(), "", true)
			require.Equal(t, http.StatusOK, rec.Code, "%s: %s", target, rec.Body.String())
			requireNoStore(t, rec)
			require.Len(t, decodeMap(t, rec), 2)
		}
	})

	t.Run("an admin may target a guest, a viewer and a compliance officer", func(t *testing.T) {
		f := newResetLinkFixture(t)
		for _, role := range []string{"guest", "viewer", "compliance_officer"} {
			target := f.seed(testenv.UserSpec{Role: role, PasswordHash: f.hash})
			rec := f.post("admin", target.String(), "", true)
			require.Equal(t, http.StatusOK, rec.Code, "%s: %s", role, rec.Body.String())
		}
	})
}

func TestResetLinkHandlerRefusals(t *testing.T) {
	t.Run("a member caller is forbidden and nothing is minted", func(t *testing.T) {
		f := newResetLinkFixture(t)
		other := f.seed(testenv.UserSpec{Role: "member", PasswordHash: f.hash})
		for _, target := range []uuid.UUID{other, f.ids["admin"], f.ids["owner"]} {
			rec := f.post("member", target.String(), "", true)
			require.Equal(t, http.StatusForbidden, rec.Code, "%s: %s", target, rec.Body.String())
			require.Equal(t, 0, f.tokens(target), "no token for %s", target)
		}
	})

	t.Run("an admin aimed at an admin or an owner is forbidden and nothing is minted", func(t *testing.T) {
		f := newResetLinkFixture(t)
		otherAdmin := f.seed(testenv.UserSpec{Role: "admin", PasswordHash: f.hash})
		for _, target := range []uuid.UUID{otherAdmin, f.ids["owner"]} {
			rec := f.post("admin", target.String(), "", true)
			require.Equal(t, http.StatusForbidden, rec.Code, "%s: %s", target, rec.Body.String())
			requireNoStore(t, rec)
			require.NotContains(t, rec.Body.String(), "reset_token")
			require.Equal(t, 0, f.tokens(target), "no token for %s", target)
		}
	})

	t.Run("the role comes from the session, not from anything the request says", func(t *testing.T) {
		f := newResetLinkFixture(t)
		target := f.ids["owner"]
		body := `{"role":"owner","actor_id":"` + f.ids["owner"].String() + `","actor_role":"owner","tenant_id":"` + f.tenant.String() + `"}`
		req := httptest.NewRequestWithContext(f.ctx, http.MethodPost,
			"/api/v1/admin/users/"+target.String()+"/reset-link", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-User-Role", "owner")
		req.Header.Set("X-User-ID", f.ids["owner"].String())
		req.Header.Set("X-Tenant-ID", f.tenant.String())
		req.AddCookie(&http.Cookie{Name: "dms_session", Value: f.sessions["admin"]})
		req.AddCookie(&http.Cookie{Name: "dms_csrf", Value: "csrf-token-for-test"})
		req.Header.Set("X-CSRF-Token", "csrf-token-for-test")
		rec := httptest.NewRecorder()
		f.router.ServeHTTP(rec, req)

		require.Equal(t, http.StatusForbidden, rec.Code, rec.Body.String())
		require.Equal(t, 0, f.tokens(target))
	})

	t.Run("your own account is a conflict", func(t *testing.T) {
		f := newResetLinkFixture(t)
		for _, role := range []string{"admin", "owner"} {
			rec := f.post(role, f.ids[role].String(), "", true)
			require.Equal(t, http.StatusConflict, rec.Code, "%s: %s", role, rec.Body.String())
			requireNoStore(t, rec)
			require.NotContains(t, rec.Body.String(), "reset_token")
			require.Equal(t, 0, f.tokens(f.ids[role]), role)
		}
	})

	t.Run("an unknown id is 404", func(t *testing.T) {
		f := newResetLinkFixture(t)
		rec := f.post("admin", uuid.NewString(), "", true)
		require.Equal(t, http.StatusNotFound, rec.Code, rec.Body.String())
		requireNoStore(t, rec)
	})

	t.Run("a user of another tenant is 404", func(t *testing.T) {
		f := newResetLinkFixture(t)
		otherTenant := testenv.SeedTenant(f.ctx, t, f.env.Pool, testenv.UniqueSlug("rlhttp-other"))
		stranger := f.seedIn(otherTenant, testenv.UserSpec{Role: "member", PasswordHash: f.hash})
		for _, role := range []string{"admin", "owner"} {
			rec := f.post(role, stranger.String(), "", true)
			require.Equal(t, http.StatusNotFound, rec.Code, "%s: %s", role, rec.Body.String())
		}
		var n int
		require.NoError(t, f.env.Pool.QueryRow(f.ctx,
			`SELECT count(*) FROM password_reset_tokens WHERE tenant_id = $1 AND user_id = $2`,
			otherTenant, stranger).Scan(&n))
		require.Equal(t, 0, n, "nothing minted in the other tenant")
	})

	t.Run("a suspended user is a conflict", func(t *testing.T) {
		f := newResetLinkFixture(t)
		target := f.seed(testenv.UserSpec{Role: "member", Status: "suspended", PasswordHash: f.hash})
		rec := f.post("admin", target.String(), "", true)
		require.Equal(t, http.StatusConflict, rec.Code, rec.Body.String())
		requireNoStore(t, rec)
		require.Equal(t, 0, f.tokens(target))
	})

	t.Run("a user with no local password is a conflict", func(t *testing.T) {
		f := newResetLinkFixture(t)
		target := f.seed(testenv.UserSpec{Role: "member"}) // no password hash
		rec := f.post("admin", target.String(), "", true)
		require.Equal(t, http.StatusConflict, rec.Code, rec.Body.String())
		requireNoStore(t, rec)
		require.Equal(t, 0, f.tokens(target))
	})

	t.Run("an id that is not a uuid gets the answer the sibling handlers give", func(t *testing.T) {
		f := newResetLinkFixture(t)
		sibling := f.send("admin", http.MethodPost, "/api/v1/admin/users/not-a-uuid/suspend", "", true)
		require.Equal(t, http.StatusBadRequest, sibling.Code, sibling.Body.String())

		rec := f.post("admin", "not-a-uuid", "", true)
		require.Equal(t, sibling.Code, rec.Code, rec.Body.String())
		requireNoStore(t, rec)
		want, got := decodeMap(t, sibling), decodeMap(t, rec)
		for _, k := range []string{"type", "message", "field"} {
			require.Equal(t, want[k], got[k], k)
		}
	})

	t.Run("the 21st request in an hour is 429", func(t *testing.T) {
		f := newResetLinkFixture(t)
		// Refused attempts count too, so an unknown id spends the allowance
		// as fast as a real one and mints nothing.
		for i := 0; i < 20; i++ {
			rec := f.post("admin", uuid.NewString(), "", true)
			require.Equal(t, http.StatusNotFound, rec.Code, "attempt %d: %s", i+1, rec.Body.String())
		}
		rec := f.post("admin", f.ids["member"].String(), "", true)
		require.Equal(t, http.StatusTooManyRequests, rec.Code, rec.Body.String())
		requireNoStore(t, rec)
		require.NotContains(t, rec.Body.String(), "reset_token")
		require.Equal(t, 0, f.tokens(f.ids["member"]))
	})
}

func TestResetLinkHandlerGates(t *testing.T) {
	t.Run("a cookie-session request without the CSRF pair is refused and mints nothing", func(t *testing.T) {
		f := newResetLinkFixture(t)
		target := f.ids["member"]
		rec := f.post("admin", target.String(), "", false)
		require.Equal(t, http.StatusForbidden, rec.Code, rec.Body.String())
		require.NotContains(t, rec.Body.String(), "reset_token")
		require.Equal(t, 0, f.tokens(target))
	})

	t.Run("no session is 401 and mints nothing", func(t *testing.T) {
		f := newResetLinkFixture(t)
		target := f.ids["member"]
		rec := f.post("", target.String(), "", false)
		require.Equal(t, http.StatusUnauthorized, rec.Code, rec.Body.String())
		require.Equal(t, 0, f.tokens(target))
	})
}
