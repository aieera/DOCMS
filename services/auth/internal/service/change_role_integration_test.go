//go:build integration

// Client-only gate (addendum W list): the web UI stops admins from making
// anyone an owner and from touching owners, but ChangeUserRole only
// guarded the last owner and self-changes — any admin could promote an
// accomplice (or a second account) to owner, or demote an owner.
package service

import (
	"context"
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"

	vdmserr "github.com/aieera/sedoc/pkg/errors"
	"github.com/aieera/sedoc/services/auth/internal/testenv"
)

func TestChangeRole_LastOwnerProtected(t *testing.T) {
	env := integrationEnv(t)
	ctx := testCtx(t)
	svc := newIntegrationService(t, env)
	tenant := testenv.SeedTenant(ctx, t, env.Pool, testenv.UniqueSlug("roles"))
	seed := func(role string) uuid.UUID {
		return testenv.SeedUser(ctx, t, env.Pool, tenant, testenv.UserSpec{Email: role + "-" + uuid.NewString()[:8] + "@example.com", Role: role})
	}
	owner := seed("owner")
	admin := seed("admin")
	member := seed("member")

	t.Run("admin cannot grant owner", func(t *testing.T) {
		err := svc.ChangeUserRole(ctx, tenant, admin, "admin", member, "owner")
		require.Equal(t, vdmserr.KindForbidden, vdmserr.KindOf(err), "got %v", err)
	})
	t.Run("admin cannot change an owner", func(t *testing.T) {
		err := svc.ChangeUserRole(ctx, tenant, admin, "admin", owner, "member")
		require.Equal(t, vdmserr.KindForbidden, vdmserr.KindOf(err), "got %v", err)
	})
	t.Run("admin manages the roles below admin", func(t *testing.T) {
		require.NoError(t, svc.ChangeUserRole(ctx, tenant, admin, "admin", member, "viewer"))
		require.NoError(t, svc.ChangeUserRole(ctx, tenant, admin, "admin", member, "member"))
	})
	t.Run("owners hand over; the last owner stays", func(t *testing.T) {
		other := seed("admin")
		require.NoError(t, svc.ChangeUserRole(ctx, tenant, owner, "owner", other, "owner"), "owner may grant owner")
		require.NoError(t, svc.ChangeUserRole(ctx, tenant, other, "owner", owner, "member"), "with two owners one may be demoted")
		// The demoted ex-owner can no longer touch the remaining (last) owner,
		// and nobody can change their own role.
		err := svc.ChangeUserRole(ctx, tenant, owner, "member", other, "member")
		require.Equal(t, vdmserr.KindForbidden, vdmserr.KindOf(err), "got %v", err)
		require.Error(t, svc.ChangeUserRole(ctx, tenant, other, "owner", other, "member"), "no self-demotion of the last owner")
	})
}

// ---- only an owner changes an admin (spec §3) -------------------------------

// The reset-link rule (only an owner resets an admin) is only as strong as
// the role rule beside it: if an admin could demote another admin, the
// demoted account would be a member, and a member's password an admin may
// reset. So only an owner may change an admin's role.

const onlyOwnerChangesAdmin = "only an owner can change an admin's role"

func roleOf(ctx context.Context, t *testing.T, env *testenv.Env, tenant, user uuid.UUID) string {
	t.Helper()
	var role string
	require.NoError(t, env.Pool.QueryRow(ctx,
		`SELECT role FROM users WHERE tenant_id = $1 AND id = $2`, tenant, user).Scan(&role))
	return role
}

func roleChangedEvents(ctx context.Context, t *testing.T, env *testenv.Env, tenant, user uuid.UUID) int {
	t.Helper()
	var n int
	require.NoError(t, env.Pool.QueryRow(ctx, `
		SELECT count(*) FROM outbox
		 WHERE tenant_id = $1 AND event_type = 'dms.user.role_changed.v1' AND aggregate_id = $2`,
		tenant, user).Scan(&n))
	return n
}

func TestChangeRole_AdminCannotChangeAnotherAdmin(t *testing.T) {
	env := integrationEnv(t)
	ctx := testCtx(t)
	svc := newIntegrationService(t, env)
	tenant := testenv.SeedTenant(ctx, t, env.Pool, testenv.UniqueSlug("roles-adm"))
	seed := func(role string) uuid.UUID {
		return testenv.SeedUser(ctx, t, env.Pool, tenant, testenv.UserSpec{Email: role + "-" + uuid.NewString()[:8] + "@example.com", Role: role})
	}
	actor, target := seed("admin"), seed("admin")

	for _, role := range []string{"member", "viewer", "compliance_officer", "admin", "owner"} {
		t.Run("to "+role, func(t *testing.T) {
			err := svc.ChangeUserRole(ctx, tenant, actor, "admin", target, role)
			var e *vdmserr.Error
			require.ErrorAs(t, err, &e)
			require.Equal(t, vdmserr.KindForbidden, e.Kind, "got %v", err)
			if role != "owner" { // granting owner has its own, earlier refusal
				require.Equal(t, onlyOwnerChangesAdmin, e.Message)
			}
			require.Equal(t, "admin", roleOf(ctx, t, env, tenant, target), "the role is unchanged")
			require.Zero(t, roleChangedEvents(ctx, t, env, tenant, target), "nothing is announced")
		})
	}
}

func TestChangeRole_OwnerChangesAnAdmin(t *testing.T) {
	env := integrationEnv(t)
	ctx := testCtx(t)
	svc := newIntegrationService(t, env)
	tenant := testenv.SeedTenant(ctx, t, env.Pool, testenv.UniqueSlug("roles-own"))
	seed := func(role string) uuid.UUID {
		return testenv.SeedUser(ctx, t, env.Pool, tenant, testenv.UserSpec{Email: role + "-" + uuid.NewString()[:8] + "@example.com", Role: role})
	}
	owner, target := seed("owner"), seed("admin")

	require.NoError(t, svc.ChangeUserRole(ctx, tenant, owner, "owner", target, "member"))
	require.Equal(t, "member", roleOf(ctx, t, env, tenant, target))
	require.NoError(t, svc.ChangeUserRole(ctx, tenant, owner, "owner", target, "admin"))
	require.Equal(t, "admin", roleOf(ctx, t, env, tenant, target))
	require.Equal(t, 2, roleChangedEvents(ctx, t, env, tenant, target))
}

func TestChangeRole_AdminChangesAMember(t *testing.T) {
	env := integrationEnv(t)
	ctx := testCtx(t)
	svc := newIntegrationService(t, env)
	tenant := testenv.SeedTenant(ctx, t, env.Pool, testenv.UniqueSlug("roles-mem"))
	seed := func(role string) uuid.UUID {
		return testenv.SeedUser(ctx, t, env.Pool, tenant, testenv.UserSpec{Email: role + "-" + uuid.NewString()[:8] + "@example.com", Role: role})
	}
	admin, target := seed("admin"), seed("member")

	require.NoError(t, svc.ChangeUserRole(ctx, tenant, admin, "admin", target, "viewer"))
	require.Equal(t, "viewer", roleOf(ctx, t, env, tenant, target))
	require.NoError(t, svc.ChangeUserRole(ctx, tenant, admin, "admin", target, "compliance_officer"))
	require.Equal(t, "compliance_officer", roleOf(ctx, t, env, tenant, target))
	require.NoError(t, svc.ChangeUserRole(ctx, tenant, admin, "admin", target, "member"))
	require.Equal(t, "member", roleOf(ctx, t, env, tenant, target))
	require.Equal(t, 3, roleChangedEvents(ctx, t, env, tenant, target))
}

// The takeover chain the final review found: an admin demotes another admin
// to member, issues the "member" a reset link (allowed for a member), uses it
// to set a password they know, and promotes the account back. It now stops
// at its first step, and no later step can stand in for it.
func TestChangeRole_AdminTakeoverChainFailsAtTheDemotion(t *testing.T) {
	f := newResetLinkFixture(t)
	attacker, victim := f.seed("admin"), f.seed("admin")
	before := f.passwordHash(victim)

	// Step 1, the demotion: refused, and the victim stays an admin.
	err := f.svc.ChangeUserRole(f.ctx, f.tenant, attacker, "admin", victim, "member")
	requireResetLinkErr(t, err, vdmserr.KindForbidden, onlyOwnerChangesAdmin)
	require.Equal(t, "admin", roleOf(f.ctx, t, f.env, f.tenant, victim))

	// Step 2, the link: still refused, because the victim is still an admin.
	link, err := f.issue("admin", attacker, victim)
	require.Nil(t, link)
	requireResetLinkErr(t, err, vdmserr.KindForbidden, "only an owner can reset an owner or admin password")

	total, _ := f.tokens(f.tenant, victim)
	require.Zero(t, total, "no reset token exists for the victim")
	require.Empty(t, f.issuedEvents(victim))
	require.Equal(t, before, f.passwordHash(victim), "the victim's password is untouched")
	require.Zero(t, roleChangedEvents(f.ctx, t, f.env, f.tenant, victim))
}
