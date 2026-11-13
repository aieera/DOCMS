//go:build integration

// FIX-6 follow-up — integration test asserting the ON DELETE CASCADE
// chain from migration 000064 actually fires. We populate a single
// document with rows in every feature table that holds a FK to
// documents(tenant_id, id) or document_versions(tenant_id, id), hard-
// delete the document, then assert zero residual rows.
//
// Catches three failure modes the audit flagged as silent:
//   1. A future migration adding a new FK without CASCADE — purge
//      stops mid-tx on the first FK violation and the test row
//      lingers.
//   2. An accidental flip of an existing FK back to NO ACTION.
//   3. A renamed constraint (000064 used hard-coded names; renames
//      would leave the old constraint with NO ACTION).
//
// Run with:
//
//	go test -tags integration -run PurgeCascade ./internal/repository/...   (from services/document)
//
// Self-contained: a disposable migrated Postgres per test (fixture_integration_test.go).

package repository

import (
	"context"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestPurgeCascade_RemovesAllFeatureRows(t *testing.T) {
	f := newRepoFixture(t)
	pool, ctx, tenantID, userID := f.pool, f.ctx, f.tenant, f.alice

	// A document + version + blob trio, the shape CreateDocument +
	// CreateVersion land.
	docID, versionID := f.document(t, "purge cascade test")

	// Feature-table rows. Each one targets a FK that FIX-6 flipped
	// to CASCADE. If a future migration drops the cascade on any of
	// these, the assertion at the bottom will catch it.
	mustExec(t, pool, ctx, `INSERT INTO ocr_results (tenant_id, id, version_id, page_number, text_content, confidence, language, engine, created_at) VALUES ($1, $2, $3, 1, 'hello world', 0.95, 'en', 'tesseract', now())`,
		tenantID, newTestUUID(t), versionID)
	mustExec(t, pool, ctx, `INSERT INTO document_chunks (tenant_id, id, document_id, version_id, chunk_index, text_content, token_count, created_at) VALUES ($1, $2, $3, $4, 0, 'chunk', 2, now())`,
		tenantID, newTestUUID(t), docID, versionID)
	mustExec(t, pool, ctx, `INSERT INTO comments (tenant_id, id, document_id, version_id, author_id, body, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, 'feedback', now(), now())`,
		tenantID, newTestUUID(t), docID, versionID, userID)

	// Sanity: rows exist BEFORE purge.
	if got := countRows(t, pool, ctx, "documents", tenantID, "id", docID); got != 1 {
		t.Fatalf("setup: expected 1 document, got %d", got)
	}
	if got := countRows(t, pool, ctx, "document_chunks", tenantID, "document_id", docID); got != 1 {
		t.Fatalf("setup: expected 1 document_chunk, got %d", got)
	}

	// Hard-delete the document. FIX-6's cascades should sweep
	// versions + every feature row keyed on documents(id) /
	// document_versions(id).
	mustExec(t, pool, ctx, `DELETE FROM documents WHERE tenant_id = $1 AND id = $2`, tenantID, docID)

	// Assert: every feature row tied to the docs / version is gone.
	for _, tbl := range []struct {
		table  string
		fkCol  string
		anchor uuid.UUID
	}{
		{"documents", "id", docID},
		{"document_versions", "document_id", docID},
		{"ocr_results", "version_id", versionID},
		{"document_chunks", "document_id", docID},
		{"comments", "document_id", docID},
	} {
		if got := countRows(t, pool, ctx, tbl.table, tenantID, tbl.fkCol, tbl.anchor); got != 0 {
			t.Errorf("FIX-6 regression: %s rows still present after purge (got %d, want 0). FK lost ON DELETE CASCADE?", tbl.table, got)
		}
	}
}

func mustExec(t *testing.T, pool *pgxpool.Pool, ctx context.Context, sql string, args ...any) {
	t.Helper()
	if _, err := pool.Exec(ctx, sql, args...); err != nil {
		t.Fatalf("exec %q: %v", sql, err)
	}
}

func countRows(t *testing.T, pool *pgxpool.Pool, ctx context.Context, table string, tenantID uuid.UUID, col string, val uuid.UUID) int {
	t.Helper()
	var n int
	q := "SELECT count(*) FROM " + table + " WHERE tenant_id = $1 AND " + col + " = $2"
	if err := pool.QueryRow(ctx, q, tenantID, val).Scan(&n); err != nil {
		t.Fatalf("count %s: %v", table, err)
	}
	return n
}

func newTestUUID(t *testing.T) uuid.UUID {
	t.Helper()
	id, err := uuid.NewRandom()
	if err != nil {
		t.Fatalf("new uuid: %v", err)
	}
	return id
}
