//go:build integration

// Admin password management — an admin who creates a user with a password
// says whether that user must choose their own at first sign-in. The request
// field wins; when it is absent the tenant's require_change_on_admin_set
// default applies. Each row stores a user and reads password_must_change back
// from the row, so the flag is proven persisted, not merely returned.
package service

import (
	"context"
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"

	"github.com/aieera/sedoc/services/auth/internal/testenv"
)

func TestCreateUserMustChange(t *testing.T) {
	yes, no := true, false
	cases := []struct {
		name          string
		tenantDefault bool
		requested     *bool
		want          bool
	}{
		{"default off, unspecified", false, nil, false},
		{"default on, unspecified", true, nil, true},
		{"default on, explicit false", true, &no, false},
		{"default off, explicit true", false, &yes, true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			env := integrationEnv(t)
			ctx := testCtx(t)
			svc := newIntegrationService(t, env)
			tenant := testenv.SeedTenant(ctx, t, env.Pool, testenv.UniqueSlug("mustchg"))

			policy := DefaultPasswordPolicy
			policy.RequireChangeOnAdminSet = tc.tenantDefault
			require.NoError(t, svc.SavePasswordPolicy(ctx, tenant, uuid.New(), policy))

			email := uniqueEmail("mustchg")
			created, err := svc.CreateUserAdmin(ctx, CreateUserDirectInput{
				Email: email, Password: "Correct-Horse-9!", DisplayName: "Must Change", Role: "member",
				TenantID: tenant, CreatedBy: uuid.New(),
				MustChangePassword: tc.requested,
			})
			require.NoError(t, err)
			require.Equal(t, tc.want, created.PasswordMustChange, "the returned user")

			var stored bool
			require.NoError(t, env.Pool.QueryRow(context.Background(),
				`SELECT password_must_change FROM users WHERE tenant_id = $1 AND id = $2`,
				tenant, created.ID).Scan(&stored))
			require.Equal(t, tc.want, stored, "the stored flag")
		})
	}
}

// With no policy row at all the defaults stand in, and they do not require a
// change; an explicit request still sets it.
func TestCreateUserMustChangeWithoutSavedPolicy(t *testing.T) {
	env := integrationEnv(t)
	ctx := testCtx(t)
	svc := newIntegrationService(t, env)
	tenant := testenv.SeedTenant(ctx, t, env.Pool, testenv.UniqueSlug("mustchg"))
	yes := true

	for _, tc := range []struct {
		name      string
		requested *bool
		want      bool
	}{
		{"unspecified", nil, false},
		{"explicit true", &yes, true},
	} {
		created, err := svc.CreateUserAdmin(ctx, CreateUserDirectInput{
			Email: uniqueEmail("mustchg"), Password: "Correct-Horse-9!", DisplayName: "No Policy", Role: "member",
			TenantID: tenant, CreatedBy: uuid.New(),
			MustChangePassword: tc.requested,
		})
		require.NoError(t, err, tc.name)

		var stored bool
		require.NoError(t, env.Pool.QueryRow(context.Background(),
			`SELECT password_must_change FROM users WHERE tenant_id = $1 AND id = $2`,
			tenant, created.ID).Scan(&stored))
		require.Equal(t, tc.want, stored, tc.name)
	}
}
