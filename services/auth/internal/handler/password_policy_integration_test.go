//go:build integration

// Task 5 — the tenant password policy over HTTP: an admin read/write pair
// and a public, rate-limited read for the sign-in pages. Requests go through
// the real router with a real session cookie plus the CSRF double-submit pair,
// so the auth, CSRF and role gates are exercised, not bypassed.
package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"
	"golang.org/x/crypto/bcrypt"

	"github.com/aieera/sedoc/services/auth/internal/service"
	"github.com/aieera/sedoc/services/auth/internal/testenv"
)

const policyAdminPath = "/api/v1/admin/password-policy"
const policyPublicPath = "/api/v1/auth/password-policy"

// policyFixture is one seeded tenant with an owner, an admin and a member,
// each holding a live session, behind one router.
type policyFixture struct {
	t        *testing.T
	ctx      context.Context
	router   http.Handler
	tenant   uuid.UUID
	slug     string
	sessions map[string]string // role -> session token
}

func newPolicyFixture(t *testing.T) *policyFixture {
	t.Helper()
	env := integrationEnv(t)
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	t.Cleanup(cancel)

	h, svc := newIntegrationHandler(t, env)
	f := &policyFixture{
		t:        t,
		ctx:      ctx,
		router:   h.Router(nil, nil, nil, nil, nil, nil, nil, nil, nil),
		slug:     testenv.UniqueSlug("pwpol"),
		sessions: map[string]string{},
	}
	f.tenant = testenv.SeedTenant(ctx, t, env.Pool, f.slug)

	hash, err := bcrypt.GenerateFromPassword([]byte(principalTestPassword), bcrypt.MinCost)
	require.NoError(t, err)
	for _, role := range []string{"owner", "admin", "member"} {
		email := "pwpol-" + role + "-" + uuid.NewString()[:8] + "@example.com"
		testenv.SeedUser(ctx, t, env.Pool, f.tenant, testenv.UserSpec{Email: email, Role: role, PasswordHash: string(hash)})
		res, err := svc.Login(ctx, service.LoginInput{
			Email: email, Password: principalTestPassword, TenantSlug: f.slug,
			IPAddress: "203.0.113.9", UserAgent: "test",
		})
		require.NoError(t, err)
		f.sessions[role] = res.Session.Token
	}
	return f
}

// call sends a request as role ("" = no session). A session caller carries the
// dms_session cookie, and the CSRF pair unless withCSRF is false.
func (f *policyFixture) call(role, method, path, body string, withCSRF bool) *httptest.ResponseRecorder {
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

func (f *policyFixture) as(role, method, path, body string) *httptest.ResponseRecorder {
	f.t.Helper()
	return f.call(role, method, path, body, true)
}

func decodeInto(t *testing.T, rec *httptest.ResponseRecorder, v any) {
	t.Helper()
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), v), "body: %s", rec.Body.String())
}

func decodeMap(t *testing.T, rec *httptest.ResponseRecorder) map[string]any {
	t.Helper()
	m := map[string]any{}
	decodeInto(t, rec, &m)
	return m
}

func TestPasswordPolicyHandlers(t *testing.T) {
	t.Run("admin GET returns the defaults before any save", func(t *testing.T) {
		f := newPolicyFixture(t)
		for _, role := range []string{"admin", "owner"} {
			rec := f.as(role, http.MethodGet, policyAdminPath, "")
			require.Equal(t, http.StatusOK, rec.Code, "%s: %s", role, rec.Body.String())
			var p service.PasswordPolicy
			decodeInto(t, rec, &p)
			require.Equal(t, service.DefaultPasswordPolicy, p, role)
		}
		// All six fields, including the admin-only one.
		m := decodeMap(t, f.as("admin", http.MethodGet, policyAdminPath, ""))
		require.Len(t, m, 6)
		require.Contains(t, m, "require_change_on_admin_set")
	})

	t.Run("PUT then GET round-trips", func(t *testing.T) {
		f := newPolicyFixture(t)
		want := service.PasswordPolicy{
			MinLength: 16, RequireUpper: false, RequireLower: true,
			RequireDigit: true, RequireSpecial: false, RequireChangeOnAdminSet: true,
		}
		body, err := json.Marshal(want)
		require.NoError(t, err)

		put := f.as("admin", http.MethodPut, policyAdminPath, string(body))
		require.Equal(t, http.StatusOK, put.Code, put.Body.String())
		var saved service.PasswordPolicy
		decodeInto(t, put, &saved)
		require.Equal(t, want, saved, "PUT answers with the policy it stored")

		var got service.PasswordPolicy
		rec := f.as("owner", http.MethodGet, policyAdminPath, "")
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		decodeInto(t, rec, &got)
		require.Equal(t, want, got)
	})

	t.Run("PUT with an unacceptable min_length is 400 and changes nothing", func(t *testing.T) {
		f := newPolicyFixture(t)
		for _, n := range []int{7, 73, 0, -1} {
			body, err := json.Marshal(service.PasswordPolicy{MinLength: n, RequireUpper: true})
			require.NoError(t, err)
			rec := f.as("admin", http.MethodPut, policyAdminPath, string(body))
			require.Equal(t, http.StatusBadRequest, rec.Code, "min_length %d: %s", n, rec.Body.String())
		}
		var got service.PasswordPolicy
		decodeInto(t, f.as("admin", http.MethodGet, policyAdminPath, ""), &got)
		require.Equal(t, service.DefaultPasswordPolicy, got, "a refused PUT must not store anything")
	})

	t.Run("PUT with a malformed or unknown-field body is 400", func(t *testing.T) {
		f := newPolicyFixture(t)
		for name, body := range map[string]string{
			"not json":      `{"min_length":`,
			"unknown field": `{"min_length":12,"require_upper":true,"max_length":99}`,
		} {
			rec := f.as("admin", http.MethodPut, policyAdminPath, body)
			require.Equal(t, http.StatusBadRequest, rec.Code, "%s: %s", name, rec.Body.String())
		}
	})

	t.Run("a member is forbidden to read or write", func(t *testing.T) {
		f := newPolicyFixture(t)
		require.Equal(t, http.StatusForbidden, f.as("member", http.MethodGet, policyAdminPath, "").Code)
		require.Equal(t, http.StatusForbidden, f.as("member", http.MethodPut, policyAdminPath,
			`{"min_length":12,"require_upper":true,"require_lower":true,"require_digit":true,"require_special":true}`).Code)
	})

	t.Run("no session is 401", func(t *testing.T) {
		f := newPolicyFixture(t)
		require.Equal(t, http.StatusUnauthorized, f.as("", http.MethodGet, policyAdminPath, "").Code)
		require.Equal(t, http.StatusUnauthorized, f.as("", http.MethodPut, policyAdminPath, `{"min_length":12}`).Code)
	})

	t.Run("a cookie-session PUT without the CSRF pair is refused", func(t *testing.T) {
		f := newPolicyFixture(t)
		rec := f.call("admin", http.MethodPut, policyAdminPath,
			`{"min_length":9,"require_upper":true,"require_lower":true,"require_digit":true,"require_special":true}`, false)
		require.Equal(t, http.StatusForbidden, rec.Code, rec.Body.String())
		var got service.PasswordPolicy
		decodeInto(t, f.as("admin", http.MethodGet, policyAdminPath, ""), &got)
		require.Equal(t, service.DefaultPasswordPolicy, got)
	})

	t.Run("public GET by slug returns the five rules and not the admin-only flag", func(t *testing.T) {
		f := newPolicyFixture(t)
		put := f.as("admin", http.MethodPut, policyAdminPath,
			`{"min_length":20,"require_upper":false,"require_lower":true,"require_digit":false,"require_special":true,"require_change_on_admin_set":true}`)
		require.Less(t, put.Code, 300, put.Body.String())

		rec := f.call("", http.MethodGet, policyPublicPath+"?tenant="+url.QueryEscape(f.slug), "", false)
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		require.Contains(t, rec.Header().Get("Content-Type"), "application/json")
		m := decodeMap(t, rec)
		require.Equal(t, map[string]any{
			"min_length":      float64(20),
			"require_upper":   false,
			"require_lower":   true,
			"require_digit":   false,
			"require_special": true,
		}, m)
		require.NotContains(t, m, "require_change_on_admin_set")
	})

	t.Run("public GET by tenant UUID works", func(t *testing.T) {
		f := newPolicyFixture(t)
		put := f.as("owner", http.MethodPut, policyAdminPath,
			`{"min_length":14,"require_upper":true,"require_lower":true,"require_digit":true,"require_special":false}`)
		require.Less(t, put.Code, 300, put.Body.String())

		rec := f.call("", http.MethodGet, policyPublicPath+"?tenant="+f.tenant.String(), "", false)
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		m := decodeMap(t, rec)
		require.Equal(t, float64(14), m["min_length"])
		require.Equal(t, false, m["require_special"])
	})

	t.Run("public GET of an unknown, empty or deleted tenant is 200 with the defaults", func(t *testing.T) {
		f := newPolicyFixture(t)
		defaults := map[string]any{
			"min_length":      float64(service.DefaultPasswordPolicy.MinLength),
			"require_upper":   true,
			"require_lower":   true,
			"require_digit":   true,
			"require_special": true,
		}
		for name, q := range map[string]string{
			"unknown slug": "?tenant=no-such-tenant-" + uuid.NewString()[:8],
			"unknown uuid": "?tenant=" + uuid.NewString(),
			"empty":        "?tenant=",
			"absent":       "",
		} {
			rec := f.call("", http.MethodGet, policyPublicPath+q, "", false)
			require.Equal(t, http.StatusOK, rec.Code, "%s: %s", name, rec.Body.String())
			require.Equal(t, defaults, decodeMap(t, rec), name)
		}

		// A deleted tenant must not reveal the policy it had.
		put := f.as("admin", http.MethodPut, policyAdminPath,
			`{"min_length":30,"require_upper":false,"require_lower":false,"require_digit":false,"require_special":false}`)
		require.Less(t, put.Code, 300, put.Body.String())
		_, err := integrationEnv(t).Pool.Exec(f.ctx, `UPDATE organizations SET deleted_at = now() WHERE id = $1`, f.tenant)
		require.NoError(t, err)
		for _, ref := range []string{f.slug, f.tenant.String()} {
			rec := f.call("", http.MethodGet, policyPublicPath+"?tenant="+ref, "", false)
			require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
			require.Equal(t, defaults, decodeMap(t, rec), "deleted tenant via "+ref)
		}
	})

	t.Run("public GET still answers 200 with the defaults when the stored policy is unreadable", func(t *testing.T) {
		f := newPolicyFixture(t)
		env := integrationEnv(t)
		require.NoError(t, env.Redis.Set(f.ctx, "password_policy:"+f.tenant.String(), `{"min_length":0}`, time.Minute).Err())

		rec := f.call("", http.MethodGet, policyPublicPath+"?tenant="+f.slug, "", false)
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		require.Equal(t, float64(service.DefaultPasswordPolicy.MinLength), decodeMap(t, rec)["min_length"],
			"the sign-in page shows the defaults; enforcement elsewhere still fails closed")
	})

	// A policy that fails Validate is the server's fault. The admin read
	// answers 500 and the body names neither the tenant nor the wrapped error.
	t.Run("a corrupt stored policy is a 500 that does not echo the cause", func(t *testing.T) {
		f := newPolicyFixture(t)
		env := integrationEnv(t)
		require.NoError(t, env.Redis.Set(f.ctx, "password_policy:"+f.tenant.String(), `{"min_length":0}`, time.Minute).Err())

		rec := f.as("admin", http.MethodGet, policyAdminPath, "")
		require.Equal(t, http.StatusInternalServerError, rec.Code, rec.Body.String())
		body := rec.Body.String()
		require.NotContains(t, body, f.tenant.String(), "the tenant id must not be echoed")
		require.NotContains(t, body, "stored password policy", "the wrapped error text must not be echoed")
		require.NotContains(t, body, "min_length", "the validation detail must not be echoed")
		require.NotContains(t, body, "between 8 and 72")
	})

	t.Run("the public route is rate limited per IP", func(t *testing.T) {
		f := newPolicyFixture(t)
		limited := false
		for i := 0; i < 15; i++ {
			rec := f.call("", http.MethodGet, policyPublicPath+"?tenant=", "", false)
			if rec.Code == http.StatusTooManyRequests {
				limited = true
				break
			}
			require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		}
		require.True(t, limited, "a burst on the public route must hit the per-IP limiter")
	})
}
