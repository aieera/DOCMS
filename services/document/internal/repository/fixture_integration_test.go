//go:build integration

// Shared fixture for this package's integration tests. Each test gets its own
// disposable Postgres with every document migration applied, and seeds what
// it needs. There is no env var and no fallback address: the box these tests
// run on is also a live server, and a fixed host would be its database
// (guarded repo-wide by pkg/testutil TestNoTestDialsTheLiveDatabase).

package repository

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/require"

	"github.com/aieera/sedoc/pkg/database"
	"github.com/aieera/sedoc/pkg/testutil"
)

// newMigratedPool starts a throwaway Postgres, runs the document migrations
// and returns a superuser pool onto it. The container goes when the test ends.
func newMigratedPool(t *testing.T) (context.Context, *pgxpool.Pool) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	t.Cleanup(cancel)
	dsn, stop, err := testutil.NewPostgresContainer(ctx)
	require.NoError(t, err)
	t.Cleanup(stop)
	require.NoError(t, database.RunMigrations(dsn, "../../migrations"))
	cfg := database.DefaultPoolConfig()
	cfg.SkipRLSPostureCheck = true
	pool, err := database.NewPool(ctx, dsn, cfg)
	require.NoError(t, err)
	t.Cleanup(pool.Close)
	return ctx, pool
}

// repoFixture is one tenant with two users and a workspace holding a root
// folder: the smallest tree a document can live in.
type repoFixture struct {
	ctx       context.Context
	pool      *pgxpool.Pool
	tenant    uuid.UUID
	alice     uuid.UUID // admin
	bob       uuid.UUID // member
	workspace uuid.UUID
	folder    uuid.UUID
}

func newRepoFixture(t *testing.T) *repoFixture {
	t.Helper()
	ctx, pool := newMigratedPool(t)
	f := &repoFixture{
		ctx: ctx, pool: pool,
		tenant: uuid.Must(uuid.NewV7()), alice: uuid.Must(uuid.NewV7()), bob: uuid.Must(uuid.NewV7()),
		workspace: uuid.Must(uuid.NewV7()), folder: uuid.Must(uuid.NewV7()),
	}
	f.exec(t, `INSERT INTO organizations (id, name, slug) VALUES ($1, 'Fixture', $2)`,
		f.tenant, "t-"+f.tenant.String()[:8])
	for _, u := range []struct {
		id   uuid.UUID
		role string
	}{{f.alice, "admin"}, {f.bob, "member"}} {
		f.exec(t, `INSERT INTO users (tenant_id, id, email, display_name, role) VALUES ($1, $2, $3, 'U', $4)`,
			f.tenant, u.id, "u-"+u.id.String()+"@test.local", u.role)
	}
	f.exec(t, `INSERT INTO workspaces (tenant_id, id, name, created_by) VALUES ($1, $2, 'fixture', $3)`,
		f.tenant, f.workspace, f.alice)
	f.exec(t, `INSERT INTO folders (tenant_id, id, workspace_id, name, path, depth) VALUES ($1, $2, $3, 'root', 'root', 0)`,
		f.tenant, f.folder, f.workspace)
	return f
}

// document seeds a draft document with one version and its content blob.
func (f *repoFixture) document(t *testing.T, title string) (docID, versionID uuid.UUID) {
	t.Helper()
	docID, versionID, blobID := uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7())
	hash := "deadbeef" + blobID.String()
	f.exec(t, `
		INSERT INTO content_blobs (tenant_id, id, sha256_hash, mime_type, size_bytes, storage_bucket, storage_key, created_at)
		VALUES ($1, $2, $3, 'application/pdf', 1024, 'dms-us-east-1-hot', $4, now())`,
		f.tenant, blobID, hash, f.tenant.String()+"/test/"+blobID.String())
	f.exec(t, `
		INSERT INTO documents (tenant_id, id, workspace_id, folder_id, title, lifecycle_state, region_pin, created_by, created_at, updated_at)
		VALUES ($1, $2, $3, $4, $5, 'draft', 'us-east-1', $6, now(), now())`,
		f.tenant, docID, f.workspace, f.folder, title, f.alice)
	f.exec(t, `
		INSERT INTO document_versions (tenant_id, id, document_id, version_number, content_blob_id, size_bytes, sha256_hash, mime_type, created_by, created_at)
		VALUES ($1, $2, $3, 1, $4, 1024, $5, 'application/pdf', $6, now())`,
		f.tenant, versionID, docID, blobID, hash, f.alice)
	return docID, versionID
}

func (f *repoFixture) exec(t *testing.T, sql string, args ...any) {
	t.Helper()
	_, err := f.pool.Exec(f.ctx, sql, args...)
	require.NoError(t, err, sql)
}
