//go:build integration && prodposture

// Admin password management — tenant_password_policy (document 000135) is a
// per-tenant table, so under the production dms_app (NOBYPASSRLS) role a
// tenant must see only its own row and must not be able to write another
// tenant's row.
package service

import (
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/require"

	"github.com/aieera/sedoc/pkg/database"
	"github.com/aieera/sedoc/pkg/testutil"
	"github.com/aieera/sedoc/services/auth/internal/testenv"
)

func TestProdPosture_PasswordPolicyIsTenantIsolated(t *testing.T) {
	testutil.AssertProdPosture(t)
	ctx, db := testenv.ProdPosture(t)

	tenantA := testenv.SeedTenant(ctx, t, db.Super, testenv.UniqueSlug("pwpol-a"))
	tenantB := testenv.SeedTenant(ctx, t, db.Super, testenv.UniqueSlug("pwpol-b"))
	db.App.Reset()

	// Tenant A stores a policy row under its own tenant context.
	require.NoError(t, database.WithTenantTx(ctx, db.App, tenantA, func(tx pgx.Tx) error {
		_, err := tx.Exec(ctx,
			`INSERT INTO tenant_password_policy (tenant_id, min_length) VALUES ($1, 16)`, tenantA)
		return err
	}))

	// Tenant A reads it back.
	var minLength int
	require.NoError(t, database.WithTenantTx(ctx, db.App, tenantA, func(tx pgx.Tx) error {
		return tx.QueryRow(ctx,
			`SELECT min_length FROM tenant_password_policy WHERE tenant_id = $1`, tenantA).Scan(&minLength)
	}))
	require.Equal(t, 16, minLength)

	// Column defaults match the spec: an inserted row with only min_length set.
	var upper, lower, digit, special, changeOnAdminSet bool
	require.NoError(t, database.WithTenantTx(ctx, db.App, tenantA, func(tx pgx.Tx) error {
		return tx.QueryRow(ctx, `
			SELECT require_upper, require_lower, require_digit, require_special,
			       require_change_on_admin_set
			  FROM tenant_password_policy WHERE tenant_id = $1`, tenantA).
			Scan(&upper, &lower, &digit, &special, &changeOnAdminSet)
	}))
	require.True(t, upper && lower && digit && special, "complexity requirements default to true")
	require.False(t, changeOnAdminSet, "require_change_on_admin_set defaults to false")

	// Tenant B sees nothing, even when it asks for tenant A's row by id.
	var rows int
	require.NoError(t, database.WithTenantTx(ctx, db.App, tenantB, func(tx pgx.Tx) error {
		return tx.QueryRow(ctx, `SELECT count(*) FROM tenant_password_policy`).Scan(&rows)
	}))
	require.Zero(t, rows, "tenant B must not see any policy row")
	require.NoError(t, database.WithTenantTx(ctx, db.App, tenantB, func(tx pgx.Tx) error {
		return tx.QueryRow(ctx,
			`SELECT count(*) FROM tenant_password_policy WHERE tenant_id = $1`, tenantA).Scan(&rows)
	}))
	require.Zero(t, rows, "tenant B must not read tenant A's row by id")

	// Tenant B cannot insert a row for tenant A.
	err := database.WithTenantTx(ctx, db.App, tenantB, func(tx pgx.Tx) error {
		_, err := tx.Exec(ctx,
			`INSERT INTO tenant_password_policy (tenant_id, min_length) VALUES ($1, 8)`, tenantA)
		return err
	})
	require.Error(t, err, "an insert for tenant A under tenant B's context must fail")
	require.Contains(t, err.Error(), "row-level security")

	// Tenant B cannot update tenant A's row either: the USING clause hides
	// it, so the statement matches zero rows and tenant A's value survives.
	var updated int64
	require.NoError(t, database.WithTenantTx(ctx, db.App, tenantB, func(tx pgx.Tx) error {
		tag, err := tx.Exec(ctx,
			`UPDATE tenant_password_policy SET min_length = 8 WHERE tenant_id = $1`, tenantA)
		updated = tag.RowsAffected()
		return err
	}))
	require.Zero(t, updated, "tenant B must not update tenant A's row")
	require.NoError(t, db.Super.QueryRow(ctx,
		`SELECT min_length FROM tenant_password_policy WHERE tenant_id = $1`, tenantA).Scan(&minLength))
	require.Equal(t, 16, minLength, "tenant A's policy must be untouched")
}

// users.password_must_change defaults to false and SeedUser writes it.
func TestProdPosture_PasswordMustChangeColumn(t *testing.T) {
	testutil.AssertProdPosture(t)
	ctx, db := testenv.ProdPosture(t)

	tenant := testenv.SeedTenant(ctx, t, db.Super, testenv.UniqueSlug("pwmc"))
	plain := testenv.SeedUser(ctx, t, db.Super, tenant, testenv.UserSpec{Email: "plain@example.com"})
	forced := testenv.SeedUser(ctx, t, db.Super, tenant, testenv.UserSpec{
		Email: "forced@example.com", MustChangePassword: true,
	})

	for id, want := range map[uuid.UUID]bool{plain: false, forced: true} {
		var got bool
		require.NoError(t, db.Super.QueryRow(ctx,
			`SELECT password_must_change FROM users WHERE tenant_id = $1 AND id = $2`,
			tenant, id).Scan(&got))
		require.Equal(t, want, got)
	}
}
