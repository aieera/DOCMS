package repository

import (
	"context"
	"errors"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	vdmserr "github.com/aieera/sedoc/pkg/errors"
	"github.com/aieera/sedoc/services/search/internal/model"
)

// DocumentState reads the row behind an index doc, for the indexer's handlers
// that take an event as a signal instead of trusting the value it carries. nil
// when the document has no live row: deleted, purged, or never this tenant's.
//
// documents is FORCE ROW LEVEL SECURITY, so the read runs inside
// database.WithTenantTx for the event's tenant; the explicit tenant_id predicate
// stays as defense in depth.
func (r *Repository) DocumentState(ctx context.Context, tenantID, documentID string) (*model.DocumentState, error) {
	id, err := uuid.Parse(documentID)
	if err != nil {
		return nil, vdmserr.Validation("document_id", "not a uuid")
	}
	var doc model.DocumentState
	err = r.withTenant(ctx, tenantID, func(tx pgx.Tx) error {
		return tx.QueryRow(ctx, `
			SELECT lifecycle_state, COALESCE(folder_id::text, ''), workspace_id::text
			FROM documents
			WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL
		`, tenantID, id).Scan(&doc.LifecycleState, &doc.FolderID, &doc.WorkspaceID)
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &doc, nil
}
