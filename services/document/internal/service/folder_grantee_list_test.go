//go:build integration
// +build integration

// A caller whose only way into a workspace is a folder grant. The workspace's
// parentless list used to read parentless folders only, so a grant on a folder
// anywhere below them left the workspace looking empty: the caller could open
// the folder from Shared with me and nothing led to it inside the workspace.
//
// Run with: go test -tags integration ./services/document/internal/service/...
//
// Reuses externalKeyFixture from external_key_upsert_test.go.
package service_test

import (
	"context"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/rs/zerolog"
	"github.com/stretchr/testify/require"

	"github.com/aieera/sedoc/pkg/auth"
	"github.com/aieera/sedoc/services/document/internal/model"
	"github.com/aieera/sedoc/services/document/internal/repository"
	"github.com/aieera/sedoc/services/document/internal/service"
)

type granteeFixture struct {
	t      *testing.T
	pool   *pgxpool.Pool
	tenant uuid.UUID
	ws     uuid.UUID
	root   uuid.UUID
}

func (f granteeFixture) folder(name, visibility string, parent uuid.UUID) uuid.UUID {
	f.t.Helper()
	id := uuid.Must(uuid.NewV7())
	_, err := f.pool.Exec(context.Background(), `
		INSERT INTO folders (tenant_id, id, workspace_id, parent_folder_id, name, path, depth, visibility)
		VALUES ($1, $2, $3, $4, $5, $6::ltree, 1, $7)`,
		f.tenant, id, f.ws, parent, name, "root.f"+strings.ReplaceAll(id.String(), "-", ""), visibility)
	require.NoError(f.t, err)
	return id
}

func (f granteeFixture) grant(folder uuid.UUID, granteeType string, grantee uuid.UUID) {
	f.t.Helper()
	_, err := f.pool.Exec(context.Background(), `
		INSERT INTO folder_grants (tenant_id, id, folder_id, grantee_type, grantee_id)
		VALUES ($1, $2, $3, $4, $5)`, f.tenant, uuid.Must(uuid.NewV7()), folder, granteeType, grantee)
	require.NoError(f.t, err)
}

func granteeContext(tenant, user uuid.UUID, groups ...uuid.UUID) context.Context {
	ctx := auth.SetTenantID(context.Background(), tenant)
	return auth.WithUser(ctx, auth.UserInfo{ID: user, TenantID: tenant, Role: "member", Groups: groups})
}

func folderNames(folders []model.Folder) []string {
	out := make([]string, 0, len(folders))
	for i := range folders {
		out = append(out, folders[i].Name)
	}
	return out
}

func TestListFolders_GranteeOnly_FindsWhatIsGrantedAtAnyDepth(t *testing.T) {
	callCtx, _, pool, tenant, wsID, rootID := externalKeyFixture(t)
	f := granteeFixture{t: t, pool: pool, tenant: tenant, ws: wsID, root: rootID}
	// Workspace view is denied: this caller is no member.
	svc := service.New(pool, repository.New(pool), stubPolicy{allow: false}, zerolog.Nop())

	grantee, group := callerUser(t, callCtx), uuid.Must(uuid.NewV7()) // a real user: folders.owner_id references one
	privateGrant := f.folder("a-private-granted", "private", rootID)
	sharedGrant := f.folder("b-shared-granted", "shared", rootID)
	viaGroup := f.folder("c-via-group", "private", rootID)
	nested := f.folder("d-nested", "private", privateGrant)
	owned := f.folder("e-owned", "private", rootID)
	_, err := pool.Exec(context.Background(), `UPDATE folders SET owner_id = $3 WHERE tenant_id = $1 AND id = $2`, tenant, owned, grantee)
	require.NoError(t, err)
	f.folder("x-shared-no-grant", "shared", rootID)
	f.folder("y-private-no-grant", "private", rootID)
	f.grant(privateGrant, "user", grantee)
	f.grant(sharedGrant, "user", grantee)
	f.grant(viaGroup, "group", group)
	f.grant(nested, "user", grantee)

	got, token, err := svc.ListFolders(granteeContext(tenant, grantee, group), wsID, nil, "", 0)
	require.NoError(t, err)
	require.Empty(t, token)
	require.Equal(t, []string{"a-private-granted", "b-shared-granted", "c-via-group", "d-nested", "e-owned"}, folderNames(got),
		"everything granted, whatever its depth or visibility, and nothing else: the root folder is not theirs")
}

func TestListFolders_GranteeOnly_OwnsNoOtherWorkspaceOrDeletedFolder(t *testing.T) {
	_, _, pool, tenant, wsID, rootID := externalKeyFixture(t)
	ctx := context.Background()
	f := granteeFixture{t: t, pool: pool, tenant: tenant, ws: wsID, root: rootID}
	svc := service.New(pool, repository.New(pool), stubPolicy{allow: false}, zerolog.Nop())
	grantee := uuid.Must(uuid.NewV7())

	live := f.folder("live", "private", rootID)
	gone := f.folder("gone", "private", rootID)
	f.grant(live, "user", grantee)
	f.grant(gone, "user", grantee)
	_, err := pool.Exec(ctx, `UPDATE folders SET deleted_at = now() WHERE tenant_id = $1 AND id = $2`, tenant, gone)
	require.NoError(t, err)

	otherWS, otherRoot := uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7())
	seedWorkspaceFolder(ctx, t, pool, tenant, otherWS, otherRoot)
	other := granteeFixture{t: t, pool: pool, tenant: tenant, ws: otherWS, root: otherRoot}
	f.grant(other.folder("elsewhere", "private", otherRoot), "user", grantee)

	got, _, err := svc.ListFolders(granteeContext(tenant, grantee), wsID, nil, "", 0)
	require.NoError(t, err)
	require.Equal(t, []string{"live"}, folderNames(got))
}

func TestListFolders_GranteeOnly_PagesByKeyset(t *testing.T) {
	_, _, pool, tenant, wsID, rootID := externalKeyFixture(t)
	f := granteeFixture{t: t, pool: pool, tenant: tenant, ws: wsID, root: rootID}
	svc := service.New(pool, repository.New(pool), stubPolicy{allow: false}, zerolog.Nop())
	grantee := uuid.Must(uuid.NewV7())
	for _, name := range []string{"one", "three", "two"} {
		f.grant(f.folder(name, "private", rootID), "user", grantee)
	}
	callCtx := granteeContext(tenant, grantee)

	first, token, err := svc.ListFolders(callCtx, wsID, nil, "", 2)
	require.NoError(t, err)
	require.Equal(t, []string{"one", "three"}, folderNames(first))
	require.NotEmpty(t, token)

	second, _, err := svc.ListFolders(callCtx, wsID, nil, token, 2)
	require.NoError(t, err)
	require.Equal(t, []string{"two"}, folderNames(second))
}

func TestListFolders_Member_KeepsTheParentlessList(t *testing.T) {
	_, _, pool, tenant, wsID, rootID := externalKeyFixture(t)
	f := granteeFixture{t: t, pool: pool, tenant: tenant, ws: wsID, root: rootID}
	svc := service.New(pool, repository.New(pool), stubPolicy{allow: true}, zerolog.Nop())
	member := uuid.Must(uuid.NewV7())
	f.grant(f.folder("granted-too", "private", rootID), "user", member)

	got, _, err := svc.ListFolders(granteeContext(tenant, member), wsID, nil, "", 0)
	require.NoError(t, err)
	require.Equal(t, []string{"root"}, folderNames(got), "a member walks down from the root folder")
}
