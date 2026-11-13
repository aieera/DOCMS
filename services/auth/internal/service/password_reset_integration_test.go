//go:build integration

// N-1 (reset-token half) — the dms.auth.password_reset_requested.v1 outbox
// payload carried the plaintext reset token, and the connector's webhook
// fan-out forwarded dms.auth.> verbatim: any member could subscribe an
// external URL and take over an owner account. The event now carries only
// an opaque reset_ref; the token sits in Redis at pwreset:ref:<reset_ref>
// for the token's lifetime, where the notification service GETDELs it to
// build the email link.
package service

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/redis/go-redis/v9"
	"github.com/rs/zerolog"
	"github.com/stretchr/testify/require"
	"golang.org/x/crypto/bcrypt"

	vdmserr "github.com/aieera/sedoc/pkg/errors"
	"github.com/aieera/sedoc/services/auth/internal/model"
	"github.com/aieera/sedoc/services/auth/internal/repository"
	"github.com/aieera/sedoc/services/auth/internal/testenv"
)

func TestPasswordResetEvent_HasNoToken(t *testing.T) {
	env := integrationEnv(t)
	ctx := testCtx(t)
	svc := newIntegrationService(t, env)

	slug := testenv.UniqueSlug("reset")
	tenant := testenv.SeedTenant(ctx, t, env.Pool, slug)
	email := "reset-" + uuid.NewString()[:8] + "@example.com"
	testenv.SeedUser(ctx, t, env.Pool, tenant, testenv.UserSpec{Email: email})

	svc.RequestPasswordReset(ctx, email, slug, "198.51.100.8")

	var raw []byte
	require.NoError(t, env.Pool.QueryRow(ctx, `
		SELECT payload FROM outbox
		 WHERE tenant_id = $1 AND event_type = 'dms.auth.password_reset_requested.v1'
		 ORDER BY created_at DESC LIMIT 1`, tenant).Scan(&raw))
	var payload map[string]any
	require.NoError(t, json.Unmarshal(raw, &payload))

	require.NotContains(t, payload, "reset_token", "the outbox event must not carry the reset token")
	for k, v := range payload {
		if s, ok := v.(string); ok {
			require.NotContains(t, s, tenant.String()+".", "no field may embed the token (%s)", k)
		}
	}
	ref, _ := payload["reset_ref"].(string)
	_, err := uuid.Parse(ref)
	require.NoError(t, err, "reset_ref must be a uuid, got %q", ref)

	key := "pwreset:ref:" + ref
	token, err := env.Redis.Get(ctx, key).Result()
	require.NoError(t, err, "the token must be parked in Redis under the reference")
	ttl, err := env.Redis.TTL(ctx, key).Result()
	require.NoError(t, err)
	require.Greater(t, ttl, 25*time.Minute)
	require.LessOrEqual(t, ttl, resetTokenTTL)

	sum := sha256.Sum256([]byte(token))
	var n int
	require.NoError(t, env.Pool.QueryRow(ctx,
		`SELECT count(*) FROM password_reset_tokens WHERE tenant_id = $1 AND token_hash = $2`,
		tenant, hex.EncodeToString(sum[:])).Scan(&n))
	require.Equal(t, 1, n, "the parked token is the one whose hash was stored")

	// The token from the reference completes a reset.
	require.NoError(t, svc.ResetPassword(ctx, token, "Brand-New-Passw0rd!"))
}

// ---- Reset clears the lockout and the must-change flag --------------------
//
// A user who forgot the password has usually locked themselves out first. A
// completed reset has to leave them able to sign in with what they just chose,
// so it clears the login-attempt counter, and (through SetPasswordHash) the
// must-change flag.

const (
	resetClearsOldPassword = "Old-Passw0rd!before"
	resetClearsNewPassword = "Fresh-Passw0rd!after"
)

// resetClearsFixture is a tenant with one active user holding a local
// password, plus a way to mint that user's forgot-password token.
type resetClearsFixture struct {
	t      *testing.T
	ctx    context.Context
	env    *testenv.Env
	svc    *Service
	slug   string
	tenant uuid.UUID
	email  string // as stored, so it may differ in case from the login form
	userID uuid.UUID
}

func newResetClearsFixture(t *testing.T, email string, mustChange bool) *resetClearsFixture {
	t.Helper()
	env := integrationEnv(t)
	// Generous: ResetPassword and Login bcrypt at cost 12, slow under -race.
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Minute)
	t.Cleanup(cancel)

	hash, err := bcrypt.GenerateFromPassword([]byte(resetClearsOldPassword), bcrypt.MinCost)
	require.NoError(t, err)
	slug := testenv.UniqueSlug("rclear")
	tenant := testenv.SeedTenant(ctx, t, env.Pool, slug)
	return &resetClearsFixture{
		t: t, ctx: ctx, env: env, svc: newIntegrationService(t, env),
		slug: slug, tenant: tenant, email: email,
		userID: testenv.SeedUser(ctx, t, env.Pool, tenant, testenv.UserSpec{
			Email: email, PasswordHash: string(hash), MustChangePassword: mustChange,
		}),
	}
}

// loginKey is the counter Login checks: tenant and the lower-cased address.
func (f *resetClearsFixture) loginKey(loginEmail string) string {
	return loginAttemptsKey(f.tenant, loginEmail)
}

// lock puts the counter at the lockout threshold, as ten failed attempts do.
func (f *resetClearsFixture) lock(key string) {
	f.t.Helper()
	require.NoError(f.t, f.env.Redis.Set(f.ctx, key, "10", LoginAttemptsWindow).Err())
}

func (f *resetClearsFixture) keyExists(key string) bool {
	f.t.Helper()
	n, err := f.env.Redis.Exists(f.ctx, key).Result()
	require.NoError(f.t, err)
	return n == 1
}

// forgotToken requests a reset the way the forgot-password endpoint does and
// returns the token parked for the email.
func (f *resetClearsFixture) forgotToken() string {
	f.t.Helper()
	f.svc.RequestPasswordReset(f.ctx, f.email, f.slug, "198.51.100.50")
	var raw []byte
	require.NoError(f.t, f.env.Pool.QueryRow(f.ctx, `
		SELECT payload FROM outbox
		 WHERE tenant_id = $1 AND event_type = 'dms.auth.password_reset_requested.v1' AND aggregate_id = $2
		 ORDER BY created_at DESC LIMIT 1`, f.tenant, f.userID).Scan(&raw))
	var payload struct {
		ResetRef string `json:"reset_ref"`
	}
	require.NoError(f.t, json.Unmarshal(raw, &payload))
	token, err := f.env.Redis.Get(f.ctx, PasswordResetRefKey(payload.ResetRef)).Result()
	require.NoError(f.t, err, "the token is parked under the event's reference")
	return token
}

func (f *resetClearsFixture) login(loginEmail, password string) (*LoginResult, error) {
	f.t.Helper()
	return f.svc.Login(f.ctx, LoginInput{
		Email: loginEmail, Password: password, TenantSlug: f.slug,
		IPAddress: "198.51.100.51", UserAgent: "reset-clears-test",
	})
}

func (f *resetClearsFixture) passwordHash() string {
	f.t.Helper()
	var h string
	require.NoError(f.t, f.env.Pool.QueryRow(f.ctx,
		`SELECT password_hash FROM users WHERE tenant_id = $1 AND id = $2`, f.tenant, f.userID).Scan(&h))
	return h
}

func (f *resetClearsFixture) mustChange() bool {
	f.t.Helper()
	var flag bool
	require.NoError(f.t, f.env.Pool.QueryRow(f.ctx,
		`SELECT password_must_change FROM users WHERE tenant_id = $1 AND id = $2`,
		f.tenant, f.userID).Scan(&flag))
	return flag
}

func TestResetClearsLockout(t *testing.T) {
	email := "lockout-" + uuid.NewString()[:8] + "@example.com"
	f := newResetClearsFixture(t, email, false)
	key := f.loginKey(email)
	f.lock(key)

	// The premise: locked, so even the right password is refused.
	_, err := f.login(email, resetClearsOldPassword)
	require.ErrorIs(t, err, ErrAccountLocked)

	token := f.forgotToken()
	require.NoError(t, f.svc.ResetPassword(f.ctx, token, resetClearsNewPassword))

	require.False(t, f.keyExists(key), "a completed reset clears the login-attempt counter")
	res, err := f.login(email, resetClearsNewPassword)
	require.NoError(t, err, "the user can sign in with the password they just set")
	require.NotNil(t, res)
}

// The counter is keyed on the address as Login normalises it. A stored address
// in mixed case must not leave the counter behind.
func TestResetClearsLockout_StoredAddressInMixedCase(t *testing.T) {
	local := "Mixed.Case-" + uuid.NewString()[:8]
	stored := local + "@Example.COM"
	loginEmail := "mixed.case-" + local[len("Mixed.Case-"):] + "@example.com"
	f := newResetClearsFixture(t, stored, false)
	key := f.loginKey(loginEmail)
	f.lock(key)

	require.NoError(t, f.svc.ResetPassword(f.ctx, f.forgotToken(), resetClearsNewPassword))

	require.False(t, f.keyExists(key), "the lower-cased counter is the one cleared")
	_, err := f.login(loginEmail, resetClearsNewPassword)
	require.NoError(t, err)
}

// Only a reset that went through clears the counter: a refused password or a
// spent token must not hand an attacker a free lockout reset.
func TestResetClearsLockout_OnlyWhenTheResetSucceeds(t *testing.T) {
	email := "keep-" + uuid.NewString()[:8] + "@example.com"
	f := newResetClearsFixture(t, email, false)
	key := f.loginKey(email)
	f.lock(key)
	token := f.forgotToken()

	require.Error(t, f.svc.ResetPassword(f.ctx, token, "short"), "a password the policy refuses")
	require.True(t, f.keyExists(key), "a refused password leaves the counter")

	require.NoError(t, f.svc.ResetPassword(f.ctx, token, resetClearsNewPassword))
	require.False(t, f.keyExists(key))

	f.lock(key) // failed attempts after the reset
	require.ErrorIs(t, f.svc.ResetPassword(f.ctx, token, "Another-Passw0rd!x"), ErrResetTokenGone)
	require.True(t, f.keyExists(key), "a replayed token leaves the counter")
}

// The password has changed by the time the counter is cleared, so a Redis
// failure there is logged and the reset still succeeds, without the address or
// the token in the log line.
func TestResetClearsLockout_RedisFailureDoesNotFailTheReset(t *testing.T) {
	email := "redis-down-" + uuid.NewString()[:8] + "@example.com"
	f := newResetClearsFixture(t, email, false)
	token := f.forgotToken()

	var logs bytes.Buffer
	f.svc.log = zerolog.New(&logs)
	down := redis.NewClient(&redis.Options{
		Addr: "127.0.0.1:1", DialTimeout: 200 * time.Millisecond, MaxRetries: -1,
	})
	t.Cleanup(func() { _ = down.Close() })
	f.svc.rdb = down

	require.NoError(t, f.svc.ResetPassword(f.ctx, token, resetClearsNewPassword))

	var hash string
	require.NoError(t, f.env.Pool.QueryRow(f.ctx,
		`SELECT password_hash FROM users WHERE tenant_id = $1 AND id = $2`, f.tenant, f.userID).Scan(&hash))
	require.True(t, bcryptCompare(hash, resetClearsNewPassword), "the password changed")
	require.Contains(t, logs.String(), `"level":"warn"`)
	require.Contains(t, logs.String(), "clear login-attempt counter after password reset failed")
	require.NotContains(t, logs.String(), email)
	require.NotContains(t, logs.String(), token)
}

// A link for an account deleted after it was issued answers like any other
// unusable token (401, not a 404 that says the account is gone) and writes
// nothing: no password, no spent token, no event, no cleared counter.
func TestResetClearsNothingForDeletedUser(t *testing.T) {
	email := "deleted-" + uuid.NewString()[:8] + "@example.com"
	f := newResetClearsFixture(t, email, false)
	key := f.loginKey(email)
	f.lock(key)
	token := f.forgotToken()
	before := f.passwordHash()

	_, err := f.env.Pool.Exec(f.ctx,
		`UPDATE users SET deleted_at = now() WHERE tenant_id = $1 AND id = $2`, f.tenant, f.userID)
	require.NoError(t, err)

	require.ErrorIs(t, f.svc.ResetPassword(f.ctx, token, resetClearsNewPassword), vdmserr.ErrUnauthorized)

	require.Equal(t, before, f.passwordHash(), "the password is untouched")
	var unused bool
	require.NoError(t, f.env.Pool.QueryRow(f.ctx,
		`SELECT used_at IS NULL FROM password_reset_tokens WHERE tenant_id = $1 AND token_hash = $2`,
		f.tenant, sha256Hex(token)).Scan(&unused))
	require.True(t, unused, "the token is not spent")
	var changed int
	require.NoError(t, f.env.Pool.QueryRow(f.ctx, `
		SELECT count(*) FROM outbox
		 WHERE tenant_id = $1 AND event_type = 'dms.auth.password_changed.v1' AND aggregate_id = $2`,
		f.tenant, f.userID).Scan(&changed))
	require.Zero(t, changed, "no password_changed event")
	require.True(t, f.keyExists(key), "the counter is left alone")
}

// deleteDuringUserRead lets a deletion of the user that is already under way
// commit while ResetPassword reads the user row: the moment an admin's delete
// can land between that read and the password write.
type deleteDuringUserRead struct {
	repository.UserRepository
	once   sync.Once
	commit func() error
	err    error // what the commit returned; read after the read returns
}

func (d *deleteDuringUserRead) during(read func() (*model.User, error)) (*model.User, error) {
	var done chan struct{}
	d.once.Do(func() {
		done = make(chan struct{})
		go func() {
			defer close(done)
			time.Sleep(200 * time.Millisecond)
			d.err = d.commit()
		}()
	})
	u, err := read()
	if done != nil {
		<-done
	}
	return u, err
}

func (d *deleteDuringUserRead) GetByID(ctx context.Context, tx pgx.Tx, tenantID, id uuid.UUID) (*model.User, error) {
	return d.during(func() (*model.User, error) { return d.UserRepository.GetByID(ctx, tx, tenantID, id) })
}

func (d *deleteDuringUserRead) GetByIDForUpdate(ctx context.Context, tx pgx.Tx, tenantID, id uuid.UUID) (*model.User, error) {
	return d.during(func() (*model.User, error) { return d.UserRepository.GetByIDForUpdate(ctx, tx, tenantID, id) })
}

// An admin deletes the account while its reset is being submitted. The reset
// holds the user row from its read to its commit, so the delete either lands
// first, and the reset is refused like any unusable token, or waits for it.
// It never writes a password, spends the token and announces a change for an
// account that was deleted after the read.
func TestResetRefusesUserDeletedMidReset(t *testing.T) {
	email := "middel-" + uuid.NewString()[:8] + "@example.com"
	f := newResetClearsFixture(t, email, false)
	token := f.forgotToken()
	before := f.passwordHash()

	// The delete is under way: it holds the user row and has not committed.
	del, err := f.env.Pool.Begin(f.ctx)
	require.NoError(t, err)
	t.Cleanup(func() { _ = del.Rollback(context.Background()) })
	_, err = del.Exec(f.ctx,
		`UPDATE users SET deleted_at = now() WHERE tenant_id = $1 AND id = $2`, f.tenant, f.userID)
	require.NoError(t, err)
	hook := &deleteDuringUserRead{UserRepository: f.svc.users, commit: func() error { return del.Commit(f.ctx) }}
	f.svc.users = hook

	err = f.svc.ResetPassword(f.ctx, token, resetClearsNewPassword)
	require.NoError(t, hook.err, "the delete committed")
	require.ErrorIs(t, err, vdmserr.ErrUnauthorized, "the deleted account gets the generic answer")

	require.Equal(t, before, f.passwordHash(), "no password was written to the deleted account")
	var unused bool
	require.NoError(t, f.env.Pool.QueryRow(f.ctx,
		`SELECT used_at IS NULL FROM password_reset_tokens WHERE tenant_id = $1 AND token_hash = $2`,
		f.tenant, sha256Hex(token)).Scan(&unused))
	require.True(t, unused, "the token is not spent")
	var changed int
	require.NoError(t, f.env.Pool.QueryRow(f.ctx, `
		SELECT count(*) FROM outbox
		 WHERE tenant_id = $1 AND event_type = 'dms.auth.password_changed.v1' AND aggregate_id = $2`,
		f.tenant, f.userID).Scan(&changed))
	require.Zero(t, changed, "no password_changed event")
}

func TestResetClearsMustChangeFlag(t *testing.T) {
	email := "flag-" + uuid.NewString()[:8] + "@example.com"
	f := newResetClearsFixture(t, email, true)
	require.True(t, f.mustChange(), "seeded with the flag set")

	require.NoError(t, f.svc.ResetPassword(f.ctx, f.forgotToken(), resetClearsNewPassword))

	require.False(t, f.mustChange(), "choosing a password through a reset clears the flag")
	res, err := f.login(email, resetClearsNewPassword)
	require.NoError(t, err, "no change step is demanded after the reset")
	require.NotNil(t, res)
}
