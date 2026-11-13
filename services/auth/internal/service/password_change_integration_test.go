//go:build integration

// users.password_must_change in the user model: the repository reads it on
// every load path, writes it on Create, and clears it whenever a password
// is set by the user's own action (SetPasswordHash). Then the forced change
// itself: ChangeRequiredPassword spending the token sign-in hands out.
package service

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/require"
	"golang.org/x/crypto/bcrypt"

	"github.com/aieera/sedoc/pkg/database"
	vdmserr "github.com/aieera/sedoc/pkg/errors"
	"github.com/aieera/sedoc/services/auth/internal/model"
	"github.com/aieera/sedoc/services/auth/internal/repository"
	"github.com/aieera/sedoc/services/auth/internal/testenv"
)

func TestUserPasswordMustChange_LoadsSeededFlag(t *testing.T) {
	env := integrationEnv(t)
	ctx := testCtx(t)
	svc := newIntegrationService(t, env)

	tenant := testenv.SeedTenant(ctx, t, env.Pool, testenv.UniqueSlug("pwmc-load"))
	forcedEmail := "forced-" + uuid.NewString()[:8] + "@example.com"
	plainEmail := "plain-" + uuid.NewString()[:8] + "@example.com"
	forced := testenv.SeedUser(ctx, t, env.Pool, tenant, testenv.UserSpec{
		Email: forcedEmail, PasswordHash: "h", MustChangePassword: true,
	})
	plain := testenv.SeedUser(ctx, t, env.Pool, tenant, testenv.UserSpec{
		Email: plainEmail, PasswordHash: "h",
	})

	require.NoError(t, database.WithTenantTx(ctx, env.Pool, tenant, func(tx pgx.Tx) error {
		byID, err := svc.users.GetByID(ctx, tx, tenant, forced)
		require.NoError(t, err)
		require.True(t, byID.PasswordMustChange, "GetByID must load the flag")

		byEmail, err := svc.users.GetByEmail(ctx, tx, tenant, forcedEmail)
		require.NoError(t, err)
		require.True(t, byEmail.PasswordMustChange, "GetByEmail must load the flag")

		other, err := svc.users.GetByID(ctx, tx, tenant, plain)
		require.NoError(t, err)
		require.False(t, other.PasswordMustChange, "the column defaults to false")
		return nil
	}))
}

func TestUserPasswordMustChange_SetPasswordHashClearsIt(t *testing.T) {
	env := integrationEnv(t)
	ctx := testCtx(t)
	svc := newIntegrationService(t, env)

	tenant := testenv.SeedTenant(ctx, t, env.Pool, testenv.UniqueSlug("pwmc-clear"))
	user := testenv.SeedUser(ctx, t, env.Pool, tenant, testenv.UserSpec{
		Email: "clear-" + uuid.NewString()[:8] + "@example.com", PasswordHash: "old", MustChangePassword: true,
	})

	require.NoError(t, database.WithTenantTx(ctx, env.Pool, tenant, func(tx pgx.Tx) error {
		before, err := svc.users.GetByID(ctx, tx, tenant, user)
		require.NoError(t, err)
		require.True(t, before.PasswordMustChange)

		require.NoError(t, svc.users.SetPasswordHash(ctx, tx, tenant, user, "new"))

		after, err := svc.users.GetByID(ctx, tx, tenant, user)
		require.NoError(t, err)
		require.Equal(t, "new", after.PasswordHash)
		require.False(t, after.PasswordMustChange, "a self-set password clears the flag")
		return nil
	}))
}

func TestUserPasswordMustChange_CreateRoundTrips(t *testing.T) {
	env := integrationEnv(t)
	ctx := testCtx(t)
	svc := newIntegrationService(t, env)

	tenant := testenv.SeedTenant(ctx, t, env.Pool, testenv.UniqueSlug("pwmc-create"))

	for _, want := range []bool{true, false} {
		u := &model.User{
			TenantID:           tenant,
			ID:                 uuid.Must(uuid.NewV7()),
			Email:              "create-" + uuid.NewString()[:8] + "@example.com",
			DisplayName:        "Created",
			PasswordHash:       "h",
			Role:               model.RoleMember,
			Status:             model.StatusActive,
			PasswordMustChange: want,
		}
		require.NoError(t, database.WithTenantTx(ctx, env.Pool, tenant, func(tx pgx.Tx) error {
			if err := svc.users.Create(ctx, tx, u); err != nil {
				return err
			}
			got, err := svc.users.GetByID(ctx, tx, tenant, u.ID)
			require.NoError(t, err)
			require.Equal(t, want, got.PasswordMustChange, "Create must persist the flag as given")
			return nil
		}))
	}
}

// ---- POST /auth/password/change-required (spec §6) ---------------------
//
// ChangeRequiredPassword spends the change token the sign-in gate hands out.
// Tokens are minted by a real gated Login, never forged.

// changedPassword passes the default policy and differs from gatePassword.
const changedPassword = "Chosen-Passw0rd!x"

// changeFixture is one must-change user, holding gatePassword, in a fresh
// tenant.
type changeFixture struct {
	t      *testing.T
	ctx    context.Context
	env    *testenv.Env
	svc    *Service
	tenant uuid.UUID
	slug   string
	email  string
	user   uuid.UUID
}

func newChangeFixture(t *testing.T) *changeFixture {
	t.Helper()
	env := integrationEnv(t)
	// Generous: every submission bcrypts at cost 12, slow under -race.
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Minute)
	t.Cleanup(cancel)
	f := &changeFixture{
		t: t, ctx: ctx, env: env, svc: newIntegrationService(t, env),
		slug:  testenv.UniqueSlug("pwchg"),
		email: "chg-" + uuid.NewString()[:8] + "@example.com",
	}
	f.tenant = testenv.SeedTenant(ctx, t, env.Pool, f.slug)
	f.user = seedMustChangeUser(ctx, t, env, f.tenant, testenv.UserSpec{Email: f.email})
	return f
}

// mint signs in with the temporary password and returns the change token
// the gate answers with.
func (f *changeFixture) mint() string {
	f.t.Helper()
	return f.mintWith(gatePassword)
}

// mintWith is mint for a temporary password other than gatePassword.
func (f *changeFixture) mintWith(temporary string) string {
	f.t.Helper()
	res, err := f.svc.Login(f.ctx, LoginInput{
		Email: f.email, Password: temporary, TenantSlug: f.slug,
		IPAddress: "198.51.100.30", UserAgent: "test",
	})
	require.Nil(f.t, res)
	var pcr *PasswordChangeRequiredError
	require.True(f.t, errors.As(err, &pcr), "want the change step, got %v", err)
	return pcr.Token
}

func (f *changeFixture) change(token, pw string) (*CreatedSession, error) {
	return f.svc.ChangeRequiredPassword(f.ctx, ChangeRequiredInput{
		Token: token, NewPassword: pw, IPAddress: "198.51.100.31", UserAgent: "change-agent",
	})
}

func (f *changeFixture) tokenKey(token string) string {
	return "pwchange:" + f.tenant.String() + ":" + sha256Hex(token)
}

func (f *changeFixture) attemptsKey(token string) string {
	return "pwchange_attempts:" + f.tenant.String() + ":" + sha256Hex(token)
}

func (f *changeFixture) exists(key string) bool {
	f.t.Helper()
	n, err := f.env.Redis.Exists(f.ctx, key).Result()
	require.NoError(f.t, err)
	return n == 1
}

// stored returns the user's password hash and password_must_change.
func (f *changeFixture) stored() (string, bool) {
	f.t.Helper()
	var (
		hash string
		must bool
	)
	require.NoError(f.t, f.env.Pool.QueryRow(f.ctx,
		`SELECT password_hash, password_must_change FROM users WHERE tenant_id = $1 AND id = $2`,
		f.tenant, f.user).Scan(&hash, &must))
	return hash, must
}

// sessions returns how many session rows the user has, and how many of
// them are not revoked.
func (f *changeFixture) sessions() (all, live int) {
	f.t.Helper()
	require.NoError(f.t, f.env.Pool.QueryRow(f.ctx, `
		SELECT count(*), count(*) FILTER (WHERE revoked_at IS NULL)
		  FROM sessions WHERE tenant_id = $1 AND user_id = $2`, f.tenant, f.user).Scan(&all, &live))
	return all, live
}

// requireStillPending asserts the temporary password is untouched and the
// flag still set.
func (f *changeFixture) requireStillPending() {
	f.t.Helper()
	hash, must := f.stored()
	require.True(f.t, must, "the flag stays set")
	require.True(f.t, bcryptCompare(hash, gatePassword), "the temporary password is unchanged")
}

func requireGenericUnauthorized(t *testing.T, err error) {
	t.Helper()
	require.Error(t, err)
	require.True(t, errors.Is(err, vdmserr.ErrUnauthorized), "want ErrUnauthorized, got %v", err)
	require.Equal(t, vdmserr.ToHTTPError(vdmserr.ErrUnauthorized, ""), vdmserr.ToHTTPError(err, ""),
		"every bad token answers the same body")
}

func TestChangeRequired_SuccessSignsInAndClearsTheFlag(t *testing.T) {
	f := newChangeFixture(t)
	ctx := f.ctx

	// A session the user already had (from before an admin set the flag)
	// must not survive the change.
	var old *CreatedSession
	require.NoError(t, database.WithTenantTx(ctx, f.env.Pool, f.tenant, func(tx pgx.Tx) error {
		u, err := f.svc.users.GetByID(ctx, tx, f.tenant, f.user)
		if err != nil {
			return err
		}
		old, err = f.svc.createSessionInTx(ctx, tx, u, "198.51.100.29", "old")
		return err
	}))
	_, err := f.svc.ValidateSession(ctx, old.Token)
	require.NoError(t, err)

	token := f.mint()
	// One refusal first, so the attempts counter exists.
	_, err = f.change(token, gatePassword)
	requireValidation(t, err, "password")
	require.True(t, f.exists(f.attemptsKey(token)))
	// A counter left by failed sign-ins is cleared by the change.
	require.NoError(t, f.env.Redis.Set(ctx, loginAttemptsKey(f.tenant, f.email), 3, time.Minute).Err())

	sess, err := f.change(token, changedPassword)
	require.NoError(t, err)
	require.NotNil(t, sess)
	require.NotEmpty(t, sess.Token)
	require.Equal(t, f.user, sess.Session.UserID)
	cached, err := f.svc.ValidateSession(ctx, sess.Token)
	require.NoError(t, err, "the returned session is live")
	require.Equal(t, f.user, cached.UserID)

	hash, must := f.stored()
	require.False(t, must, "the flag is cleared")
	require.True(t, bcryptCompare(hash, changedPassword), "the new password verifies")
	require.False(t, bcryptCompare(hash, gatePassword), "the temporary one no longer does")

	require.False(t, f.exists(f.tokenKey(token)), "the token is spent")
	require.False(t, f.exists(f.attemptsKey(token)), "the attempts counter goes with it")
	require.False(t, f.exists(loginAttemptsKey(f.tenant, f.email)), "the login-attempt counter is cleared")

	_, err = f.svc.ValidateSession(ctx, old.Token)
	require.Error(t, err, "the earlier session is revoked, cache included")
	all, live := f.sessions()
	require.Equal(t, 2, all)
	require.Equal(t, 1, live, "only the new session is live")

	var (
		raw   []byte
		agg   uuid.UUID
		actor *uuid.UUID
	)
	require.NoError(t, f.env.Pool.QueryRow(ctx, `
		SELECT payload, aggregate_id, actor_id FROM outbox
		 WHERE tenant_id = $1 AND event_type = 'dms.auth.password_changed.v1'`, f.tenant).Scan(&raw, &agg, &actor))
	var payload map[string]any
	require.NoError(t, json.Unmarshal(raw, &payload))
	require.Equal(t, map[string]any{"user_id": f.user.String(), "reason": "forced_change"}, payload)
	require.Equal(t, f.user, agg)
	require.NotNil(t, actor)
	require.Equal(t, f.user, *actor, "the change is attributed to the user")
	require.NotContains(t, string(raw), token)
	require.NotContains(t, string(raw), changedPassword)

	require.NoError(t, f.env.Pool.QueryRow(ctx, `
		SELECT payload FROM outbox
		 WHERE tenant_id = $1 AND event_type = 'dms.auth.login_success.v1'`, f.tenant).Scan(&raw))
	require.NoError(t, json.Unmarshal(raw, &payload))
	require.Equal(t, "password_change", payload["method"], "the sign-in completes like any other")

	// Sign-in now works with the new password, without the change step.
	res, err := f.svc.Login(ctx, LoginInput{Email: f.email, Password: changedPassword, TenantSlug: f.slug})
	require.NoError(t, err)
	require.NotNil(t, res.Session)
	_, err = f.svc.Login(ctx, LoginInput{Email: f.email, Password: gatePassword, TenantSlug: f.slug})
	require.ErrorIs(t, err, ErrInvalidCredentials)
}

func TestChangeRequired_SameAsTemporaryIsRefused(t *testing.T) {
	f := newChangeFixture(t)
	token := f.mint()

	sess, err := f.change(token, gatePassword)
	require.Nil(t, sess)
	require.Equal(t, "must differ from the temporary password", requireValidation(t, err, "password"))
	f.requireStillPending()
	all, _ := f.sessions()
	require.Zero(t, all)

	// A refusal is counted, for no longer than the token lives, and leaves
	// the token usable.
	require.Equal(t, "1", f.env.Redis.Get(f.ctx, f.attemptsKey(token)).Val())
	attemptsTTL := f.env.Redis.PTTL(f.ctx, f.attemptsKey(token)).Val()
	tokenTTL := f.env.Redis.PTTL(f.ctx, f.tokenKey(token)).Val()
	require.Greater(t, attemptsTTL, time.Duration(0))
	require.LessOrEqual(t, attemptsTTL, tokenTTL+time.Second)
	_, err = f.change(token, changedPassword)
	require.NoError(t, err)
}

func TestChangeRequired_PolicyFailureIsRefused(t *testing.T) {
	f := newChangeFixture(t)
	token := f.mint()

	sess, err := f.change(token, "short")
	require.Nil(t, sess)
	require.Equal(t, "must be at least 12 bytes", requireValidation(t, err, "password"))
	sess, err = f.change(token, "alllowercase-but-long")
	require.Nil(t, sess)
	requireValidation(t, err, "password")
	f.requireStillPending()
	require.Equal(t, "2", f.env.Redis.Get(f.ctx, f.attemptsKey(token)).Val())
	require.True(t, f.exists(f.tokenKey(token)))

	_, err = f.change(token, changedPassword)
	require.NoError(t, err)
}

// (RF 2) The policy in force at submission applies, not the one at sign-in,
// and the refusal leaves the token usable.
func TestChangeRequired_PolicyTightenedAfterSignIn(t *testing.T) {
	f := newChangeFixture(t)
	token := f.mint()

	tight := DefaultPasswordPolicy
	tight.MinLength = 20
	require.NoError(t, f.svc.SavePasswordPolicy(f.ctx, f.tenant, uuid.New(), tight))

	_, err := f.change(token, changedPassword) // 17 bytes: fine at sign-in, short now
	require.Equal(t, "must be at least 20 bytes", requireValidation(t, err, "password"))
	f.requireStillPending()
	require.True(t, f.exists(f.tokenKey(token)), "a refusal does not consume the token")

	const long = "Chosen-Passw0rd!x-longer"
	_, err = f.change(token, long)
	require.NoError(t, err)
	hash, must := f.stored()
	require.False(t, must)
	require.True(t, bcryptCompare(hash, long))
}

// (RF 3) Replay: a second use of a spent token is the generic failure and
// issues no second session.
func TestChangeRequired_SecondUseIsUnauthorized(t *testing.T) {
	f := newChangeFixture(t)
	token := f.mint()

	_, err := f.change(token, changedPassword)
	require.NoError(t, err)
	sess, err := f.change(token, "Another-Passw0rd!y")
	require.Nil(t, sess)
	requireGenericUnauthorized(t, err)

	all, _ := f.sessions()
	require.Equal(t, 1, all, "exactly one session")
	hash, _ := f.stored()
	require.True(t, bcryptCompare(hash, changedPassword), "the replay changed nothing")
}

// (RF 3) Five refusals burn the token: the fifth is still answered as a
// refusal, and after it even a valid password is the generic failure.
func TestChangeRequired_FiveRefusalsBurnTheToken(t *testing.T) {
	f := newChangeFixture(t)
	token := f.mint()

	refused := []string{"short", gatePassword, "alllowercase-but-long", gatePassword, "short"}
	for i, pw := range refused {
		_, err := f.change(token, pw)
		requireValidation(t, err, "password")
		if i < len(refused)-1 {
			require.True(t, f.exists(f.tokenKey(token)), "refusal %d must not consume the token", i+1)
		}
	}
	require.False(t, f.exists(f.tokenKey(token)), "the fifth refusal burns the token")
	require.False(t, f.exists(f.attemptsKey(token)), "and drops its counter")

	sess, err := f.change(token, changedPassword)
	require.Nil(t, sess)
	requireGenericUnauthorized(t, err)
	f.requireStillPending()
	all, _ := f.sessions()
	require.Zero(t, all)
}

// (RF 3) Garbage, unknown, cross-tenant and expired tokens all get the same
// generic failure.
func TestChangeRequired_BadTokensAreUnauthorized(t *testing.T) {
	f := newChangeFixture(t)

	valid := f.mint()
	secret := strings.SplitN(valid, ".", 2)[1]
	other := testenv.SeedTenant(f.ctx, t, f.env.Pool, testenv.UniqueSlug("pwchg-other"))
	for name, tok := range map[string]string{
		"empty":          "",
		"no dot":         "deadbeef",
		"bad tenant":     "not-a-uuid." + secret,
		"empty secret":   f.tenant.String() + ".",
		"unknown secret": f.tenant.String() + "." + strings.Repeat("ab", 32),
		"other tenant":   other.String() + "." + secret,
		"trailing junk":  valid + "x",
	} {
		sess, err := f.change(tok, changedPassword)
		require.Nil(t, sess, name)
		requireGenericUnauthorized(t, err)
	}
	require.True(t, f.exists(f.tokenKey(valid)), "probing with lookalikes leaves the real token alone")

	expired := f.mint()
	// PExpire, not Expire: go-redis rounds an Expire under 1 s up to 1 s.
	require.NoError(t, f.env.Redis.PExpire(f.ctx, f.tokenKey(expired), time.Millisecond).Err())
	time.Sleep(20 * time.Millisecond)
	sess, err := f.change(expired, changedPassword)
	require.Nil(t, sess)
	requireGenericUnauthorized(t, err)

	f.requireStillPending()
	all, _ := f.sessions()
	require.Zero(t, all)
}

// A sign-in does not void the change tokens minted before it, so a token
// whose user has already changed their password must die on its own.
func TestChangeRequired_TokenOutlivedByTheChangeIsUnauthorized(t *testing.T) {
	f := newChangeFixture(t)
	first := f.mint()
	second := f.mint()

	_, err := f.change(first, changedPassword)
	require.NoError(t, err)

	// Dead on lookup: even a password the policy refuses gets the generic
	// failure, not a refusal.
	sess, err := f.change(second, "short")
	require.Nil(t, sess)
	requireGenericUnauthorized(t, err)
	require.False(t, f.exists(f.tokenKey(second)), "the dead token is dropped")
	sess, err = f.change(second, "Another-Passw0rd!y")
	require.Nil(t, sess)
	requireGenericUnauthorized(t, err)

	hash, must := f.stored()
	require.False(t, must)
	require.True(t, bcryptCompare(hash, changedPassword), "the stale token changed nothing")
	all, _ := f.sessions()
	require.Equal(t, 1, all)
}

func TestChangeRequired_InactiveUserIsUnauthorized(t *testing.T) {
	f := newChangeFixture(t)
	token := f.mint()

	_, err := f.env.Pool.Exec(f.ctx, `UPDATE users SET status = 'suspended' WHERE tenant_id = $1 AND id = $2`, f.tenant, f.user)
	require.NoError(t, err)

	sess, err := f.change(token, changedPassword)
	require.Nil(t, sess)
	requireGenericUnauthorized(t, err)
	f.requireStillPending()
	all, _ := f.sessions()
	require.Zero(t, all)
}

// spendConcurrently submits one valid password per token, all at once, and
// returns how many succeeded. Every other submission must be the generic
// failure.
func (f *changeFixture) spendConcurrently(tokens ...string) int {
	f.t.Helper()
	var (
		wg    sync.WaitGroup
		start = make(chan struct{})
		errs  = make([]error, len(tokens))
	)
	for i, tok := range tokens {
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-start
			_, errs[i] = f.change(tok, changedPassword)
		}()
	}
	close(start)
	wg.Wait()
	ok := 0
	for _, err := range errs {
		if err == nil {
			ok++
			continue
		}
		requireGenericUnauthorized(f.t, err)
	}
	return ok
}

// (RF 3) Two tabs submitting the same token at once: one sign-in, one
// session.
func TestChangeRequired_ConcurrentSameTokenSignsInOnce(t *testing.T) {
	f := newChangeFixture(t)
	token := f.mint()

	require.Equal(t, 1, f.spendConcurrently(token, token), "exactly one success")
	all, _ := f.sessions()
	require.Equal(t, 1, all, "exactly one session")
}

// (RF 3) Two tabs that each signed in hold different tokens; submitting both
// at once still yields one change and one session.
func TestChangeRequired_ConcurrentTokensSignInOnce(t *testing.T) {
	f := newChangeFixture(t)
	first, second := f.mint(), f.mint()

	require.Equal(t, 1, f.spendConcurrently(first, second), "exactly one success")
	all, _ := f.sessions()
	require.Equal(t, 1, all, "exactly one session")
}

// ---- Change tokens are bound to the temporary password -----------------

// secondTemporary is a temporary password an admin re-issues.
const secondTemporary = "Second-Temp-Passw0rd!"

// reissueTemporary does what an admin setting another temporary password
// does to the row (a new hash, the flag set) and returns the new hash.
func (f *changeFixture) reissueTemporary(temporary string) string {
	f.t.Helper()
	hash, err := bcrypt.GenerateFromPassword([]byte(temporary), bcrypt.MinCost)
	require.NoError(f.t, err)
	_, err = f.env.Pool.Exec(f.ctx,
		`UPDATE users SET password_hash = $3, password_must_change = true WHERE tenant_id = $1 AND id = $2`,
		f.tenant, f.user, string(hash))
	require.NoError(f.t, err)
	return string(hash)
}

// requireReissuedStands asserts the re-issued temporary password is still the
// stored one, with the change still pending.
func (f *changeFixture) requireReissuedStands(reissued string) {
	f.t.Helper()
	hash, must := f.stored()
	require.True(f.t, must, "the change is still pending")
	require.Equal(f.t, reissued, hash, "the re-issued temporary password stands")
}

// An admin re-issuing the temporary password voids the tokens minted against
// the old one: their holders never learned the new password.
func TestChangeRequired_ReissuedTemporaryPasswordVoidsTokens(t *testing.T) {
	f := newChangeFixture(t)
	token := f.mint()
	reissued := f.reissueTemporary(secondTemporary)

	sess, err := f.change(token, changedPassword)
	require.Nil(t, sess)
	requireGenericUnauthorized(t, err)
	require.False(t, f.exists(f.tokenKey(token)), "the dead token is dropped")
	f.requireReissuedStands(reissued)
	all, _ := f.sessions()
	require.Zero(t, all)

	// A token minted against the re-issued password works.
	_, err = f.change(f.mintWith(secondTemporary), changedPassword)
	require.NoError(t, err)
}

// A token does not revive when the flag, cleared by a change made with
// another token, is set again by an admin.
func TestChangeRequired_TokenDoesNotReviveWhenTheFlagIsSetAgain(t *testing.T) {
	f := newChangeFixture(t)
	first, second := f.mint(), f.mint()
	_, err := f.change(first, changedPassword)
	require.NoError(t, err)
	reissued := f.reissueTemporary(secondTemporary)

	sess, err := f.change(second, "Another-Passw0rd!y")
	require.Nil(t, sess)
	requireGenericUnauthorized(t, err)
	f.requireReissuedStands(reissued)
	all, _ := f.sessions()
	require.Equal(t, 1, all, "only the session from the first change")
}

// reissuingUsers re-issues the temporary password just before the forced
// change's UPDATE runs: an admin reset that commits after the lookup.
type reissuingUsers struct {
	repository.UserRepository
	reissue func()
}

func (r *reissuingUsers) ReplaceTemporaryPasswordHash(ctx context.Context, tx pgx.Tx, tenantID, id uuid.UUID, temporaryHash, newHash string) (bool, error) {
	r.reissue()
	return r.UserRepository.ReplaceTemporaryPasswordHash(ctx, tx, tenantID, id, temporaryHash, newHash)
}

// A re-issue that lands between the lookup and the UPDATE still wins: the
// UPDATE is guarded on the hash the lookup saw.
func TestChangeRequired_ReissueRacingTheSpendWins(t *testing.T) {
	f := newChangeFixture(t)
	token := f.mint()
	var reissued string
	f.svc.users = &reissuingUsers{
		UserRepository: f.svc.users,
		reissue:        func() { reissued = f.reissueTemporary(secondTemporary) },
	}

	sess, err := f.change(token, changedPassword)
	require.Nil(t, sess)
	requireGenericUnauthorized(t, err)
	require.NotEmpty(t, reissued, "the re-issue ran inside the spend")
	f.requireReissuedStands(reissued)
	all, _ := f.sessions()
	require.Zero(t, all)
	var events int
	require.NoError(t, f.env.Pool.QueryRow(f.ctx,
		`SELECT count(*) FROM outbox WHERE tenant_id = $1 AND event_type = 'dms.auth.password_changed.v1'`,
		f.tenant).Scan(&events))
	require.Zero(t, events, "the rolled-back change leaves no event")
}
