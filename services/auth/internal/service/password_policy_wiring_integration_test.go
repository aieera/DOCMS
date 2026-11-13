//go:build integration

// Admin password management — the tenant password policy must govern every
// path that sets a password: CreateUserAdmin, AcceptInvite, ResetPassword and
// Register. Each path is driven through the same table, so a fifth path that
// forgets the policy (or one still pinned to the defaults) shows up as one
// failing row.
package service

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"

	vdmserr "github.com/aieera/sedoc/pkg/errors"
	"github.com/aieera/sedoc/services/auth/internal/testenv"
)

// pwAttempt is one fresh try at setting a password on one path.
type pwAttempt struct {
	// run submits pw and returns the service's error.
	run func(pw string) error
	// applied reports whether the password (or the account carrying it) was
	// actually written. A refused password must leave it false.
	applied func() bool
}

// pwPath builds a pwAttempt for a path against a tenant.
type pwPath struct {
	name  string
	setup func(t *testing.T, env *testenv.Env, svc *Service, tenant uuid.UUID, slug string) pwAttempt
}

func uniqueEmail(prefix string) string { return prefix + "-" + uuid.NewString()[:8] + "@example.com" }

func userRowCount(t *testing.T, env *testenv.Env, tenant uuid.UUID, email string) int {
	t.Helper()
	var n int
	require.NoError(t, env.Pool.QueryRow(context.Background(),
		`SELECT count(*) FROM users WHERE tenant_id = $1 AND email = $2`, tenant, email).Scan(&n))
	return n
}

// mintResetToken requests a reset for email and returns the plaintext token
// the way the notification service would get it: reset_ref from the outbox
// event, the token from Redis.
func mintResetToken(t *testing.T, env *testenv.Env, svc *Service, tenant uuid.UUID, slug, email string) string {
	t.Helper()
	ctx := testCtx(t)
	svc.RequestPasswordReset(ctx, email, slug, "198.51.100.8")

	var raw []byte
	require.NoError(t, env.Pool.QueryRow(ctx, `
		SELECT payload FROM outbox
		 WHERE tenant_id = $1 AND event_type = 'dms.auth.password_reset_requested.v1'
		 ORDER BY created_at DESC LIMIT 1`, tenant).Scan(&raw))
	var payload map[string]any
	require.NoError(t, json.Unmarshal(raw, &payload))
	ref, _ := payload["reset_ref"].(string)
	token, err := env.Redis.Get(ctx, PasswordResetRefKey(ref)).Result()
	require.NoError(t, err, "the reset token must be parked under reset_ref %q", ref)
	return token
}

// resetTokenUsed reports whether the token row has been consumed.
func resetTokenUsed(t *testing.T, env *testenv.Env, tenant uuid.UUID, token string) bool {
	t.Helper()
	sum := sha256.Sum256([]byte(token))
	var used bool
	require.NoError(t, env.Pool.QueryRow(context.Background(),
		`SELECT used_at IS NOT NULL FROM password_reset_tokens WHERE tenant_id = $1 AND token_hash = $2`,
		tenant, hex.EncodeToString(sum[:])).Scan(&used))
	return used
}

var pwPaths = []pwPath{
	{
		name: "CreateUserAdmin",
		setup: func(t *testing.T, env *testenv.Env, svc *Service, tenant uuid.UUID, _ string) pwAttempt {
			email := uniqueEmail("create")
			return pwAttempt{
				run: func(pw string) error {
					_, err := svc.CreateUserAdmin(testCtx(t), CreateUserDirectInput{
						Email: email, Password: pw, DisplayName: "Created", Role: "member",
						TenantID: tenant, CreatedBy: uuid.New(),
					})
					return err
				},
				applied: func() bool { return userRowCount(t, env, tenant, email) == 1 },
			}
		},
	},
	{
		name: "AcceptInvite",
		setup: func(t *testing.T, env *testenv.Env, svc *Service, tenant uuid.UUID, slug string) pwAttempt {
			user, token, err := svc.InviteUser(testCtx(t), InviteInput{
				Email: uniqueEmail("invite"), DisplayName: "Invited", Role: "member",
				TenantID: tenant, InvitedBy: uuid.New(),
			})
			require.NoError(t, err)
			return pwAttempt{
				run: func(pw string) error {
					_, err := svc.AcceptInvite(testCtx(t), AcceptInviteInput{TenantSlug: slug, Token: token, Password: pw})
					return err
				},
				applied: func() bool {
					var set bool
					require.NoError(t, env.Pool.QueryRow(context.Background(),
						`SELECT coalesce(password_hash, '') <> '' FROM users WHERE tenant_id = $1 AND id = $2`,
						tenant, user.ID).Scan(&set))
					return set
				},
			}
		},
	},
	{
		name: "ResetPassword",
		setup: func(t *testing.T, env *testenv.Env, svc *Service, tenant uuid.UUID, slug string) pwAttempt {
			email := uniqueEmail("reset")
			testenv.SeedUser(testCtx(t), t, env.Pool, tenant, testenv.UserSpec{Email: email})
			token := mintResetToken(t, env, svc, tenant, slug, email)
			return pwAttempt{
				run:     func(pw string) error { return svc.ResetPassword(testCtx(t), token, pw) },
				applied: func() bool { return resetTokenUsed(t, env, tenant, token) },
			}
		},
	},
	{
		name: "Register",
		setup: func(t *testing.T, env *testenv.Env, svc *Service, tenant uuid.UUID, slug string) pwAttempt {
			email := uniqueEmail("register")
			return pwAttempt{
				run: func(pw string) error {
					_, err := svc.Register(testCtx(t), RegisterInput{
						Email: email, Password: pw, DisplayName: "Registered", TenantSlug: slug,
					})
					return err
				},
				applied: func() bool { return userRowCount(t, env, tenant, email) == 1 },
			}
		},
	},
}

func TestPasswordPolicyWiring_AppliesTenantPolicy(t *testing.T) {
	cases := []struct {
		name string
		// policy is saved for the tenant before the attempt; nil keeps the
		// defaults (no stored row).
		policy   *PasswordPolicy
		password string
		accepted bool
	}{
		{
			name:     "relaxed policy accepts a lowercase 8-byte password",
			policy:   &PasswordPolicy{MinLength: 8},
			password: "abcdefgh",
			accepted: true,
		},
		{
			name:     "default policy refuses the same password",
			policy:   nil,
			password: "abcdefgh",
			accepted: false,
		},
		{
			name:     "min length 16 refuses a 12-byte password that meets every class",
			policy:   &PasswordPolicy{MinLength: 16, RequireUpper: true, RequireLower: true, RequireDigit: true, RequireSpecial: true},
			password: "Abcdefghij1!",
			accepted: false,
		},
	}

	for _, path := range pwPaths {
		for _, tc := range cases {
			t.Run(path.name+"/"+tc.name, func(t *testing.T) {
				env := integrationEnv(t)
				svc := newIntegrationService(t, env)
				slug := testenv.UniqueSlug("pwwire")
				tenant := testenv.SeedTenant(testCtx(t), t, env.Pool, slug)
				if tc.policy != nil {
					require.NoError(t, svc.SavePasswordPolicy(testCtx(t), tenant, uuid.New(), *tc.policy))
				}

				attempt := path.setup(t, env, svc, tenant, slug)
				err := attempt.run(tc.password)

				if tc.accepted {
					require.NoError(t, err)
					require.True(t, attempt.applied(), "an accepted password must be applied")
					return
				}
				requireValidation(t, err, "password")
				require.False(t, attempt.applied(), "a refused password must not be applied")
			})
		}
	}
}

// A policy that cannot be loaded must not be turned into a field error or
// papered over with the defaults: the caller gets the load error (Internal)
// and nothing is written.
func TestPasswordPolicyWiring_PolicyLoadFailureIsInternalOnEveryPath(t *testing.T) {
	for _, path := range pwPaths {
		t.Run(path.name, func(t *testing.T) {
			env := integrationEnv(t)
			svc := newIntegrationService(t, env)
			slug := testenv.UniqueSlug("pwwire")
			tenant := testenv.SeedTenant(testCtx(t), t, env.Pool, slug)

			attempt := path.setup(t, env, svc, tenant, slug)
			// A zero-value policy in the cache is untrustworthy: Load fails closed.
			require.NoError(t, env.Redis.Set(testCtx(t), rawPasswordPolicyKey(tenant), `{"min_length":0}`, time.Minute).Err())

			err := attempt.run("Abcdefghij1!")
			require.Error(t, err)
			require.Equal(t, vdmserr.KindInternal, vdmserr.KindOf(err))
			require.False(t, attempt.applied())
		})
	}
}

// AcceptInvite and Register need the tenant to know whose policy applies, so
// they resolve it first: an unknown tenant is reported even when the password
// is also weak.
func TestPasswordPolicyWiring_UnknownTenantIsReportedBeforeWeakPassword(t *testing.T) {
	env := integrationEnv(t)
	svc := newIntegrationService(t, env)
	ctx := testCtx(t)
	missing := testenv.UniqueSlug("nosuchtenant")

	_, err := svc.AcceptInvite(ctx, AcceptInviteInput{TenantSlug: missing, Token: "whatever", Password: "weak"})
	requireValidation(t, err, "tenant_slug")

	_, err = svc.Register(ctx, RegisterInput{
		Email: uniqueEmail("ghost"), Password: "weak", DisplayName: "Ghost", TenantSlug: missing,
	})
	requireValidation(t, err, "tenant_slug")
}

// (RF 2) The policy in force at submission time applies, and a refused
// password must not consume the single-use token: the user can try again.
func TestPasswordPolicyWiring_ResetPasswordRefusalLeavesTokenUnused(t *testing.T) {
	env := integrationEnv(t)
	svc := newIntegrationService(t, env)
	ctx := testCtx(t)
	slug := testenv.UniqueSlug("pwwire")
	tenant := testenv.SeedTenant(ctx, t, env.Pool, slug)
	email := uniqueEmail("rf2")
	testenv.SeedUser(ctx, t, env.Pool, tenant, testenv.UserSpec{Email: email})

	// Minted while the default policy (12 bytes) is in force.
	token := mintResetToken(t, env, svc, tenant, slug, email)

	// The tenant tightens the policy before the link is used.
	tightened := DefaultPasswordPolicy
	tightened.MinLength = 20
	require.NoError(t, svc.SavePasswordPolicy(ctx, tenant, uuid.New(), tightened))

	// 14 bytes: fine under the defaults the token was minted under, refused now.
	short := "Abcdefghijkl1!"
	require.Len(t, short, 14)
	requireValidation(t, svc.ResetPassword(ctx, token, short), "password")
	require.False(t, resetTokenUsed(t, env, tenant, token), "a refused password must leave the token unused")

	// The same token still works with a password that meets the new policy.
	long := "Abcdefghijklmnopqr1!"
	require.Len(t, long, 20)
	require.NoError(t, svc.ResetPassword(ctx, token, long))
	require.True(t, resetTokenUsed(t, env, tenant, token))
}
