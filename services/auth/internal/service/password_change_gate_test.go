//go:build integration

// Forced password change at sign-in (spec §6): a user whose
// password_must_change flag is set gets no session from finishLogin. Sign-in
// ends with a short-lived, single-use change token instead, and nothing a
// completed login leaves behind (session row, login_success audit,
// last_login_at) is written.
package service

import (
	"context"
	"encoding/json"
	"errors"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/pquerna/otp/totp"
	"github.com/stretchr/testify/require"

	"github.com/aieera/sedoc/services/auth/internal/testenv"
)

const gatePassword = "Temp-Passw0rd!x"

var changeTokenShape = regexp.MustCompile(`^[0-9a-f-]{36}\.[0-9a-f]{64}$`)

// requirePasswordChangeRequired asserts err is the gate's outcome for user
// and returns the change token after checking its shape and its Redis entry.
func requirePasswordChangeRequired(t *testing.T, env *testenv.Env, tenant, user uuid.UUID, err error) string {
	t.Helper()
	ctx := testCtx(t)
	var pcr *PasswordChangeRequiredError
	require.True(t, errors.As(err, &pcr), "want *PasswordChangeRequiredError, got %v", err)
	require.Equal(t, "password change required", pcr.Error())
	require.NotContains(t, pcr.Error(), pcr.Token, "errors get logged; the message must not carry the token")
	require.Regexp(t, changeTokenShape, pcr.Token)
	require.True(t, strings.HasPrefix(pcr.Token, tenant.String()+"."), "the token starts with the tenant id")

	key := "pwchange:" + tenant.String() + ":" + sha256Hex(pcr.Token)
	ttl, terr := env.Redis.TTL(ctx, key).Result()
	require.NoError(t, terr)
	require.Greater(t, ttl, 9*time.Minute, "key %s must exist with a ~10 minute TTL", key)
	require.LessOrEqual(t, ttl, 10*time.Minute)
	raw, gerr := env.Redis.Get(ctx, key).Bytes()
	require.NoError(t, gerr)
	var ref struct {
		UserID     string `json:"user_id"`
		PasswordFP string `json:"pw_fp"`
	}
	require.NoError(t, json.Unmarshal(raw, &ref))
	require.Equal(t, user.String(), ref.UserID)
	require.NotContains(t, string(raw), pcr.Token, "Redis holds the hash, not the token")
	var storedHash string
	require.NoError(t, env.Pool.QueryRow(ctx,
		`SELECT COALESCE(password_hash, '') FROM users WHERE tenant_id = $1 AND id = $2`, tenant, user).Scan(&storedHash))
	require.Equal(t, sha256Hex(storedHash), ref.PasswordFP,
		"the token is bound to the temporary password it was minted against")
	require.NotContains(t, string(raw), storedHash, "Redis holds a fingerprint, not the bcrypt hash")
	return pcr.Token
}

// requireNothingIssued asserts no session, no login_success event and no
// last_login_at for user.
func requireNothingIssued(t *testing.T, env *testenv.Env, tenant, user uuid.UUID) {
	t.Helper()
	ctx := testCtx(t)
	var sessions, logins int
	require.NoError(t, env.Pool.QueryRow(ctx,
		`SELECT count(*) FROM sessions WHERE tenant_id = $1 AND user_id = $2`, tenant, user).Scan(&sessions))
	require.Zero(t, sessions, "a must-change user gets no session")
	require.NoError(t, env.Pool.QueryRow(ctx,
		`SELECT count(*) FROM outbox WHERE tenant_id = $1 AND event_type = 'dms.auth.login_success.v1'`,
		tenant).Scan(&logins))
	require.Zero(t, logins, "no login_success audit while the change is pending")
	var lastLogin *time.Time
	require.NoError(t, env.Pool.QueryRow(ctx,
		`SELECT last_login_at FROM users WHERE tenant_id = $1 AND id = $2`, tenant, user).Scan(&lastLogin))
	require.Nil(t, lastLogin, "last_login_at is not touched")
}

func seedMustChangeUser(ctx context.Context, t *testing.T, env *testenv.Env, tenant uuid.UUID, spec testenv.UserSpec) uuid.UUID {
	t.Helper()
	hash, err := bcryptHash(gatePassword)
	require.NoError(t, err)
	spec.PasswordHash = hash
	spec.MustChangePassword = true
	return testenv.SeedUser(ctx, t, env.Pool, tenant, spec)
}

func TestFinishLoginGate_PasswordOnly(t *testing.T) {
	env := integrationEnv(t)
	ctx := testCtx(t)
	svc := newIntegrationService(t, env)

	slug := testenv.UniqueSlug("pwgate")
	tenant := testenv.SeedTenant(ctx, t, env.Pool, slug)
	email := "gate-" + uuid.NewString()[:8] + "@example.com"
	user := seedMustChangeUser(ctx, t, env, tenant, testenv.UserSpec{Email: email})

	res, err := svc.Login(ctx, LoginInput{
		Email: email, Password: gatePassword, TenantSlug: slug,
		IPAddress: "198.51.100.20", UserAgent: "test",
	})
	require.Nil(t, res)
	requirePasswordChangeRequired(t, env, tenant, user, err)
	requireNothingIssued(t, env, tenant, user)
}

// (RF 4) The gate runs after MFA. A user who clears TOTP and then abandons
// the change step holds nothing; the next sign-in repeats MFA and ends at the
// change step again with a fresh token.
func TestFinishLoginGate_TOTPAbandonedThenRetried(t *testing.T) {
	env := integrationEnv(t)
	ctx := testCtx(t)
	svc := newIntegrationService(t, env)

	key, err := totp.Generate(totp.GenerateOpts{Issuer: "SeDoc", AccountName: "gate@example.com"})
	require.NoError(t, err)
	sealed, err := svc.encryptMFASecret(key.Secret())
	require.NoError(t, err)

	slug := testenv.UniqueSlug("pwgatemfa")
	tenant := testenv.SeedTenant(ctx, t, env.Pool, slug)
	email := "gatemfa-" + uuid.NewString()[:8] + "@example.com"
	user := seedMustChangeUser(ctx, t, env, tenant, testenv.UserSpec{
		Email: email, MFAEnabled: true, MFASecretEnc: sealed,
	})

	login := func() string {
		t.Helper()
		res, lerr := svc.Login(ctx, LoginInput{
			Email: email, Password: gatePassword, TenantSlug: slug,
			IPAddress: "198.51.100.21", UserAgent: "test",
		})
		require.NoError(t, lerr, "the gate must not run before MFA")
		require.True(t, res.MFARequired)
		return res.MFASessionToken
	}

	// Each sign-in needs a code from an unused time-step (the replay guard
	// burns the step), so the retry uses the next step.
	now := time.Now()
	code, err := totp.GenerateCode(key.Secret(), now)
	require.NoError(t, err)
	created, err := svc.VerifyMFA(ctx, login(), code, "198.51.100.21", "test")
	require.Nil(t, created)
	first := requirePasswordChangeRequired(t, env, tenant, user, err)
	requireNothingIssued(t, env, tenant, user)

	// Abandon: no change submitted. Sign in again from the start.
	next, err := totp.GenerateCode(key.Secret(), now.Add(30*time.Second))
	require.NoError(t, err)
	created, err = svc.VerifyMFA(ctx, login(), next, "198.51.100.21", "test")
	require.Nil(t, created)
	second := requirePasswordChangeRequired(t, env, tenant, user, err)
	require.NotEqual(t, first, second, "a new sign-in mints a new token")
	requireNothingIssued(t, env, tenant, user)
}
