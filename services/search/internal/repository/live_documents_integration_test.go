//go:build integration

// The reconcile pass removes from the index every id these reads do not call
// live, so they run here as production runs them: dms_app, NOBYPASSRLS,
// against the document service's own schema.
//
//	go test -tags integration -run LiveDocument ./internal/repository/   (from services/search)
package repository_test

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"

	"github.com/aieera/sedoc/pkg/testutil"
	"github.com/aieera/sedoc/services/search/internal/repository"
)

func TestLiveDocumentIDs_UnderNOBYPASSRLS(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	t.Cleanup(cancel)
	db := testutil.NewProdPostureDB(ctx, t, "../../../document/migrations")
	repo := repository.New(db.App)

	type tenant struct{ id, user, ws, folder uuid.UUID }
	mk := func() tenant {
		tn := tenant{uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7())}
		for _, q := range []struct {
			sql  string
			args []any
		}{
			{`INSERT INTO organizations (id, name, slug) VALUES ($1, 'T', $2)`, []any{tn.id, "t-" + tn.id.String()}},
			{`INSERT INTO users (tenant_id, id, email, display_name, role) VALUES ($1, $2, $3, 'U', 'admin')`,
				[]any{tn.id, tn.user, "u-" + tn.user.String() + "@test.local"}},
			{`INSERT INTO workspaces (tenant_id, id, name) VALUES ($1, $2, 'ws')`, []any{tn.id, tn.ws}},
			{`INSERT INTO folders (tenant_id, id, workspace_id, name, path, depth) VALUES ($1, $2, $3, 'root', 'root', 0)`,
				[]any{tn.id, tn.folder, tn.ws}},
		} {
			_, err := db.Super.Exec(ctx, q.sql, q.args...)
			require.NoError(t, err)
		}
		return tn
	}
	doc := func(tn tenant, deleted bool) uuid.UUID {
		id := uuid.Must(uuid.NewV7())
		_, err := db.Super.Exec(ctx, `
			INSERT INTO documents (tenant_id, id, workspace_id, folder_id, title, lifecycle_state, created_by, deleted_at)
			VALUES ($1, $2, $3, $4, 'd', 'draft', $5, CASE WHEN $6 THEN now() END)`,
			tn.id, id, tn.ws, tn.folder, tn.user, deleted)
		require.NoError(t, err)
		return id
	}

	a, b, empty := mk(), mk(), mk()
	live, deleted, gone := doc(a, false), doc(a, true), uuid.Must(uuid.NewV7())
	othersLive := doc(b, false)

	got, err := repo.LiveDocumentIDs(ctx, a.id.String(),
		[]string{live.String(), deleted.String(), gone.String(), othersLive.String(), "not-a-uuid"})
	require.NoError(t, err)
	require.Equal(t, map[string]bool{live.String(): true}, got,
		"live only: not the deleted row, not the purged id, not another tenant's document")

	visible, err := repo.HasDocumentRows(ctx, a.id.String())
	require.NoError(t, err)
	require.True(t, visible)
	visible, err = repo.HasDocumentRows(ctx, empty.id.String())
	require.NoError(t, err)
	require.False(t, visible)

	state, err := repo.DocumentState(ctx, a.id.String(), deleted.String())
	require.NoError(t, err)
	require.Nil(t, state, "the created/reindexed gate reads a deleted row as no live row")
}
