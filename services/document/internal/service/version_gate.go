package service

import (
	"context"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	vdmserr "github.com/aieera/sedoc/pkg/errors"
	"github.com/aieera/sedoc/services/document/internal/model"
)

// EnsureCanCreateVersion answers, without writing anything, whether the
// caller may add a version to the document now. It is for a writer that has
// work to do before CreateVersion (a note save uploads its bytes first): a
// save that is going to be refused is refused before any byte moves.
//
// The gates are CreateVersion's own — legal hold, declared record, WORM lock,
// the "edit" permission with the same context — preceded by a view check, so
// a caller who cannot see the document learns nothing about it (ErrNotFound),
// not even that it is held. CreateVersion runs every gate again, atomically
// with the write; this is not a substitute for it.
//
// Returns the document as loaded.
func (s *DocumentService) EnsureCanCreateVersion(ctx context.Context, docID uuid.UUID) (*model.Document, error) {
	tenantID, userID, err := mustCaller(ctx)
	if err != nil {
		return nil, err
	}
	if userID == uuid.Nil {
		return nil, vdmserr.ErrUnauthorized
	}
	var doc *model.Document
	if err := s.withTenantTx(ctx, tenantID, func(tx pgx.Tx) error {
		d, gerr := s.repos.Documents.GetByID(ctx, tx, tenantID, docID)
		if gerr != nil {
			return gerr
		}
		doc = d
		return nil
	}); err != nil {
		return nil, err
	}
	if doc == nil || doc.DeletedAt != nil {
		return nil, vdmserr.ErrNotFound
	}
	perms, err := s.summarizeDocumentPermissions(ctx, userID, doc.ID, map[string]any{
		"workspace_id":    doc.WorkspaceID.String(),
		"lifecycle_state": string(doc.LifecycleState),
	})
	if err != nil {
		return nil, err
	}
	if !perms.CanView {
		return nil, vdmserr.ErrNotFound
	}
	if err := s.enforceClassificationView(ctx, tenantID, userID, doc); err != nil {
		return nil, err
	}
	if err := s.withTenantTx(ctx, tenantID, func(tx pgx.Tx) error {
		return s.assertNotHeld(ctx, tx, tenantID, doc.ID, "create_version")
	}); err != nil {
		return nil, err
	}
	if err := s.blockedByRecord(ctx, tenantID, doc.ID); err != nil {
		return nil, err
	}
	if err := s.blockedByWORM(ctx, tenantID, doc.ID); err != nil {
		return nil, err
	}
	if err := s.requirePermission(ctx, userID, "edit", "document", doc.ID, map[string]any{
		"workspace_id":    doc.WorkspaceID.String(),
		"lifecycle_state": string(doc.LifecycleState),
	}); err != nil {
		return nil, err
	}
	return doc, nil
}
