//go:build integration

// Regression for the compliance-finding review 500 (SQLSTATE 42804):
// UpdateFindingStatus set remediated_by via
//   CASE WHEN $4='open' THEN NULL ELSE $3 END
// pgx sends google/uuid.UUID through its driver.Valuer as TEXT, so the
// CASE resolved to text and text→uuid is not an implicit assignment cast
// for a uuid column — every Acknowledge / Mark-remediated / False-positive
// click 500ed. The fix casts the param ($3::uuid) inside the CASE.
//
// Self-contained: seeds its own tenant, reviewer, document and version in a
// disposable migrated Postgres (fixture_integration_test.go).
//
//	go test -tags integration -run UpdateFindingStatus ./internal/repository/...   (from services/document)

package repository

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestUpdateFindingStatus_RemediatedByCastsToUUID(t *testing.T) {
	f := newRepoFixture(t)
	pool := f.pool
	ctx, cancel := context.WithTimeout(f.ctx, 20*time.Second)
	defer cancel()

	tenantID, reviewer := f.tenant, f.alice
	findingID := uuid.Must(uuid.NewV7())
	// compliance_findings FKs onto documents/document_versions.
	docID, versionID := f.document(t, "compliance review fixture")

	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatalf("begin: %v", err)
	}
	defer tx.Rollback(ctx) //nolint:errcheck // isolation: nothing is committed

	if _, err := tx.Exec(ctx, `SELECT set_config('app.current_tenant', $1, true)`, tenantID.String()); err != nil {
		t.Fatalf("set tenant: %v", err)
	}
	// Minimal finding row (only the NOT-NULL-without-default columns).
	if _, err := tx.Exec(ctx, `
		INSERT INTO compliance_findings
		    (id, tenant_id, document_id, version_id, entity_type, entity_category,
		     occurrence_count, confidence, risk_level, remediation_status)
		VALUES ($1,$2,$3,$4,'TEST_SSN','pii',1,0.9,'medium','open')`,
		findingID, tenantID, docID, versionID); err != nil {
		t.Fatalf("seed finding: %v", err)
	}

	repo := &complianceRepo{}

	// Non-open status: remediated_by must be set to the reviewer's uuid.
	// This is the exact path that 500ed with 42804 before the ::uuid cast.
	got, err := repo.UpdateFindingStatus(ctx, tx, tenantID, findingID, reviewer, "acknowledged", "looks fine")
	if err != nil {
		t.Fatalf("acknowledge failed (the 42804 bug if this is a type error): %v", err)
	}
	if got.RemediationStatus != "acknowledged" {
		t.Fatalf("status = %q, want acknowledged", got.RemediationStatus)
	}
	if got.RemediatedBy == nil || *got.RemediatedBy != reviewer {
		t.Fatalf("remediated_by = %v, want %v", got.RemediatedBy, reviewer)
	}

	// open reset: remediated_by must clear back to NULL (the CASE's NULL branch).
	got, err = repo.UpdateFindingStatus(ctx, tx, tenantID, findingID, reviewer, "open", "")
	if err != nil {
		t.Fatalf("open reset failed: %v", err)
	}
	if got.RemediatedBy != nil {
		t.Fatalf("remediated_by = %v after open reset, want nil", got.RemediatedBy)
	}
}
