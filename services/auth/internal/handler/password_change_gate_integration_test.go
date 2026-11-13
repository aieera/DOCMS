//go:build integration

// Forced password change at sign-in over HTTP (spec §6): a must-change user
// who passes every factor gets 200 with password_change_required and a
// change token, no session or CSRF cookie, and Cache-Control: no-store.
// Requests go through the real router.
package handler

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/pquerna/otp/totp"
	"github.com/rs/zerolog"
	"github.com/stretchr/testify/require"
	"golang.org/x/crypto/bcrypt"

	"github.com/aieera/sedoc/services/auth/internal/service"
	"github.com/aieera/sedoc/services/auth/internal/testenv"
)

type gateFixture struct {
	t      *testing.T
	ctx    context.Context
	env    *testenv.Env
	router http.Handler
	tenant uuid.UUID
	slug   string
}

func newGateFixture(t *testing.T, ctx context.Context) (*gateFixture, *service.Service) {
	t.Helper()
	env := integrationEnv(t)
	h, svc := newIntegrationHandler(t, env)
	f := &gateFixture{
		t: t, ctx: ctx, env: env,
		router: h.Router(nil, nil, nil, nil, nil, nil, nil, nil, nil),
		slug:   testenv.UniqueSlug("pwgatehttp"),
	}
	f.tenant = testenv.SeedTenant(ctx, t, env.Pool, f.slug)
	return f, svc
}

// seedMustChange seeds an active member holding the temporary password
// principalTestPassword with password_must_change set.
func (f *gateFixture) seedMustChange(email string) uuid.UUID {
	f.t.Helper()
	hash, err := bcrypt.GenerateFromPassword([]byte(principalTestPassword), bcrypt.MinCost)
	require.NoError(f.t, err)
	return testenv.SeedUser(f.ctx, f.t, f.env.Pool, f.tenant, testenv.UserSpec{
		Email: email, PasswordHash: string(hash), MustChangePassword: true,
	})
}

func (f *gateFixture) post(path string, body any) *httptest.ResponseRecorder {
	f.t.Helper()
	raw, err := json.Marshal(body)
	require.NoError(f.t, err)
	req := httptest.NewRequestWithContext(f.ctx, http.MethodPost, path, strings.NewReader(string(raw)))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	f.router.ServeHTTP(rec, req)
	return rec
}

func (f *gateFixture) login(email string) *httptest.ResponseRecorder {
	f.t.Helper()
	return f.post("/api/v1/auth/login", map[string]string{
		"email": email, "password": principalTestPassword, "tenant_slug": f.slug,
	})
}

// requireChangeResponse asserts rec is the change-step answer, holds nothing
// that signs the browser in, and returns the change token.
func requireChangeResponse(t *testing.T, rec *httptest.ResponseRecorder) string {
	t.Helper()
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.Empty(t, rec.Header().Values("Set-Cookie"), "no session or CSRF cookie for a must-change user")
	require.Equal(t, "no-store", rec.Header().Get("Cache-Control"))

	var body map[string]any
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &body))
	require.Equal(t, true, body["password_change_required"], rec.Body.String())
	for _, k := range []string{"session_token", "expires_at", "user", "mfa_required", "mfa_session_token"} {
		require.NotContains(t, body, k)
	}
	tok, _ := body["password_change_token"].(string)
	require.NotEmpty(t, tok)
	return tok
}

// requireChangeStep is requireChangeResponse for the fixture's tenant, plus
// no session row for user.
func (f *gateFixture) requireChangeStep(rec *httptest.ResponseRecorder, user uuid.UUID) {
	f.t.Helper()
	t := f.t
	tok := requireChangeResponse(t, rec)
	require.True(t, strings.HasPrefix(tok, f.tenant.String()+"."), "token %q must carry the tenant prefix", tok)

	var sessions int
	require.NoError(t, f.env.Pool.QueryRow(f.ctx,
		`SELECT count(*) FROM sessions WHERE tenant_id = $1 AND user_id = $2`, f.tenant, user).Scan(&sessions))
	require.Zero(t, sessions)
}

func TestLoginGateHandlers_Login(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	t.Cleanup(cancel)
	f, _ := newGateFixture(t, ctx)
	email := "gatehttp-" + uuid.NewString()[:8] + "@example.com"
	user := f.seedMustChange(email)

	f.requireChangeStep(f.login(email), user)
}

func TestLoginGateHandlers_MFAVerify(t *testing.T) {
	// Generous: SetupMFA bcrypts eight recovery codes at cost 12, which
	// takes tens of seconds under -race.
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	t.Cleanup(cancel)
	f, svc := newGateFixture(t, ctx)
	email := "gatehttpmfa-" + uuid.NewString()[:8] + "@example.com"
	user := f.seedMustChange(email)

	setup, err := svc.SetupMFA(ctx, f.tenant, user, email)
	require.NoError(t, err)
	now := time.Now()
	code, err := totp.GenerateCode(setup.Secret, now)
	require.NoError(t, err)
	require.NoError(t, svc.ConfirmMFA(ctx, f.tenant, user, code))

	// The password step still asks for MFA: the gate runs after it.
	rec := f.login(email)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.Empty(t, rec.Header().Values("Set-Cookie"))
	var step struct {
		MFARequired            bool   `json:"mfa_required"`
		MFASessionToken        string `json:"mfa_session_token"`
		PasswordChangeRequired bool   `json:"password_change_required"`
	}
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &step))
	require.True(t, step.MFARequired)
	require.False(t, step.PasswordChangeRequired)

	// Next time-step: ConfirmMFA burned the current one.
	next, err := totp.GenerateCode(setup.Secret, now.Add(30*time.Second))
	require.NoError(t, err)
	f.requireChangeStep(f.post("/api/v1/auth/mfa/verify", map[string]string{
		"mfa_session_token": step.MFASessionToken, "totp_code": next,
	}), user)
}

// The passkey finish handler answers through writeWebAuthnError, and a
// service may wrap the outcome: both must still reach the change-step answer.
// (No DB: the writers alone.)
func TestLoginGateHandlers_ErrorWriters(t *testing.T) {
	h := New(Config{Logger: zerolog.Nop()})
	const tok = "00000000-0000-0000-0000-000000000001.abc"
	gate := &service.PasswordChangeRequiredError{Token: tok}
	writers := map[string]func(http.ResponseWriter, *http.Request, error){
		"writeError":         h.writeError,
		"writeWebAuthnError": h.writeWebAuthnError,
	}
	errs := map[string]error{
		"direct":  gate,
		"wrapped": fmt.Errorf("finish login: %w", gate),
	}
	for wname, write := range writers {
		for ename, err := range errs {
			t.Run(wname+"_"+ename, func(t *testing.T) {
				rec := httptest.NewRecorder()
				req := httptest.NewRequestWithContext(context.Background(), http.MethodPost, "/api/v1/auth/login", nil)
				write(rec, req, err)
				require.Equal(t, tok, requireChangeResponse(t, rec))
			})
		}
	}
}
