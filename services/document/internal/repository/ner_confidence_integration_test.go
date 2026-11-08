//go:build integration

// QA2 — document_entities.confidence is NULL where the producer has no score,
// and migration 000119 clears the constant 0.9 the spaCy wrapper used to
// write. A disposable fully migrated container, not the dev database: this
// test runs DDL.
//
//	go test -tags integration -run 'Confidence' ./services/document/internal/repository/...

package repository

import (
	"context"
	"os"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/require"

	"github.com/aieera/sedoc/pkg/database"
	"github.com/aieera/sedoc/pkg/testutil"
)

type confidenceFixture struct {
	ctx      context.Context
	pool     *pgxpool.Pool
	tenant   uuid.UUID
	document uuid.UUID
	version  uuid.UUID
}

func newConfidenceFixture(t *testing.T) *confidenceFixture {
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

	f := &confidenceFixture{ctx: ctx, pool: pool, tenant: uuid.New(), document: uuid.New(), version: uuid.New()}
	_, err = pool.Exec(ctx, `INSERT INTO organizations (id, name, slug) VALUES ($1, 'T', $2)`,
		f.tenant, "t-"+f.tenant.String()[:8])
	require.NoError(t, err)
	return f
}

func (f *confidenceFixture) entity(t *testing.T, source string, confidence *float32) uuid.UUID {
	t.Helper()
	id := uuid.New()
	_, err := f.pool.Exec(f.ctx, `
		INSERT INTO document_entities
		    (tenant_id, id, version_id, document_id, entity_type, entity_value,
		     start_offset, end_offset, confidence, is_pii, source)
		VALUES ($1, $2, $3, $4, 'party_name', 'Acme', 0, 4, $5, false, $6)`,
		f.tenant, id, f.version, f.document, confidence, source)
	require.NoError(t, err)
	return id
}

func (f *confidenceFixture) confidence(t *testing.T, id uuid.UUID) *float32 {
	t.Helper()
	var c *float32
	require.NoError(t, f.pool.QueryRow(f.ctx,
		`SELECT confidence FROM document_entities WHERE tenant_id = $1 AND id = $2`,
		f.tenant, id).Scan(&c))
	return c
}

func (f *confidenceFixture) run(t *testing.T, file string) {
	t.Helper()
	sql, err := os.ReadFile("../../migrations/" + file)
	require.NoError(t, err)
	_, err = f.pool.Exec(f.ctx, string(sql))
	require.NoError(t, err)
}

func TestNERRepo_ReadsAnEntityWithNoConfidence(t *testing.T) {
	f := newConfidenceFixture(t)
	scored := float32(0.95)
	f.entity(t, "spacy", nil)
	f.entity(t, "regex", &scored)

	var rows []Entity
	require.NoError(t, pgx.BeginFunc(f.ctx, f.pool, func(tx pgx.Tx) error {
		if _, err := tx.Exec(f.ctx, `SELECT set_config('app.current_tenant', $1, true)`, f.tenant.String()); err != nil {
			return err
		}
		var err error
		rows, _, err = NewNERRepo().ListByDocument(f.ctx, tx, f.tenant, f.document,
			ListEntitiesOpts{VersionID: &f.version, Limit: 10})
		return err
	}))

	require.Len(t, rows, 2)
	bySource := map[string]Entity{rows[0].Source: rows[0], rows[1].Source: rows[1]}
	require.Nil(t, bySource["spacy"].Confidence)
	require.NotNil(t, bySource["regex"].Confidence)
	require.InDelta(t, 0.95, *bySource["regex"].Confidence, 0.0001)
}

// golang-migrate sends a file as one implicit transaction, so anything after
// an ALTER runs with the table under ACCESS EXCLUSIVE, closed to readers.
func TestMigration000115_LeavesTheBackfillToItsOwnFile(t *testing.T) {
	sql, err := os.ReadFile("../../migrations/000115_entity_confidence_nullable.up.sql")
	require.NoError(t, err)
	statements := string(sql)
	require.Contains(t, statements, "ALTER TABLE document_entities")
	require.NotContains(t, statements, "\nUPDATE ")
	require.NotContains(t, statements, " UPDATE document_entities")
}

// Under FORCE RLS only a superuser or BYPASSRLS role sees every tenant's rows.
// Aurora's master user (deploy/regions/uae-central.yaml) is neither, so a
// backfill relying on that would update nothing and report success.
func TestMigration000119_ReachesEveryTenantWithoutBypassingRLS(t *testing.T) {
	f := newConfidenceFixture(t)
	fake := float32(0.9)
	row := f.entity(t, "spacy", &fake)
	sql, err := os.ReadFile("../../migrations/000119_entity_confidence_backfill.up.sql")
	require.NoError(t, err)
	_, err = f.pool.Exec(f.ctx, `
		CREATE ROLE migrator_no_bypass NOSUPERUSER NOBYPASSRLS;
		GRANT SELECT, UPDATE ON document_entities TO migrator_no_bypass;
		GRANT SELECT ON organizations TO migrator_no_bypass;`)
	require.NoError(t, err)

	conn, err := f.pool.Acquire(f.ctx)
	require.NoError(t, err)
	defer conn.Release()
	_, err = conn.Exec(f.ctx, `SET ROLE migrator_no_bypass`)
	require.NoError(t, err)
	_, err = conn.Exec(f.ctx, string(sql))
	_, resetErr := conn.Exec(f.ctx, `RESET ROLE`)
	require.NoError(t, resetErr)
	require.NoError(t, err)

	require.Nil(t, f.confidence(t, row), "the constant is gone under RLS too")
}

func TestMigration000119_ClearsTheConstantSpacyConfidence(t *testing.T) {
	f := newConfidenceFixture(t)
	fake, regex, llm := float32(0.9), float32(0.9), float32(0.7)
	spacyRow := f.entity(t, "spacy", &fake)
	regexRow := f.entity(t, "regex", &regex)
	llmRow := f.entity(t, "llm", &llm)

	f.run(t, "000119_entity_confidence_backfill.up.sql")
	f.run(t, "000119_entity_confidence_backfill.up.sql") // idempotent

	require.Nil(t, f.confidence(t, spacyRow), "the constant is gone")
	require.NotNil(t, f.confidence(t, regexRow), "regex scores are the producer's own")
	require.InDelta(t, 0.7, *f.confidence(t, llmRow), 0.0001)

	f.run(t, "000115_entity_confidence_nullable.down.sql")
	require.InDelta(t, 0.9, *f.confidence(t, spacyRow), 0.0001, "down restores the constant")

	var nullable string
	require.NoError(t, f.pool.QueryRow(f.ctx, `
		SELECT is_nullable FROM information_schema.columns
		 WHERE table_name = 'document_entities' AND column_name = 'confidence'`).Scan(&nullable))
	require.Equal(t, "NO", nullable, "down restores the constraint")
}
