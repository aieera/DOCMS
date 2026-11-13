//go:build integration

// Admin password management — persistence of the tenant password policy.
// LoadPasswordPolicy / SavePasswordPolicy follow the MFA-policy shape (Redis
// cache, RLS tenant tx, upsert) with three deliberate differences: a bad
// policy fails closed instead of defaulting, a load error is never replaced
// by DefaultPasswordPolicy, and the audit event shares the upsert's tx.
package service

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"

	vdmserr "github.com/aieera/sedoc/pkg/errors"
	"github.com/aieera/sedoc/services/auth/internal/testenv"
)

const passwordPolicyChangedEvent = "dms.auth.password_policy_changed.v1"

// rawPasswordPolicyKey spells the contract key out, so the tests do not agree
// with a typo in the production helper.
func rawPasswordPolicyKey(tenant uuid.UUID) string { return "password_policy:" + tenant.String() }

func countPasswordPolicyRows(t *testing.T, env *testenv.Env, tenant uuid.UUID) int {
	t.Helper()
	var n int
	require.NoError(t, env.Pool.QueryRow(context.Background(),
		`SELECT count(*) FROM tenant_password_policy WHERE tenant_id = $1`, tenant).Scan(&n))
	return n
}

func TestPasswordPolicy_NoRowReturnsDefaults(t *testing.T) {
	env := integrationEnv(t)
	ctx := testCtx(t)
	svc := newIntegrationService(t, env)
	tenant := testenv.SeedTenant(ctx, t, env.Pool, testenv.UniqueSlug("pwpol"))

	got, err := svc.LoadPasswordPolicy(ctx, tenant)
	require.NoError(t, err)
	require.Equal(t, DefaultPasswordPolicy, got)

	// The default answer is cached for at most 60 s, under the tenant's key.
	ttl, err := env.Redis.TTL(ctx, rawPasswordPolicyKey(tenant)).Result()
	require.NoError(t, err)
	require.Greater(t, ttl, time.Duration(0), "the loaded policy must be cached")
	require.LessOrEqual(t, ttl, 60*time.Second)
}

func TestPasswordPolicy_SaveThenLoadReturnsSavedValueImmediately(t *testing.T) {
	env := integrationEnv(t)
	ctx := testCtx(t)
	svc := newIntegrationService(t, env)
	tenant := testenv.SeedTenant(ctx, t, env.Pool, testenv.UniqueSlug("pwpol"))
	actor := uuid.New()

	// Prime the cache with the defaults so a stale entry would be returned
	// if Save forgot to drop it.
	before, err := svc.LoadPasswordPolicy(ctx, tenant)
	require.NoError(t, err)
	require.Equal(t, DefaultPasswordPolicy, before)

	saved := PasswordPolicy{
		MinLength:               16,
		RequireUpper:            true,
		RequireLower:            false,
		RequireDigit:            true,
		RequireSpecial:          false,
		RequireChangeOnAdminSet: true,
	}
	require.NoError(t, svc.SavePasswordPolicy(ctx, tenant, actor, saved))

	got, err := svc.LoadPasswordPolicy(ctx, tenant)
	require.NoError(t, err)
	require.Equal(t, saved, got, "Save must drop the cached policy")

	// The row records who saved it.
	var updatedBy uuid.UUID
	require.NoError(t, env.Pool.QueryRow(ctx,
		`SELECT updated_by FROM tenant_password_policy WHERE tenant_id = $1`, tenant).Scan(&updatedBy))
	require.Equal(t, actor, updatedBy)

	// A second save replaces the first (upsert), it does not add a row.
	second := saved
	second.MinLength = 20
	require.NoError(t, svc.SavePasswordPolicy(ctx, tenant, actor, second))
	got, err = svc.LoadPasswordPolicy(ctx, tenant)
	require.NoError(t, err)
	require.Equal(t, second, got)
	require.Equal(t, 1, countPasswordPolicyRows(t, env, tenant))
}

func TestPasswordPolicy_SecondSaveAdvancesUpdatedAt(t *testing.T) {
	env := integrationEnv(t)
	ctx := testCtx(t)
	svc := newIntegrationService(t, env)
	tenant := testenv.SeedTenant(ctx, t, env.Pool, testenv.UniqueSlug("pwpol"))
	actor := uuid.New()

	readUpdatedAt := func() time.Time {
		var at time.Time
		require.NoError(t, env.Pool.QueryRow(ctx,
			`SELECT updated_at FROM tenant_password_policy WHERE tenant_id = $1`, tenant).Scan(&at))
		return at
	}

	p := DefaultPasswordPolicy
	require.NoError(t, svc.SavePasswordPolicy(ctx, tenant, actor, p))
	first := readUpdatedAt()

	// The table has no updated_at trigger, so the upsert must set it itself.
	time.Sleep(20 * time.Millisecond)
	p.MinLength = 14
	require.NoError(t, svc.SavePasswordPolicy(ctx, tenant, actor, p))
	second := readUpdatedAt()

	require.True(t, second.After(first), "second save left updated_at at %s (first save %s)", second, first)
}

func TestPasswordPolicy_SaveRejectsInvalidPolicyAndWritesNothing(t *testing.T) {
	env := integrationEnv(t)
	ctx := testCtx(t)
	svc := newIntegrationService(t, env)
	tenant := testenv.SeedTenant(ctx, t, env.Pool, testenv.UniqueSlug("pwpol"))

	for _, minLength := range []int{0, 7, 73} {
		bad := DefaultPasswordPolicy
		bad.MinLength = minLength
		requireValidation(t, svc.SavePasswordPolicy(ctx, tenant, uuid.New(), bad), "min_length")
	}

	require.Equal(t, 0, countPasswordPolicyRows(t, env, tenant), "a refused policy must not be stored")
	var events int
	require.NoError(t, env.Pool.QueryRow(ctx,
		`SELECT count(*) FROM outbox WHERE tenant_id = $1 AND event_type = $2`,
		tenant, passwordPolicyChangedEvent).Scan(&events))
	require.Equal(t, 0, events, "a refused policy must not emit an event")

	got, err := svc.LoadPasswordPolicy(ctx, tenant)
	require.NoError(t, err)
	require.Equal(t, DefaultPasswordPolicy, got)
}

func TestPasswordPolicy_SaveWritesOutboxEvent(t *testing.T) {
	env := integrationEnv(t)
	ctx := testCtx(t)
	svc := newIntegrationService(t, env)
	tenant := testenv.SeedTenant(ctx, t, env.Pool, testenv.UniqueSlug("pwpol"))
	actor := uuid.New()

	saved := PasswordPolicy{
		MinLength:               18,
		RequireUpper:            false,
		RequireLower:            true,
		RequireDigit:            false,
		RequireSpecial:          true,
		RequireChangeOnAdminSet: true,
	}
	require.NoError(t, svc.SavePasswordPolicy(ctx, tenant, actor, saved))

	rows, err := env.Pool.Query(ctx, `
		SELECT aggregate_type, aggregate_id, payload FROM outbox
		 WHERE tenant_id = $1 AND event_type = $2`, tenant, passwordPolicyChangedEvent)
	require.NoError(t, err)
	defer rows.Close()

	var n int
	for rows.Next() {
		n++
		var aggType string
		var aggID uuid.UUID
		var raw []byte
		require.NoError(t, rows.Scan(&aggType, &aggID, &raw))
		require.Equal(t, "tenant", aggType)
		require.Equal(t, tenant, aggID)

		var payload map[string]any
		require.NoError(t, json.Unmarshal(raw, &payload))
		require.Equal(t, map[string]any{
			"actor_id":                    actor.String(),
			"min_length":                  float64(18),
			"require_upper":               false,
			"require_lower":               true,
			"require_digit":               false,
			"require_special":             true,
			"require_change_on_admin_set": true,
		}, payload)
	}
	require.NoError(t, rows.Err())
	require.Equal(t, 1, n, "one save writes exactly one event")
}

func TestPasswordPolicy_LoadWithCancelledContextErrorsAndDoesNotDefault(t *testing.T) {
	env := integrationEnv(t)
	svc := newIntegrationService(t, env)
	setup := testCtx(t)
	tenant := testenv.SeedTenant(setup, t, env.Pool, testenv.UniqueSlug("pwpol"))

	cancelled, cancel := context.WithCancel(context.Background())
	cancel()

	got, err := svc.LoadPasswordPolicy(cancelled, tenant)
	require.Error(t, err)
	require.NotEqual(t, DefaultPasswordPolicy, got, "a load failure must never come back as the defaults")
	require.Equal(t, PasswordPolicy{}, got)

	// And the failure must not have been cached as an answer.
	n, err := env.Redis.Exists(setup, rawPasswordPolicyKey(tenant)).Result()
	require.NoError(t, err)
	require.Zero(t, n)
}

func TestPasswordPolicy_BadCachedValueFailsClosed(t *testing.T) {
	env := integrationEnv(t)
	ctx := testCtx(t)
	svc := newIntegrationService(t, env)
	tenant := testenv.SeedTenant(ctx, t, env.Pool, testenv.UniqueSlug("pwpol"))

	// A zero-value policy would make validatePasswordAgainst accept an empty
	// password, so Load must refuse it rather than return it or the defaults.
	require.NoError(t, env.Redis.Set(ctx, rawPasswordPolicyKey(tenant), `{"min_length":0}`, time.Minute).Err())

	got, err := svc.LoadPasswordPolicy(ctx, tenant)
	require.Error(t, err)
	require.Equal(t, PasswordPolicy{}, got)
	// The fault is the server's, so it must not surface as a field error on
	// whatever form the caller was submitting.
	require.Equal(t, vdmserr.KindInternal, vdmserr.KindOf(err))

	// validatePasswordFor returns the load error as-is: no password, not even
	// an empty one, gets through on a policy that cannot be trusted.
	err = svc.validatePasswordFor(ctx, tenant, "")
	require.Error(t, err)
	require.Equal(t, vdmserr.KindInternal, vdmserr.KindOf(err))
}

func TestPasswordPolicy_NonJSONCachedValueFallsBackToStoredRow(t *testing.T) {
	env := integrationEnv(t)
	ctx := testCtx(t)
	svc := newIntegrationService(t, env)
	tenant := testenv.SeedTenant(ctx, t, env.Pool, testenv.UniqueSlug("pwpol"))

	saved := PasswordPolicy{MinLength: 15, RequireUpper: true}
	require.NoError(t, svc.SavePasswordPolicy(ctx, tenant, uuid.New(), saved))
	// Not a policy at all: the row is authoritative and replaces the entry.
	require.NoError(t, env.Redis.Set(ctx, rawPasswordPolicyKey(tenant), `not json`, time.Minute).Err())

	got, err := svc.LoadPasswordPolicy(ctx, tenant)
	require.NoError(t, err)
	require.Equal(t, saved, got)

	cached, err := env.Redis.Get(ctx, rawPasswordPolicyKey(tenant)).Result()
	require.NoError(t, err)
	var fromCache PasswordPolicy
	require.NoError(t, json.Unmarshal([]byte(cached), &fromCache))
	require.Equal(t, saved, fromCache)
}

func TestPasswordPolicy_ValidatePasswordFor(t *testing.T) {
	env := integrationEnv(t)
	ctx := testCtx(t)
	svc := newIntegrationService(t, env)
	tenant := testenv.SeedTenant(ctx, t, env.Pool, testenv.UniqueSlug("pwpol"))

	// No row: the defaults apply (12 bytes, all four classes).
	require.NoError(t, svc.validatePasswordFor(ctx, tenant, "Abcdefghij1!"))
	requireValidation(t, svc.validatePasswordFor(ctx, tenant, "abcdefgh"), "password")

	// A relaxed saved policy applies on the next call, without waiting for the
	// cache to expire.
	relaxed := PasswordPolicy{MinLength: 8}
	require.NoError(t, svc.SavePasswordPolicy(ctx, tenant, uuid.New(), relaxed))
	require.NoError(t, svc.validatePasswordFor(ctx, tenant, "abcdefgh"))
	requireValidation(t, svc.validatePasswordFor(ctx, tenant, "abcdefg"), "password")

	// A load error is returned as-is, never papered over by the defaults or
	// by accepting the password.
	cancelled, cancel := context.WithCancel(context.Background())
	cancel()
	require.Error(t, svc.validatePasswordFor(cancelled, tenant, "Abcdefghij1!"))
}
