package service

import (
	"context"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/aieera/sedoc/services/document/internal/model"
	"github.com/aieera/sedoc/services/document/internal/repository"
)

// ClaimBlobTx exposes the DEC-12 blob-claim check (claimBlobTx) to sibling
// write paths that run their own tenant transaction — bulk import links
// caller-supplied blob ids. Same contract: the blob is returned only if
// userID completed the upload session that produced it or the caller in
// ctx can view a live document already carrying it; anything else
// (including a blob that does not exist) is vdmserr.ErrNotFound.
func (s *DocumentService) ClaimBlobTx(ctx context.Context, tx pgx.Tx, tenantID, userID, blobID uuid.UUID) (*repository.ContentBlob, error) {
	return s.claimBlobTx(ctx, tx, tenantID, userID, blobID)
}

// AssertNotHeldTx exposes the DEC-7 legal-hold gate (assertNotHeld: the
// in-band legal_hold state and the legal_hold_documents binding) to
// sibling write paths. Callers row-lock the document first
// (repository.LockDocument) so a hold committed concurrently is seen.
func (s *DocumentService) AssertNotHeldTx(ctx context.Context, tx pgx.Tx, tenantID, docID uuid.UUID, op string) error {
	return s.assertNotHeld(ctx, tx, tenantID, docID, op)
}

// AssertNotLockedTx exposes the immutability gates CreateVersion applies after
// the hold gate: a declared record and an unexpired WORM lock take no new
// version.
func (s *DocumentService) AssertNotLockedTx(ctx context.Context, tx pgx.Tx, tenantID, docID uuid.UUID) error {
	if err := s.blockedByRecord(ctx, tenantID, docID); err != nil {
		return err
	}
	return blockedByWORMTx(ctx, tx, tenantID, docID)
}

// ReopenApprovedTx exposes reopenApprovedTx to sibling write paths that link a
// version themselves (bulk import). Call it before moving the head, and after
// locking the document.
func (s *DocumentService) ReopenApprovedTx(ctx context.Context, tx pgx.Tx, tenantID, userID, docID uuid.UUID, v *model.Version) error {
	doc, err := s.repos.Documents.GetByID(ctx, tx, tenantID, docID)
	if err != nil {
		return err
	}
	return s.reopenApprovedTx(ctx, tx, tenantID, userID, doc, v)
}

// lockDocumentTx row-locks a document (repository.LockDocument) for write
// paths that must serialize with hold placement before assertNotHeld.
func lockDocumentTx(ctx context.Context, tx pgx.Tx, tenantID, docID uuid.UUID) error {
	_, err := repository.LockDocument(ctx, tx, tenantID, docID)
	return err
}
