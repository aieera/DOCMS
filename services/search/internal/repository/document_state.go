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

// LiveDocumentIDs returns which of ids have a live row in the tenant: the
// reconcile pass removes the rest from the index. An id that is not a UUID
// names no document and is never live.
func (r *Repository) LiveDocumentIDs(ctx context.Context, tenantID string, ids []string) (map[string]bool, error) {
	uids := make([]uuid.UUID, 0, len(ids))
	for _, id := range ids {
		if u, err := uuid.Parse(id); err == nil {
			uids = append(uids, u)
		}
	}
	live := make(map[string]bool, len(uids))
	if len(uids) == 0 {
		return live, nil
	}
	err := r.withTenant(ctx, tenantID, func(tx pgx.Tx) error {
		rows, err := tx.Query(ctx, `
			SELECT id FROM documents
			WHERE tenant_id = $1 AND id = ANY($2) AND deleted_at IS NULL
		`, tenantID, uids)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var id uuid.UUID
			if err := rows.Scan(&id); err != nil {
				return err
			}
			live[id.String()] = true
		}
		return rows.Err()
	})
	if err != nil {
		return nil, err
	}
	// Index ids are written as the document service formats them; match
	// them as given, not only in canonical form.
	out := make(map[string]bool, len(live))
	for _, id := range ids {
		if u, err := uuid.Parse(id); err == nil && live[u.String()] {
			out[id] = true
		}
	}
	return out, nil
}

// HasDocumentRows reports whether the tenant shows any documents row at all,
// deleted or not. The reconcile pass reads "no row" as "remove from the
// index", so it first checks that it can see the tenant's rows: a role or
// tenant-context fault would otherwise make every document look gone.
func (r *Repository) HasDocumentRows(ctx context.Context, tenantID string) (bool, error) {
	var exists bool
	err := r.withTenant(ctx, tenantID, func(tx pgx.Tx) error {
		return tx.QueryRow(ctx,
			`SELECT EXISTS (SELECT 1 FROM documents WHERE tenant_id = $1)`, tenantID).Scan(&exists)
	})
	return exists, err
}
